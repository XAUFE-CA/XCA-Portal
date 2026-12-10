package migrations

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/golang-migrate/migrate/v4/database"
)

// schemaGuard checks the squashed migration after the runner takes its advisory lock.
// schemaGuard 在迁移进程取得咨询锁后检查合并后的迁移。
type schemaGuard struct {
	database.Driver
	db     *sql.DB
	schema string
}

func (g schemaGuard) Version() (int, bool, error) {
	version, dirty, err := g.Driver.Version()
	if err != nil || dirty {
		return version, dirty, err
	}
	switch version {
	case 5:
		return version, dirty, errors.New("schema records legacy migration 000005, which was merged into 000004; verify the database or restore a compatible backup before retrying")
	case 4:
		err = g.checkAccountProfileVersion()
	}
	return version, dirty, err
}

func (g schemaGuard) checkAccountProfileVersion() error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var compatible bool
	err := g.db.QueryRowContext(ctx, `SELECT EXISTS (
		SELECT 1
		FROM pg_catalog.pg_attribute a
		JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
		JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = $1 AND c.relname = 'account_profiles' AND c.relkind IN ('r', 'p')
		  AND a.attname = 'version' AND a.attnum > 0 AND NOT a.attisdropped
		  AND a.atttypid = 'pg_catalog.int8'::pg_catalog.regtype AND a.attnotnull
	)`, g.schema).Scan(&compatible)
	if err != nil {
		return fmt.Errorf("cannot check migration 000004 schema: %w", err)
	}
	if !compatible {
		return errors.New("schema records migration 000004 but lacks the expected account_profiles.version column; this may be the pre-merge schema; verify the database or restore a compatible backup before retrying")
	}
	return nil
}
