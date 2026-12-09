package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type tlsProbeOptions struct {
	requireTLS13   bool
	requirePQCKEX  bool
	requirePQCFull bool
}

type tlsProbeReport struct {
	TLSVersion    string   `json:"tls_version"`
	CipherSuite   string   `json:"cipher_suite"`
	CurveID       uint16   `json:"curve_id"`
	CurveName     string   `json:"curve_name"`
	LeafSigAlg    string   `json:"leaf_sig_alg,omitempty"`
	LeafPubKeyAlg string   `json:"leaf_pubkey_alg,omitempty"`
	LeafDNSNames  []string `json:"leaf_dns_names,omitempty"`
	LeafNotAfter  string   `json:"leaf_not_after,omitempty"`
	CASigAlg      string   `json:"ca_sig_alg,omitempty"`
	CAPubKeyAlg   string   `json:"ca_pubkey_alg,omitempty"`
	PQCLevel      string   `json:"pqc_level"`
	PGVersion     string   `json:"pg_version,omitempty"`
}

// parseTLSProbeArgs parses optional policy flags for the --tls-probe CLI mode.
// parseTLSProbeArgs 解析 --tls-probe 命令行模式的可选策略参数。
func parseTLSProbeArgs(args []string) (tlsProbeOptions, error) {
	var opts tlsProbeOptions
	fs := flag.NewFlagSet("tls-probe", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	fs.BoolVar(&opts.requireTLS13, "require-tls13", false, "require TLS 1.3")
	fs.BoolVar(&opts.requirePQCKEX, "require-pqc-kex", false, "require post-quantum or hybrid key exchange")
	fs.BoolVar(&opts.requirePQCFull, "require-pqc-full", false, "require both PQC key exchange and full PQC certificate chain")
	if err := fs.Parse(args); err != nil || fs.NArg() != 0 {
		return opts, errors.New("usage: api --tls-probe [--require-tls13] [--require-pqc-kex] [--require-pqc-full]")
	}
	return opts, nil
}

func isPQCKEX(curve tls.CurveID) bool {
	switch curve {
	case tls.X25519MLKEM768, tls.SecP256r1MLKEM768, tls.SecP384r1MLKEM1024, tls.MLKEM1024:
		return true
	default:
		return false
	}
}

func isMLDSASig(alg x509.SignatureAlgorithm) bool {
	switch alg {
	case x509.MLDSA44, x509.MLDSA65, x509.MLDSA87:
		return true
	default:
		return false
	}
}

func isMLDSAPubKey(alg x509.PublicKeyAlgorithm) bool {
	return alg.String() == "ML-DSA"
}

// classifyPQCLevel assigns an honest security tier based on negotiated TLS state and certificate chain.
// classifyPQCLevel 根据实际协商的 TLS 状态与证书链如实划分后量子安全等级。
func classifyPQCLevel(cs tls.ConnectionState) string {
	if cs.Version < tls.VersionTLS13 || !isPQCKEX(cs.CurveID) {
		return "level_1_classical"
	}
	if len(cs.PeerCertificates) == 0 {
		return "level_2_hybrid_kex"
	}
	leaf := cs.PeerCertificates[0]
	leafIsMLDSA := isMLDSAPubKey(leaf.PublicKeyAlgorithm)
	chainIsFullMLDSA := leafIsMLDSA && isMLDSASig(leaf.SignatureAlgorithm)
	if chainIsFullMLDSA && len(cs.VerifiedChains) > 0 && len(cs.VerifiedChains[0]) > 0 {
		for _, cert := range cs.VerifiedChains[0] {
			if !isMLDSASig(cert.SignatureAlgorithm) || !isMLDSAPubKey(cert.PublicKeyAlgorithm) {
				chainIsFullMLDSA = false
				break
			}
		}
	}
	if chainIsFullMLDSA {
		return "level_3_full_pqc"
	}
	if leafIsMLDSA {
		return "level_2_transitional_mldsa_leaf"
	}
	return "level_2_hybrid_kex"
}

func buildTLSReport(cs tls.ConnectionState, pgVersion string) tlsProbeReport {
	report := tlsProbeReport{
		TLSVersion:  tls.VersionName(cs.Version),
		CipherSuite: tls.CipherSuiteName(cs.CipherSuite),
		CurveID:     uint16(cs.CurveID),
		CurveName:   cs.CurveID.String(),
		PQCLevel:    classifyPQCLevel(cs),
		PGVersion:   pgVersion,
	}
	if len(cs.PeerCertificates) > 0 {
		leaf := cs.PeerCertificates[0]
		report.LeafSigAlg = leaf.SignatureAlgorithm.String()
		report.LeafPubKeyAlg = leaf.PublicKeyAlgorithm.String()
		report.LeafDNSNames = leaf.DNSNames
		report.LeafNotAfter = leaf.NotAfter.UTC().Format(time.RFC3339)
	}
	if len(cs.VerifiedChains) > 0 && len(cs.VerifiedChains[0]) > 0 {
		root := cs.VerifiedChains[0][len(cs.VerifiedChains[0])-1]
		report.CASigAlg = root.SignatureAlgorithm.String()
		report.CAPubKeyAlg = root.PublicKeyAlgorithm.String()
	}
	return report
}

func evaluateTLSReport(report tlsProbeReport, opts tlsProbeOptions) error {
	if opts.requireTLS13 && report.TLSVersion != "TLS 1.3" {
		return fmt.Errorf("TLS policy violation: negotiated %s, require TLS 1.3", report.TLSVersion)
	}
	if opts.requirePQCKEX && report.PQCLevel == "level_1_classical" {
		return fmt.Errorf("PQC policy violation: negotiated classical key exchange %s", report.CurveName)
	}
	if opts.requirePQCFull && report.PQCLevel != "level_3_full_pqc" {
		return fmt.Errorf("PQC policy violation: level is %s, require level_3_full_pqc", report.PQCLevel)
	}
	return nil
}

// runTLSProbe connects to PostgreSQL using pgx and prints negotiated TLS/PQC metadata without leaking credentials.
// runTLSProbe 使用 pgx 连接 PostgreSQL 并输出协商后的 TLS 与 PQC 元信息，不泄露凭据。
func runTLSProbe(ctx context.Context, lookup func(string) (string, bool), opts tlsProbeOptions, out io.Writer) error {
	dsn, ok := lookup("DATABASE_URL")
	if !ok || dsn == "" {
		return errors.New("DATABASE_URL is required for --tls-probe")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return errors.New("DATABASE_URL is invalid for --tls-probe")
	}
	if cfg.ConnConfig.TLSConfig == nil {
		return errors.New("DATABASE_URL does not enable TLS")
	}
	timeout := 5 * time.Second
	if raw, ok := lookup("DEPENDENCY_TIMEOUT"); ok && raw != "" {
		if parsed, parseErr := time.ParseDuration(raw); parseErr == nil && parsed > 0 {
			timeout = min(max(parsed+2*time.Second, 2*time.Second), 15*time.Second)
		}
	}
	var observed tls.ConnectionState
	var handshakeSeen bool
	origVerify := cfg.ConnConfig.TLSConfig.VerifyConnection
	cfg.ConnConfig.TLSConfig.VerifyConnection = func(cs tls.ConnectionState) error {
		observed = cs
		handshakeSeen = true
		if origVerify != nil {
			return origVerify(cs)
		}
		return nil
	}

	probeCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	conn, err := pgx.ConnectConfig(probeCtx, cfg.ConnConfig)
	if err != nil {
		return errors.New("PostgreSQL TLS connection failed")
	}
	defer conn.Close(probeCtx)
	if !handshakeSeen {
		return errors.New("PostgreSQL connection did not complete TLS handshake")
	}
	var pgVersion string
	if err := conn.QueryRow(probeCtx, "SELECT version()").Scan(&pgVersion); err != nil {
		return errors.New("PostgreSQL version query failed")
	}
	report := buildTLSReport(observed, pgVersion)
	encoded, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		return errors.New("failed to encode TLS probe report")
	}
	if _, err := fmt.Fprintln(out, string(encoded)); err != nil {
		return errors.New("failed to write TLS probe report")
	}
	return evaluateTLSReport(report, opts)
}
