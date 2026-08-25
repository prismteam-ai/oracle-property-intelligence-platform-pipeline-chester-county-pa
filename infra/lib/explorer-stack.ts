import * as cdk from "aws-cdk-lib";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import { Construct } from "constructs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const explorerDist = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../packages/explorer/dist",
);

export class ExplorerStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, {
      ...props,
      env: { region: "us-east-2", ...props?.env },
      tags: { project_name: "oracle-pi-chester", ...props?.tags },
    });

    const bucket = new s3.Bucket(this, "ExplorerBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const distribution = new cloudfront.Distribution(this, "ExplorerCdn", {
      defaultRootObject: "index.html",
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      errorResponses: [
        {
          httpStatus: 403,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
        },
        {
          httpStatus: 404,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
        },
      ],
    });

    new s3deploy.BucketDeployment(this, "ExplorerDeploy", {
      destinationBucket: bucket,
      distribution,
      distributionPaths: ["/*"],
      sources: [s3deploy.Source.asset(explorerDist)],
      memoryLimit: 512,
    });

    new cdk.CfnOutput(this, "ExplorerUrl", {
      value: `https://${distribution.distributionDomainName}`,
      description: "Public hosted pipeline explorer (Slowking runtime gate)",
    });
  }
}
