BEGIN;

SELECT set_config('search_path', format('%I, pg_temp', current_schema()), true);

-- Preserve the public spelling while comparing ASCII login names independently of the database locale.
-- 保留用户名的原始大小写，按固定的 ASCII 规则比较，不受数据库区域设置影响。
ALTER TABLE users
    DROP CONSTRAINT users_login_name_key,
    DROP CONSTRAINT users_login_name_check,
    ADD CONSTRAINT users_login_name_check CHECK (
        login_name COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'
        AND login_name COLLATE "C" !~* '^(guest|anonymous|admin|administrator|root|system|support|null)$');
CREATE UNIQUE INDEX users_login_name_key ON users (lower(login_name COLLATE "C"));

ALTER TABLE invitations
    DROP CONSTRAINT invitations_login_name_check,
    ADD CONSTRAINT invitations_login_name_check CHECK (
        login_name COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'
        AND login_name COLLATE "C" !~* '^(guest|anonymous|admin|administrator|root|system|support|null)$');
DROP INDEX invitations_active_login_name;
CREATE UNIQUE INDEX invitations_active_login_name ON invitations (lower(login_name COLLATE "C")) WHERE active_slot;

COMMIT;
