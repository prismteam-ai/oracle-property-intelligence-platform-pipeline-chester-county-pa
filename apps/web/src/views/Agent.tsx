import { useState } from 'react';

import { Markdown } from '../components/Markdown';
import { askAgent, type AgentResult, type QueryPlan } from '../data/agent';

/**
 * Ask the dataset a question in plain English.
 *
 * The query the agent wrote is shown alongside its answer, deliberately. An answer you cannot
 * check is an answer you have to trust; an answer with its SQL attached is one you can verify,
 * re-run, or take to the Query tab and modify.
 */

const EXAMPLES = [
  'Which properties within five miles of West Chester have roofs older than 15 years?',
  'Which properties near West Chester have roofing permits that have been open for years, and who is the contractor?',
  'How many properties have not changed hands in over ten years and have an owner living outside the county?',
  'Which municipalities have the most permits still open, and how long have they been open on average?',
];

type Stage = 'idle' | 'planning' | 'querying' | 'answering';

const STAGE_COPY: Record<Exclude<Stage, 'idle'>, string> = {
  planning: 'Writing the query…',
  querying: 'Running it against the dataset in your browser…',
  answering: 'Reading the results…',
};

export function Agent() {
  const [question, setQuestion] = useState(EXAMPLES[0] ?? '');
  const [stage, setStage] = useState<Stage>('idle');
  const [plan, setPlan] = useState<QueryPlan | null>(null);
  const [result, setResult] = useState<AgentResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ask = async () => {
    setStage('planning');
    setError(null);
    setResult(null);
    setPlan(null);

    try {
      const answer = await askAgent(question, (next, partial) => {
        setStage(next);
        if (partial !== undefined) setPlan(partial);
      });
      setResult(answer);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setStage('idle');
    }
  };

  const busy = stage !== 'idle';
  const shownPlan = result?.plan ?? plan;
  const columns =
    result === null || result.rows.length === 0 ? [] : Object.keys(result.rows[0] ?? {});

  return (
    <div className="stack">
      <section className="card">
        <h2>Ask a question</h2>
        <p className="card__lede">
          The agent writes a DuckDB query, your browser runs it against the published dataset, and
          the agent then explains what came back. The query is shown so any answer can be checked
          rather than trusted.
        </p>

        <div className="examples">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              className="chip"
              onClick={() => setQuestion(example)}
              disabled={busy}
            >
              {example.length > 58 ? `${example.slice(0, 58)}…` : example}
            </button>
          ))}
        </div>

        <textarea
          className="sql"
          rows={3}
          value={question}
          spellCheck={false}
          disabled={busy}
          onChange={(event) => setQuestion(event.target.value)}
        />

        <div className="controls">
          <button
            type="button"
            className="button"
            onClick={ask}
            disabled={busy || question.length < 3}
          >
            {busy ? 'Working…' : 'Ask'}
          </button>
          {result !== null && (
            <span className="muted">
              {result.rows.length.toLocaleString('en-US')} rows returned
            </span>
          )}
        </div>

        {error !== null && (
          <p className="status status--error" role="alert">
            {error}
          </p>
        )}

        {/*
          The answer sits with the question, not below the query that produced it.

          It is the thing that was asked for; the SQL is supporting evidence. Putting the evidence
          in between meant scrolling past technical detail to reach the plain-English response, and
          hunting for where it had appeared. Progress is reported here too, so the reader is
          already looking at the place the answer will arrive.
        */}
        {(busy || result !== null) && (
          <div className="exchange" aria-live="polite">
            <p className="exchange__label">Answer</p>

            {busy ? (
              <p className="exchange__progress">{STAGE_COPY[stage]}</p>
            ) : (
              result !== null && (
                <div className="answer">
                  <Markdown text={result.answer} />
                </div>
              )
            )}
          </div>
        )}
      </section>

      {shownPlan !== null && (
        <section className="card">
          <h2>The query it wrote</h2>
          <p className="card__lede">{shownPlan.explanation}</p>
          <pre className="result">{shownPlan.sql}</pre>
          {shownPlan.caveat !== null && shownPlan.caveat !== '' && (
            <p className="caveat">
              <span className="tag tag--generated">caveat</span> {shownPlan.caveat}
            </p>
          )}
        </section>
      )}

      {result !== null && result.rows.length > 0 && (
        <section className="card">
          <h2>Rows the answer was written from</h2>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column} className="mono">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.slice(0, 100).map((row, index) => (
                  <tr key={index}>
                    {columns.map((column) => (
                      <td key={column} className={typeof row[column] === 'number' ? 'num' : ''}>
                        {row[column] === null || row[column] === undefined ? (
                          <span className="muted">null</span>
                        ) : (
                          String(row[column])
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
