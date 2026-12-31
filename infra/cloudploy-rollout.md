# Enable web deployments, logs, and push deploys

1. Apply the pending migrations with `npm.cmd exec -- dbmate up` from `api-server`. Confirm the configured database is the one you intend to update.
2. Build the image from `builders/frontend-builder` and push it to the existing static ECR repository. The updated worker honors custom publish directories and build variables.
3. From `infra`, review the CDK diff for your verified new-account profile. `WebServiceStack` is opt-in and includes an always-on EC2 BuildKit host. It depends on `InfraStack` for the existing VPC, so CDK deploys the shared network exports with the web stack. Supply a CIDR that allows the API's health-check requests and your test browsers to access the web runtime. Use a narrow CIDR for a local demo.

   ```powershell
   npm.cmd run cdk -- diff WebServiceStack --profile YOUR_PROFILE -c webRuntimeIngressCidr=YOUR_PUBLIC_IP/32
   npm.cmd run cdk -- deploy WebServiceStack --profile YOUR_PROFILE -c webRuntimeIngressCidr=YOUR_PUBLIC_IP/32 --outputs-file outputs.json
   ```

   Keep the same context when updating either stack while the web stack imports the VPC. Optionally add `-c webRuntimePort=8080` to set the exposed port.

4. Build the Linux amd64 image from `builders/backend-builder`, tag it as `latest`, and push it to the `WebBuilderRepoUri` output. Keep `WebAppRepoUri` separate; this is where Railpack pushes each application's image.
5. Populate the API environment from the CDK outputs and restart it. Use that account's local AWS profile or the API's own IAM role. Web builders use task roles.

| CDK output | API variable |
| --- | --- |
| StaticBuildLogGroup | STATIC_BUILD_LOG_GROUP |
| WebClusterArn | WEB_CLUSTER_ARN |
| WebSubnetId | WEB_SUBNET_ID |
| WebBuilderTaskDefinitionArn | WEB_BUILDER_TASK_DEFINITION_ARN |
| WebBuilderSecurityGroupId | WEB_BUILDER_SECURITY_GROUP_ID |
| WebBuildLogGroup | WEB_BUILD_LOG_GROUP |
| WebAppRepoUri | ECR_IMAGE_REPOSITORY |
| BuildkitHost | BUILDKIT_HOST |
| WebRuntimeSecurityGroupId | WEB_RUNTIME_SECURITY_GROUP_ID |
| WebRuntimeExecutionRoleArn | WEB_RUNTIME_EXECUTION_ROLE_ARN |
| WebRuntimeLogGroup | WEB_RUNTIME_LOG_GROUP |
| WebRuntimePort | WEB_RUNTIME_PORT |

Set `WEB_AWS_REGION` when different from `AWS_REGION`. The API identity needs permission to run and inspect tasks, stop tasks, register and deregister web task definitions, pass the specified execution and builder roles, inspect the runtime ENI, and read the configured CloudWatch log streams. CDK grants S3/ECR/log access to the worker roles separately.

Web apps should listen on `0.0.0.0:$PORT` and return 2xx at `WEB_RUNTIME_HEALTH_PATH` (default `/`). The published URL is the task's assigned public IP and port. It is suitable for a controlled demo; replacing the task can change the IP. Use **Stop web service** to release runtime compute when finished.

For push deployments, set `GITHUB_WEBHOOK_BASE_URL` to the API's reachable HTTPS origin and set a random `GITHUB_WEBHOOK_MASTER_SECRET` (at least 32 characters). In the service's **Settings → GitHub push deploys**, enable the hook, then use the displayed payload URL and signing secret to create a GitHub webhook for push events with `application/json`. Use a repository you trust.

## Deploy the Go log forwarder

`LogForwarderStack` is part of the CDK app. CDK uses Docker to compile the Go source and package a Linux `bootstrap` for Lambda. Start Docker before synthesizing or deploying this stack. On a fresh AWS account, bootstrap CDK in the target account and region first.

By default, CDK creates the Lambda with forwarding disabled. Choose one broker setup to attach subscriptions to the static builder log group and, when the web stack is enabled, its builder and runtime log groups.

**Private EC2 demo.** Enable `enableDemoLogBrokers` to create a separate `t3.small` running Kafka and Redis. The broker ports allow ingress only from the broker client security group. The Lambda receives both private endpoints from CDK and the instance creates the `deployment-logs` topic during setup. The instance has a public IPv4 address for downloads and Session Manager access, so check EC2, EBS, and public IPv4 costs before deploying.

```powershell
npm.cmd run cdk -- deploy LogForwarderStack -c enableDemoLogBrokers=true --profile YOUR_PROFILE
```

Include the existing `webRuntimeIngressCidr` context flag when you want to forward web build and runtime logs too. Demo endpoints are available to processes in the VPC that use the `BrokerClientSecurityGroupId` security group. Kafka's in-container CLI uses `localhost:19092`.

**External brokers.** Create `deployment-logs` on a Kafka broker reachable from Lambda and store the following string values in one Secrets Manager JSON secret in the deployment account and region. The Redis URL may contain credentials. Put the real values in Secrets Manager.

```json
{
  "KAFKA_BROKERS": "broker.example:9092",
  "KAFKA_TLS": "true",
  "KAFKA_USERNAME": "REPLACE_ME",
  "KAFKA_PASSWORD": "REPLACE_ME",
  "KAFKA_SASL_MECHANISM": "PLAIN",
  "REDIS_URL": "rediss://default:REPLACE_ME@redis.example:6379"
}
```

Deploy with `-c logForwarderBrokerSecretName=YOUR_SECRET_NAME` in place of the demo flag. The CloudFormation deployment role needs permission to retrieve the secret. CloudFormation resolves it into the Lambda environment at deployment time. Updating the secret alone does not refresh an already deployed function's environment.
