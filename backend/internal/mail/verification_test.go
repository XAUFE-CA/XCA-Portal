package mail

import (
	"strings"
	"testing"
	"time"
)

func TestVerificationBodiesKeepsPlainTextFormat(t *testing.T) {
	plain, _, err := verificationBodies(Message{Code: "123456", ExpiresIn: 5 * time.Minute}, testMarkURL)
	if err != nil {
		t.Fatal(err)
	}
	want := "您的验证码：123456\r\n验证码将在 5 分钟后失效。\r\n请勿将验证码告诉他人。如果您未申请验证码，请忽略此邮件。\r\n\r\nYour verification code: 123456\r\nThis code expires in 5 minutes.\r\nDo not share this code with anyone. If you didn’t request it, you can ignore this email.\r\n"
	if plain != want {
		t.Fatalf("unexpected plain-text body: %q", plain)
	}
}

func TestVerificationMailThemesAndCopy(t *testing.T) {
	for duration, unit := range map[time.Duration]string{
		time.Second:      "1 second.",
		time.Minute:      "1 minute.",
		90 * time.Second: "90 seconds.",
		10 * time.Minute: "10 minutes.",
	} {
		plain, body, err := verificationBodies(Message{Code: "012345", ExpiresIn: duration}, testMarkURL)
		if err != nil {
			t.Fatal(err)
		}
		for _, want := range []string{"012345", "This code expires in " + unit, "请勿将验证码告诉他人", "Do not share this code"} {
			if !strings.Contains(plain, want) || !strings.Contains(body, want) {
				t.Errorf("expected %q in both mail formats", want)
			}
		}
		for _, want := range []string{"<title>" + verificationSubject + "</title>", "light dark", "prefers-color-scheme: dark"} {
			if !strings.Contains(body, want) {
				t.Errorf("missing HTML mail element %q", want)
			}
		}
	}
}

func TestVerificationHTMLTemplateEscapesCode(t *testing.T) {
	_, htmlBody, err := verificationBodies(Message{Code: "<script>alert(1)</script>", ExpiresIn: 5 * time.Minute}, testMarkURL)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(htmlBody, "<script>") || !strings.Contains(htmlBody, "&lt;script&gt;") {
		t.Fatal("HTML mail body did not escape the code")
	}
}
