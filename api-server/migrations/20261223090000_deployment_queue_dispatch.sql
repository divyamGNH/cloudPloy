-- migrate:up
ALTER TABLE deployments ADD COLUMN build_dispatched_at TIMESTAMP;

CREATE INDEX deployments_pending_dispatch_idx ON deployments (created_at, deployment_id)
WHERE deployment_status = 'queued' AND build_dispatched_at IS NULL;

-- migrate:down
DROP INDEX deployments_pending_dispatch_idx;
ALTER TABLE deployments DROP COLUMN build_dispatched_at;
