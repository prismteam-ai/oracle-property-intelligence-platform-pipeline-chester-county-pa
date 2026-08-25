#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { ExplorerStack } from "../lib/explorer-stack.ts";

const app = new cdk.App();

new ExplorerStack(app, "OraclePiChesterExplorer", {
  env: { region: "us-east-2" },
  tags: { project_name: "oracle-pi-chester" },
  description:
    "Scale-to-zero static pipeline explorer (S3 + CloudFront). No idle Oracle query compute.",
});
