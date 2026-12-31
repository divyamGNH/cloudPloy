import * as cdk from "aws-cdk-lib/core";
import { Construct } from "constructs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as logs from "aws-cdk-lib/aws-logs";

export class InfraStack extends cdk.Stack {
  // Expose this network so the web stack can share it.
  readonly vpc: ec2.IVpc;
  readonly builderLogs: logs.ILogGroup;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // Store the built site files in a private bucket that the reverse proxy reads from.
    const staticArtifactbucket = new s3.Bucket(this, "StaticSiteArtifacts", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    });

    // Store the builder image that ECS pulls when it starts a static build.
    const staticBuilderRepository = new ecr.Repository(
      this,
      "StaticBuilderRepository",
    );
    new cdk.CfnOutput(this, "StaticBuilderRepoUri", {
      value: staticBuilderRepository.repositoryUri,
    });

    // Put the builders in one public subnet so they can reach GitHub and AWS services.
    const staticBuilderVpc = new ec2.Vpc(this, "staticBuilderVpc", {
      maxAzs: 1,
      natGateways: 0,
      subnetConfiguration: [
        { name: "StaticBuilderPublic", subnetType: ec2.SubnetType.PUBLIC },
      ],
    });

    this.vpc = staticBuilderVpc;

    // The builder makes outbound requests and receives no visitor traffic.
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

    // Define the worker that the API starts for each static build.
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
    this.builderLogs = builderLogs;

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

    // Let the worker upload built files under outputs/ in the bucket.
    staticArtifactbucket.grantPut(staticBuilderTask.taskRole, "outputs/*");

    // Print the IDs the API needs to start the worker and locate its output.
    new cdk.CfnOutput(this, "StaticClusterArn", {
      value: staticBuilderCluster.clusterArn,
    });

    new cdk.CfnOutput(this, "StaticTaskDefinitionArn", {
      value: staticBuilderTask.taskDefinitionArn,
    });

    new cdk.CfnOutput(this, "StaticSubnetId", {
      value: staticBuilderVpc.publicSubnets[0].subnetId,
    });

    new cdk.CfnOutput(this, "StaticSecurityGroupId", {
      value: staticBuilderSecurityGroup.securityGroupId,
    });

    new cdk.CfnOutput(this, "StaticArtifactBucket", {
      value: staticArtifactbucket.bucketName,
    });
    new cdk.CfnOutput(this, "StaticBuildLogGroup", { value: builderLogs.logGroupName });
  }
}
