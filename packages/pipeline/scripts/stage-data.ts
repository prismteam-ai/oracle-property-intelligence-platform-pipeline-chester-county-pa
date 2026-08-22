import { copyFile, mkdir, stat } from 'node:fs/promises';
import * as path from 'node:path';

/**
 * Copy the latest pipeline artifacts into the web app so they ship with the site bundle.
 *
 * This was three lines of `mkdir -p` and `cp` in the justfile, which meant every recipe needed a
 * POSIX shell. On Windows `just` resolves bare `bash` against PATH, and where WSL is installed that
 * is `C:\Windows\System32\bash.exe` — a Linux environment with no Node in it, so the command failed
 * with an error naming neither the shell nor the cause. Doing the copy in Node removes the shell
 * from the question entirely.
 */

const HERE = import.meta.dirname;
const SOURCE = path.join(HERE, '..', 'data');
const TARGET = path.join(HERE, '..', '..', '..', 'apps', 'web', 'public', 'dataset');

const ARTIFACTS = [
  path.join('query-tables', 'chester', 'query-table.parquet'),
  path.join('query-tables', 'chester', 'permit-table.parquet'),
  'run-ledger.json',
];

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;

await mkdir(TARGET, { recursive: true });

for (const artifact of ARTIFACTS) {
  const from = path.join(SOURCE, artifact);
  const to = path.join(TARGET, path.basename(artifact));

  try {
    await copyFile(from, to);
  } catch {
    // A missing artifact means the pipeline has not run, which is worth saying plainly rather
    // than letting the site deploy with a stale dataset nobody noticed was stale.
    console.error(`stage-data: ${from} is missing. Run the ingestion first.`);
    process.exit(1);
  }

  console.log(`  ${path.basename(artifact).padEnd(22)} ${megabytes((await stat(to)).size)}`);
}

console.log(`\nStaged into ${TARGET}`);
