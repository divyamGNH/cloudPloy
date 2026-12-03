import * as cdk from "aws-cdk-lib/core";
import { Construct } from "constructs";
// import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as s3 from "aws-cdk-lib/aws-s3";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as logs from "aws-cdk-lib/aws-logs";
import * as iam from "aws-cdk-lib/aws-iam";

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

    const runtimeIngress = this.node.tryGetContext("webRuntimeIngressCidr") as string | undefined;
    if (runtimeIngress) {
      const runtimePort = Number(this.node.tryGetContext("webRuntimePort") ?? 8080);
      if (!Number.isInteger(runtimePort) || runtimePort < 1 || runtimePort > 65535) throw new Error("Invalid webRuntimePort");
      this.addWebInfrastructure(staticBuilderVpc, runtimeIngress, runtimePort);
    }
  }

  private addWebInfrastructure(vpc: ec2.Vpc, ingressCidr: string, runtimePort: number) {
    const subnet = vpc.publicSubnets[0];
    const cluster = new ecs.Cluster(this, "WebCluster", { vpc });
    const builderImages = new ecr.Repository(this, "WebBuilderImages");
    const appImages = new ecr.Repository(this, "WebApplicationImages");
    const builderSecurity = new ec2.SecurityGroup(this, "WebBuilderSecurity", { vpc });
    const buildkitSecurity = new ec2.SecurityGroup(this, "BuildkitSecurity", { vpc });
    buildkitSecurity.addIngressRule(builderSecurity, ec2.Port.tcp(1234), "BuildKit from the web builder only");
    const runtimeSecurity = new ec2.SecurityGroup(this, "WebRuntimeSecurity", { vpc });
    runtimeSecurity.addIngressRule(ec2.Peer.ipv4(ingressCidr), ec2.Port.tcp(runtimePort), "Web test traffic and health checks");

    const buildkit = new ec2.Instance(this, "BuildkitInstance", {
      vpc, vpcSubnets: { subnets: [subnet] }, associatePublicIpAddress: true,
      instanceType: new ec2.InstanceType("t3.small"),
      machineImage: ec2.MachineImage.latestAmazonLinux2023(),
      securityGroup: buildkitSecurity,
      requireImdsv2: true,
      blockDevices: [{ deviceName: "/dev/xvda", volume: ec2.BlockDeviceVolume.ebs(30, { encrypted: true }) }],
    });
    buildkit.addUserData(
      "set -e",
      "dnf install -y docker",
      "systemctl enable --now docker",
      "docker run -d --name cloudploy-buildkit --restart unless-stopped --privileged -p 1234:1234 moby/buildkit:v0.20.2 --addr tcp://0.0.0.0:1234",
    );
    const buildLogs = new logs.LogGroup(this, "WebBuilderLogs", { retention: logs.RetentionDays.ONE_WEEK });
    const runtimeLogs = new logs.LogGroup(this, "WebRuntimeLogs", { retention: logs.RetentionDays.ONE_WEEK });
    const task = new ecs.FargateTaskDefinition(this, "WebBuilderTask", { cpu: 1024, memoryLimitMiB: 2048 });
    task.addContainer("backend-builder", {
      image: ecs.ContainerImage.fromEcrRepository(builderImages, "latest"),
      logging: ecs.LogDrivers.awsLogs({ logGroup: buildLogs, streamPrefix: "web-builder" }),
    });
    appImages.grantPullPush(task.taskRole);

    const execution = new iam.Role(this, "WebRuntimeExecutionRole", { assumedBy: new iam.ServicePrincipal("ecs-tasks.amazonaws.com") });
    appImages.grantPull(execution);
    runtimeLogs.grantWrite(execution);

    const outputs = {
      WebClusterArn: cluster.clusterArn, WebSubnetId: subnet.subnetId,
      WebBuilderRepoUri: builderImages.repositoryUri, WebAppRepoUri: appImages.repositoryUri,
      WebBuilderTaskDefinitionArn: task.taskDefinitionArn, WebBuilderSecurityGroupId: builderSecurity.securityGroupId,
      BuildkitHost: `tcp://${buildkit.instancePrivateIp}:1234`, WebBuildLogGroup: buildLogs.logGroupName,
      WebRuntimeSecurityGroupId: runtimeSecurity.securityGroupId, WebRuntimeExecutionRoleArn: execution.roleArn,
      WebRuntimeLogGroup: runtimeLogs.logGroupName, WebRuntimePort: String(runtimePort),
    };
    for (const [id, value] of Object.entries(outputs)) new cdk.CfnOutput(this, id, { value });
  }
}
