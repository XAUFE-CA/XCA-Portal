package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/synctest"
	"time"
)

func TestSlowBodyAndUpstreamShareDeadline(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		handler := requestDeadline(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			time.Sleep(12 * time.Second)
			select {
			case <-r.Context().Done():
				if r.Context().Err() != context.DeadlineExceeded || time.Since(start) != 15*time.Second {
					t.Fatal("request did not expire at the shared deadline")
				}
			case <-time.After(4 * time.Second):
				t.Fatal("upstream acquired a fresh budget after reading the body")
			}
		}), 15*time.Second)
		handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPut, "/", nil))
	})
}

func TestParseHealthcheckArgs(t *testing.T) {
	cases := []struct {
		args     []string
		endpoint string
		probe    bool
		wantErr  bool
	}{
		{nil, "", false, false},
		{[]string{"--healthcheck"}, "/readyz", true, false},
		{[]string{"--healthcheck=readyz"}, "/readyz", true, false},
		{[]string{"--healthcheck=healthz"}, "/healthz", true, false},
		{[]string{"--healthcheck=other"}, "", false, true},
		{[]string{"--unknown"}, "", false, true},
		{[]string{"--healthcheck", "extra"}, "", false, true},
	}
	for _, tc := range cases {
		endpoint, probe, err := parseHealthcheckArgs(tc.args)
		if (err != nil) != tc.wantErr || endpoint != tc.endpoint || probe != tc.probe {
			t.Errorf("parseHealthcheckArgs(%q) = (%q, %v, %v), want (%q, %v, err=%v)",
				tc.args, endpoint, probe, err, tc.endpoint, tc.probe, tc.wantErr)
		}
	}
}

func TestHealthcheckTarget(t *testing.T) {
	cases := []struct {
		name        string
		env         map[string]string
		endpoint    string
		wantURL     string
		wantTimeout time.Duration
		wantErr     bool
	}{
		{
			name:        "default loopback",
			env:         map[string]string{},
			endpoint:    "/readyz",
			wantURL:     "http://127.0.0.1:8080/readyz",
			wantTimeout: 3 * time.Second,
		},
		{
			name:        "ipv4 wildcard maps to loopback",
			env:         map[string]string{"API_LISTEN_ADDR": "0.0.0.0:8080", "DEPENDENCY_TIMEOUT": "4s"},
			endpoint:    "/readyz",
			wantURL:     "http://127.0.0.1:8080/readyz",
			wantTimeout: 5 * time.Second,
		},
		{
			name:        "ipv6 wildcard maps to loopback",
			env:         map[string]string{"API_LISTEN_ADDR": "[::]:8081"},
			endpoint:    "/healthz",
			wantURL:     "http://[::1]:8081/healthz",
			wantTimeout: 3 * time.Second,
		},
		{
			name:     "invalid listen address",
			env:      map[string]string{"API_LISTEN_ADDR": "invalid"},
			endpoint: "/readyz",
			wantErr:  true,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			lookup := func(key string) (string, bool) {
				v, ok := tc.env[key]
				return v, ok
			}
			gotURL, gotTimeout, err := healthcheckTarget(lookup, tc.endpoint)
			if (err != nil) != tc.wantErr {
				t.Fatalf("err = %v, wantErr = %v", err, tc.wantErr)
			}
			if !tc.wantErr && (gotURL != tc.wantURL || gotTimeout != tc.wantTimeout) {
				t.Fatalf("got (%q, %s), want (%q, %s)", gotURL, gotTimeout, tc.wantURL, tc.wantTimeout)
			}
		})
	}
}

func TestRunHealthcheck(t *testing.T) {
	okServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/readyz" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer okServer.Close()

	if err := runHealthcheck(context.Background(), okServer.URL+"/readyz", 2*time.Second); err != nil {
		t.Fatalf("expected healthy response, got %v", err)
	}

	failServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer failServer.Close()

	if err := runHealthcheck(context.Background(), failServer.URL+"/readyz", 2*time.Second); err == nil {
		t.Fatal("expected error for 503 response")
	}

	redirectServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, okServer.URL+"/readyz", http.StatusFound)
	}))
	defer redirectServer.Close()

	if err := runHealthcheck(context.Background(), redirectServer.URL+"/readyz", 2*time.Second); err == nil {
		t.Fatal("expected redirect not to be treated as healthy")
	}
}

func TestParseTLSProbeArgs(t *testing.T) {
	opts, err := parseTLSProbeArgs([]string{"--require-tls13", "--require-pqc-kex"})
	if err != nil || !opts.requireTLS13 || !opts.requirePQCKEX || opts.requirePQCFull {
		t.Fatalf("unexpected parse result: %+v err=%v", opts, err)
	}
	if _, err := parseTLSProbeArgs([]string{"--unknown"}); err == nil {
		t.Fatal("expected error for unknown flag")
	}
	if _, err := parseTLSProbeArgs([]string{"extra"}); err == nil {
		t.Fatal("expected error for positional argument")
	}
}

func TestClassifyAndEvaluateTLSReport(t *testing.T) {
	ecdsaCert := &x509.Certificate{
		SignatureAlgorithm: x509.ECDSAWithSHA384,
		PublicKeyAlgorithm: x509.ECDSA,
		DNSNames:           []string{"postgresql_18_xca"},
	}
	classical := tls.ConnectionState{
		Version:          tls.VersionTLS13,
		CipherSuite:      tls.TLS_AES_256_GCM_SHA384,
		CurveID:          tls.X25519,
		PeerCertificates: []*x509.Certificate{ecdsaCert},
		VerifiedChains:   [][]*x509.Certificate{{ecdsaCert}},
	}
	if got := classifyPQCLevel(classical); got != "level_1_classical" {
		t.Fatalf("classical level = %s, want level_1_classical", got)
	}
	hybrid := classical
	hybrid.CurveID = tls.X25519MLKEM768
	report := buildTLSReport(hybrid, "PostgreSQL 18.4")
	if report.PQCLevel != "level_2_hybrid_kex" {
		t.Fatalf("hybrid level = %s, want level_2_hybrid_kex", report.PQCLevel)
	}
	if err := evaluateTLSReport(report, tlsProbeOptions{requireTLS13: true, requirePQCKEX: true}); err != nil {
		t.Fatalf("expected hybrid KEX policy pass, got %v", err)
	}
	if err := evaluateTLSReport(report, tlsProbeOptions{requirePQCFull: true}); err == nil {
		t.Fatal("expected full PQC policy to reject level_2_hybrid_kex")
	}
	classicalReport := buildTLSReport(classical, "PostgreSQL 18.4")
	if err := evaluateTLSReport(classicalReport, tlsProbeOptions{requirePQCKEX: true}); err == nil {
		t.Fatal("expected PQC KEX policy to reject classical X25519")
	}
	unverified := tls.ConnectionState{
		Version:          tls.VersionTLS13,
		CipherSuite:      tls.TLS_AES_256_GCM_SHA384,
		CurveID:          tls.X25519MLKEM768,
		PeerCertificates: []*x509.Certificate{{SignatureAlgorithm: x509.MLDSA65, PublicKeyAlgorithm: x509.PublicKeyAlgorithm(5)}},
		VerifiedChains:   nil,
	}
	unverifiedReport := buildTLSReport(unverified, "PostgreSQL 18.4")
	if unverifiedReport.PQCLevel != "unverified" || unverifiedReport.VerifiedChainLen != 0 {
		t.Fatalf("expected unverified level and chain length 0, got %+v", unverifiedReport)
	}
	if err := evaluateTLSReport(unverifiedReport, tlsProbeOptions{}); err == nil {
		t.Fatal("expected evaluateTLSReport to reject unverified certificate chain")
	}
}
