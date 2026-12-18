package mail

import (
	"strings"
	"testing"
	"time"
)

func TestVerificationBodiesKeepsPlainTextFormat(t *testing.T) {
	plain, _, err := verificationBodies(Message{Code: "123456", ExpiresIn: 5 * time.Minute})
	if err != nil {
		t.Fatal(err)
	}
	want := "您的验证码：123456\r\n验证码有效期：5 分钟\r\n\r\nYour verification code: 123456\r\nIt expires in 5 minutes.\r\n"
	if plain != want {
		t.Fatalf("unexpected plain-text body: %q", plain)
	}
}

func TestVerificationHTMLTemplateEscapesCode(t *testing.T) {
	_, htmlBody, err := verificationBodies(Message{Code: "<script>alert(1)</script>", ExpiresIn: 5 * time.Minute})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(htmlBody, "<script>") || !strings.Contains(htmlBody, "&lt;script&gt;") {
		t.Fatal("HTML mail body did not escape the code")
	}
}
