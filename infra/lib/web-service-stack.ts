import * as cdk from "aws-cdk-lib/core";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
import { Construct } from "constructs";

// Settings passed by the CDK entry point when it creates the web stack.
interface WebServiceStackProps extends cdk.StackProps {
  readonly vpc: ec2.IVpc;
  // Source IPv4 range allowed to reach the app, including API health checks.
  readonly ingressCidr: string;
  // The port the deployed app listens on.
  readonly runtimePort: number;
}

export class WebServiceStack extends cdk.Stack {
  readonly builderLogs: logs.ILogGroup;
  readonly runtimeLogs: logs.ILogGroup;

  constructor(scope: Construct, id: string, props: WebServiceStackProps) {
    super(scope, id, props);

    const { vpc, ingressCidr, runtimePort } = props;
    if (!Number.isInteger(runtimePort) || runtimePort < 1 || runtimePort > 65535) {
      throw new Error("Invalid webRuntimePort");
    }

    // Share the existing network and use a dedicated ECS cluster for web tasks.
    const subnet = vpc.publicSubnets[0];
    const cluster = new ecs.Cluster(this, "WebCluster", { vpc });

    // Store our build worker image and the images it produces in separate repositories.
    const builderImages = new ecr.Repository(this, "WebBuilderImages");
    const appImages = new ecr.Repository(this, "WebApplicationImages");

    // Only the web worker can connect to BuildKit on port 1234.
    const builderSecurity = new ec2.SecurityGroup(this, "WebBuilderSecurity", { vpc });
    const buildkitSecurity = new ec2.SecurityGroup(this, "BuildkitSecurity", { vpc });
    buildkitSecurity.addIngressRule(builderSecurity, ec2.Port.tcp(1234), "BuildKit from the web builder only");
    // Browsers and the API health check connect to the app through this rule.
    const runtimeSecurity = new ec2.SecurityGroup(this, "WebRuntimeSecurity", { vpc });
    runtimeSecurity.addIngressRule(ec2.Peer.ipv4(ingressCidr), ec2.Port.tcp(runtimePort), "Web test traffic and health checks");

    // Run a shared BuildKit server on EC2. Workers reach it using its private IP.
    const buildkit = new ec2.Instance(this, "BuildkitInstance", {
      vpc, vpcSubnets: { subnets: [subnet] }, associatePublicIpAddress: true,
      instanceType: new ec2.InstanceType("t3.small"),
      machineImage: ec2.MachineImage.latestAmazonLinux2023(),
      securityGroup: buildkitSecurity,
      requireImdsv2: true,
      blockDevices: [{ deviceName: "/dev/xvda", volume: ec2.BlockDeviceVolume.ebs(30, { encrypted: true }) }],
    });
    // On first boot, install Docker and give BuildKit the permissions it needs for filesystem mounts.
    buildkit.addUserData(
      "set -e",
      "dnf install -y docker",
      "systemctl enable --now docker",
      "docker run -d --name cloudploy-buildkit --restart unless-stopped --privileged -p 1234:1234 moby/buildkit:v0.20.2 --addr tcp://0.0.0.0:1234",
    );

    // Keep build output and running app logs in separate CloudWatch groups.
    const buildLogs = new logs.LogGroup(this, "WebBuilderLogs", { retention: logs.RetentionDays.ONE_WEEK });
    const runtimeLogs = new logs.LogGroup(this, "WebRuntimeLogs", { retention: logs.RetentionDays.ONE_WEEK });
    this.builderLogs = buildLogs;
    this.runtimeLogs = runtimeLogs;

    // The API starts this Fargate worker to prepare a build and send it to BuildKit.
    const task = new ecs.FargateTaskDefinition(this, "WebBuilderTask", { cpu: 1024, memoryLimitMiB: 2048 });
    task.addContainer("backend-builder", {
      image: ecs.ContainerImage.fromEcrRepository(builderImages, "latest"),
      logging: ecs.LogDrivers.awsLogs({ logGroup: buildLogs, streamPrefix: "web-builder" }),
    });
    // Give the worker access to the repository for finished images.
    appImages.grantPullPush(task.taskRole);

    // ECS uses this role to pull the finished image and write logs when it runs the app.
    const execution = new iam.Role(this, "WebRuntimeExecutionRole", { assumedBy: new iam.ServicePrincipal("ecs-tasks.amazonaws.com") });
    appImages.grantPull(execution);
    runtimeLogs.grantWrite(execution);

    // Print the resource IDs and BuildKit address used to configure the API.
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
