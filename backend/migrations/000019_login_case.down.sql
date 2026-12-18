BEGIN;

SELECT set_config('search_path', format('%I, pg_temp', current_schema()), true);

-- The original checks validate every row, including historical invitations, without rewriting names.
-- 恢复旧约束时校验所有记录，包括历史邀请，不改写用户名。
DROP INDEX users_login_name_key;
ALTER TABLE users
    DROP CONSTRAINT users_login_name_check,
    ADD CONSTRAINT users_login_name_check CHECK (
        login_name COLLATE "C" ~ '^[a-z0-9][a-z0-9_-]{0,127}$'
        AND login_name NOT IN ('guest', 'anonymous', 'admin', 'administrator', 'root', 'system', 'support', 'null')),
    ADD CONSTRAINT users_login_name_key UNIQUE (login_name);

ALTER TABLE invitations
    DROP CONSTRAINT invitations_login_name_check,
    ADD CONSTRAINT invitations_login_name_check CHECK (
        login_name COLLATE "C" ~ '^[a-z0-9][a-z0-9_-]{0,127}$'
        AND login_name NOT IN ('guest', 'anonymous', 'admin', 'administrator', 'root', 'system', 'support', 'null'));
DROP INDEX invitations_active_login_name;
CREATE UNIQUE INDEX invitations_active_login_name ON invitations (login_name) WHERE active_slot;

COMMIT;
