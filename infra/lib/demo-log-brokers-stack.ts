import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as cdk from "aws-cdk-lib/core";
import { Construct } from "constructs";
import { readFileSync } from "node:fs";
import { join } from "node:path";

interface DemoLogBrokersStackProps extends cdk.StackProps {
  readonly vpc: ec2.IVpc;
}

export class DemoLogBrokersStack extends cdk.Stack {
  readonly clients: ec2.ISecurityGroup;
  readonly kafkaBrokers: string;
  readonly redisUrl: string;

  constructor(scope: Construct, id: string, props: DemoLogBrokersStackProps) {
    super(scope, id, props);

    const { vpc } = props;
    this.clients = new ec2.SecurityGroup(this, "BrokerClients", { vpc });
    const brokerSecurity = new ec2.SecurityGroup(this, "BrokerHostSecurity", { vpc });
    brokerSecurity.addIngressRule(this.clients, ec2.Port.tcp(9092), "Kafka from broker clients");
    brokerSecurity.addIngressRule(this.clients, ec2.Port.tcp(6379), "Redis from broker clients");

    const setup = readFileSync(join(__dirname, "../scripts/start-demo-log-brokers.sh"), "utf8").replace(/\r\n/g, "\n");
    const instance = new ec2.Instance(this, "BrokerHost", {
      vpc,
      vpcSubnets: { subnets: [vpc.publicSubnets[0]] },
      associatePublicIpAddress: true,
      instanceType: new ec2.InstanceType("t3.small"),
      creditSpecification: ec2.CpuCredits.STANDARD,
      machineImage: ec2.MachineImage.latestAmazonLinux2023(),
      securityGroup: brokerSecurity,
      requireImdsv2: true,
      ssmSessionPermissions: true,
      blockDevices: [{ deviceName: "/dev/xvda", volume: ec2.BlockDeviceVolume.ebs(20, { encrypted: true }) }],
      init: ec2.CloudFormationInit.fromElements(
        ec2.InitFile.fromString("/usr/local/sbin/start-demo-log-brokers", setup, { mode: "000755" }),
        ec2.InitCommand.shellCommand("/bin/bash /usr/local/sbin/start-demo-log-brokers"),
      ),
      initOptions: { timeout: cdk.Duration.minutes(15) },
    });

    this.kafkaBrokers = `${instance.instancePrivateIp}:9092`;
    this.redisUrl = `redis://${instance.instancePrivateIp}:6379`;
    new cdk.CfnOutput(this, "BrokerInstanceId", { value: instance.instanceId });
    new cdk.CfnOutput(this, "BrokerClientSecurityGroupId", { value: this.clients.securityGroupId });
    new cdk.CfnOutput(this, "KafkaBrokers", { value: this.kafkaBrokers });
    new cdk.CfnOutput(this, "RedisUrl", { value: this.redisUrl });
  }
}
