package domain

import (
	"testing"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/publicname"
)

func TestMaskedSpeakerName(t *testing.T) {
	for _, tc := range []struct{ name, want string }{
		{"张晓明", "张**"},
		{"林明", "林**"},
		{"欧阳小雨", "欧阳**"},
		{"司马光", "司马**"},
		{"欧阳", "欧**"},
		{"𠮷安", "𠮷**"},
		{"周", "**"},
		{"LinMing", "**"},
		{"Ada Lovelace", "**"},
	} {
		if got := publicname.Mask(tc.name); got != tc.want {
			t.Errorf("Mask(%q) = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestSpeakerVisibilityRequiresActiveMembership(t *testing.T) {
	for _, tc := range []struct {
		viewer          Viewer
		speaker, agenda string
	}{
		{Viewer{}, "林**", "欧阳**"},
		{Viewer{Authenticated: true}, "林**", "欧阳**"},
		{Viewer{Authenticated: true, IsActiveMember: true}, "林明", "欧阳小雨"},
	} {
		detail := ActivityDetail{
			Speakers: []Speaker{{Name: "林明"}},
			Agenda:   []AgendaItem{{Speaker: "欧阳小雨"}, {}},
		}
		detail.ApplySpeakerVisibility(tc.viewer)
		if detail.Speakers[0].Name != tc.speaker || detail.Agenda[0].Speaker != tc.agenda || detail.Agenda[1].Speaker != "" {
			t.Errorf("viewer %+v got %+v, %+v", tc.viewer, detail.Speakers, detail.Agenda)
		}
	}
}
