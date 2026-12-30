BEGIN;

LOCK TABLE oauth_bindings, sessions, auth_operations, oauth_operation_effects, oauth_flows, passkey_step_up IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM oauth_bindings) OR EXISTS (SELECT FROM oauth_flows) OR
       EXISTS (SELECT FROM oauth_operation_effects) OR EXISTS (SELECT FROM auth_operations WHERE kind = 'oauth_manage') OR
       EXISTS (SELECT FROM sessions WHERE authentication_method IN ('oauth_github', 'oauth_qq')) THEN
        RAISE EXCEPTION 'OAuth bindings, flows, operations or sessions require migration 000025';
    END IF;
END $$;

DELETE FROM passkey_step_up WHERE purpose IN ('github_manage', 'qq_manage');
ALTER TABLE passkey_step_up DROP CONSTRAINT passkey_step_up_intent;
ALTER TABLE passkey_step_up ADD CONSTRAINT passkey_step_up_intent CHECK (
    (purpose IN ('oidc_reauth', 'activity_checkin', 'rbac_full_admin', 'invitation_full_admin', 'gallery_purge')
        AND NOT verified_by_otp AND operation_target IS NOT NULL AND operation_target COLLATE "C" ~ '^[0-9a-f]{64}$') OR
    (purpose IN ('register', 'revoke') AND operation_target IS NULL AND NOT verified_by_otp) OR
    (purpose IN ('rbac_grant', 'rbac_revoke', 'membership_status', 'invitation_create', 'invitation_revoke',
        'activity_cancel', 'activity_archive', 'activity_organizer', 'activity_attendance_override')
        AND operation_target IS NOT NULL AND operation_target COLLATE "C" ~ '^[0-9a-f]{64}$'
        AND (NOT verified_by_otp OR credential_id IS NULL))
);

DROP TABLE oauth_flows, oauth_operation_effects;
ALTER TABLE auth_operations
    DROP CONSTRAINT auth_operations_kind_check,
    ADD CONSTRAINT auth_operations_kind_check CHECK (kind IN ('verify', 'logout', 'abandon', 'passkey_manage'));

ALTER TABLE sessions
    DROP COLUMN oauth_binding_id,
    DROP CONSTRAINT sessions_authentication_method_check,
    ADD CONSTRAINT sessions_authentication_method_check CHECK (authentication_method IN ('email_otp', 'passkey', 'totp'));
DROP TABLE oauth_bindings;

COMMIT;
