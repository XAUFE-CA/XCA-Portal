package migrations

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/golang-migrate/migrate/v4"
	"github.com/golang-migrate/migrate/v4/database"
	pgxmigrate "github.com/golang-migrate/migrate/v4/database/pgx/v5"
	"github.com/jackc/pgx/v5"
)

// A version-only runner would skip the unreleased GitHub-only v25, so migrate up checks it explicitly.
// 仅按版本迁移会跳过未发布的 GitHub 单平台 v25，因此只在显式升级时检查该结构。
func (g schemaGuard) upgradeOAuthDraft(db *sql.DB, cfg *pgxmigrate.Config) error {
	ctx, cancel := context.WithTimeout(context.Background(), migrate.DefaultLockTimeout)
	defer cancel()
	table := pgx.Identifier{g.schema, cfg.MigrationsTable}.Sanitize()
	candidate := `SELECT (SELECT count(*)=1 AND bool_and(version=$1 AND NOT dirty) FROM ` + table + `)
		AND to_regclass(format('%I.oauth_flows',$2::text)) IS NOT NULL AND NOT EXISTS (
			SELECT FROM pg_catalog.pg_attribute WHERE attrelid=to_regclass(format('%I.oauth_flows',$2::text))
			AND attname='provider' AND NOT attisdropped)`
	var pending bool
	if err := db.QueryRowContext(ctx, candidate, oauthMigration, g.schema).Scan(&pending); err != nil || !pending {
		return err
	}

	// Recheck after acquiring the same lock as the pgx driver; the first lookup is only a fast path.
	// 首次查询只用于跳过无关库，取得与 pgx 驱动相同的锁后再复核。
	key, err := database.GenerateAdvisoryLockId(cfg.DatabaseName, g.schema, cfg.MigrationsTable)
	if err != nil {
		return err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock($1)`, key); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `LOCK TABLE `+table+` IN SHARE MODE`); err != nil {
		return err
	}
	if err := tx.QueryRowContext(ctx, candidate, oauthMigration, g.schema).Scan(&pending); err != nil || !pending {
		return err
	}
	if _, err := tx.ExecContext(ctx, `SET LOCAL search_path TO `+pgx.Identifier{g.schema}.Sanitize()+`, pg_temp;
		LOCK TABLE oauth_bindings, sessions, auth_operations, oauth_operation_effects, oauth_flows, passkey_step_up IN ACCESS EXCLUSIVE MODE`); err != nil {
		return err
	}
	g.db, g.githubOnly = tx, true
	if _, _, err := g.Version(); err != nil {
		return err
	}

	// Share the final constraints with fresh installs without executing the migration's transaction boundaries.
	// 复用新库迁移中的最终约束，不执行其中的事务边界语句。
	script, err := files.ReadFile("000025_github_oauth.up.sql")
	if err != nil {
		return err
	}
	body, ok := strings.CutSuffix(strings.TrimSpace(string(script)), "COMMIT;")
	start := strings.Index(body, "ALTER TABLE oauth_bindings")
	if !ok || start < 0 {
		return errors.New("missing OAuth provider migration section")
	}
	const releaseGitHubChecks = `ALTER TABLE sessions DROP CONSTRAINT sessions_oauth_binding_id_fkey,
		DROP CONSTRAINT sessions_oauth_source, DROP CONSTRAINT sessions_oauth_login;
		ALTER TABLE oauth_bindings DROP CONSTRAINT oauth_bindings_provider_check,
		DROP CONSTRAINT oauth_bindings_namespace_check, DROP CONSTRAINT oauth_bindings_subject_check;
		ALTER TABLE oauth_flows DROP CONSTRAINT oauth_flows_subject_check;`
	if _, err := tx.ExecContext(ctx, releaseGitHubChecks+body[start:]); err != nil {
		return err
	}
	g.githubOnly = false
	if _, _, err := g.Version(); err != nil {
		return err
	}
	return tx.Commit()
}
