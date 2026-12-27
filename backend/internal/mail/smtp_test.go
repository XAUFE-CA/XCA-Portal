package mail

import (
	"bufio"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"image/png"
	"io"
	"math/big"
	"mime"
	"mime/multipart"
	"net"
	stdmail "net/mail"
	"strings"
	"testing"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
)

func testConfig() config.Config {
	return config.Config{
		Environment: "test", SMTPHost: "smtp.example.com", SMTPPort: 587,
		SMTPTLSMode: "none", MailFrom: "sender@example.com", SMTPTimeout: time.Second,
	}
}

func testMessage() Message {
	return Message{To: "recipient@example.com", Code: "123456", ExpiresIn: 5 * time.Minute}
}

func pipeSMTP(t *testing.T, c config.Config, serve func(net.Conn)) *SMTP {
	t.Helper()
	s, err := NewSMTP(c)
	if err != nil {
		t.Fatal(err)
	}
	s.dial = func(context.Context, string, string) (net.Conn, error) {
		client, server := net.Pipe()
		go func() {
			defer server.Close()
			serve(server)
		}()
		return client, nil
	}
	return s
}

func TestSMTPRejectsInsecureConfiguration(t *testing.T) {
	c := testConfig()
	c.Environment = "production"
	if _, err := NewSMTP(c); err == nil {
		t.Fatal("production plaintext transport accepted")
	}
	c.Environment = "test"
	c.SMTPUsername, c.SMTPPassword = "user", "secret"
	if _, err := NewSMTP(c); err == nil {
		t.Fatal("plaintext credentials accepted")
	}
}

func TestSMTPStartTLSRequiresExtension(t *testing.T) {
	c := testConfig()
	c.SMTPTLSMode = "starttls"
	s := pipeSMTP(t, c, func(conn net.Conn) {
		fmt.Fprint(conn, "220 ready\r\n")
		r := bufio.NewReader(conn)
		_, _ = r.ReadString('\n')
		fmt.Fprint(conn, "250 server\r\n")
	})
	if err := s.Send(context.Background(), testMessage()); errorStage(err) != "tls" {
		t.Fatalf("expected TLS failure, got %v", err)
	}
}

func TestSMTPImplicitTLSRejectsPlaintext(t *testing.T) {
	c := testConfig()
	c.SMTPTLSMode = "implicit"
	s := pipeSMTP(t, c, func(conn net.Conn) {
		var header [5]byte
		if _, err := io.ReadFull(conn, header[:]); err != nil {
			return
		}
		if _, err := io.CopyN(io.Discard, conn, int64(binary.BigEndian.Uint16(header[3:]))); err != nil {
			return
		}
		_, _ = conn.Write([]byte("220 plaintext server\r\n"))
	})
	if err := s.Send(context.Background(), testMessage()); errorStage(err) != "tls" {
		t.Fatalf("expected TLS failure, got %v", err)
	}
}

func TestSMTPCancellationDuringGreeting(t *testing.T) {
	connected := make(chan struct{})
	s := pipeSMTP(t, testConfig(), func(conn net.Conn) {
		close(connected)
		var b [1]byte
		_, _ = conn.Read(b[:])
	})
	ctx, cancel := context.WithCancel(context.Background())
	result := make(chan error, 1)
	go func() { result <- s.Send(ctx, testMessage()) }()
	<-connected
	cancel()
	select {
	case err := <-result:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected cancellation, got %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("cancellation did not interrupt SMTP")
	}
}

func TestSMTPCancellationDuringDial(t *testing.T) {
	s, err := NewSMTP(testConfig())
	if err != nil {
		t.Fatal(err)
	}
	s.dial = func(ctx context.Context, _, _ string) (net.Conn, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := s.Send(ctx, testMessage()); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation, got %v", err)
	}
}

func TestSMTPSanitizesServerError(t *testing.T) {
	s := pipeSMTP(t, testConfig(), func(conn net.Conn) {
		fmt.Fprint(conn, "220 ready\r\n")
		r := bufio.NewReader(conn)
		_, _ = r.ReadString('\n')
		fmt.Fprint(conn, "250 server\r\n")
		_, _ = r.ReadString('\n')
		fmt.Fprint(conn, "550 secret 123456 recipient@example.com\r\n")
	})
	err := s.Send(context.Background(), testMessage())
	if errorStage(err) != "submission" || strings.Contains(err.Error(), "123456") || strings.Contains(err.Error(), testMessage().To) {
		t.Fatal("SMTP failure was not sanitized")
	}
}

func smtpTestCertificate(t *testing.T) (tls.Certificate, *x509.CertPool) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := &x509.Certificate{
		SerialNumber: big.NewInt(1), DNSNames: []string{"smtp.example.com"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	certificate, err := x509.ParseCertificate(der)
	if err != nil {
		t.Fatal(err)
	}
	roots := x509.NewCertPool()
	roots.AddCert(certificate)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, roots
}

func TestSMTPRejectsUntrustedCertificate(t *testing.T) {
	certificate, _ := smtpTestCertificate(t)
	c := testConfig()
	c.SMTPTLSMode = "implicit"
	s := pipeSMTP(t, c, func(conn net.Conn) {
		server := tls.Server(conn, &tls.Config{Certificates: []tls.Certificate{certificate}, MinVersion: tls.VersionTLS12})
		_ = server.Handshake()
	})
	if err := s.Send(context.Background(), testMessage()); errorStage(err) != "tls" {
		t.Fatalf("expected certificate rejection, got %v", err)
	}
}

func TestSMTPDeliversBilingualCode(t *testing.T) {
	data := make(chan string, 1)
	cfg := testConfig()
	cfg.DependencyTimeout = 5 * time.Millisecond
	s := pipeSMTP(t, cfg, func(conn net.Conn) {
		time.Sleep(20 * time.Millisecond)
		fmt.Fprint(conn, "220 ready\r\n")
		r := bufio.NewReader(conn)
		for {
			line, err := r.ReadString('\n')
			if err != nil {
				return
			}
			switch {
			case strings.HasPrefix(line, "EHLO "):
				fmt.Fprint(conn, "250 server\r\n")
			case line == "MAIL FROM:<sender@example.com>\r\n", strings.HasPrefix(line, "RCPT TO:"):
				fmt.Fprint(conn, "250 ok\r\n")
			case line == "DATA\r\n":
				fmt.Fprint(conn, "354 continue\r\n")
				var content strings.Builder
				for {
					line, err = r.ReadString('\n')
					if err != nil {
						return
					}
					if line == ".\r\n" {
						break
					}
					content.WriteString(line)
				}
				data <- content.String()
				fmt.Fprint(conn, "250 accepted\r\n")
				return
			default:
				return
			}
		}
	})
	if err := s.Send(context.Background(), testMessage()); err != nil {
		t.Fatal(err)
	}
	message, err := stdmail.ReadMessage(strings.NewReader(<-data))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := message.Header.Date(); err != nil {
		t.Fatal("missing or invalid origination date")
	}
	id := message.Header.Get("Message-ID")
	if !strings.HasPrefix(id, "<") || !strings.HasSuffix(id, "@example.com>") {
		t.Fatal("missing message identifier in the sending domain")
	}
	from, err := message.Header.AddressList("From")
	if err != nil || len(from) != 1 || from[0].Name != "XCA Portal" || from[0].Address != "sender@example.com" {
		t.Fatal("unexpected sender name or address")
	}
	subject, err := new(mime.WordDecoder).DecodeHeader(message.Header.Get("Subject"))
	if err != nil || subject != "XCA Portal 验证码" {
		t.Fatal("unexpected subject")
	}
	mediaType, params, err := mime.ParseMediaType(message.Header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/alternative" || params["boundary"] == "" {
		t.Fatal("mail is not multipart/alternative")
	}
	alternatives := multipart.NewReader(message.Body, params["boundary"])
	readMailText(t, alternatives, "text/plain")
	related, params := nextMailPart(t, alternatives, "multipart/related")
	if params["type"] != "text/html" || params["boundary"] == "" {
		t.Fatal("missing HTML root or boundary for inline resources")
	}
	resources := multipart.NewReader(related, params["boundary"])
	html := readMailText(t, resources, "text/html")
	for _, forbidden := range []string{"http://", "https://", "<a ", "<link", "<script", "url("} {
		if strings.Contains(html, forbidden) {
			t.Fatalf("HTML mail body contains forbidden markup: %s", forbidden)
		}
	}
	mark, _ := nextMailPart(t, resources, "image/png")
	cid := strings.Trim(mark.Header.Get("Content-ID"), "<>")
	if cid == "" || !strings.Contains(html, `src="cid:`+cid+`"`) || mark.Header.Get("Content-Disposition") != "inline" {
		t.Fatal("HTML mail must reference the inline CA mark")
	}
	if _, err := png.Decode(base64.NewDecoder(base64.StdEncoding, mark)); err != nil {
		t.Fatalf("invalid CA mark: %v", err)
	}
	for _, reader := range []*multipart.Reader{resources, alternatives} {
		if _, err := reader.NextPart(); !errors.Is(err, io.EOF) {
			t.Fatalf("expected end of multipart, got %v", err)
		}
	}
}

func nextMailPart(t *testing.T, reader *multipart.Reader, want string) (*multipart.Part, map[string]string) {
	t.Helper()
	part, err := reader.NextPart()
	if err != nil {
		t.Fatal(err)
	}
	kind, params, err := mime.ParseMediaType(part.Header.Get("Content-Type"))
	if err != nil || kind != want {
		t.Fatalf("expected %s, got %q: %v", want, kind, err)
	}
	if kind != "multipart/related" && part.Header.Get("Content-Transfer-Encoding") != "base64" {
		t.Fatalf("%s part is not base64 encoded", kind)
	}
	return part, params
}

func readMailText(t *testing.T, reader *multipart.Reader, kind string) string {
	t.Helper()
	part, params := nextMailPart(t, reader, kind)
	if params["charset"] != "UTF-8" {
		t.Fatalf("%s part is not UTF-8", kind)
	}
	data, err := io.ReadAll(base64.NewDecoder(base64.StdEncoding, part))
	if err != nil {
		t.Fatal(err)
	}
	body := string(data)
	for _, want := range []string{"验证码", "verification code", "123456", "5 分钟", "5 minutes"} {
		if !strings.Contains(body, want) {
			t.Fatalf("%s mail body missing required content", kind)
		}
	}
	return body
}

func errorStage(err error) string {
	stage, _ := DeliveryFailure(err)
	return stage
}

func TestSMTPClassifiesDNSAndTCPWithoutDetails(t *testing.T) {
	s, err := NewSMTP(testConfig())
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		stage string
		cause error
	}{
		{"dns", &net.OpError{Op: "dial", Err: &net.DNSError{Err: "private response", Name: "private.internal"}}},
		{"tcp", &net.OpError{Op: "dial", Err: errors.New("private response")}},
	} {
		t.Run(tc.stage, func(t *testing.T) {
			s.dial = func(context.Context, string, string) (net.Conn, error) { return nil, tc.cause }
			err := s.Send(context.Background(), testMessage())
			if stage, reason := DeliveryFailure(err); stage != tc.stage || reason != "failed" || strings.Contains(err.Error(), "private") {
				t.Fatalf("unexpected failure classification: %s/%s", stage, reason)
			}
		})
	}
}

func TestSMTPGreetingTimeout(t *testing.T) {
	cfg := testConfig()
	cfg.SMTPTimeout = 25 * time.Millisecond
	s := pipeSMTP(t, cfg, func(conn net.Conn) {
		_, _ = io.Copy(io.Discard, conn)
	})
	err := s.Send(context.Background(), testMessage())
	if stage, reason := DeliveryFailure(err); stage != "greeting" || reason != "timeout" || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected greeting timeout, got %s/%s", stage, reason)
	}
}

func TestSMTPAuthenticationFailureRedactsResponse(t *testing.T) {
	certificate, roots := smtpTestCertificate(t)
	cfg := testConfig()
	cfg.SMTPTLSMode = "implicit"
	cfg.SMTPUsername, cfg.SMTPPassword = "test-user", "test-password"
	s := pipeSMTP(t, cfg, func(conn net.Conn) {
		secure := tls.Server(conn, &tls.Config{Certificates: []tls.Certificate{certificate}, MinVersion: tls.VersionTLS12})
		if _, err := fmt.Fprint(secure, "220 ready\r\n"); err != nil {
			return
		}
		reader := bufio.NewReader(secure)
		if line, _ := reader.ReadString('\n'); strings.HasPrefix(line, "EHLO ") {
			_, _ = fmt.Fprint(secure, "250-server\r\n250 AUTH PLAIN\r\n")
		}
		if line, _ := reader.ReadString('\n'); strings.HasPrefix(line, "AUTH PLAIN ") {
			_, _ = fmt.Fprint(secure, "535 private-test-password response\r\n")
		}
	})
	s.tlsConfig.RootCAs = roots
	err := s.Send(context.Background(), testMessage())
	if stage, reason := DeliveryFailure(err); stage != "authentication" || reason != "failed" || strings.Contains(err.Error(), cfg.SMTPPassword) {
		t.Fatalf("expected sanitized authentication rejection, got %s/%s", stage, reason)
	}
}
