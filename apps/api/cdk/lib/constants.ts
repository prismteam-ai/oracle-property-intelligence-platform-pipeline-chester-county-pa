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
