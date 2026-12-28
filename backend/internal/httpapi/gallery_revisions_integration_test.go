//go:build integration

package httpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/gallery"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/media"
)

func TestGalleryAuthorWithdrawal(t *testing.T) {
	f := mediaSetup(t)
	reviewer, reviewerID := f.contentAdmin(t)
	image := receiptID(t, f.check(t, f.author, f.user, "PUT", covers+firstUpload, samplePNG(t, 23), 201))
	var input gallery.Submission
	if err := json.Unmarshal(submission(image), &input); err != nil {
		t.Fatal(err)
	}
	submit := func(n int, base string, want int) string {
		t.Helper()
		input.RevisionOf = base
		input.RequestID = fmt.Sprintf("fa5615f0-8b62-408e-b903-%012d", n)
		input.Project.Version = fmt.Sprint(n)
		data, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		body := f.check(t, f.author, f.user, "POST", projectsPath, data, want)
		var row struct{ ID string }
		if want == 200 && (json.Unmarshal(body, &row) != nil || row.ID == "") {
			t.Fatal("missing project ID")
		}
		return row.ID
	}
	review := func(id, action string, want int) {
		t.Helper()
		data := []byte(fmt.Sprintf(`{"projectId":%q,"decision":%q,"reason":"moderation"}`, id, action))
		f.check(t, reviewer, reviewerID, "POST", reviewsPath, data, want)
	}
	root := submit(1, "", 200)
	review(root, "approved", 204)
	input.ThumbnailImageID = ""
	pending := submit(2, root, 200)
	body := []byte(fmt.Sprintf(`{"projectId":%q,"decision":"author_withdrawn"}`, root))
	f.check(t, f.author, "", "POST", reviewsPath, body, 400)
	f.check(t, f.author, f.managerID, "POST", reviewsPath, body, 401)
	f.check(t, f.manager, f.managerID, "POST", reviewsPath, body, 409)
	f.check(t, nil, "", "GET", images+image, nil, 200)
	f.check(t, f.author, f.user, "POST", reviewsPath, body, 204)
	f.check(t, f.author, f.user, "POST", reviewsPath, body, 409)
	f.check(t, nil, "", "GET", images+image, nil, 404)
	f.check(t, f.author, "", "GET", images+image, nil, 200)
	review(pending, "approved", 409)
	page := f.galleryAudit(t, reviewer, reviewerID, "project_id="+pending+"&operation=publication_withdrawn")
	if len(page.Events) != 1 || page.Events[0].Reason != nil || page.Events[0].ActorID == nil || *page.Events[0].ActorID != f.user {
		t.Fatal("withdrawal of the base was not distinguished from a manual rejection")
	}
	var mine struct{ Projects []gallery.Project }
	err := json.Unmarshal(f.check(t, f.author, "", "GET", "/api/v1/gallery/mine", nil, 200), &mine)
	if err != nil || len(mine.Projects) != 2 || mine.Projects[0].Status != "rejected" ||
		!mine.Projects[1].AuthorWithdrawn || mine.Projects[1].Reason != "" {
		t.Fatalf("author history: %+v %v", mine, err)
	}
	review(submit(3, root, 200), "rejected", 204)
	current := submit(4, root, 200)
	submit(5, root, 409)
	var rows []gallery.Project
	if err := json.Unmarshal(f.check(t, nil, "", "GET", projectsPath, nil, 200), &rows); err != nil || len(rows) != 0 {
		t.Fatal("unreviewed restoration visible")
	}
	review(current, "approved", 204)
	if err := json.Unmarshal(f.check(t, nil, "", "GET", projectsPath, nil, 200), &rows); err != nil ||
		len(rows) != 1 || rows[0].ID != root || rows[0].Version != "4" || rows[0].ThumbnailImage != nil {
		t.Fatalf("restored publication: %+v %v", rows, err)
	}
	review(current, "withdrawn", 204)
	submit(6, root, 409)
	submit(7, current, 409)
}

func TestGalleryAuthorPrivacy(t *testing.T) {
	f := mediaSetup(t)
	reviewer, reviewerID := f.contentAdmin(t)
	var input gallery.Submission
	if err := json.Unmarshal(submission(""), &input); err != nil {
		t.Fatal(err)
	}
	const original = "张明远"
	input.Project.Author = original
	input.Project.Description = original + "和林明合作的工具"
	input.Project.Tags = []string{"林明"}
	input.Project.Repository = "https://example.org/%E6%9E%97%E6%98%8E"
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO account_profiles(user_id,real_name,bio,avatar_style)
		VALUES ($1,'林明','','default')`, f.user); err != nil {
		t.Fatal(err)
	}
	var root string
	if err := f.pool.QueryRow(t.Context(), `INSERT INTO gallery.projects(author_id,request_id,content)
		VALUES ($1,$2,$3) RETURNING id`, f.user, input.RequestID, input.Project).Scan(&root); err != nil {
		t.Fatal(err)
	}
	submit := func(status int) string {
		t.Helper()
		data, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		result := f.check(t, f.author, f.user, "POST", projectsPath, data, status)
		if status != 200 {
			return ""
		}
		var receipt struct{ ID string }
		if err := json.Unmarshal(result, &receipt); err != nil || receipt.ID == "" {
			t.Fatalf("invalid submission receipt: %v", err)
		}
		return receipt.ID
	}
	approve := func(id string) {
		t.Helper()
		data := []byte(fmt.Sprintf(`{"projectId":%q,"decision":"approved"}`, id))
		f.check(t, reviewer, reviewerID, "POST", reviewsPath, data, 204)
	}
	public := func(credit string) {
		t.Helper()
		var projects []gallery.Project
		body := f.check(t, nil, "", "GET", projectsPath, nil, 200)
		if bytes.Contains(body, []byte(original)) || bytes.Contains(body, []byte("林明")) ||
			bytes.Contains(body, []byte(f.user)) || bytes.Contains(body, []byte("cover-author")) {
			t.Fatal("public project exposed private attribution")
		}
		if !bytes.Equal(body, f.check(t, f.author, "", "GET", projectsPath, nil, 200)) {
			t.Fatal("public project changed for a signed-in author")
		}
		if err := json.Unmarshal(body, &projects); err != nil || len(projects) != 1 || projects[0].ID != root ||
			projects[0].Author != credit || projects[0].Previous != nil || projects[0].Repository != "" ||
			projects[0].Tags[0] != "林**" || !strings.Contains(projects[0].Description, "林**合作") {
			t.Fatalf("unexpected public credit: %s, %v", body, err)
		}
	}
	if submit(200) != root {
		t.Fatal("legacy replay created a new project")
	}
	approve(root)
	public("XCA member")
	var mine struct{ Projects []gallery.Project }
	if err := json.Unmarshal(f.check(t, f.author, "", "GET", "/api/v1/gallery/mine", nil, 200), &mine); err != nil ||
		len(mine.Projects) != 1 || mine.Projects[0].Author != original {
		t.Fatalf("private author credit lost: %+v, %v", mine, err)
	}
	input.RequestID = "fa5615f0-8b62-408e-b903-000000000002"
	input.RevisionOf = root
	submit(400)
	input.Project.Author = "Studio_9-Works"
	input.Project.Description = "与林明合作"
	revision := submit(200)
	var queue []gallery.Project
	if err := json.Unmarshal(f.check(t, reviewer, "", "GET", reviewsPath, nil, 200), &queue); err != nil ||
		len(queue) != 1 || queue[0].Author != input.Project.Author || queue[0].Previous == nil || queue[0].Previous.Author != original {
		t.Fatalf("private review comparison lost the original credit: %+v, %v", queue, err)
	}
	public("XCA member")
	approve(revision)
	public(input.Project.Author)
	input.RequestID = "fa5615f0-8b62-408e-b903-000000000003"
	input.RevisionOf = revision
	input.Project.Preview.URL = "https://example.org/林明"
	approve(submit(200))
	got := f.check(t, nil, "", "GET", projectsPath, nil, 200)
	var visible []gallery.Project
	if err := json.Unmarshal(got, &visible); err != nil || len(visible) != 1 || visible[0].Preview.URL != "" || visible[0].Name != input.Project.Name {
		t.Fatalf("only the sensitive preview should be removed: %s, %v", got, err)
	}
}

func TestGalleryRevisions(t *testing.T) {
	f := mediaSetup(t)
	reviewer, reviewerID := f.contentAdmin(t)
	upload := func(key string) string {
		t.Helper()
		return receiptID(t, f.check(t, f.author, f.user, "PUT", covers+key, samplePNG(t, 30), 201))
	}
	body := func(n int, base, image string) []byte {
		t.Helper()
		var input gallery.Submission
		if err := json.Unmarshal(submission(image), &input); err != nil {
			t.Fatal(err)
		}
		input.RequestID = fmt.Sprintf("fa5615f0-8b62-408e-b903-%012d", n)
		input.Project.Name = fmt.Sprintf("Edition %d", n)
		input.RevisionOf = base
		data, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	submit := func(data []byte) string {
		t.Helper()
		var receipt struct{ ID string }
		if err := json.Unmarshal(f.check(t, f.author, f.user, "POST", projectsPath, data, 200), &receipt); err != nil || receipt.ID == "" {
			t.Fatalf("submission: %+v, %v", receipt, err)
		}
		return receipt.ID
	}
	review := func(id, action string, want int) {
		t.Helper()
		data := []byte(fmt.Sprintf(`{"projectId":%q,"decision":%q,"reason":"review"}`, id, action))
		f.check(t, reviewer, reviewerID, "POST", reviewsPath, data, want)
	}
	original := upload(firstUpload)
	root := submit(body(1, "", original))
	review(root, "approved", 204)
	live := func(name, image, publication string) {
		t.Helper()
		var rows []gallery.Project
		err := json.Unmarshal(f.check(t, nil, "", "GET", projectsPath, nil, 200), &rows)
		if err != nil || len(rows) != 1 || rows[0].ID != root || rows[0].Name != name || rows[0].PublicationID != publication ||
			rows[0].ThumbnailImage == nil || rows[0].ThumbnailImage.ImageID != image || rows[0].Previous != nil {
			t.Fatalf("publication: %+v, %v", rows, err)
		}
		f.check(t, nil, "", "GET", images+image, nil, 200)
	}
	edit := body(2, root, "")
	f.check(t, f.manager, f.managerID, "POST", projectsPath, edit, 409)
	second := submit(edit)
	f.check(t, f.author, f.user, "POST", projectsPath, body(3, root, ""), 409)
	live("Edition 1", original, "")
	var pending []gallery.Project
	err := json.Unmarshal(f.check(t, reviewer, "", "GET", reviewsPath, nil, 200), &pending)
	if err != nil || len(pending) != 1 || pending[0].RevisionOf != root || pending[0].Previous == nil || pending[0].Previous.Name != "Edition 1" ||
		pending[0].Previous.ThumbnailImage == nil || pending[0].Previous.ThumbnailImage.ImageID != original {
		t.Fatalf("review comparison: %+v, %v", pending, err)
	}
	review(second, "approved", 204)
	live("Edition 2", original, second)
	if submit(edit) != second {
		t.Fatal("replay did not return approved revision")
	}
	f.check(t, f.author, f.user, "POST", projectsPath, body(4, root, ""), 409)
	review(root, "withdrawn", 409)
	rejected := upload(nextUpload)
	third := submit(body(3, second, rejected))
	f.check(t, nil, "", "GET", images+rejected, nil, 404)
	review(third, "rejected", 204)
	live("Edition 2", original, second)
	f.check(t, f.author, "", "GET", images+rejected, nil, 200)
	var retained bool
	err = f.pool.QueryRow(t.Context(), `SELECT expires_at BETWEEN now()+interval '29 days 23 hours' AND now()+interval '30 days' FROM media.images WHERE id=$1`, rejected).Scan(&retained)
	if err != nil || !retained {
		t.Fatalf("missing retention: %v", err)
	}
	newImage := upload("8ab26f65-27ef-4351-a74a-7fce293a6cb9")
	fourth := submit(body(4, second, newImage))
	live("Edition 2", original, second)
	review(fourth, "approved", 204)
	live("Edition 4", newImage, fourth)
	f.check(t, f.author, "", "GET", images+original, nil, 404)
	if err := media.Volume(f.cfg.Media.Root).Cleanup(t.Context(), f.pool); err != nil {
		t.Fatal(err)
	}
	var state string
	if err := f.pool.QueryRow(t.Context(), `SELECT state FROM media.images WHERE id=$1`, original).Scan(&state); err != nil || state != "deleted" {
		t.Fatalf("old cover: %s %v", state, err)
	}
	fifth := submit(body(5, fourth, ""))
	review(fifth, "approved", 204)
	sixth := submit(body(6, fifth, ""))
	review(fifth, "withdrawn", 204)
	review(sixth, "approved", 409)
	f.check(t, nil, "", "GET", images+newImage, nil, 404)
	var mine struct{ Projects []gallery.Project }
	err = json.Unmarshal(f.check(t, f.author, "", "GET", "/api/v1/gallery/mine", nil, 200), &mine)
	if err != nil || len(mine.Projects) != 6 || mine.Projects[0].Status != "rejected" || mine.Projects[1].Status != "withdrawn" {
		t.Fatalf("history: %+v, %v", mine, err)
	}
}
