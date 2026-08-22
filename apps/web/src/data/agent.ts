import { getDb } from './duckdb';

/**
 * The natural-language query agent.
 *
 * Three steps, and the middle one runs here rather than on a server:
 *
 *   1. `plan`   — the hosted agent turns a question into one DuckDB SQL statement.
 *   2. execute  — this browser runs that SQL against the published Parquet.
 *   3. `answer` — the agent explains the rows it gets back.
 *
 * The model never touches the dataset, and no server reads it either. The consequence worth
 * noticing is that the SQL is shown to the user: an answer can be checked against the query that
 * produced it, rather than taken on trust.
 */

/**
 * Deployed agent endpoint. A public URL, not a secret — the model credentials live in the Lambda,
 * never here. Overridable at build time so a fork can point at its own deployment.
 */
const AGENT_API =
  (import.meta.env['VITE_AGENT_API_URL'] as string | undefined) ??
  'https://kg88je9hbe.execute-api.us-east-2.amazonaws.com/agent';

export interface QueryPlan {
  sql: string;
  explanation: string;
  caveat: string | null;
}

export interface AgentResult {
  plan: QueryPlan;
  rows: Record<string, unknown>[];
  answer: string;
}

async function callAgent<T>(body: unknown): Promise<T> {
  const response = await fetch(AGENT_API, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  const payload = (await response.json()) as T & { error?: string };

  if (!response.ok) {
    // The daily budget guard returns 429 with a human-readable explanation; surfacing the server's
    // own message is more useful than a generic failure.
    throw new Error(payload.error ?? `The agent returned HTTP ${response.status}.`);
  }
  return payload;
}

/** Ask a question, end to end. `onStage` reports progress so the UI can show the SQL early. */
export async function askAgent(
  question: string,
  onStage?: (stage: 'planning' | 'querying' | 'answering', plan?: QueryPlan) => void,
): Promise<AgentResult> {
  onStage?.('planning');
  const plan = await callAgent<QueryPlan>({ mode: 'plan', question });

  onStage?.('querying', plan);
  const db = await getDb();
  const rows = await db.query(plan.sql);

  onStage?.('answering', plan);
  const { answer } = await callAgent<{ answer: string }>({
    mode: 'answer',
    question,
    sql: plan.sql,
    // The true row count travels separately from the sample. Sending only the sample would make
    // the agent report the sample size as the answer — "100 properties" when the real figure is
    // sixteen thousand.
    totalRows: rows.length,
    rows: rows.slice(0, 100),
  });

  return { plan, rows, answer };
}
