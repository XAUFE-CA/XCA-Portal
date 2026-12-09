package pgtls

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"database/sql"
	"errors"
	"net/url"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
)

// IsPQCKEX reports whether a negotiated TLS key exchange curve includes post-quantum security.
// IsPQCKEX 判断协商的 TLS 密钥交换曲线是否包含后量子安全能力。
func IsPQCKEX(curve tls.CurveID) bool {
	switch curve {
	case tls.X25519MLKEM768, tls.SecP256r1MLKEM768, tls.SecP384r1MLKEM1024, tls.MLKEM1024:
		return true
	default:
		return false
	}
}

// IsMLDSASig reports whether an X.509 signature algorithm uses NIST FIPS 204 ML-DSA.
// IsMLDSASig 判断 X.509 签名算法是否属于 NIST FIPS 204 ML-DSA。
func IsMLDSASig(alg x509.SignatureAlgorithm) bool {
	switch alg {
	case x509.MLDSA44, x509.MLDSA65, x509.MLDSA87:
		return true
	default:
		return false
	}
}

// IsMLDSAPubKey reports whether an X.509 certificate carries an ML-DSA public key.
// IsMLDSAPubKey 判断 X.509 证书是否携带 ML-DSA 公钥。
func IsMLDSAPubKey(alg x509.PublicKeyAlgorithm) bool {
	return alg.String() == "ML-DSA"
}

// ClassifyLevel assigns an honest PQC tier and never elevates an unverified certificate chain.
// ClassifyLevel 根据协商状态与已验证证书链如实划分后量子等级，绝不提升未验证证书链的等级。
func ClassifyLevel(cs tls.ConnectionState) string {
	if len(cs.VerifiedChains) == 0 || len(cs.VerifiedChains[0]) == 0 {
		return "unverified"
	}
	if cs.Version < tls.VersionTLS13 || !IsPQCKEX(cs.CurveID) {
		return "level_1_classical"
	}
	chain := cs.VerifiedChains[0]
	leaf := chain[0]
	leafIsMLDSA := IsMLDSAPubKey(leaf.PublicKeyAlgorithm)
	chainIsFullMLDSA := leafIsMLDSA && IsMLDSASig(leaf.SignatureAlgorithm)
	if chainIsFullMLDSA {
		for _, cert := range chain {
			if !IsMLDSASig(cert.SignatureAlgorithm) || !IsMLDSAPubKey(cert.PublicKeyAlgorithm) {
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

// ValidateProductionDSN enforces sslmode=verify-full and rejects host override parameters without leaking credentials.
// ValidateProductionDSN 强制校验生产数据库连接使用 sslmode=verify-full 并拒绝 host 覆盖参数，且不泄露凭据。
func ValidateProductionDSN(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") || u.Hostname() == "" {
		return errors.New("DATABASE_URL is invalid")
	}
	query, err := url.ParseQuery(u.RawQuery)
	if err != nil || len(query["sslmode"]) != 1 || query.Get("sslmode") != "verify-full" || query.Has("host") || query.Has("hostaddr") {
		return errors.New("DATABASE_URL must enforce sslmode=verify-full")
	}
	return nil
}

// ApplyProductionPolicy hardens a pgx connection to require TLS 1.3, X25519MLKEM768, and a verified certificate chain.
// ApplyProductionPolicy 加固 pgx 连接策略，强制要求 TLS 1.3、X25519MLKEM768 与已验证证书链。
func ApplyProductionPolicy(connCfg *pgx.ConnConfig) error {
	if connCfg == nil || connCfg.TLSConfig == nil {
		return errors.New("PostgreSQL TLS configuration is required in production")
	}
	tlsCfg := connCfg.TLSConfig
	if tlsCfg.InsecureSkipVerify || tlsCfg.ServerName == "" {
		return errors.New("PostgreSQL TLS must enforce full hostname and certificate verification")
	}
	tlsCfg.MinVersion = tls.VersionTLS13
	tlsCfg.CurvePreferences = []tls.CurveID{tls.X25519MLKEM768}
	origVerify := tlsCfg.VerifyConnection
	tlsCfg.VerifyConnection = func(cs tls.ConnectionState) error {
		if origVerify != nil {
			if err := origVerify(cs); err != nil {
				return err
			}
		}
		if cs.Version < tls.VersionTLS13 {
			return errors.New("PostgreSQL TLS policy violation: TLS 1.3 is required")
		}
		if !IsPQCKEX(cs.CurveID) {
			return errors.New("PostgreSQL TLS policy violation: post-quantum hybrid key exchange is required")
		}
		if len(cs.VerifiedChains) == 0 || len(cs.VerifiedChains[0]) == 0 {
			return errors.New("PostgreSQL TLS policy violation: verified certificate chain is required")
		}
		return nil
	}
	return nil
}

// NewPool creates a pgxpool.Pool with production TLS/PQC enforcement when production is true.
// NewPool 创建 pgxpool.Pool，在生产环境下自动施加 TLS 1.3 与后量子密钥交换策略。
func NewPool(ctx context.Context, dsn string, production bool) (*pgxpool.Pool, error) {
	if !production {
		return pgxpool.New(ctx, dsn)
	}
	if err := ValidateProductionDSN(dsn); err != nil {
		return nil, err
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, errors.New("invalid database connection configuration")
	}
	if err := ApplyProductionPolicy(cfg.ConnConfig); err != nil {
		return nil, err
	}
	return pgxpool.NewWithConfig(ctx, cfg)
}

// OpenSQL opens a database/sql handle backed by pgx with production TLS/PQC enforcement when production is true.
// OpenSQL 通过 pgx 打开 database/sql 连接，在生产环境下施加相同的 TLS 1.3 与后量子密钥交换策略。
func OpenSQL(dsn string, production bool) (*sql.DB, error) {
	if !production {
		return sql.Open("pgx/v5", dsn)
	}
	if err := ValidateProductionDSN(dsn); err != nil {
		return nil, err
	}
	connCfg, err := pgx.ParseConfig(dsn)
	if err != nil {
		return nil, errors.New("invalid database connection configuration")
	}
	if err := ApplyProductionPolicy(connCfg); err != nil {
		return nil, err
	}
	return stdlib.OpenDB(*connCfg), nil
}
