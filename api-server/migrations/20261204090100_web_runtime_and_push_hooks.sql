-- migrate:up
ALTER TABLE deployments
    ADD COLUMN build_log_group TEXT,
    ADD COLUMN build_log_stream TEXT,
    ADD COLUMN runtime_task_arn TEXT,
    ADD COLUMN runtime_task_definition_arn TEXT,
    ADD COLUMN runtime_url TEXT,
    ADD COLUMN runtime_checked_at TIMESTAMP,
    ADD COLUMN runtime_retired_at TIMESTAMP;

CREATE TABLE github_push_hooks (
    service_id TEXT PRIMARY KEY REFERENCES services(service_id) ON DELETE CASCADE,
    enabled BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE github_push_deliveries (
    service_id TEXT NOT NULL REFERENCES github_push_hooks(service_id) ON DELETE CASCADE,
    delivery_id TEXT NOT NULL,
    commit_sha TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    claimed_until TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    PRIMARY KEY (service_id, delivery_id),
    UNIQUE (service_id, commit_sha)
);
CREATE INDEX github_push_pending_idx ON github_push_deliveries(created_at) WHERE finished_at IS NULL;

-- migrate:down
DROP TABLE github_push_deliveries;
DROP TABLE github_push_hooks;
ALTER TABLE deployments DROP COLUMN runtime_retired_at, DROP COLUMN runtime_checked_at, DROP COLUMN runtime_url,
    DROP COLUMN runtime_task_definition_arn, DROP COLUMN runtime_task_arn,
    DROP COLUMN build_log_stream, DROP COLUMN build_log_group;
