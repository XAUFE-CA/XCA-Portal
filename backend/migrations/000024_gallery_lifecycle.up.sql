BEGIN;

SELECT set_config('search_path', format('%I, pg_temp', current_schema()), true);

LOCK TABLE roles, users, memberships, role_assignments, invitations IN ACCESS EXCLUSIVE MODE;
ALTER TABLE roles DROP CONSTRAINT roles_check;
ALTER TABLE roles ADD CONSTRAINT roles_check CHECK (requires_active_member AND (
    (id = 'access_admin' AND NOT web_delegable) OR (id IN ('membership_admin','activity_admin','content_admin') AND web_delegable)));
ALTER TABLE role_assignments
    DROP CONSTRAINT role_assignments_web_grant_check,
    DROP CONSTRAINT role_assignments_web_revoke_check,
    ADD CONSTRAINT role_assignments_web_grant_check CHECK (grant_source <> 'web' OR
        (role_id IN ('membership_admin','activity_admin','content_admin','access_admin') AND granted_by <> user_id)),
    ADD CONSTRAINT role_assignments_web_revoke_check CHECK (revoke_source IS DISTINCT FROM 'web' OR
        (role_id IN ('membership_admin','activity_admin','content_admin','access_admin') AND revoked_by <> user_id));
INSERT INTO roles VALUES ('content_admin', true, true);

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
    WHEN 'role_assignment' THEN role_id IN ('membership_admin', 'access_admin', 'activity_admin', 'content_admin') AND reason IS NOT NULL AND (
        (operation = 'role.granted' AND actor_source IN ('web', 'cli') AND before_state IS NULL AND after_state = 'granted') OR
        (operation IN ('role.bootstrap', 'role.recover') AND role_id = 'access_admin' AND actor_source = 'cli'
            AND before_state IS NULL AND after_state = 'granted') OR
        (operation = 'role.revoked' AND before_state = 'granted' AND after_state = 'revoked'))
    WHEN 'account' THEN operation = 'account.disabled' AND before_state = 'active' AND after_state = 'disabled'
    ELSE false END) IS TRUE);

ALTER TABLE permissions DROP CONSTRAINT permissions_id_check;
ALTER TABLE permissions ADD CONSTRAINT permissions_id_check CHECK (id IN (
    'membership.read', 'membership.status.manage', 'department.assignment.manage', 'audit.membership.read',
    'invitation.read', 'invitation.create', 'invitation.revoke', 'gallery.review', 'gallery.purge', 'gallery.audit.read',
    'rbac.catalog.read', 'rbac.assignment.read', 'rbac.assignment.grant', 'rbac.assignment.revoke', 'audit.rbac.read',
    'activity.manage', 'activity.publish', 'activity.registration.manage',
    'activity.attendance.manage', 'activity.audit.read'
));
ALTER TABLE role_permissions DROP CONSTRAINT role_permissions_check;
UPDATE role_permissions SET role_id = 'content_admin' WHERE permission_id = 'gallery.review';
ALTER TABLE role_permissions ADD CONSTRAINT role_permissions_check CHECK (
    (role_id = 'membership_admin' AND permission_id IN ('membership.read', 'membership.status.manage',
        'department.assignment.manage', 'audit.membership.read', 'invitation.read', 'invitation.create',
        'invitation.revoke')) OR
    (role_id = 'access_admin' AND permission_id IN ('rbac.catalog.read', 'rbac.assignment.read',
        'rbac.assignment.grant', 'rbac.assignment.revoke', 'audit.rbac.read')) OR
    (role_id = 'activity_admin' AND permission_id IN ('activity.manage', 'activity.publish',
        'activity.registration.manage', 'activity.attendance.manage', 'activity.audit.read')) OR
    (role_id = 'content_admin' AND permission_id IN ('gallery.review', 'gallery.purge', 'gallery.audit.read'))
);
INSERT INTO permissions VALUES ('gallery.purge'), ('gallery.audit.read');
INSERT INTO role_permissions VALUES ('content_admin', 'gallery.purge'), ('content_admin', 'gallery.audit.read');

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
            PERFORM FROM role_assignments WHERE user_id = NEW.user_id AND role_id IN ('membership_admin','activity_admin','content_admin')
                AND scope = 'global' AND revoked_at IS NULL FOR SHARE;
            GET DIAGNOSTICS grants = ROW_COUNT;
            IF grants <> 3 THEN
                RAISE EXCEPTION 'access requires all three ordinary grants' USING ERRCODE = 'check_violation';
            END IF;
        END IF;
    END IF;
    IF actor IS NOT NULL THEN
        PERFORM FROM users u JOIN memberships m ON m.user_id = u.id
            JOIN role_permissions p ON p.role_id = 'access_admin' AND p.permission_id = required_permission
            JOIN role_assignments a ON a.user_id = u.id AND a.scope = 'global' AND a.revoked_at IS NULL
            WHERE u.id = actor AND u.status = 'active' AND m.status = 'active'
                AND a.role_id IN ('access_admin','activity_admin','content_admin','membership_admin') FOR SHARE;
        GET DIAGNOSTICS grants = ROW_COUNT;
        IF grants <> 4 THEN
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
        AND a.revoked_at IS NULL AND a.role_id IN ('access_admin','activity_admin','content_admin','membership_admin') HAVING count(*) = 4)
    AND NOT EXISTS (
        SELECT FROM role_assignments a JOIN users u ON u.id = a.user_id JOIN memberships m ON m.user_id = a.user_id
        JOIN role_assignments b ON b.user_id = a.user_id AND b.role_id = 'activity_admin' AND b.revoked_at IS NULL
        JOIN role_assignments c ON c.user_id = a.user_id AND c.role_id = 'membership_admin' AND c.revoked_at IS NULL
        JOIN role_assignments d ON d.user_id = a.user_id AND d.role_id = 'content_admin' AND d.revoked_at IS NULL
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
        WHERE user_id = NEW.user_id AND role_id IN ('membership_admin', 'activity_admin', 'content_admin') AND revoked_at IS NULL;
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
    FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.role_id IN ('membership_admin','activity_admin','content_admin'))
    EXECUTE FUNCTION rbac_end_access();

-- Keep the original role list on pre-split invitations; never reinterpret it as a larger bundle.
-- 旧邀请保留签发时的角色集合，不按新版角色组扩权。
ALTER TABLE invitations
    DROP CONSTRAINT invitations_roles_check,
    ADD COLUMN approval_content_id uuid REFERENCES role_assignments(id),
    ADD CONSTRAINT invitations_roles_check CHECK (
        (roles = '{}' AND approval_access_id IS NULL AND approval_activity_id IS NULL AND approval_content_id IS NULL) OR
        (account_type = 'member' AND approval_access_id IS NOT NULL AND approval_activity_id IS NOT NULL AND (
            (approval_content_id IS NULL AND roles IN (
                ARRAY['membership_admin'], ARRAY['activity_admin'], ARRAY['activity_admin','membership_admin'],
                ARRAY['access_admin','activity_admin','membership_admin'])) OR
            (approval_content_id IS NOT NULL AND roles IN (
                ARRAY['membership_admin'], ARRAY['activity_admin'], ARRAY['content_admin'],
                ARRAY['activity_admin','content_admin','membership_admin'],
                ARRAY['access_admin','activity_admin','content_admin','membership_admin'])))));

CREATE OR REPLACE FUNCTION invitation_guard_roles() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    access_id uuid;
    activity_id uuid;
    content_id uuid;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF (NEW.roles, NEW.approval_access_id, NEW.approval_activity_id, NEW.approval_content_id) IS DISTINCT FROM
           (OLD.roles, OLD.approval_access_id, OLD.approval_activity_id, OLD.approval_content_id) THEN
            RAISE EXCEPTION 'invitation roles cannot be rewritten' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.used_at IS NULL OR OLD.used_at IS NOT NULL THEN
            RETURN NEW;
        END IF;
        IF OLD.approval_content_id IS NULL AND 'access_admin' = ANY(OLD.roles) THEN
            RAISE EXCEPTION 'legacy global invitation must be reissued' USING ERRCODE = 'check_violation';
        END IF;
    ELSIF NEW.approval_access_id IS NOT NULL OR NEW.approval_activity_id IS NOT NULL OR NEW.approval_content_id IS NOT NULL THEN
        RAISE EXCEPTION 'approval identifiers are server managed' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.roles = '{}' THEN
        RETURN NEW;
    END IF;
    SELECT a.id, b.id, c.id INTO access_id, activity_id, content_id FROM role_assignments original
        JOIN role_assignments a ON a.user_id = original.user_id AND a.role_id = 'access_admin'
        JOIN role_assignments b ON b.user_id = original.user_id AND b.role_id = 'activity_admin'
        JOIN role_assignments c ON c.user_id = original.user_id AND c.role_id = 'content_admin'
        JOIN role_permissions p ON p.role_id = a.role_id AND p.permission_id = 'rbac.assignment.grant'
        WHERE original.id = NEW.approval_assignment_id AND a.scope = 'global' AND b.scope = 'global' AND c.scope = 'global'
            AND a.revoked_at IS NULL AND b.revoked_at IS NULL AND c.revoked_at IS NULL FOR SHARE OF a, b, c, p;
    IF NOT FOUND OR (TG_OP = 'UPDATE' AND ((access_id, activity_id) IS DISTINCT FROM
        (OLD.approval_access_id, OLD.approval_activity_id) OR
        (OLD.approval_content_id IS NOT NULL AND content_id <> OLD.approval_content_id))) THEN
        RAISE EXCEPTION 'invitation role approval unavailable' USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'INSERT' THEN
        NEW.approval_access_id := access_id;
        NEW.approval_activity_id := activity_id;
        NEW.approval_content_id := content_id;
    END IF;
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
    OR (NEW.roles <> '{}' AND 3 + (NEW.approval_content_id IS NOT NULL)::int <> (SELECT count(*) FROM role_assignments WHERE user_id = creator
        AND id IN (NEW.approval_assignment_id, NEW.approval_activity_id, NEW.approval_access_id, NEW.approval_content_id) AND revoked_at IS NULL)) THEN
        RAISE EXCEPTION 'invitation role activation is incomplete' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;

-- Only a previously complete global administrator keeps full access. Other grants cannot imply purge consent.
-- 仅为原有完整全局管理员补齐内容角色，不能从普通角色推定永久删除授权。
INSERT INTO role_assignments(user_id, role_id, scope, grant_source, grant_operator, grant_reason)
SELECT a.user_id, 'content_admin', 'global', 'cli', 'migration-v24', 'preserve existing global administrator'
FROM role_assignments a JOIN users u ON u.id = a.user_id JOIN memberships m ON m.user_id = a.user_id
WHERE a.scope = 'global' AND a.revoked_at IS NULL AND u.status = 'active' AND m.status = 'active'
    AND a.role_id IN ('access_admin','activity_admin','membership_admin')
GROUP BY a.user_id HAVING count(*) = 3;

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

ALTER TABLE gallery.projects
    ADD COLUMN revision_of uuid REFERENCES gallery.projects(id),
    ADD COLUMN root_id uuid REFERENCES gallery.projects(id),
    ADD COLUMN cover_source_id uuid REFERENCES gallery.projects(id),
    ADD COLUMN purge_at timestamptz,
    ADD COLUMN purged_at timestamptz;

CREATE UNIQUE INDEX gallery_pending_revision ON gallery.projects (revision_of)
    WHERE status = 'pending' AND revision_of IS NOT NULL;
CREATE INDEX gallery_cover_source ON gallery.projects (cover_source_id)
    WHERE cover_source_id IS NOT NULL;
CREATE INDEX gallery_due_purge ON gallery.projects (purge_at) WHERE purge_at IS NOT NULL;
CREATE INDEX gallery_successors ON gallery.projects (revision_of) WHERE revision_of IS NOT NULL;

ALTER TABLE gallery.reviews ADD COLUMN event_id uuid NOT NULL DEFAULT gen_random_uuid();

CREATE TABLE gallery.author_actions (
    project_id uuid NOT NULL REFERENCES gallery.projects(id),
    author_id uuid NOT NULL REFERENCES public.users(id),
    action text NOT NULL CHECK (action IN ('trash', 'restore', 'cancel_submission', 'purge', 'auto_purge')),
    acted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    event_id uuid NOT NULL DEFAULT gen_random_uuid()
);

CREATE TABLE gallery.admin_purges (
    project_id uuid PRIMARY KEY REFERENCES gallery.projects(id),
    actor_id uuid NOT NULL REFERENCES public.users(id),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 240 AND reason !~ '^[[:space:]]|[[:space:]]$'),
    purged_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    event_id uuid NOT NULL DEFAULT gen_random_uuid()
);
CREATE UNIQUE INDEX reviews_cursor ON gallery.reviews (reviewed_at DESC, event_id DESC);
CREATE UNIQUE INDEX author_actions_cursor ON gallery.author_actions (acted_at DESC, event_id DESC);
CREATE UNIQUE INDEX admin_purges_cursor ON gallery.admin_purges (purged_at DESC, event_id DESC);
REVOKE ALL ON gallery.reviews, gallery.author_actions, gallery.admin_purges FROM PUBLIC;

CREATE FUNCTION gallery.purge_trash() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
    WITH RECURSIVE due AS (
        SELECT id, author_id, status, revision_of FROM gallery.projects
        WHERE purge_at <= statement_timestamp() AND purged_at IS NULL AND status IN ('rejected', 'withdrawn')
        ORDER BY purge_at LIMIT 100 FOR UPDATE SKIP LOCKED
    ), logged AS (
        INSERT INTO gallery.author_actions (project_id, author_id, action)
        SELECT id, author_id, 'auto_purge' FROM due
    ), history AS (
        SELECT * FROM due
        UNION
        SELECT p.id, p.author_id, p.status, p.revision_of
        FROM history h JOIN gallery.projects p ON p.id = h.revision_of AND p.author_id = h.author_id
        WHERE h.status = 'withdrawn' AND p.status = 'withdrawn' AND p.purged_at IS NULL
    )
    UPDATE gallery.projects p SET content = '{}', purged_at = statement_timestamp(), purge_at = NULL
    FROM history h WHERE p.id = h.id;
END;

CREATE FUNCTION gallery.purge_project(uuid, uuid, text) RETURNS SETOF uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
    WITH RECURSIVE target AS (
        SELECT id, author_id, status, revision_of, purge_at FROM gallery.projects
        WHERE id = $1 AND author_id = $2 AND status IN ('rejected', 'withdrawn')
            AND purge_at IS NOT NULL AND purged_at IS NULL
            AND $3 <> '' AND content->'name' = to_jsonb($3)
        FOR UPDATE
    ), history AS (
        SELECT id, author_id, status, revision_of FROM target WHERE purge_at > clock_timestamp()
        UNION
        SELECT p.id, p.author_id, p.status, p.revision_of
        FROM history h JOIN gallery.projects p ON p.id = h.revision_of AND p.author_id = h.author_id
        WHERE h.status = 'withdrawn' AND p.status = 'withdrawn' AND p.purged_at IS NULL
    )
    UPDATE gallery.projects p SET content = '{}', purged_at = statement_timestamp(), purge_at = NULL
    FROM history h WHERE p.id = h.id
    RETURNING p.id;
END;

CREATE FUNCTION gallery.admin_purge_project(uuid, text) RETURNS SETOF uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM 1 FROM gallery.projects WHERE id = $1 AND status = 'withdrawn' AND purged_at IS NULL
        AND $2 <> '' AND content->'name' = to_jsonb($2) FOR UPDATE;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    -- A concurrent revision can commit while we wait for the base lock. Check successors in a new snapshot.
    -- 等待原稿行锁期间可能有修订提交，取得锁后用新快照核对后继版本。
    RETURN QUERY
    WITH RECURSIVE history AS (
        SELECT id, author_id, revision_of FROM gallery.projects
        WHERE id = $1 AND (purge_at IS NULL OR purge_at > clock_timestamp())
            AND NOT EXISTS (SELECT FROM gallery.projects WHERE revision_of = $1 AND status IN ('pending', 'approved', 'withdrawn'))
        UNION
        SELECT p.id, p.author_id, p.revision_of
        FROM history h JOIN gallery.projects p ON p.id = h.revision_of AND p.author_id = h.author_id
        WHERE p.status = 'withdrawn' AND p.purged_at IS NULL
    )
    UPDATE gallery.projects p SET content = '{}', purged_at = statement_timestamp(), purge_at = NULL
    FROM history h WHERE p.id = h.id AND p.purged_at IS NULL
    RETURNING p.id;
END $$;
REVOKE ALL ON FUNCTION gallery.purge_trash(), gallery.purge_project(uuid, uuid, text),
    gallery.admin_purge_project(uuid, text) FROM PUBLIC;

DO $$
DECLARE
    app_role text := current_setting('gallery.app_role', true);
BEGIN
    IF nullif(app_role, '') IS NOT NULL THEN
        EXECUTE format('GRANT UPDATE (purge_at) ON gallery.projects TO %I', app_role);
        EXECUTE format('REVOKE ALL ON gallery.reviews, gallery.author_actions, gallery.admin_purges FROM %I', app_role);
        EXECUTE format('GRANT SELECT, INSERT ON gallery.reviews, gallery.author_actions, gallery.admin_purges TO %I', app_role);
        EXECUTE format('GRANT EXECUTE ON FUNCTION gallery.purge_trash(), gallery.purge_project(uuid, uuid, text),
            gallery.admin_purge_project(uuid, text) TO %I', app_role);
    END IF;
END $$;

COMMIT;
