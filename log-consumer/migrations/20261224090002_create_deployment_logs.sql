-- migrate:up transaction:false
CREATE TABLE IF NOT EXISTS deployment_logs
(
    deployment_id UUID,
    phase Enum8('build' = 1, 'runtime' = 2),
    event_time DateTime64(3, 'UTC'),
    event_id String,
    message String,
    log_group String,
    log_stream String
)
ENGINE = ReplacingMergeTree
ORDER BY (deployment_id, phase, event_time, event_id);

-- migrate:down transaction:false
DROP TABLE IF EXISTS deployment_logs;
