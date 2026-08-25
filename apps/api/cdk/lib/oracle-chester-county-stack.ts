import * as path from 'node:path';

import * as cdk from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import type { Construct } from 'constructs';

import {
  AGENT_DAILY_CALL_LIMIT,
  ANTHROPIC_KEY_PARAMETER,
  METRICS_NAMESPACE,
  PROJECT_NAME,
  SERVICE_NAME,
} from './constants';

/** Built SPA bundle, produced by `pnpm --filter @oracle/web build`. */
const WEB_DIST = path.join(__dirname, '..', '..', '..', 'web', 'dist');

/**
 * The single stack for the Chester County Oracle pipeline.
 *
 * Deliberately serverless and storage-only: the published county dataset lives on IPFS and is
 * queried by DuckDB-WASM inside the visitor's browser, so there is no database, no VPC, and no
 * always-on compute. Standing infrastructure cost is therefore genuinely zero rather than merely
 * low, which is a property of the design and not a claim in a document.
 *
 * Note the two buckets are not interchangeable. `siteBucket` is served publicly through
 * CloudFront; `artifactBucket` is internal orchestration storage only. Per the Oracle data
 * contract, public consumers are pointed at IPFS/IPNS and never at an S3 URL.
 */
export class OracleChesterCountyStack extends cdk.Stack {
  public readonly distribution: cloudfront.Distribution;
  public readonly artifactBucket: s3.Bucket;

  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);

    // `StackProps.tags` only sets CloudFormation stack-level tags, which never reach the
    // individual resources. The guidelines require every resource to carry project_name for cost
    // allocation, so apply it as an aspect across the whole construct tree.
    cdk.Tags.of(this).add('project_name', PROJECT_NAME);

    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // This is a rebuildable static bundle; keeping it would only orphan storage.
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    this.artifactBucket = new s3.Bucket(this, 'ArtifactBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      lifecycleRules: [
        {
          id: 'expire-old-run-artifacts',
          noncurrentVersionExpiration: cdk.Duration.days(30),
        },
      ],
    });

    this.distribution = new cloudfront.Distribution(this, 'SiteDistribution', {
      comment: 'Oracle Chester County property intelligence',
      defaultRootObject: 'index.html',
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        compress: true,
      },
      // Client-side routing: unknown paths must return the SPA shell, not an S3 error document.
      errorResponses: [
        {
          httpStatus: 403,
          responseHttpStatus: 200,
          responsePagePath: '/index.html',
          ttl: cdk.Duration.seconds(0),
        },
        {
          httpStatus: 404,
          responseHttpStatus: 200,
          responsePagePath: '/index.html',
          ttl: cdk.Duration.seconds(0),
        },
      ],
    });

    // The bundle carries the DuckDB WASM runtime and the published Parquet tables, so the
    // deployment Lambda unzips well over a hundred megabytes. The 128 MB / 512 MB defaults fail
    // on that with an opaque out-of-space error partway through the upload.
    const deploymentCapacity = {
      memoryLimit: 1024,
      ephemeralStorageSize: cdk.Size.gibibytes(2),
      // Pruning is disabled because two deployments share one bucket: whichever ran second would
      // delete the other's objects. Vite content-hashes every filename, so superseded assets are
      // inert rather than stale, and the bucket is torn down with the stack.
      prune: false,
    };

    new s3deploy.BucketDeployment(this, 'SiteDeployment', {
      sources: [s3deploy.Source.asset(WEB_DIST)],
      destinationBucket: siteBucket,
      distribution: this.distribution,
      distributionPaths: ['/*'],
      exclude: ['*.wasm'],
      ...deploymentCapacity,
    });

    /**
     * The WASM binaries are uploaded separately because they are gzipped at build time.
     *
     * CloudFront's automatic compression stops at 10 MB and the DuckDB runtime is roughly 36 MB,
     * so left alone it ships uncompressed — a 36 MB download before the first query can run.
     * `compress-wasm.ts` gzips them during the build; this deployment is what tells S3 to serve
     * them with the matching `Content-Encoding`, without which a browser receives gzip bytes
     * labelled as WebAssembly and fails to instantiate the module.
     */
    new s3deploy.BucketDeployment(this, 'WasmDeployment', {
      sources: [s3deploy.Source.asset(WEB_DIST)],
      destinationBucket: siteBucket,
      distribution: this.distribution,
      distributionPaths: ['/assets/*.wasm'],
      exclude: ['*'],
      include: ['*.wasm'],
      contentType: 'application/wasm',
      contentEncoding: 'gzip',
      ...deploymentCapacity,
    });

    const agentApi = this.addAgentApi();

    new cdk.CfnOutput(this, 'SiteUrl', {
      value: `https://${this.distribution.distributionDomainName}`,
      description: 'Public runtime URL - no credentials required',
    });

    new cdk.CfnOutput(this, 'AgentApiUrl', {
      value: agentApi,
      description: 'Natural-language query agent endpoint',
    });

    new cdk.CfnOutput(this, 'ArtifactBucketName', {
      value: this.artifactBucket.bucketName,
      description: 'Internal pipeline artifact storage (not a public data surface)',
    });
  }

  /**
   * The natural-language query agent.
   *
   * The Lambda holds the model credentials and nothing else — it never reads the dataset. It turns
   * a question into SQL, the caller runs that SQL in their own browser, and a second call explains
   * the rows. So the endpoint is cheap, stateless, and carries no data-access privileges at all.
   */
  private addAgentApi(): string {
    /**
     * Daily call counter.
     *
     * The endpoint is intentionally unauthenticated so the product can be used without
     * credentials, which also means anyone can spend the account's model budget. Pay-per-request
     * billing keeps an idle table free, and the TTL attribute expires old counters without a
     * cleanup job.
     */
    const spendTable = new dynamodb.Table(this, 'AgentSpendTable', {
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'expiresAt',
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const agentFunction = new nodejs.NodejsFunction(this, 'AgentFunction', {
      entry: path.join(__dirname, '..', '..', 'src', 'agent', 'handler.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 512,
      timeout: cdk.Duration.seconds(60),
      tracing: lambda.Tracing.ACTIVE,
      logRetention: logs.RetentionDays.THREE_MONTHS,
      environment: {
        // The key itself is never here. Only the name of the SecureString that holds it: an
        // environment variable is rendered into the CloudFormation template and staged in S3, so
        // a secret placed here would sit in plaintext in several places that outlive a rotation.
        ANTHROPIC_API_KEY_PARAMETER: ANTHROPIC_KEY_PARAMETER,
        SPEND_TABLE_NAME: spendTable.tableName,
        AGENT_DAILY_CALL_LIMIT: String(AGENT_DAILY_CALL_LIMIT),
        POWERTOOLS_SERVICE_NAME: SERVICE_NAME,
        POWERTOOLS_METRICS_NAMESPACE: METRICS_NAMESPACE,
        POWERTOOLS_LOG_LEVEL: 'INFO',
        NODE_OPTIONS: '--enable-source-maps',
      },
      bundling: { minify: true, sourceMap: true },
    });

    spendTable.grantReadWriteData(agentFunction);

    // Scoped to the one parameter, not to ssm:* — this role should be able to read the model key
    // and nothing else in the account.
    agentFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          cdk.Arn.format(
            {
              service: 'ssm',
              resource: 'parameter',
              resourceName: ANTHROPIC_KEY_PARAMETER.slice(1),
            },
            this,
          ),
        ],
      }),
    );

    const api = new apigwv2.HttpApi(this, 'AgentApi', {
      description: 'Chester County natural-language query agent',
      corsPreflight: {
        // The site is served from a CloudFront domain that changes per deployment, and CORS is not
        // a security control in any case — a non-browser client ignores it entirely. Spend is
        // bounded by the daily counter above, which is the real protection.
        allowOrigins: ['*'],
        allowMethods: [apigwv2.CorsHttpMethod.POST, apigwv2.CorsHttpMethod.OPTIONS],
        allowHeaders: ['content-type'],
      },
    });

    api.addRoutes({
      path: '/agent',
      methods: [apigwv2.HttpMethod.POST],
      integration: new integrations.HttpLambdaIntegration('AgentIntegration', agentFunction),
    });

    // Throttling bounds a burst; the daily counter bounds the total.
    const stage = api.defaultStage?.node.defaultChild as apigwv2.CfnStage | undefined;
    if (stage !== undefined) {
      stage.defaultRouteSettings = { throttlingRateLimit: 5, throttlingBurstLimit: 10 };
    }

    this.watchAgentHealth();

    return `${api.apiEndpoint}/agent`;
  }

  /**
   * Watch the two things that would otherwise fail quietly.
   *
   * The handler already emits these metrics; until now nothing looked at them, which meant the
   * answer to "how would you know if the agent were failing, or being drained?" was "a user tells
   * you". A metric with no alarm is instrumentation, not monitoring.
   *
   * The alarms deliberately carry no action. There is no PagerDuty account or on-call rotation for
   * this deployment, and inventing a notification target would be worse than an explicit hook —
   * `addAlarmAction` is where one attaches. The alarm state is visible either way.
   */
  private watchAgentHealth(): void {
    const agentMetric = (metricName: string) =>
      new cloudwatch.Metric({
        namespace: METRICS_NAMESPACE,
        metricName,
        dimensionsMap: { service: SERVICE_NAME },
        statistic: cloudwatch.Stats.SUM,
        period: cdk.Duration.minutes(5),
      });

    new cloudwatch.Alarm(this, 'AgentFailureAlarm', {
      alarmDescription:
        'The agent Lambda is failing. Model errors, an expired credential and a malformed ' +
        'response all land here.',
      metric: agentMetric('AgentFailures'),
      threshold: 5,
      evaluationPeriods: 1,
      // No data means no traffic, which is the normal state for a demo runtime, not a fault.
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    new cloudwatch.Alarm(this, 'AgentUnguardedAlarm', {
      alarmDescription:
        'The agent refused a request because its spend limiter is not configured. One occurrence ' +
        'is a misconfiguration on a public endpoint in front of a metered model.',
      metric: agentMetric('AgentUnguarded'),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
  }
}
