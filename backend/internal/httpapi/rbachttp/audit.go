package rbachttp

import (
	"net/http"
	"strings"

	az "github.com/XAUFE-CA/XCA-Portal/backend/internal/authorization"
)

const AuditPath = "/api/v1/admin/audit"
const GalleryAuditPath = "/api/v1/gallery/audit"
const OverviewPath = "/api/v1/admin/overview"

func auditDetailID(path string) (string, bool) {
	id, ok := strings.CutPrefix(path, AuditPath+"/")
	return id, ok && id != "" && !strings.ContainsRune(id, '/')
}

func (h *handler) auditList(w http.ResponseWriter, r *http.Request, token string) {
	values, err := boundedQueryValues(r.URL.RawQuery, 4096, "domain", "operation", "actor_id", "operator",
		"target_type", "target_user_id", "role_assignment_id", "department_assignment_id",
		"correlation_id", "event_id", "invitation_id", "actor_source", "from", "to", "cursor", "limit")
	if err != nil {
		respond(w, 0, nil, err)
		return
	}
	limit, err := pageLimit(values)
	if err != nil {
		respond(w, 0, nil, err)
		return
	}
	filter := az.AuditFilter{
		Domain: values.Get("domain"), Operation: values.Get("operation"),
		ActorID: values.Get("actor_id"), Operator: values.Get("operator"),
		ActorSource: values.Get("actor_source"), InvitationID: values.Get("invitation_id"),
		TargetType: values.Get("target_type"), TargetUserID: values.Get("target_user_id"),
		RoleAssignmentID: values.Get("role_assignment_id"), DepartmentAssignmentID: values.Get("department_assignment_id"),
		CorrelationID: values.Get("correlation_id"), EventID: values.Get("event_id"),
		From: values.Get("from"), To: values.Get("to"), Cursor: values.Get("cursor"), Limit: limit,
	}
	data, err := h.service.Audit(r.Context(), token, filter)
	respond(w, http.StatusOK, data, err)
}

func (h *handler) galleryAudit(w http.ResponseWriter, r *http.Request, token string) {
	values, err := queryValues(r.URL.RawQuery, "project_id", "actor_id", "operation", "from", "to", "cursor", "limit")
	if err != nil || len(r.Header.Values("X-XCA-Expected-User")) != 1 {
		respond(w, 0, nil, az.ErrInvalid)
		return
	}
	limit, err := pageLimit(values)
	if err != nil {
		respond(w, 0, nil, err)
		return
	}
	page, err := az.WithAuthorizedRead(r.Context(), h.service, token, az.GalleryAuditRead, az.Global(), func(tx az.ReadTx) (az.GalleryAuditPage, error) {
		return tx.GalleryAudit(az.GalleryAuditFilter{
			ProjectID: values.Get("project_id"), ActorID: values.Get("actor_id"), Operation: values.Get("operation"),
			From: values.Get("from"), To: values.Get("to"), Cursor: values.Get("cursor"), Limit: limit,
		})
	})
	respond(w, http.StatusOK, page, err)
}
