import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as destinations from "aws-cdk-lib/aws-logs-destinations";
import * as cdk from "aws-cdk-lib/core";
import { Construct } from "constructs";
import { join } from "node:path";
import type { DemoLogBrokersStack } from "./demo-log-brokers-stack";

interface LogForwarderStackProps extends cdk.StackProps {
  readonly vpc: ec2.IVpc;
  readonly logGroups: Readonly<Record<string, logs.ILogGroup>>;
  readonly demoBrokers?: DemoLogBrokersStack;
  readonly brokerSecretName?: string;
}

export class LogForwarderStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: LogForwarderStackProps) {
    super(scope, id, props);

    const { demoBrokers, brokerSecretName, logGroups, vpc } = props;
    if (demoBrokers && brokerSecretName) {
      throw new Error("Choose either enableDemoLogBrokers or logForwarderBrokerSecretName");
    }

    const environment: Record<string, string> = { KAFKA_LOG_TOPIC: "deployment-logs" };
    if (demoBrokers) {
      environment.KAFKA_BROKERS = demoBrokers.kafkaBrokers;
      environment.KAFKA_TLS = "false";
      environment.REDIS_URL = demoBrokers.redisUrl;
    } else if (brokerSecretName) {
      for (const key of ["KAFKA_BROKERS", "KAFKA_TLS", "KAFKA_USERNAME", "KAFKA_PASSWORD", "KAFKA_SASL_MECHANISM", "REDIS_URL"]) {
        // CloudFormation resolves these when it sets the function environment.
        environment[key] = cdk.SecretValue.secretsManager(brokerSecretName, { jsonField: key }).unsafeUnwrap();
      }
    }

    const forwarder = new lambda.Function(this, "LogForwarder", {
      runtime: lambda.Runtime.PROVIDED_AL2023,
      architecture: lambda.Architecture.X86_64,
      handler: "bootstrap",
      code: lambda.Code.fromAsset(join(__dirname, "../../log-forwarder"), {
        bundling: {
          image: cdk.DockerImage.fromRegistry("golang:1.26.1"),
          outputType: cdk.BundlingOutput.ARCHIVED,
          environment: { GOCACHE: "/tmp/go-build", GOMODCACHE: "/tmp/go-mod" },
          command: ["bash", "-ec", [
            "cd /asset-input",
            "GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -mod=readonly -trimpath -tags lambda.norpc -o /tmp/bootstrap .",
            "go run -mod=readonly github.com/aws/aws-lambda-go/cmd/build-lambda-zip -o /asset-output/log-forwarder.zip /tmp/bootstrap",
          ].join("\n")],
        },
      }),
      memorySize: 256,
      timeout: cdk.Duration.seconds(30),
      logGroup: new logs.LogGroup(this, "ForwarderLogs", { retention: logs.RetentionDays.ONE_WEEK }),
      environment,
      ...(demoBrokers && {
        vpc,
        vpcSubnets: { subnets: [vpc.publicSubnets[0]] },
        allowPublicSubnet: true,
        securityGroups: [demoBrokers.clients],
      }),
    });

    const forwardingEnabled = Boolean(demoBrokers || brokerSecretName);
    if (forwardingEnabled) {
      for (const [name, logGroup] of Object.entries(logGroups)) {
        new logs.SubscriptionFilter(this, `${name}Subscription`, {
          logGroup,
          destination: new destinations.LambdaDestination(forwarder),
          filterPattern: logs.FilterPattern.allEvents(),
        });
      }
    }

    new cdk.CfnOutput(this, "LogForwarderFunctionName", { value: forwarder.functionName });
    new cdk.CfnOutput(this, "LogForwardingEnabled", { value: String(forwardingEnabled) });
  }
}
