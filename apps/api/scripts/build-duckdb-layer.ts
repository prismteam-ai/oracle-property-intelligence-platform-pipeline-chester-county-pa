import { cp, mkdir, rm } from 'node:fs/promises';
import * as path from 'node:path';

/**
 * Assemble the Lambda layer carrying DuckDB's native binding.
 *
 * A layer rather than a container image, and the reason is a number. `DockerImageFunction` would
 * push a ~180 MB image to the CDK assets ECR repository at $0.10/GB-month — about $0.02 for one
 * image, and roughly $1.00 after a year of weekly deploys with no lifecycle policy. Lambda layer
 * storage is not billed. The README claims a standing cost of about $0.01/month and the stack's
 * own doc comment calls zero cost "a property of the design and not a claim in a document"; a
 * hundredfold increase to avoid writing this script would make that sentence false.
 *
 * No Docker and no compiler are needed because `@duckdb/node-bindings` ships prebuilt per-platform
 * packages with no install scripts — `@duckdb/node-bindings-linux-arm64` is a plain npm package
 * containing a `.node` file. `pnpm-workspace.yaml` sets `supportedArchitectures` so it is present
 * even when the machine running this is Windows.
 *
 * The three packages are resolved and copied explicitly rather than globbed. pnpm's node_modules
 * is a tree of symlinks into a content-addressed store, and a recursive copy that follows them
 * pulls in the entire store.
 */

/** What the layer must contain for `import('@duckdb/node-api')` to resolve inside Lambda. */
const PACKAGES = [
  '@duckdb/node-api',
  '@duckdb/node-bindings',
  '@duckdb/node-bindings-linux-arm64',
] as const;

const layerRoot = path.join(__dirname, '..', 'layers', 'duckdb');
const target = path.join(layerRoot, 'nodejs', 'node_modules');

/**
 * Wrapped rather than run at the top level: `@oracle/api` is the one workspace package that is not
 * ESM, so tsx transforms this to CommonJS and a top-level await will not compile.
 */
async function main(): Promise<void> {
  await rm(layerRoot, { recursive: true, force: true });
  await mkdir(target, { recursive: true });

  for (const name of PACKAGES) {
    // Resolve through the package's own manifest: the package root is what has to be copied, and
    // `require.resolve(name)` returns an entry point that can sit several directories below it.
    const manifest = require.resolve(`${name}/package.json`);
    const source = path.dirname(manifest);
    const destination = path.join(target, ...name.split('/'));

    await mkdir(path.dirname(destination), { recursive: true });
    await cp(source, destination, { recursive: true, dereference: true });
    console.log(`  ${name} -> ${path.relative(process.cwd(), destination)}`);
  }

  console.log(`DuckDB layer assembled at ${path.relative(process.cwd(), layerRoot)}`);
}

void main();
