import * as cdk from "aws-cdk-lib/core";
import { Construct } from "constructs";
// import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as s3 from "aws-cdk-lib/aws-s3";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as logs from "aws-cdk-lib/aws-logs";

export class InfraStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // The code that defines your stack goes here

    // example resource
    // const queue = new sqs.Queue(this, 'InfraQueue', {
    //   visibilityTimeout: cdk.Duration.seconds(300)
    // });

    const staticArtifactbucket = new s3.Bucket(this, "StaticSiteArtifacts", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    });

    const staticBuilderRepository = new ecr.Repository(
      this,
      "StaticBuilderRepository",
    );
    new cdk.CfnOutput(this, "StaticBuilderRepoUri", {
      value: staticBuilderRepository.repositoryUri,
    });

    const staticBuilderVpc = new ec2.Vpc(this, "staticBuilderVpc", {
      maxAzs: 1,
      natGateways: 0,
      subnetConfiguration: [
        { name: "StaticBuilderPublic", subnetType: ec2.SubnetType.PUBLIC },
      ],
    });

    const staticBuilderSecurityGroup = new ec2.SecurityGroup(
      this,
      "StaticBuilderSecurityGroup",
      {
        vpc: staticBuilderVpc,
        allowAllOutbound: true,
      },
    );

    const staticBuilderCluster = new ecs.Cluster(this, "StaticBuilderCluster", {
      vpc: staticBuilderVpc,
    });

    const staticBuilderTask = new ecs.FargateTaskDefinition(this, "StaticBuilderTask", {
      cpu: 1024,
      memoryLimitMiB: 2048,
      runtimePlatform: {
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
        cpuArchitecture: ecs.CpuArchitecture.X86_64,
      },
    });

    const builderLogs = new logs.LogGroup(this, "StaticBuilderLogs", {
      retention: logs.RetentionDays.ONE_WEEK,
    });

    staticBuilderTask.addContainer("Main", {
      image: ecs.ContainerImage.fromEcrRepository(
        staticBuilderRepository,
        "latest",
      ),
      environment: {
        STATIC_ARTIFACT_BUCKET: staticArtifactbucket.bucketName,
      },
      logging: ecs.LogDrivers.awsLogs({
        logGroup: builderLogs,
        streamPrefix: "static-builder",
      }),
    });

    // Give the task the permission to put the data in this bucket.
    staticArtifactbucket.grantPut(staticBuilderTask.taskRole, "outputs/*");
  }
}
