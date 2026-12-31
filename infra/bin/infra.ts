#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib/core';
import type { ILogGroup } from 'aws-cdk-lib/aws-logs';
import { DemoLogBrokersStack } from '../lib/demo-log-brokers-stack';
import { DeploymentQueueStack } from '../lib/deployment-queue-stack';
import { InfraStack } from '../lib/infra-stack';
import { LogForwarderStack } from '../lib/log-forwarder-stack';
import { WebRuntimeAlbStack } from '../lib/web-runtime-alb-stack';
import { WebServiceStack } from '../lib/web-service-stack';

const app = new cdk.App();
new DeploymentQueueStack(app, 'DeploymentQueueStack');

if (String(app.node.tryGetContext('enableWebRuntimeAlb')) === 'true') {
  new WebRuntimeAlbStack(app, 'WebRuntimeAlbStack');
}

const staticStack = new InfraStack(app, 'InfraStack', {
  /* If you don't specify 'env', this stack will be environment-agnostic.
   * Account/Region-dependent features and context lookups will not work,
   * but a single synthesized template can be deployed anywhere. */

  /* Uncomment the next line to specialize this stack for the AWS Account
   * and Region that are implied by the current CLI configuration. */
  // env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },

  /* Uncomment the next line if you know exactly what Account and Region you
   * want to deploy the stack to. */
  // env: { account: '123456789012', region: 'us-east-1' },

  /* For more information, see https://docs.aws.amazon.com/cdk/latest/guide/environments.html */
});

// Add the web stack only when an allowed IPv4 range is passed to CDK.
const ingressCidr = app.node.tryGetContext('webRuntimeIngressCidr') as string | undefined;
const logGroups: Record<string, ILogGroup> = { StaticBuilder: staticStack.builderLogs };
if (ingressCidr) {
  const webStack = new WebServiceStack(app, 'WebServiceStack', {
    vpc: staticStack.vpc,
    ingressCidr,
    runtimePort: Number(app.node.tryGetContext('webRuntimePort') ?? 8080),
  });
  logGroups.WebBuilder = webStack.builderLogs;
  logGroups.WebRuntime = webStack.runtimeLogs;
}

const demoBrokers = String(app.node.tryGetContext('enableDemoLogBrokers')) === 'true'
  ? new DemoLogBrokersStack(app, 'DemoLogBrokersStack', { vpc: staticStack.vpc })
  : undefined;
const brokerSecretName = app.node.tryGetContext('logForwarderBrokerSecretName') as string | undefined;
new LogForwarderStack(app, 'LogForwarderStack', {
  vpc: staticStack.vpc,
  logGroups,
  demoBrokers,
  brokerSecretName,
});
