BEGIN;

SELECT set_config('search_path', 'public, pg_temp', true);

CREATE SCHEMA media;
CREATE TABLE media.images (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES public.users(id),
    upload_id uuid NOT NULL,
    purpose text NOT NULL CHECK (purpose IN ('gallery-thumbnail', 'activity-cover')),
    target_activity_id uuid REFERENCES public.activities(id),
    input_digest bytea NOT NULL CHECK (octet_length(input_digest) = 32),
    input_bytes integer NOT NULL CHECK (input_bytes BETWEEN 1 AND 786432),
    object_key text NOT NULL UNIQUE CHECK (
        object_key COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ),
    state text NOT NULL CHECK (state IN ('processing', 'ready', 'bound', 'deleting', 'deleted')),
    content_type text CHECK (content_type IN ('image/jpeg', 'image/png')),
    width integer CHECK (width BETWEEN 1 AND CASE purpose WHEN 'gallery-thumbnail' THEN 1280 ELSE 1600 END),
    height integer CHECK (height BETWEEN 1 AND CASE purpose WHEN 'gallery-thumbnail' THEN 720 ELSE 900 END),
    bytes integer CHECK (bytes BETWEEN 1 AND 786432),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz,
    UNIQUE (owner_id, upload_id),
    CONSTRAINT images_target_check CHECK (target_activity_id IS NULL OR purpose = 'activity-cover'),
    CONSTRAINT images_output_check CHECK (state NOT IN ('ready', 'bound') OR
        (content_type IS NOT NULL AND width IS NOT NULL AND height IS NOT NULL AND bytes IS NOT NULL)),
    CONSTRAINT images_expiry_check CHECK (
        (state NOT IN ('processing', 'ready') OR expires_at IS NOT NULL) AND
        (state <> 'bound' OR purpose = 'gallery-thumbnail' OR expires_at IS NULL)
    )
);
CREATE INDEX images_expiry ON media.images (state, expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX images_owner_created ON media.images (owner_id, created_at);

CREATE TABLE media.deletions (
    object_key text PRIMARY KEY REFERENCES media.images(object_key),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX deletions_due ON media.deletions (next_attempt_at);

CREATE TABLE media.quotas (
    scope text NOT NULL,
    window_start timestamptz NOT NULL,
    bytes bigint NOT NULL CHECK (bytes >= 0),
    PRIMARY KEY (scope, window_start)
);
CREATE INDEX quotas_window ON media.quotas (window_start);

ALTER TABLE gallery.projects
    ADD COLUMN thumbnail_image_id uuid UNIQUE REFERENCES media.images(id),
    ADD CONSTRAINT projects_thumbnail_source CHECK (thumbnail_image_id IS NULL OR NOT (content ? 'thumbnail'));
ALTER TABLE public.activities
    ADD COLUMN cover_image_id uuid UNIQUE REFERENCES media.images(id),
    ADD CONSTRAINT activities_cover_source CHECK (cover_image_id IS NULL OR cover_url IS NULL);

-- The same per-database runtime login handles submissions and image cleanup.
-- 投稿与图片清理使用该数据库指定的同一运行角色。
REVOKE ALL ON SCHEMA media FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA media FROM PUBLIC;
DO $$
DECLARE
    app_role text := current_setting('gallery.app_role', true);
BEGIN
    IF nullif(app_role, '') IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON SCHEMA media FROM %I', app_role);
        EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA media FROM %I', app_role);
        EXECUTE format('GRANT USAGE ON SCHEMA media TO %I', app_role);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE (state, content_type, width, height, bytes, expires_at) ON media.images TO %I', app_role);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON media.deletions, media.quotas TO %I', app_role);
        EXECUTE format('REVOKE ALL ON gallery.projects FROM PUBLIC, %I', app_role);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE (status) ON gallery.projects TO %I', app_role);
    END IF;
END $$;

COMMIT;
