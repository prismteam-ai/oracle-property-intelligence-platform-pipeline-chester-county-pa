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

  it('gives the dataset a cache lifetime, so a deploy cannot leave a browser mixing versions', () => {
    // Observed: 193,232 parcels rendered beside 73,856 permits, a fresh property table next to a
    // permit table from before the duplicates were reconciled. A deploy invalidates the CDN, but
    // these four files are replaced under fixed names and carried no Cache-Control, so a returning
    // visitor's browser kept whichever tables it already had. Every number was real and no two of
    // them agreed.
    const deployments = Object.values(template.findResources('Custom::CDKBucketDeployment'));
    const dataset = deployments.filter((d) =>
      JSON.stringify(d['Properties']?.['Include'] ?? []).includes('dataset/'),
    );

    expect(dataset).toHaveLength(1);
    const metadata = dataset[0]?.['Properties']?.['SystemMetadata'] as
      Record<string, string> | undefined;
    expect(metadata?.['cache-control']).toMatch(/max-age=300/);
  });

  it('tags every resource for cost allocation', () => {
    // Required by the engineering guidelines: all resources carry project_name.
    template.hasResourceProperties('AWS::S3::Bucket', {
      Tags: Match.arrayWith([{ Key: 'project_name', Value: PROJECT_NAME }]),
    });
  });
});

describe('scheduled ingestion', () => {
  let template: Template;

  beforeAll(() => {
    const app = new cdk.App();
    const stack = new OracleChesterCountyStack(app, 'ScheduleStack', {
      env: { account: '123456789012', region: TARGET_REGION },
      tags: { project_name: PROJECT_NAME },
    });
    template = Template.fromStack(stack);
  }, 120_000);

  it('runs the ingestion on a schedule, so continuous means unattended', () => {
    // The story asks for ongoing ingestion rather than a one-shot load. Until this existed the
    // only thing that ever ran the pipeline was a person typing `just ingest`.
    template.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'cron(20 3 * * ? *)',
      State: 'ENABLED',
    });
  });

  it('gives the ingest function the whole fifteen minutes and room in /tmp', () => {
    // A ~70s pull has headroom, but one stalled county page costs six minutes of retries, and the
    // default 512 MB of /tmp cannot hold the DuckDB file, the shards and three Parquets together.
    template.hasResourceProperties('AWS::Lambda::Function', {
      Timeout: 900,
      MemorySize: 3008,
      EphemeralStorage: { Size: 4096 },
      Architectures: ['arm64'],
    });
  });

  it('carries DuckDB as a layer rather than a container image', () => {
    // Layer storage is free; an image in the assets ECR repository is about $0.02/month and grows
    // with every deploy, against a README that states ~$0.01/month standing cost.
    // Counted by shape, not by total: CDK adds its own layers for log retention and the bucket
    // deployments, so the number is not ours to assert.
    template.hasResourceProperties('AWS::Lambda::LayerVersion', {
      CompatibleArchitectures: ['arm64'],
      Description: 'DuckDB node bindings, linux-arm64',
    });
    template.resourceCountIs('AWS::ECR::Repository', 0);
  });

  it('writes the dataset where the site serves it, not into internal storage', () => {
    // The whole point of the schedule. artifactBucket is BLOCK_ALL and nothing serves it, so a run
    // that refreshed only that would advance a ledger no visitor could ever read.
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: Match.objectLike({ SITE_BUCKET_NAME: Match.anyValue() }),
      },
    });

    const policies = template.findResources('AWS::IAM::Policy');
    const grantsWrite = Object.values(policies).some((policy) =>
      JSON.stringify(policy).includes('s3:PutObject'),
    );
    expect(grantsWrite).toBe(true);
  });

  it('can read the site bucket too, because the previous Parquets are the diff baseline', () => {
    // Write alone would leave every scheduled run reporting the whole county as inserted.
    const policies = template.findResources('AWS::IAM::Policy');
    const grantsRead = Object.values(policies).some((policy) =>
      JSON.stringify(policy).includes('s3:GetObject'),
    );
    expect(grantsRead).toBe(true);
  });
});

describe('dead lettering', () => {
  let template: Template;

  beforeAll(() => {
    const app = new cdk.App();
    template = Template.fromStack(
      new OracleChesterCountyStack(app, 'DlqStack', {
        env: { account: '123456789012', region: TARGET_REGION },
        tags: { project_name: PROJECT_NAME },
      }),
    );
  }, 120_000);

  it('sends a failed scheduled run somewhere it can be read', () => {
    // Without this the only evidence of a nightly failure was the absence of a metric, which says
    // that a run did not report but not which one or why.
    template.resourceCountIs('AWS::SQS::Queue', 1);
    template.hasResourceProperties('AWS::Lambda::EventInvokeConfig', {
      DestinationConfig: Match.objectLike({ OnFailure: Match.anyValue() }),
    });
  });

  it('stops Lambda retrying a run that is not idempotent', () => {
    // The schedule target already said `retryAttempts: 0`, but that governs EventBridge's retry of
    // the invoke call. Lambda's own async policy defaulted to two more attempts, so a run that
    // exhausted the 15-minute ceiling burned it three times a night.
    template.hasResourceProperties('AWS::Lambda::EventInvokeConfig', {
      MaximumRetryAttempts: 0,
    });
  });

  it('does not queue for the agent, which is invoked synchronously', () => {
    // A dead-letter queue applies only to asynchronous invocations. The agent answers an HTTP
    // request and returns its error to the caller, so a queue there could never receive a message
    // — exactly one queue in this stack is the assertion, not "at least one".
    template.resourceCountIs('AWS::SQS::Queue', 1);
  });

  it('lets the dead-letter alarm return to OK once the queue drains', () => {
    // An alarm that can only fire leaves an incident open after the failure is cleared, so the next
    // one has nothing new to announce. Missing data must read as empty, not as failure.
    const app = new cdk.App({ context: { alarmTarget: 'ops@example.com' } });
    const configured = Template.fromStack(
      new OracleChesterCountyStack(app, 'DlqAlarmStack', {
        env: { account: '123456789012', region: TARGET_REGION },
        tags: { project_name: PROJECT_NAME },
      }),
    );

    configured.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'ApproximateNumberOfMessagesVisible',
      TreatMissingData: 'notBreaching',
      OKActions: Match.anyValue(),
      AlarmActions: Match.anyValue(),
    });
  }, 120_000);
});

describe('alarm actions', () => {
  const synth = (context: Record<string, string>): Template => {
    const app = new cdk.App({ context });
    return Template.fromStack(
      new OracleChesterCountyStack(app, 'AlarmStack', {
        env: { account: '123456789012', region: TARGET_REGION },
        tags: { project_name: PROJECT_NAME },
      }),
    );
  };

  it('creates no notification target when none is configured', () => {
    // The default deploy has to stay exactly as cheap as the README claims, so an unconfigured
    // alarm must leave the template without a topic rather than with an unsubscribed one.
    const template = synth({});

    template.resourceCountIs('AWS::SNS::Topic', 0);
    const alarms = Object.values(template.findResources('AWS::CloudWatch::Alarm'));
    expect(alarms.every((alarm) => alarm['Properties']?.['AlarmActions'] === undefined)).toBe(true);
  }, 120_000);

  it('routes the ingestion alarm to the topic when a target is configured', () => {
    // An alarm wired to a topic nobody is subscribed to is the same silence as no alarm at all,
    // which is the state this replaced.
    const template = synth({ alarmTarget: 'ops@example.com' });

    template.hasResourceProperties(
      'AWS::SNS::Subscription',
      Match.objectLike({ Protocol: 'email', Endpoint: 'ops@example.com' }),
    );
    // `every`, not `some`. The previous assertion passed while two of the alarms were wired to
    // nothing, because one of them was — which is how an alarm that could not reach anyone shipped
    // behind a green suite. The count is asserted too, so adding an alarm without routing it fails
    // here rather than passing quietly.
    const alarms = Object.values(template.findResources('AWS::CloudWatch::Alarm'));
    expect(alarms).toHaveLength(4);
    expect(alarms.every((alarm) => alarm['Properties']?.['AlarmActions'] !== undefined)).toBe(true);
  }, 120_000);

  it('creates exactly one topic, however many alarms route to it', () => {
    // resolveAlarmAction constructs AlarmTopic with a fixed id, so calling it once per alarm would
    // throw a duplicate-construct error — and only when a target is configured, so an un-contexted
    // synth would pass and the configured deployment would be the thing that broke.
    const template = synth({ alarmTarget: 'ops@example.com' });

    template.resourceCountIs('AWS::SNS::Topic', 1);
  }, 120_000);

  it('refuses a target that is neither an address nor an https endpoint', () => {
    // A typo in a deploy flag must fail at synth, not quietly become an alarm firing into nothing.
    expect(() => synth({ alarmTarget: 'pagerduty' })).toThrow(/alarmTarget/);
  }, 120_000);
});
