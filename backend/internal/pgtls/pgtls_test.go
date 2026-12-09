package pgtls

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"math/big"
	"net"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func generateTestPKI(t *testing.T, dnsName string) (*x509.CertPool, tls.Certificate) {
	t.Helper()
	caKey, err := ecdsa.GenerateKey(elliptic.P384(), rand.Reader)
	if err != nil {
		t.Fatalf("generate ca key: %v", err)
	}
	caTemplate := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "Test CA"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(time.Hour),
		IsCA:                  true,
		BasicConstraintsValid: true,
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
	}
	caDER, err := x509.CreateCertificate(rand.Reader, caTemplate, caTemplate, &caKey.PublicKey, caKey)
	if err != nil {
		t.Fatalf("create ca cert: %v", err)
	}
	caCert, err := x509.ParseCertificate(caDER)
	if err != nil {
		t.Fatalf("parse ca cert: %v", err)
	}

	leafKey, err := ecdsa.GenerateKey(elliptic.P384(), rand.Reader)
	if err != nil {
		t.Fatalf("generate leaf key: %v", err)
	}
	leafTemplate := &x509.Certificate{
		SerialNumber: big.NewInt(2),
		Subject:      pkix.Name{CommonName: dnsName},
		DNSNames:     []string{dnsName},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	leafDER, err := x509.CreateCertificate(rand.Reader, leafTemplate, caCert, &leafKey.PublicKey, caKey)
	if err != nil {
		t.Fatalf("create leaf cert: %v", err)
	}
	pool := x509.NewCertPool()
	pool.AddCert(caCert)
	return pool, tls.Certificate{
		Certificate: [][]byte{leafDER},
		PrivateKey:  leafKey,
	}
}

func runLoopbackHandshake(t *testing.T, serverCfg, clientCfg *tls.Config) (tls.ConnectionState, error) {
	t.Helper()
	ln, err := tls.Listen("tcp", "127.0.0.1:0", serverCfg)
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer ln.Close()

	done := make(chan struct{})
	go func() {
		defer close(done)
		conn, acceptErr := ln.Accept()
		if acceptErr != nil {
			return
		}
		defer conn.Close()
		_ = conn.(*tls.Conn).Handshake()
	}()

	dialer := &net.Dialer{Timeout: 3 * time.Second}
	conn, err := tls.DialWithDialer(dialer, "tcp", ln.Addr().String(), clientCfg)
	if err != nil {
		<-done
		return tls.ConnectionState{}, err
	}
	state := conn.ConnectionState()
	_ = conn.Close()
	<-done
	return state, nil
}

func TestValidateProductionDSN(t *testing.T) {
	valid := "postgres://u:p@postgresql_18_xca:5432/xca_staging?sslmode=verify-full&sslrootcert=/etc/xca/certs/postgres-ca.crt"
	if err := ValidateProductionDSN(valid); err != nil {
		t.Fatalf("expected valid DSN, got %v", err)
	}
	invalidCases := []string{
		"postgres://u:p@postgresql_18_xca:5432/xca_staging?sslmode=disable",
		"postgres://u:p@postgresql_18_xca:5432/xca_staging?sslmode=require",
		"postgres://u:p@postgresql_18_xca:5432/xca_staging?sslmode=verify-ca",
		"postgres://u:p@postgresql_18_xca:5432/xca_staging",
		"postgres://u:p@postgresql_18_xca:5432/xca_staging?sslmode=verify-full&host=evil",
		"postgres://u:p@postgresql_18_xca:5432/xca_staging?sslmode=verify-full&hostaddr=127.0.0.1",
		"http://postgresql_18_xca:5432/xca_staging?sslmode=verify-full",
	}
	for _, dsn := range invalidCases {
		if err := ValidateProductionDSN(dsn); err == nil {
			t.Errorf("expected DSN %q to be rejected", dsn)
		}
	}
}

func TestApplyProductionPolicyHandshakes(t *testing.T) {
	caPool, serverCert := generateTestPKI(t, "postgresql_18_xca")
	otherCAPool, _ := generateTestPKI(t, "postgresql_18_xca")

	makeClient := func(pool *x509.CertPool, serverName string) *tls.Config {
		cfg := &pgx.ConnConfig{
			TLSConfig: &tls.Config{
				RootCAs:    pool,
				ServerName: serverName,
			},
		}
		if err := ApplyProductionPolicy(cfg); err != nil {
			t.Fatalf("ApplyProductionPolicy: %v", err)
		}
		return cfg.TLSConfig
	}

	t.Run("accepts TLS 1.3 hybrid X25519MLKEM768 with verified chain", func(t *testing.T) {
		serverCfg := &tls.Config{
			Certificates:     []tls.Certificate{serverCert},
			MinVersion:       tls.VersionTLS13,
			CurvePreferences: []tls.CurveID{tls.X25519MLKEM768},
		}
		state, err := runLoopbackHandshake(t, serverCfg, makeClient(caPool, "postgresql_18_xca"))
		if err != nil {
			t.Fatalf("expected handshake success, got %v", err)
		}
		if got := ClassifyLevel(state); got != "level_2_hybrid_kex" {
			t.Fatalf("ClassifyLevel = %s, want level_2_hybrid_kex", got)
		}
	})

	t.Run("rejects untrusted CA", func(t *testing.T) {
		serverCfg := &tls.Config{
			Certificates:     []tls.Certificate{serverCert},
			MinVersion:       tls.VersionTLS13,
			CurvePreferences: []tls.CurveID{tls.X25519MLKEM768},
		}
		if _, err := runLoopbackHandshake(t, serverCfg, makeClient(otherCAPool, "postgresql_18_xca")); err == nil {
			t.Fatal("expected untrusted CA handshake to fail")
		}
	})

	t.Run("rejects wrong hostname", func(t *testing.T) {
		serverCfg := &tls.Config{
			Certificates:     []tls.Certificate{serverCert},
			MinVersion:       tls.VersionTLS13,
			CurvePreferences: []tls.CurveID{tls.X25519MLKEM768},
		}
		if _, err := runLoopbackHandshake(t, serverCfg, makeClient(caPool, "wrong_host")); err == nil {
			t.Fatal("expected wrong hostname handshake to fail")
		}
	})

	t.Run("rejects TLS 1.2 downgrade", func(t *testing.T) {
		serverCfg := &tls.Config{
			Certificates: []tls.Certificate{serverCert},
			MinVersion:   tls.VersionTLS12,
			MaxVersion:   tls.VersionTLS12,
		}
		if _, err := runLoopbackHandshake(t, serverCfg, makeClient(caPool, "postgresql_18_xca")); err == nil {
			t.Fatal("expected TLS 1.2 downgrade to fail")
		}
	})

	t.Run("rejects classical X25519 KEX downgrade", func(t *testing.T) {
		serverCfg := &tls.Config{
			Certificates:     []tls.Certificate{serverCert},
			MinVersion:       tls.VersionTLS13,
			CurvePreferences: []tls.CurveID{tls.X25519},
		}
		if _, err := runLoopbackHandshake(t, serverCfg, makeClient(caPool, "postgresql_18_xca")); err == nil {
			t.Fatal("expected classical X25519 downgrade to fail")
		}
	})
}

func TestClassifyLevelRejectsUnverifiedChain(t *testing.T) {
	mldsaLeaf := &x509.Certificate{
		SignatureAlgorithm: x509.MLDSA65,
		PublicKeyAlgorithm: x509.PublicKeyAlgorithm(5), // ML-DSA
	}
	if !IsMLDSAPubKey(mldsaLeaf.PublicKeyAlgorithm) {
		t.Fatalf("expected ML-DSA public key algorithm string, got %q", mldsaLeaf.PublicKeyAlgorithm.String())
	}
	ecdsaCA := &x509.Certificate{
		SignatureAlgorithm: x509.ECDSAWithSHA384,
		PublicKeyAlgorithm: x509.ECDSA,
	}
	mldsaCA := &x509.Certificate{
		SignatureAlgorithm: x509.MLDSA65,
		PublicKeyAlgorithm: mldsaLeaf.PublicKeyAlgorithm,
	}

	unverified := tls.ConnectionState{
		Version:          tls.VersionTLS13,
		CurveID:          tls.X25519MLKEM768,
		PeerCertificates: []*x509.Certificate{mldsaLeaf},
		VerifiedChains:   nil,
	}
	if got := ClassifyLevel(unverified); got != "unverified" {
		t.Fatalf("unverified ML-DSA leaf classified as %s, want unverified", got)
	}

	transitional := tls.ConnectionState{
		Version:          tls.VersionTLS13,
		CurveID:          tls.X25519MLKEM768,
		PeerCertificates: []*x509.Certificate{mldsaLeaf},
		VerifiedChains:   [][]*x509.Certificate{{mldsaLeaf, ecdsaCA}},
	}
	if got := ClassifyLevel(transitional); got != "level_2_transitional_mldsa_leaf" {
		t.Fatalf("transitional chain classified as %s, want level_2_transitional_mldsa_leaf", got)
	}

	fullPQC := tls.ConnectionState{
		Version:          tls.VersionTLS13,
		CurveID:          tls.X25519MLKEM768,
		PeerCertificates: []*x509.Certificate{mldsaLeaf},
		VerifiedChains:   [][]*x509.Certificate{{mldsaLeaf, mldsaCA}},
	}
	if got := ClassifyLevel(fullPQC); got != "level_3_full_pqc" {
		t.Fatalf("full PQC chain classified as %s, want level_3_full_pqc", got)
	}
}
