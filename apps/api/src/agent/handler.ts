import { createAnthropic } from '@ai-sdk/anthropic';
import { Logger } from '@aws-lambda-powertools/logger';
import { MetricUnit, Metrics } from '@aws-lambda-powertools/metrics';
import { Tracer } from '@aws-lambda-powertools/tracer';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { generateObject, generateText } from 'ai';
import { z } from 'zod';

import { ANSWER_SYSTEM, PLANNER_SYSTEM } from './prompt';
import { getAnthropicApiKey } from './secret';
import { reserveCall } from './spend-guard';

/**
 * The natural-language query agent.
 *
 * Deliberately split into two steps with the query executed between them, in the caller's browser:
 *
 *   1. `plan`   — the model turns a question into one DuckDB SQL statement.
 *   2. (caller runs the SQL against the published Parquet with DuckDB-WASM)
 *   3. `answer` — the model explains the rows it gets back.
 *
 * The model therefore never touches the data and this Lambda never reads it. That keeps the
 * "no server answers queries" property intact, avoids shipping a database engine into Lambda,
 * and means the rows a user sees are the rows the answer was written from — the SQL is visible,
 * so any claim can be checked rather than trusted.
 */

const logger = new Logger();
const tracer = new Tracer();
const metrics = new Metrics();

/** Haiku: this is schema-guided SQL generation and short summarisation, not deep reasoning. */
const MODEL = 'claude-haiku-4-5';

/** Build a provider bound to the key from SSM. Never construct one from process.env. */
async function model() {
  const provider = createAnthropic({ apiKey: await getAnthropicApiKey() });
  return provider(MODEL);
}

/** Bounds on a single call, so no one request can run away with the budget. */
const MAX_OUTPUT_TOKENS = 900;
const MAX_ROWS_TO_MODEL = 40;

const planRequest = z.object({
  mode: z.literal('plan'),
  question: z.string().min(3).max(500),
});

const answerRequest = z.object({
  mode: z.literal('answer'),
  question: z.string().min(3).max(500),
  sql: z.string().min(1).max(4000),
  /** How many rows the query actually returned, which may exceed the sample below. */
  totalRows: z.number().int().nonnegative().optional(),
  rows: z.array(z.record(z.string(), z.unknown())).max(200),
});

const agentRequest = z.discriminatedUnion('mode', [planRequest, answerRequest]);

const planResult = z.object({
  sql: z.string().describe('One DuckDB SELECT or WITH statement. No semicolon.'),
  explanation: z.string().describe('One sentence on the approach taken.'),
  caveat: z
    .string()
    .nullable()
    .describe('What a reader must know to trust the result, or null if nothing applies.'),
});

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'POST,OPTIONS',
  'content-type': 'application/json',
};

const reply = (status: number, body: unknown): APIGatewayProxyResultV2 => ({
  statusCode: status,
  headers: CORS,
  body: JSON.stringify(body),
});

/** Reject anything that is not a single read-only statement before it reaches a caller. */
function assertReadOnly(sql: string): string {
  const trimmed = sql.trim().replace(/;\s*$/, '');

  if (!/^(select|with)\b/i.test(trimmed)) {
    throw new Error('The generated query was not a SELECT.');
  }
  if (trimmed.includes(';')) {
    throw new Error('The generated query contained more than one statement.');
  }
  return trimmed;
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  logger.addContext(event as never);

  if (event.requestContext.http.method === 'OPTIONS') {
    return { statusCode: 204, headers: CORS, body: '' };
  }

  const parsed = agentRequest.safeParse(JSON.parse(event.body ?? '{}'));
  if (!parsed.success) {
    return reply(400, { error: 'Invalid request', detail: parsed.error.issues[0]?.message });
  }
  const request = parsed.data;

  // Reserve budget before calling the model, never after.
  const tableName = process.env['SPEND_TABLE_NAME'];
  const dailyLimit = Number(process.env['AGENT_DAILY_CALL_LIMIT'] ?? '200');

  // No counter, no call. This endpoint is deliberately unauthenticated in front of a metered
  // model, so the counter is the only thing standing between a public URL and an unbounded bill.
  // Running without it is a misconfiguration, not a degraded mode worth serving through.
  if (tableName === undefined) {
    logger.error('SPEND_TABLE_NAME is not set; refusing to call the model unguarded');
    metrics.addMetric('AgentUnguarded', MetricUnit.Count, 1);
    metrics.publishStoredMetrics();

    return reply(503, {
      error:
        'The agent is not accepting requests because its spend limiter is not configured. ' +
        'Every other part of the product still works — the Query tab runs the same SQL directly.',
    });
  }

  const spend = await reserveCall(tableName, dailyLimit);
  if (!spend.allowed) {
    logger.warn('Daily agent call limit reached', { used: spend.used, limit: spend.limit });
    metrics.addMetric('AgentCallsRejected', MetricUnit.Count, 1);
    metrics.publishStoredMetrics();

    return reply(429, {
      error:
        `This demo caps the agent at ${spend.limit} calls per day and today's budget is spent. ` +
        'Every other part of the product still works — the Query tab runs the same SQL directly.',
    });
  }

  const started = Date.now();

  try {
    if (request.mode === 'plan') {
      const { object, usage } = await generateObject({
        model: await model(),
        schema: planResult,
        system: PLANNER_SYSTEM,
        prompt: request.question,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      });

      const sql = assertReadOnly(object.sql);
      logger.info('Planned query', {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
      });
      metrics.addMetric('AgentPlansGenerated', MetricUnit.Count, 1);
      metrics.addMetric('AgentPlanDuration', MetricUnit.Milliseconds, Date.now() - started);
      metrics.publishStoredMetrics();

      return reply(200, { sql, explanation: object.explanation, caveat: object.caveat });
    }

    // Only a bounded sample reaches the model: a thousand rows would cost more than the answer is
    // worth and would not make it more accurate.
    const sample = request.rows.slice(0, MAX_ROWS_TO_MODEL);
    const total = request.totalRows ?? request.rows.length;

    const { text, usage } = await generateText({
      model: await model(),
      system: ANSWER_SYSTEM,
      prompt: [
        `Question: ${request.question}`,
        `Query executed:\n${request.sql}`,
        `The query returned ${total} rows in total.`,
        total > sample.length
          ? `You are shown the first ${sample.length} of them. Report ${total} as the count; ` +
            'never state the sample size as though it were the total.'
          : 'All rows are shown below.',
        `Rows:\n${JSON.stringify(sample, null, 1)}`,
      ].join('\n\n'),
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    });

    logger.info('Answered question', {
      rows: request.rows.length,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
    });
    metrics.addMetric('AgentAnswersGenerated', MetricUnit.Count, 1);
    metrics.addMetric('AgentAnswerDuration', MetricUnit.Milliseconds, Date.now() - started);
    metrics.publishStoredMetrics();

    return reply(200, { answer: text });
  } catch (error) {
    // Rethrowing after logging keeps the failure visible in traces and metrics; the caller gets a
    // usable message rather than a stack trace.
    logger.error('Agent request failed', { error: error instanceof Error ? error.message : error });
    metrics.addMetric('AgentFailures', MetricUnit.Count, 1);
    metrics.publishStoredMetrics();
    tracer.addErrorAsMetadata(error as Error);

    return reply(502, {
      error: error instanceof Error ? error.message : 'The agent could not complete the request.',
    });
  }
};
