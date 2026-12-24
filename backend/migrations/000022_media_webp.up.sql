BEGIN;

SELECT set_config('search_path', 'public, pg_temp', true);

-- Legacy receipts keep the MIME type of their stored files.
-- 旧回执保留对应文件的原始 MIME 类型。
ALTER TABLE media.images
    DROP CONSTRAINT images_content_type_check,
    ADD CONSTRAINT images_content_type_check CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp'));

COMMIT;
