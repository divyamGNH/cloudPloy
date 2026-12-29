-- migrate:up
ALTER TABLE deployments ADD COLUMN runtime_service_arn TEXT;

-- migrate:down
ALTER TABLE deployments DROP COLUMN runtime_service_arn;
