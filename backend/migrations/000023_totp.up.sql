BEGIN;

ALTER TABLE sessions
    DROP CONSTRAINT sessions_authentication_method_check,
    ADD CONSTRAINT sessions_authentication_method_check CHECK (authentication_method IN ('email_otp', 'passkey', 'totp'));

CREATE TABLE totp_credentials (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
    sealed_secret bytea NOT NULL CHECK (octet_length(sealed_secret) = 48),
    setup_session_id uuid,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    confirmed_at timestamptz,
    last_step bigint,
    recovery_digests bytea[] NOT NULL DEFAULT '{}',
    CONSTRAINT totp_credentials_state CHECK (
        (setup_session_id IS NOT NULL AND confirmed_at IS NULL AND last_step IS NULL
            AND cardinality(recovery_digests) = 0) OR
        (setup_session_id IS NULL AND confirmed_at IS NOT NULL AND last_step IS NOT NULL
            AND cardinality(recovery_digests) <= 10)
    )
);
REVOKE ALL ON totp_credentials FROM PUBLIC;

ALTER TABLE passkey_step_up
    ADD COLUMN totp_id uuid REFERENCES totp_credentials(id) ON DELETE CASCADE,
    ADD CONSTRAINT passkey_step_up_totp CHECK (
        totp_id IS NULL OR (operation_target IS NOT NULL AND credential_id IS NULL
            AND NOT verified_by_otp AND purpose <> 'oidc_reauth')
    );

ALTER TABLE activity_attendance
    DROP CONSTRAINT activity_attendance_verification_method_check,
    ADD CONSTRAINT activity_attendance_verification_method_check CHECK (
        verification_method IN ('qr', 'code', 'qr_passkey', 'code_passkey', 'manual', 'qr_totp', 'code_totp')
    );

COMMIT;
