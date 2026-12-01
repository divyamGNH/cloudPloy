-- migrate:up

-- Each row is a deployment attempt, so a service can build the same commit again.
-- Static builds record their S3 output prefix here after the upload succeeds.
ALTER TABLE deployments
DROP CONSTRAINT deployments_service_id_commit_sha_key,
ADD COLUMN s3_artifact_uri TEXT;

-- migrate:down

-- Restore the old rule directly so dbmate can keep the rollback transactional.
-- This fails if multiple attempts already exist for the same service and commit.
ALTER TABLE deployments
ADD CONSTRAINT deployments_service_id_commit_sha_key
UNIQUE (service_id, commit_sha);

ALTER TABLE deployments
DROP COLUMN s3_artifact_uri;
