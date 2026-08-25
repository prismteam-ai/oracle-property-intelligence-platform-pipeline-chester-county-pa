import { z } from 'zod';

/**
 * Whether a source covered the primary county or a documented fallback.
 *
 * The story allows falling back to Montgomery, Delaware or Bucks when Chester lacks a dataset,
 * but requires documenting which county each dataset actually covers. Recording it per source
 * — rather than per run — is the only honest way to express a run that mixed the two.
 */
export const countyCoverageSchema = z.object({
  countyName: z.string().min(1),
  isPrimary: z.boolean(),
  /** Required when `isPrimary` is false: why the primary county could not serve this source. */
  fallbackReason: z.string().nullable(),
});

export type CountyCoverage = z.infer<typeof countyCoverageSchema>;

/**
 * A known limitation of a source, surfaced rather than buried.
 *
 * Satisfies "Identify slow source sites or constrained data sources" and "Document pipeline speed
 * limitations and source constraints". These render in the UI next to the counts they qualify, so
 * a reader never sees a number without seeing what it does not include.
 */
export const sourceLimitationSchema = z.object({
  kind: z.enum(['unavailable', 'partial', 'rate_limited', 'slow', 'access_denied', 'licensing']),
  detail: z.string().min(1),
  /** Evidence for the limitation — an HTTP status, a robots.txt rule, a ToS clause. */
  evidence: z.string().nullable(),
});

export type SourceLimitation = z.infer<typeof sourceLimitationSchema>;

/** What one source contributed to one run, and how it differed from the run before it. */
export const sourceRunStatsSchema = z.object({
  sourceSystem: z.string().min(1),
  sourceLabel: z.string().min(1),
  sourceUrl: z.string().min(1),
  coverage: countyCoverageSchema,
  recordsFetched: z.number().int().nonnegative(),
  recordsLoaded: z.number().int().nonnegative(),
  /** Delta against the previous successful run. Zero on a first run, not null. */
  inserted: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
  unchanged: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  fetchDurationMs: z.number().int().nonnegative(),
  limitations: z.array(sourceLimitationSchema),
});

export type SourceRunStats = z.infer<typeof sourceRunStatsSchema>;

/**
 * The publication gate the Oracle contract mandates before anything reaches IPFS:
 * parquet row count must equal distinct parcel identifiers, with zero duplicate or null keys.
 * A run that fails this must not publish.
 */
export const validationGateSchema = z.object({
  parquetRowCount: z.number().int().nonnegative(),
  distinctParcelCount: z.number().int().nonnegative(),
  duplicateParcelCount: z.number().int().nonnegative(),
  nullParcelCount: z.number().int().nonnegative(),
  /**
   * The same three checks against the permit table.
   *
   * Nullable because the first six runs predate them and their ledger entries must still parse.
   * A null here means "this run never checked", which is the truth about those runs and is not the
   * same claim as zero.
   */
  permitRowCount: z.number().int().nonnegative().nullable().default(null),
  distinctImprovementCount: z.number().int().nonnegative().nullable().default(null),
  duplicateImprovementCount: z.number().int().nonnegative().nullable().default(null),
  passed: z.boolean(),
  failureReason: z.string().nullable(),
});

export type ValidationGate = z.infer<typeof validationGateSchema>;

/** An artifact published to IPFS, with the IPNS name that always resolves to its latest version. */
export const publishedArtifactSchema = z.object({
  artifact: z.enum(['query-table', 'permit-table', 'business-table', 'dataset-coverage']),
  cid: z.string().min(1),
  ipnsName: z.string().min(1),
  gatewayUrl: z.string().min(1),
  bytes: z.number().int().nonnegative(),
  publishedAt: z.string().min(1),
});

export type PublishedArtifact = z.infer<typeof publishedArtifactSchema>;

/**
 * What started a run.
 *
 * Once a schedule exists, "when did this last refresh" and "did the schedule actually fire" stop
 * being the same question, and a ledger that cannot tell a cron from a developer at a terminal
 * answers neither. Defaulted rather than required at the parse boundary: every run recorded before
 * this field existed was started by hand, and rejecting a ledger that is already published — and
 * already shipped inside the site bundle — to add a field would be a migration nobody asked for.
 */
export const RunTrigger = {
  Manual: 'manual',
  ScheduledEventBridge: 'scheduled_eventbridge',
} as const;

export const runTriggerSchema = z.enum([RunTrigger.Manual, RunTrigger.ScheduledEventBridge]);

export type RunTriggerValue = z.infer<typeof runTriggerSchema>;

export const runStatusSchema = z.enum(['running', 'succeeded', 'failed', 'partial']);
export type RunStatus = z.infer<typeof runStatusSchema>;

/**
 * One entry in the visible pipeline run history.
 *
 * The story requires ongoing ingestion rather than a one-shot bulk load, evidenced by "a visible
 * history of pipeline runs (timestamps, source list, record counts, deltas, any source
 * limitations)". This record is that evidence, and the UI renders it verbatim.
 */
export const pipelineRunSchema = z.object({
  runId: z.string().min(1),
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
  status: runStatusSchema,
  trigger: runTriggerSchema.default(RunTrigger.Manual),
  /** The run this one was diffed against. Null on the first run. */
  previousRunId: z.string().nullable(),
  primaryCounty: z.string().min(1),
  sources: z.array(sourceRunStatsSchema),
  totals: z.object({
    properties: z.number().int().nonnegative(),
    permits: z.number().int().nonnegative(),
    /** Defaulted: the first six runs predate the business source and must still parse. */
    businesses: z.number().int().nonnegative().default(0),
    inserted: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    unchanged: z.number().int().nonnegative(),
  }),
  validation: validationGateSchema.nullable(),
  published: z.array(publishedArtifactSchema),
  notes: z.array(z.string()),
});

export type PipelineRun = z.infer<typeof pipelineRunSchema>;

/** The full run ledger, newest first. Published alongside the dataset. */
export const runLedgerSchema = z.object({
  county: z.string().min(1),
  updatedAt: z.iso.datetime(),
  runs: z.array(pipelineRunSchema),
});

export type RunLedger = z.infer<typeof runLedgerSchema>;
