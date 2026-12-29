# CloudPloy

CloudPloy deploys static sites and web services from public GitHub repositories to AWS. The Next.js dashboard shows deployment status, history, and build and runtime logs.

## How it works

- The Express API resolves the Git commit and records a queued deployment in PostgreSQL. Manual requests and optional GitHub push webhooks use the same deployment flow.
- The deployment worker publishes pending deployment IDs to SQS, consumes them, launches Fargate builders, and reconciles their state in PostgreSQL. SQS retries failed launches and has a dead-letter queue. The API reads deployment status from PostgreSQL.
- **Static sites:** The builder runs `npm install` and the configured build command, then uploads the publish directory to S3. The included proxy serves the output at `http://<project-id>.<deployment-id>.localhost:8000`.
- **Web services:** Railpack prepares the build, remote BuildKit pushes the image to ECR, and the worker creates or updates an ECS Fargate service. After an HTTP health check passes, the dashboard shows the task's public IP and port. The URL can change when ECS replaces the task.
- The dashboard polls the API for CloudWatch logs. The optional CDK ALB stack provisions a load balancer only. The runtime still uses task IPs.

## Repository layout

| Path | Role |
| --- | --- |
| [frontend](frontend/) | Next.js dashboard |
| [api-server](api-server/) | Express API and PostgreSQL migrations |
| [deployment-core](deployment-core/) | Shared configuration, types, and database code |
| [deployment-worker](deployment-worker/) | SQS dispatch and consumption, ECS orchestration, and cleanup |
| [builders](builders/) | Static and web build containers |
| [reverse-proxy](reverse-proxy/) | Local S3-backed static site proxy |
| [infra](infra/) | AWS CDK stacks |

## Run locally

1. Set up PostgreSQL and the AWS builder resources. Deploy `DeploymentQueueStack` and use its queue URL in the worker. See the [builder rollout guide](infra/cloudploy-rollout.md) for the builder images and CDK settings.
2. Run `npm ci` in `deployment-core` first to build the shared package. Then run `npm ci` in `api-server`, `deployment-worker`, and `frontend`.
3. Configure the [API](api-server/.env.example) and [worker](deployment-worker/.env.example) environments. They use the same PostgreSQL database and builder settings. From `api-server`, run `npx dbmate up` to apply the migrations.
4. Run `npm run dev` in the API, worker, and frontend directories in separate terminals. Set `NEXT_PUBLIC_BACKEND_URL` in the frontend to the API URL and `FRONTEND_URL` in the API to the frontend origin.
5. To serve static previews locally, run `npm ci` and `node index.js` in `reverse-proxy` with `AWS_REGION`, `STATIC_ARTIFACT_BUCKET`, and credentials that can read the bucket.

See the [worker setup](deployment-worker/README.md) for AWS permissions and runtime configuration.
