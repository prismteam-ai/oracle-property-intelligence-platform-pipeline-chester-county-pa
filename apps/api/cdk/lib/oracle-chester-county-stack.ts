import { existsSync } from 'node:fs';
import * as path from 'node:path';

import * as cdk from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as actions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as destinations from 'aws-cdk-lib/aws-lambda-destinations';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subscriptions from 'aws-cdk-lib/aws-sns-subscriptions';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import type { Construct } from 'constructs';

import {
  AGENT_DAILY_CALL_LIMIT,
  ANTHROPIC_KEY_PARAMETER,
  INGEST_FUNCTION_NAME,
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
 * CloudFront and holds the site and the dataset copy it serves; `artifactBucket` is internal
 * orchestration storage and is served by nothing. Per the Oracle data contract, public consumers
 * are pointed at IPFS/IPNS and never at an S3 URL — the dataset under `/dataset/` is the site
 * feeding its own query layer through its own CDN, which is how every other byte here is served,
 * not an S3 address handed to a consumer.
 */
export class OracleChesterCountyStack extends cdk.Stack {
  public readonly distribution: cloudfront.Distribution;
  public readonly artifactBucket: s3.Bucket;

  /**
   * Where every alarm sends its state, or nothing when no target is configured.
   *
   * Resolved once and held, not called per alarm. `resolveAlarmAction` constructs `AlarmTopic`
   * with a fixed id, so a second call throws a duplicate-construct error — and only when a target
   * *is* configured, so an un-contexted `cdk synth` would pass and the configured deployment
   * would be the thing that broke.
   */
  private readonly alarmAction: cloudwatch.IAlarmAction | null;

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
      exclude: ['*.wasm', 'dataset/*'],
      ...deploymentCapacity,
    });

    /**
     * The dataset is uploaded separately so it can carry a cache lifetime.
     *
     * Everything else in the bundle is content-hashed by Vite, so a changed file is a changed URL
     * and can be cached forever. These four are replaced in place under a fixed name, and they had
     * no `Cache-Control` at all — which left CloudFront's `CACHING_OPTIMIZED` default of one day in
     * charge and, worse, gave the browser nothing to go on either.
     *
     * The failure that caused is specific and was observed: a deploy invalidates the CDN, so the
     * edge refetches, but a returning visitor's browser keeps whichever tables it already had. One
     * viewer saw 193,232 parcels beside 73,856 permits — a fresh property table next to a permit
     * table from before the duplicates were reconciled. Every number on the page was real and no
     * two of them agreed.
     *
     * Five minutes, matching what the scheduled ingestion writes in `artifacts.ts`. One value for
     * the whole directory rather than per-file, because a BucketDeployment applies a single policy.
     */
    new s3deploy.BucketDeployment(this, 'DatasetDeployment', {
      sources: [s3deploy.Source.asset(WEB_DIST)],
      destinationBucket: siteBucket,
      distribution: this.distribution,
      distributionPaths: ['/dataset/*'],
      exclude: ['*'],
      include: ['dataset/*'],
      cacheControl: [
        s3deploy.CacheControl.setPublic(),
        s3deploy.CacheControl.maxAge(cdk.Duration.minutes(5)),
        s3deploy.CacheControl.mustRevalidate(),
      ],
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

    // Before addAgentApi, which creates the two agent alarms on its way through watchAgentHealth.
    this.alarmAction = this.resolveAlarmAction();

    const agentApi = this.addAgentApi();
    this.addScheduledIngestion(siteBucket);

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
   * Where an alarm goes when it fires.
   *
   * There is still no PagerDuty account and no on-call rotation for this deployment, and inventing
   * a routing key would be worse than the honest absence the alarms carried before. What was wrong
   * was that the absence was permanent: `addAlarmAction` was named in a comment as the place one
   * would attach, which is a note to a future reader rather than something anyone can switch on.
   *
   * So the target is configuration. Pass `-c alarmTarget=ops@example.com` — or an https endpoint,
   * which is the shape a PagerDuty integration takes the day there is one — and the stack creates a
   * topic, subscribes it, and routes every alarm to it. Pass nothing and it creates no topic, no
   * subscription and no action, so the default template is unchanged and the zero-cost default is
   * not quietly traded for a feature nobody asked for.
   *
   * A malformed value throws at synth rather than being ignored. An alarm silently wired to
   * nothing is the state this replaced.
   */
  private resolveAlarmAction(): cloudwatch.IAlarmAction | null {
    const target = this.node.tryGetContext('alarmTarget') as unknown;
    if (typeof target !== 'string' || target === '') return null;

    const topic = new sns.Topic(this, 'AlarmTopic', {
      displayName: 'Oracle Chester County alarms',
    });

    if (target.includes('@')) {
      topic.addSubscription(new subscriptions.EmailSubscription(target));
    } else if (target.startsWith('https://')) {
      topic.addSubscription(
        new subscriptions.UrlSubscription(target, { protocol: sns.SubscriptionProtocol.HTTPS }),
      );
    } else {
      throw new Error(
        `alarmTarget must be an email address or an https:// endpoint, received "${target}"`,
      );
    }

    return new actions.SnsAction(topic);
  }

  /**
   * Scheduled ingestion.
   *
   * The story asks for ingestion that is continuous rather than a one-shot load. Until this
   * existed, the only thing that ever ran the pipeline was a person typing `just ingest`.
   *
   * **It writes the dataset into the site bucket**, under the same `dataset/` prefix the SPA
   * already reads and CloudFront already serves. Writing to `artifactBucket` instead was the first
   * shape of this and it was wrong: that bucket is `BLOCK_ALL` and nothing serves it, so a nightly
   * run would advance a ledger no visitor could see and demonstrate continuous ingestion to an
   * audience of one log group. Refreshing where the site already looks means the schedule shows up
   * in the Overview tab with no deploy, no site build and no second set of credentials.
   *
   * The Oracle contract's rule — public consumers are pointed at IPFS and never at an S3 URL —
   * survives that. Consumers still resolve the published tables by IPNS; what moves here is the
   * copy the site serves through its own CDN, which is how every other byte of the site is served.
   * `artifactBucket` keeps its role and stays internal: the immutable per-run records go there.
   *
   * It does not publish to IPFS. Content-addressed data cannot be withdrawn once it propagates, and
   * `publish-cli.ts` states the rule this holds to — the pipeline prepares and validates, a human
   * commits the publish. A Lambda with Filebase credentials on a cron is that rule deleted.
   *
   * DuckDB's native binding arrives as a layer rather than a container image. That is a cost
   * decision with a number behind it: an image is ~180 MB in the CDK assets ECR repository at
   * $0.10/GB-month, which turns a stated ~$0.01/month into ~$0.02 immediately and ~$1.00 after a
   * year of deploys, while layer storage is not billed at all. See `scripts/build-duckdb-layer.ts`.
   */
  private addScheduledIngestion(siteBucket: s3.Bucket): void {
    const layerPath = path.join(__dirname, '..', '..', 'layers', 'duckdb');

    // The layer is assembled from node_modules and gitignored, so a fresh clone has none. CDK's
    // own error for this names the missing path and not the thing that creates it, which sent one
    // CI run looking for a deleted directory instead of an unrun build step.
    if (!existsSync(layerPath)) {
      throw new Error(
        `The DuckDB Lambda layer is missing at ${layerPath}. ` +
          `Run \`pnpm --filter @oracle/api build\` (or \`just build\`) to assemble it.`,
      );
    }

    const duckdbLayer = new lambda.LayerVersion(this, 'DuckDbLayer', {
      code: lambda.Code.fromAsset(layerPath),
      compatibleRuntimes: [lambda.Runtime.NODEJS_22_X],
      compatibleArchitectures: [lambda.Architecture.ARM_64],
      description: 'DuckDB node bindings, linux-arm64',
    });

    const ingestFunction = new nodejs.NodejsFunction(this, 'IngestFunction', {
      entry: path.join(__dirname, '..', '..', 'src', 'ingest', 'handler.ts'),
      handler: 'handler',
      functionName: INGEST_FUNCTION_NAME,
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      // The pull is latency-bound but the DuckDB work is not, and more memory is more vCPU.
      memorySize: 3008,
      timeout: cdk.Duration.minutes(15),
      // /tmp holds chester.duckdb, the NDJSON shards and three Parquets. The 512 MB default runs
      // out partway through and fails with an out-of-space error that names no cause.
      ephemeralStorageSize: cdk.Size.gibibytes(4),
      tracing: lambda.Tracing.ACTIVE,
      logRetention: logs.RetentionDays.THREE_MONTHS,
      layers: [duckdbLayer],
      bundling: {
        minify: true,
        sourceMap: true,
        // Supplied by the layer. esbuild cannot bundle a .node binary, and left to itself it
        // inlines a require it cannot resolve at runtime.
        externalModules: ['@duckdb/node-api'],
      },
      environment: {
        SITE_BUCKET_NAME: siteBucket.bucketName,
        ARTIFACT_BUCKET_NAME: this.artifactBucket.bucketName,
        POWERTOOLS_SERVICE_NAME: SERVICE_NAME,
        POWERTOOLS_METRICS_NAMESPACE: METRICS_NAMESPACE,
      },
    });

    // Read as well as write: the previous run's Parquets are what the row-level diff measures
    // against, and they live where the site serves them.
    siteBucket.grantReadWrite(ingestFunction);
    this.artifactBucket.grantWrite(ingestFunction);

    /**
     * Where a failed run goes, and why the retry count moves.
     *
     * The `retryAttempts: 0` on the schedule target below governs EventBridge's retry of the
     * *invoke call*, not Lambda's retry of the function. EventBridge invokes asynchronously and is
     * done the moment Lambda returns 202, so a throw inside the handler is invisible to it. Lambda's
     * own async policy applied at its default of two further attempts, which means the comment on
     * that target — "a retried run racing the first is a confusing failure rather than a recovery" —
     * described an intent the code did not implement. It does now.
     *
     * The cost of that gap was not theoretical. The nightly run currently exhausts the 15-minute
     * ceiling, so it was not failing once a night but three times: 7,931 GB-s nightly, 238,000 a
     * month against a 400,000 free tier. Sixty percent of the allowance spent re-running something
     * already known to be too slow.
     *
     * `onFailure` rather than the function-level `deadLetterQueue` prop. Both catch the same
     * failures, but the legacy DLQ delivers only the event payload, so a triager learns which run
     * died and nothing about why. A destination wraps it with `requestContext` and `responsePayload`
     * — the error and its stack — which is the difference between a queue you can act on and one
     * you have to correlate against a log group by hand.
     *
     * What this does not cover, stated because a queue implies more than it delivers: the handler
     * returns normally when the publication gate fails, so an incomplete run is not a failed
     * invocation and never arrives here. That path is the `IngestRunSucceeded` metric's job.
     */
    const ingestDlq = new sqs.Queue(this, 'IngestDeadLetterQueue', {
      retentionPeriod: cdk.Duration.days(14),
      enforceSSL: true,
    });

    ingestFunction.configureAsyncInvoke({
      onFailure: new destinations.SqsDestination(ingestDlq),
      retryAttempts: 0,
      maxEventAge: cdk.Duration.hours(1),
    });

    const dlqAlarm = new cloudwatch.Alarm(this, 'IngestDeadLetterAlarm', {
      alarmDescription:
        'A scheduled ingestion failed and was dead-lettered. The message carries the invocation ' +
        'context and the error that ended it.',
      metric: ingestDlq.metricApproximateNumberOfMessagesVisible({
        period: cdk.Duration.minutes(5),
        statistic: cloudwatch.Stats.MAXIMUM,
      }),
      threshold: 0,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      datapointsToAlarm: 1,
      // The third missing-data convention in this file, and none of them is a default. An empty
      // queue reports zero rather than nothing, so absent data here means CloudWatch had no sample,
      // not that a run failed. Contrast IngestFailureAlarm, where absent data IS the failure
      // because a scheduler that never fired reports nothing at all.
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    new events.Rule(this, 'IngestSchedule', {
      description: 'Daily Chester County ingestion',
      // 03:20 UTC — after the county's own overnight publishing window, and early enough that a
      // failure is visible before the working day.
      schedule: events.Schedule.cron({ minute: '20', hour: '3' }),
      targets: [
        // No retries: the run is not idempotent against the ledger it advances, and a retried run
        // racing the first is a confusing failure rather than a recovery.
        new targets.LambdaFunction(ingestFunction, { retryAttempts: 0 }),
      ],
    });

    const failureAlarm = new cloudwatch.Alarm(this, 'IngestFailureAlarm', {
      alarmDescription: 'The scheduled Chester County ingestion failed, or did not report at all.',
      metric: new cloudwatch.Metric({
        namespace: METRICS_NAMESPACE,
        metricName: 'IngestRunSucceeded',
        dimensionsMap: { service: SERVICE_NAME },
        statistic: cloudwatch.Stats.SUM,
        period: cdk.Duration.hours(25),
      }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      evaluationPeriods: 1,
      // Note the inversion from the agent alarms, and it is deliberate. There, missing data means
      // no traffic, which is the normal state of a demo runtime. Here it means the scheduled run
      // did not report at all — which is the failure being watched for, not the absence of one.
      treatMissingData: cloudwatch.TreatMissingData.BREACHING,
    });

    if (this.alarmAction !== null) {
      failureAlarm.addAlarmAction(this.alarmAction);
      failureAlarm.addOkAction(this.alarmAction);

      // Both transitions, deliberately. A DLQ alarm that cannot return to OK leaves an incident
      // open after the queue drains, so the next failure has nothing new to announce.
      dlqAlarm.addAlarmAction(this.alarmAction);
      dlqAlarm.addOkAction(this.alarmAction);
    }

    new cdk.CfnOutput(this, 'IngestFunctionName', {
      value: ingestFunction.functionName,
      description: 'Scheduled ingestion Lambda - refreshes the dataset in S3, never publishes',
    });
  }

  /**
   * Watch the two things that would otherwise fail quietly.
   *
   * The handler already emits these metrics; until now nothing looked at them, which meant the
   * answer to "how would you know if the agent were failing, or being drained?" was "a user tells
   * you". A metric with no alarm is instrumentation, not monitoring.
   *
   * Both route to the configured alarm target when one is supplied, and to nothing when it is not.
   * They were left unwired when the target became configurable, so two of the three alarms in this
   * stack pointed nowhere while the architecture notes claimed every alarm routed — an alarm that
   * cannot reach anyone is the state this whole mechanism was added to end.
   *
   * No OK action here. A nightly job recovering is worth saying; an agent alarm clearing after a
   * burst of model errors is noise.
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

    const agentFailure = new cloudwatch.Alarm(this, 'AgentFailureAlarm', {
      alarmDescription:
        'The agent Lambda is failing. Model errors, an expired credential and a malformed ' +
        'response all land here.',
      metric: agentMetric('AgentFailures'),
      threshold: 5,
      evaluationPeriods: 1,
      // No data means no traffic, which is the normal state for a demo runtime, not a fault.
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    const agentUnguarded = new cloudwatch.Alarm(this, 'AgentUnguardedAlarm', {
      alarmDescription:
        'The agent refused a request because its spend limiter is not configured. One occurrence ' +
        'is a misconfiguration on a public endpoint in front of a metered model.',
      metric: agentMetric('AgentUnguarded'),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    if (this.alarmAction !== null) {
      agentFailure.addAlarmAction(this.alarmAction);
      agentUnguarded.addAlarmAction(this.alarmAction);
    }
  }
}
