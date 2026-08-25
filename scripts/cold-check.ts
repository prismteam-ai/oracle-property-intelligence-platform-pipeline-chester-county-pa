import { rm } from 'node:fs/promises';
import * as path from 'node:path';

/**
 * Put the working tree into the state CI starts from.
 *
 * `just check` runs the same commands CI runs, which is not the same thing as running them under
 * the same conditions. CI clones fresh: no turbo cache, and none of the build output that is
 * gitignored precisely because it is rebuildable. Locally both are usually present, so a task can
 * be replayed from cache or find an artifact already on disk and pass a check that would fail from
 * scratch.
 *
 * That is not hypothetical. `apps/api/layers/duckdb` is assembled from node_modules and gitignored;
 * `@oracle/api#test` synthesises the CDK stack, which reads that directory as a Lambda asset. The
 * dependency was not declared, so on a fresh clone synthesis failed before a single assertion ran
 * — and locally it passed, because the layer was already there. The missing edge is fixed, but the
 * class of mistake is not: any task that reads a gitignored artifact without declaring it will fail
 * the same way, and only from a cold start.
 *
 * Deletion is what makes this work. `turbo --force` skips the cache but leaves the artifacts, so it
 * would not have caught that failure at all.
 *
 * Written in Node rather than as shell in the justfile, for the reason `stage-data.ts` already
 * records: on Windows `just` may resolve `bash` to the WSL launcher, a Linux environment with no
 * Node in it. Doing the removal here takes the shell out of the question.
 */

/** Rebuildable output that a fresh clone does not have. Nothing here is a source file. */
const DISPOSABLE = [
  '.turbo',
  'apps/api/.turbo',
  'apps/api/cdk.out',
  'apps/api/layers',
  'apps/web/.turbo',
  'apps/web/dist',
  'packages/mcp/.turbo',
  'packages/pipeline/.turbo',
  'packages/schema/.turbo',
  'packages/shared/.turbo',
  'packages/synthetic/.turbo',
];

/**
 * Wrapped rather than run at the top level: the root package is not ESM, so tsx transforms this to
 * CommonJS and a top-level await will not compile. The same trap `build-duckdb-layer.ts` hit.
 */
async function main(): Promise<void> {
  const root = path.join(__dirname, '..');

  for (const relative of DISPOSABLE) {
    await rm(path.join(root, relative), { recursive: true, force: true });
    console.log(`  removed ${relative}`);
  }

  console.log('\nTree is cold. Running the gate as CI would see it.\n');
}

void main();
