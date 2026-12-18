BEGIN;

SELECT set_config('search_path', format('%I, pg_temp', current_schema()), true);

ALTER TABLE permissions DROP CONSTRAINT permissions_id_check;
ALTER TABLE permissions ADD CONSTRAINT permissions_id_check CHECK (id IN (
    'membership.read', 'membership.status.manage', 'department.assignment.manage', 'audit.membership.read',
    'invitation.read', 'invitation.create', 'invitation.revoke', 'gallery.review',
    'rbac.catalog.read', 'rbac.assignment.read', 'rbac.assignment.grant', 'rbac.assignment.revoke', 'audit.rbac.read',
    'activity.manage', 'activity.publish', 'activity.registration.manage',
    'activity.attendance.manage', 'activity.audit.read'
));
ALTER TABLE role_permissions DROP CONSTRAINT role_permissions_check;
ALTER TABLE role_permissions ADD CONSTRAINT role_permissions_check CHECK (
    (role_id = 'membership_admin' AND permission_id IN ('membership.read', 'membership.status.manage',
        'department.assignment.manage', 'audit.membership.read', 'invitation.read', 'invitation.create',
        'invitation.revoke', 'gallery.review')) OR
    (role_id = 'access_admin' AND permission_id IN ('rbac.catalog.read', 'rbac.assignment.read',
        'rbac.assignment.grant', 'rbac.assignment.revoke', 'audit.rbac.read')) OR
    (role_id = 'activity_admin' AND permission_id IN ('activity.manage', 'activity.publish',
        'activity.registration.manage', 'activity.attendance.manage', 'activity.audit.read'))
);
INSERT INTO permissions VALUES ('gallery.review');
INSERT INTO role_permissions VALUES ('membership_admin', 'gallery.review');

-- Gallery flags never confer portal membership or administrative roles.
-- 创意大厅的旧授权不能授予门户成员资格或管理角色。
DROP TABLE gallery.access;

COMMIT;
