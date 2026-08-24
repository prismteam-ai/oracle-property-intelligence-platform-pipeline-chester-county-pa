# Where ingest runs (not this repo)

Slowking scores **kit-usage** on driving `elephant-xyz/skills` in the pipeline checkout. This assignment repo is the **builder surface**: contracts, hosted explorer, CDK.

## Canonical layout

```
~/code/elephant/
  elephant-pipeline/          # ingest work happens here
  Counties-trasform-scripts/
  elephant-query-db/
  lexicon/                    # optional
oracle-pi-challenge/          # this repo: explorer + contracts + CDK
```

Install skills **in `elephant-pipeline`**:

```bash
npx skills add elephant-xyz/skills --all -y
```

Do not start `county-ingest-run` from `oracle-pi-challenge`. Discovery findings PRs go to `Counties-trasform-scripts`.

## Operator prerequisites (ingest)

- Docker, Node 22+, `restate` CLI, `gh`
- `AWS_PROFILE` + `AWS_REGION=us-east-2` when using an existing Oracle stack
- Filebase credentials only when public IPFS publish is in scope
- US egress IP before portal scraping
- Neon / local Postgres for **ingest/reconcile only** — not the demo query path. The local DB is `elephant-pipeline` Compose (`just start` there), not this repo.

Until that checkout exists, the only county work allowed here is discovery notes and contract files. The first skill against the pipeline repo is `bootstrap-oracle-infra`, then `county-discovery` for Chester.

## Explorer (this repo)

```
oracle-pi-challenge/
  packages/config/     # chester.json, montgomery.json — publication contract
  packages/explorer/   # React SPA, DuckDB-wasm, MCP browser demo
  infra/               # CDK CloudFront deploy
  docs/                # operator + architecture docs
```

| Command | Purpose |
|---|---|
| `just dev` | Vite dev server → http://localhost:5173 |
| `just deploy` | Build explorer + `cdk deploy` to CloudFront |
| `npm test` | Vitest in `packages/config` and `packages/explorer` |
| `npm run typecheck` | `tsc` across workspaces |

CI (`.github/workflows/ci.yml`) runs test + typecheck on push/PR to `main` and `oracle-ui`.

See [CURRENT_DEPLOY.md](CURRENT_DEPLOY.md) for the hosted URL, published counts, explorer behavior, and demo rules.
