package oauth

import (
	"context"
	"crypto/sha256"
	"errors"
	"net/netip"
	"strings"
	"time"

	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/ratelimit"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/auth/session"
	"github.com/XAUFE-CA/XCA-Portal/backend/internal/config"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrInvalid  = errors.New("invalid_or_expired_authentication")
	ErrSession  = errors.New("authentication_required")
	ErrRecent   = errors.New("step_up_required")
	ErrConflict = errors.New("oauth_conflict")
	ErrDenied   = errors.New("access_denied")
)

type Service struct {
	*settings
	*provider
	proof []byte
}

type settings struct {
	verificationPolicy
	pool        *pgxpool.Pool
	github, qq  provider
	rateKey     []byte
	recent, ttl time.Duration
}

func New(pool *pgxpool.Pool, cfg *config.Config) *Service {
	opts := &settings{
		verificationPolicy: policy(cfg),
		pool:               pool,
		github:             newGitHub(cfg.GitHubClientID, cfg.GitHubClientSecret, cfg.PublicOrigin),
		qq:                 newQQ(cfg.QQClientID, cfg.QQClientSecret, cfg.PublicOrigin),
		rateKey:            cfg.RateLimitHMACKey,
		recent:             cfg.Passkeys.RecentOTP,
		ttl:                cfg.SessionTTL,
	}
	return &Service{settings: opts, provider: &opts.github}
}

// ForQQ selects a separate application without carrying a proof across providers.
// 切换到 QQ 应用时不转移其他平台的二次验证凭证。
func (s *Service) ForQQ() *Service {
	return &Service{settings: s.settings, provider: &s.qq}
}

func (s *Service) admit(ctx context.Context, tx pgx.Tx, ip netip.Addr, user string) error {
	var now time.Time
	if tx.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&now) != nil {
		return auth.ErrUnavailable
	}
	start := now.UTC().Truncate(time.Minute)
	charge := func(scope, value string, max int) error {
		digest := ratelimit.SubjectDigest(s.rateKey, scope, value)
		count, end, err := ratelimit.Count(ctx, tx, scope, digest, now, start, start.Add(time.Minute), max, false)
		if err != nil {
			return auth.ErrUnavailable
		}
		if count > max {
			return &ratelimit.Error{RetryAfterSeconds: int((end.Sub(now) + time.Second - 1) / time.Second)}
		}
		return nil
	}
	if err := charge(s.name+"_ip", ratelimit.SourceKey(ip), 30); err != nil {
		return err
	}
	if user != "" {
		if err := charge(s.name+"_bind", user, 6); err != nil {
			return err
		}
	}
	return charge(s.name+"_start", s.app.ClientID, 300)
}

func (s *Service) Start(ctx context.Context, purpose, token, user, previousBrowser, oidcRequest string, ip netip.Addr) (string, string, error) {
	if !s.enabled() || !ip.IsValid() || (purpose != "login" && purpose != "bind") || (purpose == "bind") != (user != "") {
		return "", "", auth.ErrInvalidRequest
	}
	browser, _, err := session.NewToken()
	if err != nil {
		return "", "", err
	}
	if oidcRequest != "" {
		if _, ok := session.Digest(oidcRequest); !ok || purpose != "login" {
			return "", "", auth.ErrInvalidRequest
		}
		// Bind the portal continuation to the HttpOnly cookie, never to the outbound URL.
		// 门户返回句柄只与 HttpOnly Cookie 绑定，不放入外站地址。
		browser += "." + oidcRequest
	}
	state, digest, err := session.NewToken()
	if err != nil {
		return "", "", err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", "", auth.ErrUnavailable
	}
	defer tx.Rollback(context.Background())
	var sid string
	if purpose == "bind" {
		actor, ok := session.Digest(token)
		if !ok {
			return "", "", ErrSession
		}
		access, err := s.lockRecent(ctx, tx, actor, user)
		if err != nil {
			return "", "", err
		}
		sid = access.sid
		var bound bool
		if tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM oauth_bindings WHERE user_id=$1 AND provider=$2)`, user, s.name).Scan(&bound) != nil {
			return "", "", auth.ErrUnavailable
		}
		if bound {
			return "", "", ErrConflict
		}
	}
	if err := s.admit(ctx, tx, ip, user); err != nil {
		return "", "", err
	}
	if previousBrowser != "" {
		old := sha256.Sum256([]byte(previousBrowser))
		if _, err := tx.Exec(ctx, `DELETE FROM oauth_flows WHERE browser_digest=$1 AND provider=$2`, old[:], s.name); err != nil {
			return "", "", auth.ErrUnavailable
		}
	}
	cookie := sha256.Sum256([]byte(browser))
	_, err = tx.Exec(ctx, `INSERT INTO oauth_flows(state_digest,browser_digest,client_id,redirect_uri,user_id,session_id,provider,created_at,expires_at)
		VALUES ($1,$2,$3,$4,NULLIF($5,'')::uuid,NULLIF($6,'')::uuid,$7,statement_timestamp(),statement_timestamp()+interval '5 minutes')`,
		digest[:], cookie[:], s.app.ClientID, s.app.RedirectURL, user, sid, s.name)
	if err != nil || tx.Commit(ctx) != nil {
		return "", "", auth.ErrUnavailable
	}
	return s.authorize(state, browser), browser, nil
}

func (s *Service) Callback(ctx context.Context, browser, state, code string) (string, string, error) {
	digest, ok := session.Digest(state)
	if !s.enabled() || !ok || browser == "" {
		return "", "", ErrInvalid
	}
	// Claim once across all instances before exchanging the code, without holding a lock during I/O.
	// 所有实例在换码前共同争用一次性流程，访问外站期间不持有数据库锁。
	cookie := sha256.Sum256([]byte(browser))
	var purpose string
	err := s.pool.QueryRow(ctx, `UPDATE oauth_flows SET claimed=true
		WHERE state_digest=$1 AND browser_digest=$2 AND client_id=$3 AND redirect_uri=$4 AND provider=$5
		AND NOT claimed AND expires_at>clock_timestamp()
		RETURNING CASE WHEN user_id IS NULL THEN 'login' ELSE 'bind' END`,
		digest, cookie[:], s.app.ClientID, s.app.RedirectURL, s.name).Scan(&purpose)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", ErrInvalid
	}
	if err != nil {
		if s.name == "github" {
			return "", "", githubFailure("claim_flow", "database", 0, err)
		}
		return "", "", auth.ErrUnavailable
	}
	if code == "" {
		return purpose, "", ErrDenied
	}
	subject, err := s.subject(ctx, state, browser, code)
	if err != nil {
		return purpose, "", err
	}
	handle, result, err := session.NewToken()
	if err != nil {
		return purpose, "", err
	}
	query := `UPDATE oauth_flows f SET result_digest=$2,subject=$3 WHERE state_digest=$1
		AND expires_at>clock_timestamp() AND NOT EXISTS (SELECT FROM oauth_bindings b
		WHERE b.provider=f.provider AND (b.user_id=f.user_id OR (b.namespace=$4 AND b.subject=$3)))`
	if purpose == "login" {
		// An authorization already in flight must not log into a later replacement binding.
		// 授权开始后才新建的绑定不能用于这次登录。
		query = `UPDATE oauth_flows f SET result_digest=$2,binding_id=b.id FROM oauth_bindings b
			JOIN users u ON u.id=b.user_id AND u.status='active'
			WHERE f.state_digest=$1 AND f.expires_at>clock_timestamp() AND b.created_at<=f.created_at
			AND b.provider=f.provider AND b.namespace=$4 AND b.subject=$3`
	}
	tag, err := s.pool.Exec(ctx, query, digest, result[:], subject, s.namespace)
	if err != nil {
		if s.name == "github" {
			return purpose, "", githubFailure("save_result", "database", 0, err)
		}
		return purpose, "", auth.ErrUnavailable
	}
	if tag.RowsAffected() != 1 {
		return purpose, "", ErrInvalid
	}
	return purpose, handle, nil
}

func (s *Service) Finish(ctx context.Context, purpose, token, user, browser, handle, operation string) (string, auth.Identity, string, error) {
	var empty auth.Identity
	if !s.enabled() || !session.ValidOperationID(operation) || (purpose != "login" && purpose != "bind") || (purpose == "bind") != (user != "") {
		return "", empty, "", auth.ErrInvalidRequest
	}
	result, ok := session.Digest(handle)
	if !ok || browser == "" {
		return "", empty, "", ErrInvalid
	}
	cookie := sha256.Sum256([]byte(browser))
	if purpose == "bind" {
		err := s.bind(ctx, token, user, operation, result, cookie[:])
		return "", empty, "", err
	}
	sessionToken, id, err := s.login(ctx, operation, result, cookie[:])
	if err != nil {
		return "", empty, "", err
	}
	_, oidc, _ := strings.Cut(browser, ".")
	return sessionToken, id, oidc, nil
}
