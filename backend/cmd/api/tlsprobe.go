package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/pgtls"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type tlsProbeOptions struct {
	requireTLS13   bool
	requirePQCKEX  bool
	requirePQCFull bool
}

type tlsProbeReport struct {
	TLSVersion       string   `json:"tls_version"`
	CipherSuite      string   `json:"cipher_suite"`
	CurveID          uint16   `json:"curve_id"`
	CurveName        string   `json:"curve_name"`
	VerifiedChainLen int      `json:"verified_chain_len"`
	LeafSigAlg       string   `json:"leaf_sig_alg,omitempty"`
	LeafPubKeyAlg    string   `json:"leaf_pubkey_alg,omitempty"`
	LeafDNSNames     []string `json:"leaf_dns_names,omitempty"`
	LeafNotAfter     string   `json:"leaf_not_after,omitempty"`
	CASigAlg         string   `json:"ca_sig_alg,omitempty"`
	CAPubKeyAlg      string   `json:"ca_pubkey_alg,omitempty"`
	PQCLevel         string   `json:"pqc_level"`
	PGVersion        string   `json:"pg_version,omitempty"`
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

// classifyPQCLevel delegates to pgtls.ClassifyLevel so probe and runtime share identical PQC classification.
// classifyPQCLevel 复用 pgtls.ClassifyLevel，确保探针与运行时使用一致的后量子等级判定。
func classifyPQCLevel(cs tls.ConnectionState) string {
	return pgtls.ClassifyLevel(cs)
}

func buildTLSReport(cs tls.ConnectionState, pgVersion string) tlsProbeReport {
	verifiedLen := 0
	if len(cs.VerifiedChains) > 0 {
		verifiedLen = len(cs.VerifiedChains[0])
	}
	report := tlsProbeReport{
		TLSVersion:       tls.VersionName(cs.Version),
		CipherSuite:      tls.CipherSuiteName(cs.CipherSuite),
		CurveID:          uint16(cs.CurveID),
		CurveName:        cs.CurveID.String(),
		VerifiedChainLen: verifiedLen,
		PQCLevel:         classifyPQCLevel(cs),
		PGVersion:        pgVersion,
	}
	if len(cs.PeerCertificates) > 0 {
		leaf := cs.PeerCertificates[0]
		report.LeafSigAlg = leaf.SignatureAlgorithm.String()
		report.LeafPubKeyAlg = leaf.PublicKeyAlgorithm.String()
		report.LeafDNSNames = leaf.DNSNames
		report.LeafNotAfter = leaf.NotAfter.UTC().Format(time.RFC3339)
	}
	if verifiedLen > 0 {
		root := cs.VerifiedChains[0][verifiedLen-1]
		report.CASigAlg = root.SignatureAlgorithm.String()
		report.CAPubKeyAlg = root.PublicKeyAlgorithm.String()
	}
	return report
}

func evaluateTLSReport(report tlsProbeReport, opts tlsProbeOptions) error {
	if report.VerifiedChainLen == 0 || report.PQCLevel == "unverified" {
		return errors.New("TLS policy violation: server certificate chain was not verified")
	}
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
	if err := pgtls.ValidateProductionDSN(dsn); err != nil {
		return err
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return errors.New("DATABASE_URL is invalid for --tls-probe")
	}
	if cfg.ConnConfig.TLSConfig == nil || cfg.ConnConfig.TLSConfig.InsecureSkipVerify || cfg.ConnConfig.TLSConfig.ServerName == "" {
		return errors.New("DATABASE_URL must enable TLS with full hostname and CA verification")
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
