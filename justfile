set windows-shell := ["bash", "-euo", "pipefail", "-c"]
set shell := ["bash", "-euo", "pipefail", "-c"]

# Show available recipes
default:
    @just --list

# Install workspace dependencies
setup:
    pnpm install

# Format all sources
format:
    pnpm prettier --write .

# Lint all sources
lint:
    pnpm eslint .

# Type-check every workspace package
type-check:
    pnpm turbo typecheck

# Run the unit and integration suites
test:
    pnpm turbo test

# Build every workspace package
build:
    pnpm turbo build

# Deploy the CDK stack to AWS (us-east-2)
deploy: build
    pnpm --filter @oracle/api exec cdk deploy --require-approval never

# Synthesize the CloudFormation template without deploying
synth:
    pnpm --filter @oracle/api exec cdk synth

# One-time CDK bootstrap for the target account/region
bootstrap:
    pnpm --filter @oracle/api exec cdk bootstrap

# Run the full ingestion pipeline for Chester County
ingest *ARGS:
    pnpm --filter @oracle/pipeline run start {{ARGS}}

# Copy the latest pipeline artifacts into the web app so they ship with the site bundle
stage-data:
    mkdir -p apps/web/public/dataset
    cp packages/pipeline/data/query-tables/chester/query-table.parquet apps/web/public/dataset/
    cp packages/pipeline/data/query-tables/chester/permit-table.parquet apps/web/public/dataset/
    cp packages/pipeline/data/run-ledger.json apps/web/public/dataset/
    @ls -lh apps/web/public/dataset/
