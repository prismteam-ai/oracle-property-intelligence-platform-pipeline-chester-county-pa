#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';

import { OracleChesterCountyStack } from '../lib/oracle-chester-county-stack';
import { PROJECT_NAME, TARGET_REGION } from '../lib/constants';

const app = new cdk.App();

new OracleChesterCountyStack(app, 'OracleChesterCounty-Arturas', {
  description:
    'Oracle property intelligence pipeline for Chester County, PA - static site, query artifacts, and API surface',
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    // Region is fixed by the engineering guidelines, not inherited from the caller's profile.
    region: TARGET_REGION,
  },
  tags: {
    project_name: PROJECT_NAME,
  },
});
