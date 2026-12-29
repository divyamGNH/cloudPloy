import * as cdk from 'aws-cdk-lib/core';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import { Construct } from 'constructs';

export class WebRuntimeAlbStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const subnetIds = new cdk.CfnParameter(this, 'AlbSubnetIds', {
      type: 'List<AWS::EC2::Subnet::Id>',
      description: 'Public subnets in the web runtime VPC, with at least two different Availability Zones.',
    });
    const securityGroupId = new cdk.CfnParameter(this, 'AlbSecurityGroupId', {
      type: 'AWS::EC2::SecurityGroup::Id',
      description: 'Security group for the ALB in the same VPC as the subnets.',
    });

    const alb = new elbv2.CfnLoadBalancer(this, 'WebRuntimeAlb', {
      type: 'application',
      scheme: 'internet-facing',
      subnets: subnetIds.valueAsList,
      securityGroups: [securityGroupId.valueAsString],
    });

    new cdk.CfnOutput(this, 'WebRuntimeAlbArn', { value: alb.ref });
    new cdk.CfnOutput(this, 'WebRuntimeAlbDnsName', { value: alb.attrDnsName });
  }
}
