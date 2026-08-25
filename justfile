# cmd.exe rather than bare `bash`: on Windows `just` resolves `bash` against PATH, and where WSL is
# installed that is the WSL launcher in System32 — a Linux environment with no Node in it. Every
# recipe below is a single command with no shell syntax, so the choice of shell does not matter as
# long as it is not silently the wrong operating system.
set windows-shell := ["cmd.exe", "/c"]

# Show available recipes
default:
    @just --list

# Install workspace dependencies
setup:
    pnpm install

# Format all sources
format:
    pnpm format

# Everything CI checks, in the order CI checks it
check: format-check lint type-check test build

# `just check` can pass on a replayed cache or an artifact already on disk, which is how a green
# local run once shipped a red CI. Run this before pushing anything that touches the build graph.
#
# The same gate, from the state CI actually starts in - no turbo cache, no gitignored build output
check-cold:
    pnpm check:cold

# Fail if anything is unformatted, rather than rewriting it
format-check:
    pnpm format:check

# Lint the workspace. oxlint, not ESLint - see .oxlintrc.json for why
lint:
    pnpm lint

# Type-check every workspace package
type-check:
    pnpm typecheck

# Run the unit and integration suites
test:
    pnpm test

# Build every workspace package
build:
    pnpm build

# Deploy the CDK stack to AWS (us-east-2)
deploy: build
    pnpm --filter @oracle/api exec cdk deploy --require-approval never

# Synthesize the CloudFormation template without deploying
synth:
    pnpm --filter @oracle/api exec cdk synth

# One-time CDK bootstrap for the target account/region
bootstrap:
    pnpm --filter @oracle/api exec cdk bootstrap

# Chained here rather than in the shell: `&&` is a parser error in Windows PowerShell 5.1, and a
# recipe that stops on the first failure is what you want anyway.
#
# Ingest, stage and deploy in one step - the whole operational loop, about 3 minutes
refresh: ingest stage-data deploy

# Run the full ingestion pipeline for Chester County
ingest *ARGS:
    pnpm --filter @oracle/pipeline run start {{ARGS}}

# Copy the latest pipeline artifacts into the web app so they ship with the site bundle
stage-data:
    pnpm --filter @oracle/pipeline run stage

# --cli-read-timeout 0 is what stops the CLI giving up at 60 seconds while the Lambda keeps going.
# The response lands in ingest-out.json, where `publishedFiles` must be 4 - a lower number means
# the site is serving a dataset that is part fresh and part stale.
#
# Run the nightly ingestion now instead of waiting for 03:20 UTC - about two minutes
invoke-ingest:
    aws lambda invoke --function-name oracle-chester-county-ingest --region us-east-2 --cli-read-timeout 0 --cli-connect-timeout 0 ingest-out.json

# A module-not-found for @duckdb/node-api on the first line means the layer did not resolve.
# Anything else is the pipeline talking.
#
# Follow the scheduled ingestion's logs
ingest-logs:
    aws logs tail /aws/lambda/oracle-chester-county-ingest --region us-east-2 --since 30m --follow

# Show the run history the deployed site is currently serving, newest first
deployed-run:
    curl -s https://d3dix6yacibswc.cloudfront.net/dataset/run-ledger.json

# Run the MCP server over stdio against the published dataset (no ingestion needed)
mcp:
    pnpm --filter @oracle/mcp run start

# Show what a publish to IPFS would upload, without uploading anything
publish:
    pnpm --filter @oracle/pipeline run publish:dataset

# Publish dataset artifacts to IPFS for real. Requires .secrets.env; cannot be undone.
publish-live:
    pnpm --filter @oracle/pipeline run publish:dataset:live
