BEGIN;

CREATE TABLE oauth_bindings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id),
    provider text NOT NULL DEFAULT 'github',
    namespace text NOT NULL DEFAULT 'github.com',
    subject text COLLATE "C" NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    last_used_at timestamptz,
    UNIQUE (provider, namespace, subject),
    UNIQUE (user_id, provider)
);

ALTER TABLE sessions ADD COLUMN oauth_binding_id uuid;
CREATE INDEX sessions_oauth_binding ON sessions(oauth_binding_id) WHERE oauth_binding_id IS NOT NULL;

ALTER TABLE auth_operations
    DROP CONSTRAINT auth_operations_kind_check,
    ADD CONSTRAINT auth_operations_kind_check CHECK (
        kind IN ('verify', 'logout', 'abandon', 'passkey_manage', 'oauth_manage'));

-- Operation effects and login results identify a specific binding even after it has been removed.
-- 操作记录与登录结果保留原绑定的标识，解绑后也不能指向新绑定。
CREATE TABLE oauth_operation_effects (
    operation_id uuid PRIMARY KEY REFERENCES auth_operations(id) ON DELETE CASCADE,
    actor_session_digest bytea NOT NULL CHECK (octet_length(actor_session_digest) = 32),
    binding_id uuid NOT NULL,
    effect text NOT NULL CHECK (effect IN ('bind', 'unbind'))
);

CREATE TABLE oauth_flows (
    state_digest bytea PRIMARY KEY CHECK (octet_length(state_digest) = 32),
    browser_digest bytea NOT NULL UNIQUE CHECK (octet_length(browser_digest) = 32),
    client_id text NOT NULL CHECK (client_id <> ''),
    redirect_uri text NOT NULL CHECK (redirect_uri <> ''),
    user_id uuid,
    session_id uuid,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL,
    claimed boolean NOT NULL DEFAULT false,
    result_digest bytea UNIQUE CHECK (octet_length(result_digest) = 32),
    subject text COLLATE "C",
    binding_id uuid,
    FOREIGN KEY (session_id, user_id) REFERENCES sessions(id, user_id) MATCH FULL ON DELETE CASCADE,
    CONSTRAINT oauth_flows_expiry_check CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes'),
    CONSTRAINT oauth_flows_claim_check CHECK (result_digest IS NULL OR claimed),
    CONSTRAINT oauth_flows_bind_check CHECK ((subject IS NOT NULL) = (result_digest IS NOT NULL AND user_id IS NOT NULL)),
    CONSTRAINT oauth_flows_login_check CHECK ((binding_id IS NOT NULL) = (result_digest IS NOT NULL AND user_id IS NULL))
);
CREATE INDEX oauth_flows_expiry ON oauth_flows(expires_at);
CREATE INDEX oauth_flows_session ON oauth_flows(session_id) WHERE session_id IS NOT NULL;

-- Default table grants must not allow rewriting the source of a session or an operation effect.
-- 收窄默认表权限，禁止改写会话来源或操作记录。
REVOKE ALL ON sessions, oauth_bindings, oauth_flows, oauth_operation_effects FROM PUBLIC;
DO $$
DECLARE
    principal record;
BEGIN
    FOR principal IN SELECT c.relname, r.rolname, bool_or(a.privilege_type = 'UPDATE') AS can_update
        FROM pg_class c, LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
        WHERE c.oid IN ('sessions'::regclass, 'oauth_bindings'::regclass, 'oauth_flows'::regclass, 'oauth_operation_effects'::regclass)
            AND a.grantee <> c.relowner GROUP BY c.relname, r.rolname
    LOOP
        EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN ON %I FROM %I', principal.relname, principal.rolname);
        IF principal.relname = 'oauth_operation_effects' THEN
            EXECUTE format('REVOKE UPDATE, DELETE ON oauth_operation_effects FROM %I', principal.rolname);
        ELSIF principal.relname = 'sessions' AND principal.can_update THEN
            EXECUTE format('REVOKE UPDATE ON sessions FROM %I', principal.rolname);
            EXECUTE format('GRANT UPDATE (id, session_digest, user_id, created_at, last_used_at, expires_at,
                revoked_at, otp_verified_at, authentication_method) ON sessions TO %I', principal.rolname);
        END IF;
    END LOOP;
END $$;

-- The guarded upgrade of GitHub-only databases starts here and preserves existing grants and records.
-- 通过结构校验的 GitHub 单平台数据库从此处升级，保留已有授权与记录。
ALTER TABLE oauth_bindings
    ADD COLUMN authentication_method text GENERATED ALWAYS AS ('oauth_' || provider) STORED NOT NULL,
    ADD UNIQUE (id, user_id, authentication_method),
    ADD CONSTRAINT oauth_bindings_identity CHECK (
        (provider = 'github' AND namespace = 'github.com' AND subject ~ '^[1-9][0-9]{0,19}$') OR
        (provider = 'qq' AND namespace COLLATE "C" ~ '^[1-9][0-9]{0,19}$' AND subject ~ '^[0-9A-Fa-f]{32}$'));

ALTER TABLE oauth_flows
    ADD COLUMN provider text NOT NULL DEFAULT 'github',
    ADD CONSTRAINT oauth_flows_identity CHECK (
        (provider = 'github' AND (subject IS NULL OR subject ~ '^[1-9][0-9]{0,19}$')) OR
        (provider = 'qq' AND client_id COLLATE "C" ~ '^[1-9][0-9]{0,19}$'
            AND (subject IS NULL OR subject ~ '^[0-9A-Fa-f]{32}$')));

-- Unlink only after revocation, retaining the account and login method even when the source is removed.
-- 先撤销门户会话再解除绑定，删除来源后仍保留账户和登录方式。
ALTER TABLE sessions
    DROP CONSTRAINT sessions_authentication_method_check,
    ADD CONSTRAINT sessions_authentication_method_check CHECK (
        authentication_method IN ('email_otp', 'passkey', 'totp', 'oauth_github', 'oauth_qq')),
    ADD CONSTRAINT sessions_oauth_source CHECK (oauth_binding_id IS NULL OR
        (authentication_method IS NOT NULL AND authentication_method IN ('oauth_github', 'oauth_qq'))),
    ADD CONSTRAINT sessions_oauth_login CHECK (authentication_method NOT IN ('oauth_github', 'oauth_qq') OR
        (otp_verified_at IS NULL AND (oauth_binding_id IS NOT NULL OR revoked_at IS NOT NULL))),
    ADD CONSTRAINT sessions_oauth_binding_id_fkey FOREIGN KEY (oauth_binding_id, user_id, authentication_method)
        REFERENCES oauth_bindings(id, user_id, authentication_method) ON DELETE SET NULL (oauth_binding_id);

ALTER TABLE passkey_step_up DROP CONSTRAINT passkey_step_up_intent;
ALTER TABLE passkey_step_up ADD CONSTRAINT passkey_step_up_intent CHECK (
    (purpose IN ('oidc_reauth', 'activity_checkin', 'rbac_full_admin', 'invitation_full_admin', 'gallery_purge')
        AND NOT verified_by_otp AND operation_target IS NOT NULL AND operation_target COLLATE "C" ~ '^[0-9a-f]{64}$') OR
    (purpose IN ('register', 'revoke') AND operation_target IS NULL AND NOT verified_by_otp) OR
    (purpose IN ('rbac_grant', 'rbac_revoke', 'membership_status', 'invitation_create', 'invitation_revoke',
        'activity_cancel', 'activity_archive', 'activity_organizer', 'activity_attendance_override', 'github_manage', 'qq_manage')
        AND operation_target IS NOT NULL AND operation_target COLLATE "C" ~ '^[0-9a-f]{64}$'
        AND (NOT verified_by_otp OR credential_id IS NULL))
);

COMMIT;
