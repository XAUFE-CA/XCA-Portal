BEGIN;

-- Preserve even deleted receipts and reject uploads racing the runner's preflight.
-- 保留已删除图片的回执，并拒绝迁移预检后并发写入的图片。
LOCK TABLE gallery.projects, public.activities, media.images IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM media.images) THEN
        RAISE EXCEPTION 'image records require migration 000021';
    END IF;
END $$;

ALTER TABLE gallery.projects DROP COLUMN thumbnail_image_id;
ALTER TABLE public.activities DROP COLUMN cover_image_id;
DROP TABLE media.deletions, media.quotas;
DROP TABLE media.images;
DROP SCHEMA media;

COMMIT;
