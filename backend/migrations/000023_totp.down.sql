BEGIN;

LOCK TABLE sessions, passkey_step_up, totp_credentials, activity_attendance IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM totp_credentials) OR
       EXISTS (SELECT FROM activity_attendance WHERE verification_method IN ('qr_totp', 'code_totp')) THEN
        RAISE EXCEPTION 'TOTP credentials or attendance records require migration 000023';
    END IF;
END $$;

ALTER TABLE activity_attendance
    DROP CONSTRAINT activity_attendance_verification_method_check,
    ADD CONSTRAINT activity_attendance_verification_method_check CHECK (
        verification_method IN ('qr', 'code', 'qr_passkey', 'code_passkey', 'manual')
    );

ALTER TABLE passkey_step_up DROP COLUMN totp_id;
DROP TABLE totp_credentials;

UPDATE sessions SET authentication_method = NULL WHERE authentication_method = 'totp';
ALTER TABLE sessions
    DROP CONSTRAINT sessions_authentication_method_check,
    ADD CONSTRAINT sessions_authentication_method_check CHECK (authentication_method IN ('email_otp', 'passkey'));

COMMIT;
