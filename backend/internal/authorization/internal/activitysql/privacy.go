package activitysql

import (
	"context"
	"slices"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/activity/domain"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/publicname"
	"github.com/jackc/pgx/v5"
)

// Collect one page at a time so a list or passport needs only one name lookup.
// 以页为单位收集，活动列表或参与档案只需一次姓名查询。
type publicText struct {
	publicname.Text
	ids       []string
	optional  []**string
	resources *[]domain.ResourceLink
}

func (p *publicText) add(id string, fields ...*string) {
	p.ids = append(p.ids, id)
	p.Plain = append(p.Plain, fields...)
}

func (p *publicText) optionalLink(link **string) {
	if *link != nil {
		p.optional = append(p.optional, link)
		p.Links = append(p.Links, *link)
	}
}

func (p *publicText) summary(s *domain.ActivitySummary) {
	p.add(s.ID, &s.Title, &s.Summary, &s.OrganizerLabel, &s.Location)
	p.optionalLink(&s.CoverURL)
}

func (p *publicText) checkpoints(marks []domain.CheckpointMark) {
	for i := range marks {
		p.Plain = append(p.Plain, &marks[i].Title)
	}
}

func (p *publicText) detail(d *domain.ActivityDetail) {
	p.summary(&d.ActivitySummary)
	p.optionalLink(&d.OnlineURL)
	p.Markdown = []*string{&d.DescriptionMD, &d.RecapMD}
	for i := range d.Speakers {
		s := &d.Speakers[i]
		p.Plain = append(p.Plain, &s.Role, &s.Bio)
	}
	for i := range d.Agenda {
		a := &d.Agenda[i]
		p.Plain = append(p.Plain, &a.Time, &a.Title, &a.Description)
	}
	p.resources = &d.Resources
	for i := range d.Resources {
		r := &d.Resources[i]
		p.Plain = append(p.Plain, &r.Title, &r.Kind)
		p.Links = append(p.Links, &r.URL)
	}
	for i := range d.Checkpoints {
		p.Plain = append(p.Plain, &d.Checkpoints[i].Title)
	}
	p.checkpoints(d.MyCheckpoints)
}

// Saved names can differ from current profiles and can include external speakers.
// 已保存的姓名可能不同于当前档案，也可能来自外部主讲人。
const matchingNames = `WITH selected AS (
	SELECT speakers, agenda FROM activities WHERE id = ANY($1::text[]::uuid[])
), names AS (
	SELECT real_name AS name FROM account_profiles JOIN memberships USING (user_id)
	UNION ALL SELECT s->>'name' FROM selected, jsonb_array_elements(speakers) s
	UNION ALL SELECT a->>'speaker' FROM selected, jsonb_array_elements(agenda) a
)
SELECT name FROM names WHERE char_length(name) > 1 AND strpos($2, name) > 0
GROUP BY name ORDER BY length(name) DESC`

func (p *publicText) mask(ctx context.Context, tx pgx.Tx) error {
	if len(p.ids) == 0 {
		return nil
	}
	rows, err := tx.Query(ctx, matchingNames, p.ids, p.Sample())
	if err != nil {
		return domain.ErrUnavailable
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return domain.ErrUnavailable
	}
	if len(names) != 0 {
		p.Redact(names)
		for _, link := range p.optional {
			if **link == "" {
				*link = nil
			}
		}
		if p.resources != nil {
			*p.resources = slices.DeleteFunc(*p.resources, func(r domain.ResourceLink) bool { return r.URL == "" })
		}
	}
	return nil
}

func maskActivityText(ctx context.Context, tx pgx.Tx, id string, fields ...*string) error {
	var p publicText
	p.add(id, fields...)
	return p.mask(ctx, tx)
}
