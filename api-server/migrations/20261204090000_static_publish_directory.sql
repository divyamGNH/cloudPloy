-- migrate:up
ALTER TABLE static_sites ADD COLUMN publish_directory TEXT NOT NULL DEFAULT 'dist';

-- migrate:down
ALTER TABLE static_sites DROP COLUMN publish_directory;
