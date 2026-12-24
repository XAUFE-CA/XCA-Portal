BEGIN;

SELECT set_config('search_path', 'public, pg_temp', true);

-- Validation under the table lock also rejects WebP receipts committed after preflight.
-- 在表锁内重新校验，拒绝迁移预检后并发提交的 WebP 回执。
ALTER TABLE media.images
    DROP CONSTRAINT images_content_type_check,
    ADD CONSTRAINT images_content_type_check CHECK (content_type IN ('image/jpeg', 'image/png'));

COMMIT;
