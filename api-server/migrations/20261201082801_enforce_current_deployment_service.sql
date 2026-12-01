-- migrate:up

-- Queued deployments have no ECS task. Save both ARNs after ECS accepts the launch.
ALTER TABLE deployments
ADD COLUMN ecs_task_arn TEXT,
ADD COLUMN ecs_cluster_arn TEXT,
ADD COLUMN build_exit_code INTEGER;

-- An image build can finish before any web service is running.
ALTER TABLE deployments
DROP CONSTRAINT deployments_deployment_status_check,
ADD CONSTRAINT deployments_deployment_status_check
    CHECK (deployment_status IN ('queued', 'building', 'deploying', 'built', 'live', 'failed', 'cancelled'));

-- PostgreSQL needs a unique key on the exact column pair the foreign key references.
ALTER TABLE deployments
ADD CONSTRAINT deployments_service_id_deployment_id_key
UNIQUE (service_id, deployment_id);

-- A service without a live deployment has no pointer row.
DELETE FROM current_deployments
WHERE deployment_id IS NULL;

-- Check the service and deployment together to prevent cross-service pointers.
-- Validation fails if an existing pointer references another service's deployment.
ALTER TABLE current_deployments
DROP CONSTRAINT current_deployments_deployment_id_fkey,
ALTER COLUMN deployment_id SET NOT NULL,
ADD CONSTRAINT current_deployments_service_deployment_fkey
    FOREIGN KEY (service_id, deployment_id)
    REFERENCES deployments (service_id, deployment_id)
    ON DELETE CASCADE;

-- migrate:down

UPDATE deployments SET deployment_status = 'deploying' WHERE deployment_status = 'built';

ALTER TABLE deployments
DROP CONSTRAINT deployments_deployment_status_check,
ADD CONSTRAINT deployments_deployment_status_check
    CHECK (deployment_status IN ('queued', 'building', 'deploying', 'live', 'failed', 'cancelled'));

-- Restore the original nullable pointer before removing the composite target key.
ALTER TABLE current_deployments
DROP CONSTRAINT current_deployments_service_deployment_fkey,
ALTER COLUMN deployment_id DROP NOT NULL,
ADD CONSTRAINT current_deployments_deployment_id_fkey
    FOREIGN KEY (deployment_id)
    REFERENCES deployments (deployment_id)
    ON DELETE CASCADE;

ALTER TABLE deployments
DROP CONSTRAINT deployments_service_id_deployment_id_key,
DROP COLUMN ecs_task_arn,
DROP COLUMN ecs_cluster_arn,
DROP COLUMN build_exit_code;
