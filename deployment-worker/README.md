# Deployment worker

Apply the API's SQL migrations, then configure a **standard SQS queue** with a dead-letter queue and a redrive maximum receive count of **5**. The worker identity needs permission to send, receive and delete messages on the main queue, and the ECS, EC2 and PassRole permissions for deployments. Set the worker's queue URL and the same database and builder settings used by the API. Web builds also require the API's `WEB_*`, `BUILDKIT_HOST` and `ECR_IMAGE_REPOSITORY` settings.

Run `npm ci` in `deployment-core` to install and build the shared package. Then run `npm ci`, `npm run build` and `npm start` in this directory. Configure environment variables in the process environment or a local `.env`. Run the API separately.

The API inserts a queued deployment in PostgreSQL. The worker dispatches that row to SQS and processes the deployment ID. An ECS client token and a PostgreSQL row lock protect the builder launch on redelivery. Status endpoints read PostgreSQL.

The local dependency points to `../deployment-core`. If the package moves to its own GitHub repo, substitute a tagged Git dependency in both consumers.
