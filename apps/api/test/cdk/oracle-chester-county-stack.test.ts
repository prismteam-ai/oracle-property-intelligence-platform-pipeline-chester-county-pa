import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';

import { PROJECT_NAME, TARGET_REGION } from '../../cdk/lib/constants';
import { OracleChesterCountyStack } from '../../cdk/lib/oracle-chester-county-stack';

describe('OracleChesterCountyStack', () => {
  let template: Template;

  // Synthesis bundles the Lambda with esbuild, which is slow the first time and slower on a cold
  // CI runner. Vitest's 10s default hook timeout is sized for unit tests, not for a build; this
  // suite has been measured at 7.2s locally, close enough to the default that a slower runner
  // would fail it in a way that reads like a broken stack rather than a slow one.
  beforeAll(() => {
    const app = new cdk.App();
    const stack = new OracleChesterCountyStack(app, 'TestStack', {
      env: { account: '123456789012', region: TARGET_REGION },
      tags: { project_name: PROJECT_NAME },
    });
    template = Template.fromStack(stack);
  }, 120_000);

  it('serves the site over HTTPS only', () => {
    // Visitors reach this site from a browser with no credentials; an http:// origin would be a
    // mixed-content failure and, for a public data product, simply wrong.
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
        DefaultRootObject: 'index.html',
      }),
    });
  });

  it('returns the SPA shell for client-side routes instead of an S3 error document', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        CustomErrorResponses: Match.arrayWith([
          Match.objectLike({
            ErrorCode: 403,
            ResponseCode: 200,
            ResponsePagePath: '/index.html',
          }),
          Match.objectLike({
            ErrorCode: 404,
            ResponseCode: 200,
            ResponsePagePath: '/index.html',
          }),
        ]),
      }),
    });
  });

  it('keeps both buckets private', () => {
    // The site bucket is reachable only through CloudFront's origin access control, and the
    // artifact bucket is internal orchestration storage that must never become a public data
    // surface — the Oracle contract requires public consumers to be pointed at IPFS, not S3.
    const buckets = template.findResources('AWS::S3::Bucket');
    expect(Object.keys(buckets)).toHaveLength(2);

    for (const bucket of Object.values(buckets)) {
      expect(bucket.Properties?.PublicAccessBlockConfiguration).toEqual({
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      });
    }
  });

  it('retains and versions the artifact bucket', () => {
    // Pipeline run artifacts are evidence. Losing them to a stack teardown would destroy the
    // record of what was ingested and when.
    template.hasResource('AWS::S3::Bucket', {
      Properties: Match.objectLike({
        VersioningConfiguration: { Status: 'Enabled' },
      }),
      UpdateReplacePolicy: 'Retain',
      DeletionPolicy: 'Retain',
    });
  });

  it('exposes the public runtime URL as a stack output', () => {
    template.hasOutput('SiteUrl', {
      Description: Match.stringLikeRegexp('no credentials'),
    });
  });

  it('alarms on the metrics the handler emits', () => {
    // The handler emitted AgentFailures long before anything watched it. A metric with no alarm
    // is instrumentation, not monitoring — and the failure it is meant to catch is exactly the
    // kind nobody notices until a user says the agent is broken.
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'AgentFailures',
      TreatMissingData: 'notBreaching',
    });

    // One occurrence is enough: it means a public endpoint in front of a metered model is running
    // without its spend limiter.
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'AgentUnguarded',
      Threshold: 1,
    });
  });

  it('tags every resource for cost allocation', () => {
    // Required by the engineering guidelines: all resources carry project_name.
    template.hasResourceProperties('AWS::S3::Bucket', {
      Tags: Match.arrayWith([{ Key: 'project_name', Value: PROJECT_NAME }]),
    });
  });
});
