/**
 * Values fixed by `apply-engineering-guidelines` (cloud-aws-primary) or by this project's
 * naming scheme. Kept in one place so the stack, its tests, and the runbook cannot drift.
 */

/** Mandated primary region. Never inherit this from the caller's AWS profile. */
export const TARGET_REGION = 'us-east-2';

/** Cost-allocation tag applied to every resource in every stack. */
export const PROJECT_NAME = 'oracle-chester-county-arturas';

/** Primary county this pipeline targets. Fallbacks are documented in docs/source-constraints.md. */
export const PRIMARY_COUNTY = 'chester';

/** Powertools service name, shared by every Lambda in this project. */
export const SERVICE_NAME = 'oracle-chester-county';

/** CloudWatch namespace for all custom metrics emitted by this project. */
export const METRICS_NAMESPACE = 'OracleChesterCounty';

/**
 * Physical name of the scheduled ingestion Lambda.
 *
 * Named explicitly rather than left to CloudFormation's generated suffix, because an operator has
 * to be able to reach it without first looking it up: `just invoke-ingest` and `just ingest-logs`
 * are single commands with no shell syntax, and the justfile runs under cmd.exe where command
 * substitution is not available. A generated name would force every operational step through a
 * `describe-stacks` query first.
 *
 * The cost of an explicit name is that CloudFormation cannot replace the function without a brief
 * gap, which for a nightly job nobody is waiting on is not a cost.
 */
export const INGEST_FUNCTION_NAME = 'oracle-chester-county-ingest';

/**
 * SSM SecureString holding the Anthropic API key.
 *
 * Created out of band rather than by this stack: CloudFormation cannot create a SecureString, and
 * routing the value through a template parameter would defeat the point by placing it in the
 * template. Create it once with:
 *
 *   aws ssm put-parameter --name /oracle-chester-county/anthropic-api-key \
 *     --type SecureString --value "<key>" --overwrite
 */
export const ANTHROPIC_KEY_PARAMETER = '/oracle-chester-county/anthropic-api-key';

/**
 * Daily ceiling on agent model calls.
 *
 * The endpoint is unauthenticated by design, so this is what bounds spend. At Haiku pricing with
 * a 900-token output cap, this is well under a dollar a day even if fully consumed.
 */
export const AGENT_DAILY_CALL_LIMIT = 200;
