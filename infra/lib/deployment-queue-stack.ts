import * as cdk from 'aws-cdk-lib/core';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';

// 5 receives before pushed to DLQ, 90-second visibility period, and 20-second long polling period.
// Single shared SQS and DLQ.
export class DeploymentQueueStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const deadLetterQueue = new sqs.Queue(this, 'DeploymentDeadLetterQueue', {
      retentionPeriod: cdk.Duration.days(14),
      enforceSSL: true,
    });

    const deploymentQueue = new sqs.Queue(this, 'DeploymentQueue', {
      retentionPeriod: cdk.Duration.days(4),
      visibilityTimeout: cdk.Duration.seconds(90),
      receiveMessageWaitTime: cdk.Duration.seconds(20),
      enforceSSL: true,
      deadLetterQueue: { queue: deadLetterQueue, maxReceiveCount: 5 },
    });

    new cdk.CfnOutput(this, 'DeploymentQueueUrl', {
      value: deploymentQueue.queueUrl,
      description: 'Set this as DEPLOYMENT_QUEUE_URL in the deployment worker.',
    });
    new cdk.CfnOutput(this, 'DeploymentQueueArn', { value: deploymentQueue.queueArn });
    new cdk.CfnOutput(this, 'DeploymentDeadLetterQueueUrl', { value: deadLetterQueue.queueUrl });
  }
}
