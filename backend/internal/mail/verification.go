package mail

import (
	_ "embed"
	htmltemplate "html/template"
	"strings"
	"text/template"
	"time"
)

const (
	senderName          = "XCA Portal"
	verificationSubject = senderName + " 验证码"
)

type verificationView struct {
	Subject     string
	MarkURL     string
	Code        string
	Amount      int64
	ChineseUnit string
	EnglishUnit string
}

//go:embed templates/verification.txt.tmpl
var verificationTextSource string

//go:embed templates/verification.html.tmpl
var verificationHTMLSource string

var verificationText = template.Must(template.New("verification.txt").Parse(verificationTextSource))
var verificationHTML = htmltemplate.Must(htmltemplate.New("verification.html").Parse(verificationHTMLSource))

// verificationBodies renders the plain-text fallback and the HTML alternative.
// verificationBodies 生成纯文本兜底段与 HTML 备用段。
func verificationBodies(message Message, markURL string) (plain, html string, err error) {
	amount := int64(message.ExpiresIn / time.Second)
	chineseUnit, englishUnit := "秒", "seconds"
	if message.ExpiresIn%time.Minute == 0 {
		amount = int64(message.ExpiresIn / time.Minute)
		chineseUnit, englishUnit = "分钟", "minutes"
	}
	if amount == 1 {
		englishUnit = strings.TrimSuffix(englishUnit, "s")
	}
	view := verificationView{
		Subject: verificationSubject, MarkURL: markURL, Code: message.Code,
		Amount: amount, ChineseUnit: chineseUnit, EnglishUnit: englishUnit,
	}
	var text, document strings.Builder
	if err = verificationText.Execute(&text, view); err != nil {
		return "", "", err
	}
	if err = verificationHTML.Execute(&document, view); err != nil {
		return "", "", err
	}
	return normalizeCRLF(text.String()), normalizeCRLF(document.String()), nil
}

func normalizeCRLF(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	return strings.ReplaceAll(s, "\n", "\r\n")
}
