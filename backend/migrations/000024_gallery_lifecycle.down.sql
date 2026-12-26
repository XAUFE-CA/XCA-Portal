BEGIN;

SELECT set_config('search_path', format('%I, pg_temp', current_schema()), true);
LOCK TABLE roles, users, memberships, role_assignments, invitations, passkey_step_up,
    gallery.projects, gallery.reviews, gallery.author_actions, gallery.admin_purges IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM gallery.projects WHERE revision_of IS NOT NULL OR root_id IS NOT NULL
               OR cover_source_id IS NOT NULL OR purge_at IS NOT NULL OR purged_at IS NOT NULL)
       OR EXISTS (SELECT FROM gallery.author_actions)
       OR EXISTS (SELECT FROM gallery.admin_purges)
       OR EXISTS (SELECT FROM role_assignments WHERE role_id = 'content_admin')
       OR EXISTS (SELECT FROM invitations WHERE approval_content_id IS NOT NULL)
       OR EXISTS (SELECT FROM passkey_step_up WHERE purpose = 'gallery_purge') THEN
        RAISE EXCEPTION 'gallery lifecycle records or proofs require migration 000024';
    END IF;
END $$;

DROP FUNCTION gallery.admin_purge_project(uuid, text), gallery.purge_project(uuid, uuid, text), gallery.purge_trash();
DROP TABLE gallery.admin_purges, gallery.author_actions;
ALTER TABLE gallery.reviews DROP COLUMN event_id;
ALTER TABLE gallery.projects
    DROP COLUMN purged_at,
    DROP COLUMN purge_at,
    DROP COLUMN cover_source_id,
    DROP COLUMN root_id,
    DROP COLUMN revision_of;

ALTER TABLE passkey_step_up DROP CONSTRAINT passkey_step_up_intent;
ALTER TABLE passkey_step_up ADD CONSTRAINT passkey_step_up_intent CHECK (
    (purpose IN ('oidc_reauth', 'activity_checkin', 'rbac_full_admin', 'invitation_full_admin')
        AND NOT verified_by_otp AND operation_target IS NOT NULL AND operation_target COLLATE "C" ~ '^[0-9a-f]{64}$') OR
    (purpose IN ('register', 'revoke') AND operation_target IS NULL AND NOT verified_by_otp) OR
    (purpose IN ('rbac_grant', 'rbac_revoke', 'membership_status', 'invitation_create', 'invitation_revoke',
        'activity_cancel', 'activity_archive', 'activity_organizer', 'activity_attendance_override')
        AND operation_target IS NOT NULL AND operation_target COLLATE "C" ~ '^[0-9a-f]{64}$'
        AND (NOT verified_by_otp OR credential_id IS NULL))
);

DELETE FROM role_permissions WHERE permission_id IN ('gallery.purge', 'gallery.audit.read');
DELETE FROM permissions WHERE id IN ('gallery.purge', 'gallery.audit.read');
ALTER TABLE permissions DROP CONSTRAINT permissions_id_check;
ALTER TABLE permissions ADD CONSTRAINT permissions_id_check CHECK (id IN (
    'membership.read', 'membership.status.manage', 'department.assignment.manage', 'audit.membership.read',
    'invitation.read', 'invitation.create', 'invitation.revoke', 'gallery.review',
    'rbac.catalog.read', 'rbac.assignment.read', 'rbac.assignment.grant', 'rbac.assignment.revoke', 'audit.rbac.read',
    'activity.manage', 'activity.publish', 'activity.registration.manage',
    'activity.attendance.manage', 'activity.audit.read'
));
ALTER TABLE role_permissions DROP CONSTRAINT role_permissions_check;
UPDATE role_permissions SET role_id = 'membership_admin' WHERE permission_id = 'gallery.review';
ALTER TABLE role_permissions ADD CONSTRAINT role_permissions_check CHECK (
    (role_id = 'membership_admin' AND permission_id IN ('membership.read', 'membership.status.manage',
        'department.assignment.manage', 'audit.membership.read', 'invitation.read', 'invitation.create',
        'invitation.revoke', 'gallery.review')) OR
    (role_id = 'access_admin' AND permission_id IN ('rbac.catalog.read', 'rbac.assignment.read',
        'rbac.assignment.grant', 'rbac.assignment.revoke', 'audit.rbac.read')) OR
    (role_id = 'activity_admin' AND permission_id IN ('activity.manage', 'activity.publish',
        'activity.registration.manage', 'activity.attendance.manage', 'activity.audit.read'))
);

ALTER TABLE invitations DROP CONSTRAINT invitations_roles_check, DROP COLUMN approval_content_id;
ALTER TABLE invitations ADD CONSTRAINT invitations_roles_check CHECK (
        (roles = '{}' AND approval_access_id IS NULL AND approval_activity_id IS NULL) OR
        (account_type = 'member' AND approval_access_id IS NOT NULL AND approval_activity_id IS NOT NULL AND roles IN (
            ARRAY['membership_admin'], ARRAY['activity_admin'], ARRAY['activity_admin','membership_admin'],
            ARRAY['access_admin','activity_admin','membership_admin'])));

CREATE OR REPLACE FUNCTION invitation_guard_roles() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    access_id uuid;
    activity_id uuid;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF (NEW.roles, NEW.approval_access_id, NEW.approval_activity_id) IS DISTINCT FROM
           (OLD.roles, OLD.approval_access_id, OLD.approval_activity_id) THEN
            RAISE EXCEPTION 'invitation roles cannot be rewritten' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.used_at IS NULL OR OLD.used_at IS NOT NULL THEN
            RETURN NEW;
        END IF;
    ELSIF NEW.approval_access_id IS NOT NULL OR NEW.approval_activity_id IS NOT NULL THEN
        RAISE EXCEPTION 'approval identifiers are server managed' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.roles = '{}' THEN
        RETURN NEW;
    END IF;
    SELECT a.id, b.id INTO access_id, activity_id FROM role_assignments original
        JOIN role_assignments a ON a.user_id = original.user_id AND a.role_id = 'access_admin'
        JOIN role_assignments b ON b.user_id = original.user_id AND b.role_id = 'activity_admin'
        JOIN role_permissions p ON p.role_id = a.role_id AND p.permission_id = 'rbac.assignment.grant'
        WHERE original.id = NEW.approval_assignment_id AND a.scope = 'global' AND b.scope = 'global'
            AND a.revoked_at IS NULL AND b.revoked_at IS NULL FOR SHARE OF a, b, p;
    IF NOT FOUND OR (TG_OP = 'UPDATE' AND (access_id, activity_id) IS DISTINCT FROM
        (OLD.approval_access_id, OLD.approval_activity_id)) THEN
        RAISE EXCEPTION 'invitation role approval unavailable' USING ERRCODE = 'check_violation';
    END IF;
    NEW.approval_access_id := access_id;
    NEW.approval_activity_id := activity_id;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION invitation_require_roles() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    creator uuid;
    approval_reason text;
    activation uuid;
BEGIN
    SELECT issued.actor_id, issued.reason, consumed.correlation_id INTO creator, approval_reason, activation
        FROM audit_events issued JOIN audit_events consumed USING (invitation_id)
        WHERE issued.invitation_id = NEW.id AND issued.operation = 'invitation.created' AND issued.actor_source = 'web'
          AND consumed.operation = 'invitation.used' AND consumed.target_user_id = NEW.user_id;
    IF activation IS NULL OR NEW.roles IS DISTINCT FROM ARRAY(
        SELECT CASE WHEN e.id IS NOT NULL THEN a.role_id END FROM role_assignments a
        LEFT JOIN audit_events e ON e.role_assignment_id = a.id AND e.role_id = a.role_id AND e.operation = 'role.granted'
            AND e.correlation_id = activation AND e.target_user_id = NEW.user_id AND e.actor_source = 'web'
            AND e.actor_id = creator AND e.reason = approval_reason
        WHERE a.user_id = NEW.user_id AND a.revoked_at IS NULL ORDER BY a.role_id COLLATE "C"
    ) OR cardinality(NEW.roles) <> (SELECT count(*) FROM audit_events WHERE correlation_id = activation
        AND target_user_id = NEW.user_id AND operation IN ('role.granted','role.bootstrap','role.recover'))
    OR (NEW.roles <> '{}' AND 3 <> (SELECT count(*) FROM role_assignments WHERE user_id = creator
        AND id IN (NEW.approval_assignment_id, NEW.approval_activity_id, NEW.approval_access_id) AND revoked_at IS NULL)) THEN
        RAISE EXCEPTION 'invitation role activation is incomplete' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION rbac_guard_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    actor uuid;
    required_permission text;
     grants integer;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF (OLD.id, OLD.user_id, OLD.role_id, OLD.scope, OLD.granted_by, OLD.grant_operator,
            OLD.grant_source, OLD.grant_reason, OLD.granted_at) IS DISTINCT FROM
           (NEW.id, NEW.user_id, NEW.role_id, NEW.scope, NEW.granted_by, NEW.grant_operator,
            NEW.grant_source, NEW.grant_reason, NEW.granted_at) OR
           (OLD.revoked_at IS NOT NULL AND OLD IS DISTINCT FROM NEW) THEN
            RAISE EXCEPTION 'role assignment history cannot be rewritten' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.revoked_at IS NULL OR OLD.revoked_at IS NOT NULL OR NEW.revoke_source <> 'web' THEN
            RETURN NEW;
        END IF;
        IF NEW.role_id = 'access_admin' AND pg_trigger_depth() = 1 THEN
            RAISE EXCEPTION 'access cannot be revoked directly on the web' USING ERRCODE = 'check_violation';
        END IF;
        actor := NEW.revoked_by;
        required_permission := 'rbac.assignment.revoke';
    ELSE
        IF NEW.revoked_at IS NOT NULL THEN
            RAISE EXCEPTION 'new assignments must be open' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.grant_source <> 'web' AND NEW.role_id <> 'access_admin' THEN
            RETURN NEW;
        END IF;
        actor := NEW.granted_by;
        required_permission := 'rbac.assignment.grant';
    END IF;

    PERFORM FROM roles WHERE id = 'access_admin' FOR UPDATE;
    IF TG_OP = 'INSERT' THEN
        PERFORM FROM users u JOIN memberships m ON m.user_id = u.id
            WHERE u.id = NEW.user_id AND u.status = 'active' AND m.status = 'active' FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'ineligible role recipient' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.role_id = 'access_admin' THEN
            PERFORM FROM role_assignments WHERE user_id = NEW.user_id AND role_id IN ('membership_admin','activity_admin')
                AND scope = 'global' AND revoked_at IS NULL FOR SHARE;
            GET DIAGNOSTICS grants = ROW_COUNT;
            IF grants <> 2 THEN
                RAISE EXCEPTION 'access requires both ordinary grants' USING ERRCODE = 'check_violation';
            END IF;
        END IF;
    END IF;
    IF actor IS NOT NULL THEN
        PERFORM FROM users u JOIN memberships m ON m.user_id = u.id
            JOIN role_permissions p ON p.role_id = 'access_admin' AND p.permission_id = required_permission
            JOIN role_assignments a ON a.user_id = u.id AND a.scope = 'global' AND a.revoked_at IS NULL
            WHERE u.id = actor AND u.status = 'active' AND m.status = 'active'
                AND a.role_id IN ('access_admin','activity_admin','membership_admin') FOR SHARE;
        GET DIAGNOSTICS grants = ROW_COUNT;
        IF grants <> 3 THEN
            RAISE EXCEPTION 'web role changes require a global administrator' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION rbac_guard_last_full() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    subject uuid;
BEGIN
    IF TG_TABLE_NAME = 'users' THEN
        subject := OLD.id;
    ELSE
        subject := OLD.user_id;
    END IF;
    IF TG_TABLE_NAME = 'memberships' THEN
        IF TG_OP = 'DELETE' OR NEW.user_id <> OLD.user_id OR (OLD.status = 'active' AND NEW.status = 'pending') THEN
            RAISE EXCEPTION 'membership identity or history cannot be rewritten' USING ERRCODE = 'check_violation';
        END IF;
        IF OLD.status <> 'active' OR NEW.status = 'active' THEN
            RETURN NEW;
        END IF;
    END IF;

    PERFORM FROM roles WHERE id = 'access_admin' FOR UPDATE;
    IF EXISTS (SELECT FROM role_assignments a JOIN users u ON u.id = a.user_id JOIN memberships m ON m.user_id = u.id
        WHERE a.user_id = subject AND u.status = 'active' AND m.status = 'active' AND a.scope = 'global'
        AND a.revoked_at IS NULL AND a.role_id IN ('access_admin','activity_admin','membership_admin') HAVING count(*) = 3)
    AND NOT EXISTS (
        SELECT FROM role_assignments a JOIN users u ON u.id = a.user_id JOIN memberships m ON m.user_id = a.user_id
        JOIN role_assignments b ON b.user_id = a.user_id AND b.role_id = 'activity_admin' AND b.revoked_at IS NULL
        JOIN role_assignments c ON c.user_id = a.user_id AND c.role_id = 'membership_admin' AND c.revoked_at IS NULL
        WHERE a.role_id = 'access_admin' AND a.revoked_at IS NULL AND a.user_id <> subject
            AND u.status = 'active' AND m.status = 'active' FOR SHARE) THEN
        RAISE EXCEPTION 'last_full_admin' USING ERRCODE = 'check_violation', CONSTRAINT = 'last_full_admin';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION rbac_end_membership_assignments() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF NEW.status IN ('suspended', 'left') AND NEW.status IS DISTINCT FROM OLD.status THEN
        UPDATE role_assignments SET revoked_at = clock_timestamp(),
            revoke_source = 'membership_lifecycle', revoke_reason = 'membership ' || NEW.status
        WHERE user_id = NEW.user_id AND role_id IN ('membership_admin', 'activity_admin') AND revoked_at IS NULL;
        UPDATE activity_organizers SET revoked_at = clock_timestamp(),
            revoke_source = 'membership_lifecycle', revoke_reason = 'membership ' || NEW.status
        WHERE user_id = NEW.user_id AND revoked_at IS NULL;
        UPDATE activity_projection_tokens SET revoked_at = clock_timestamp(),
            revoked_by = NULL, revoke_source = 'issuer_lifecycle'
        WHERE created_by = NEW.user_id AND revoked_at IS NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER rbac_end_access ON role_assignments;
CREATE TRIGGER rbac_end_access AFTER UPDATE OF revoked_at ON role_assignments
    FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.role_id IN ('membership_admin','activity_admin'))
    EXECUTE FUNCTION rbac_end_access();

ALTER TABLE audit_events DROP CONSTRAINT audit_events_operation_check;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_operation_check CHECK ((CASE target_type
    WHEN 'invitation' THEN
        (operation = 'invitation.created' AND before_state IS NULL AND after_state = 'active') OR
        (operation = 'invitation.revoked' AND before_state = 'active' AND after_state = 'revoked') OR
        (operation = 'invitation.used' AND before_state = 'active' AND after_state = 'used'
            AND actor_source = 'web' AND actor_id = target_user_id)
    WHEN 'membership' THEN after_state IN ('pending', 'active', 'suspended', 'left') AND
        ((operation = 'membership.created' AND before_state IS NULL) OR
         (operation = 'membership.status_changed' AND before_state IN ('pending', 'active', 'suspended', 'left')
            AND before_state <> after_state))
    WHEN 'department_assignment' THEN
        (operation = 'department.assigned' AND before_state IS NULL AND after_state = 'assigned') OR
        (operation = 'department.ended' AND before_state = 'assigned' AND after_state = 'ended')
    WHEN 'role_assignment' THEN role_id IN ('membership_admin', 'access_admin', 'activity_admin') AND reason IS NOT NULL AND (
        (operation = 'role.granted' AND actor_source IN ('web', 'cli') AND before_state IS NULL AND after_state = 'granted') OR
        (operation IN ('role.bootstrap', 'role.recover') AND role_id = 'access_admin' AND actor_source = 'cli'
            AND before_state IS NULL AND after_state = 'granted') OR
        (operation = 'role.revoked' AND before_state = 'granted' AND after_state = 'revoked'))
    WHEN 'account' THEN operation = 'account.disabled' AND before_state = 'active' AND after_state = 'disabled'
    ELSE false END) IS TRUE);

DELETE FROM roles WHERE id = 'content_admin';
ALTER TABLE roles DROP CONSTRAINT roles_check;
ALTER TABLE roles ADD CONSTRAINT roles_check CHECK (requires_active_member AND (
    (id = 'access_admin' AND NOT web_delegable) OR (id IN ('membership_admin','activity_admin') AND web_delegable)));
ALTER TABLE role_assignments
    DROP CONSTRAINT role_assignments_web_grant_check,
    DROP CONSTRAINT role_assignments_web_revoke_check,
    ADD CONSTRAINT role_assignments_web_grant_check CHECK (grant_source <> 'web' OR
        (role_id IN ('membership_admin','activity_admin','access_admin') AND granted_by <> user_id)),
    ADD CONSTRAINT role_assignments_web_revoke_check CHECK (revoke_source IS DISTINCT FROM 'web' OR
        (role_id IN ('membership_admin','activity_admin','access_admin') AND revoked_by <> user_id));
COMMIT;
