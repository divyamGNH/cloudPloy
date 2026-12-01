-- migrate:up
ALTER TABLE deployments
ALTER COLUMN image_uri DROP NOT NULL;

-- migrate:down

-- We are not backfilling any null entries here cause we want it to fail if there are any NULL entries as image_uri is a critical column and it should not be empty. Else we generally backfill the nulls with some value like "unknown" to prevent any errors. This code will throw an error if it encounters a NULL when migrating:down.

ALTER TABLE deployments
ADD CONSTRAINT deployment_image_uri_not_null
CHECK (image_uri IS NOT NULL) NOT VALID;

ALTER TABLE deployments
VALIDATE CONSTRAINT deployment_image_uri_not_null;

ALTER TABLE deployments
ALTER COLUMN image_uri SET NOT NULL;

ALTER TABLE deployments
DROP CONSTRAINT deployment_image_uri_not_null;
