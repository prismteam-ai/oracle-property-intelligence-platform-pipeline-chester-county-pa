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
