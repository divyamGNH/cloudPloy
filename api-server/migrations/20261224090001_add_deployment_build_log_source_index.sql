-- migrate:up
CREATE INDEX deployments_build_log_source_idx
ON deployments (build_log_group, build_log_stream);

-- migrate:down
DROP INDEX deployments_build_log_source_idx;
