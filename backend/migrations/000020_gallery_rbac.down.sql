BEGIN;

SELECT set_config('search_path', format('%I, pg_temp', current_schema()), true);

DELETE FROM role_permissions WHERE permission_id = 'gallery.review';
DELETE FROM permissions WHERE id = 'gallery.review';

ALTER TABLE role_permissions DROP CONSTRAINT role_permissions_check;
ALTER TABLE role_permissions ADD CONSTRAINT role_permissions_check CHECK (
    (role_id = 'membership_admin' AND permission_id IN ('membership.read', 'membership.status.manage',
        'department.assignment.manage', 'audit.membership.read', 'invitation.read', 'invitation.create', 'invitation.revoke')) OR
    (role_id = 'access_admin' AND permission_id IN ('rbac.catalog.read', 'rbac.assignment.read',
        'rbac.assignment.grant', 'rbac.assignment.revoke', 'audit.rbac.read')) OR
    (role_id = 'activity_admin' AND permission_id IN ('activity.manage', 'activity.publish',
        'activity.registration.manage', 'activity.attendance.manage', 'activity.audit.read'))
);
ALTER TABLE permissions DROP CONSTRAINT permissions_id_check;
ALTER TABLE permissions ADD CONSTRAINT permissions_id_check CHECK (id IN (
    'membership.read', 'membership.status.manage', 'department.assignment.manage', 'audit.membership.read',
    'invitation.read', 'invitation.create', 'invitation.revoke',
    'rbac.catalog.read', 'rbac.assignment.read', 'rbac.assignment.grant', 'rbac.assignment.revoke', 'audit.rbac.read',
    'activity.manage', 'activity.publish', 'activity.registration.manage',
    'activity.attendance.manage', 'activity.audit.read'
));

-- Restore the v18 table without deriving independent grants from portal accounts.
-- 恢复 v18 空表，不从门户账户推导独立授权。
CREATE TABLE gallery.access (
    user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    is_member boolean NOT NULL DEFAULT false,
    can_review boolean NOT NULL DEFAULT false
);
REVOKE ALL ON gallery.access FROM PUBLIC;
DO $$
DECLARE
    app_role text := current_setting('gallery.app_role', true);
BEGIN
    IF nullif(app_role, '') IS NOT NULL THEN
        EXECUTE format('GRANT USAGE ON SCHEMA gallery TO %I', app_role);
        EXECUTE format('REVOKE ALL ON gallery.access FROM %I', app_role);
        EXECUTE format('GRANT SELECT ON gallery.access TO %I', app_role);
    END IF;
END $$;

COMMIT;
