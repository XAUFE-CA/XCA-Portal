// Compare effective privileges, including those inherited through PUBLIC or another role.
// 比对实际生效的权限，包含从 PUBLIC 或其他角色继承的权限。
export function runtimeGrants(role, version) {
  const tables = [
    ["gallery.projects", ["status"], false],
    ["gallery.reviews", [], false],
  ];
  if (version >= 21)
    tables.push(
      ["media.images", ["state", "content_type", "width", "height", "bytes", "expires_at"], false],
      ["media.deletions", [], true],
      ["media.quotas", [], true],
    );
  const checks = [
    "rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)",
    "NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)",
    "NOT has_database_privilege(r.oid,current_database(),'CREATE')",
    "NOT has_table_privilege(r.oid,'public.schema_migrations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')",
    "NOT has_any_column_privilege(r.oid,'public.schema_migrations','SELECT,INSERT,UPDATE,REFERENCES')",
    "NOT has_schema_privilege(r.oid,'public','CREATE')",
  ];
  for (const schema of version >= 21 ? ["gallery", "media"] : ["gallery"]) {
    checks.push(
      `has_schema_privilege(r.oid,'${schema}','USAGE') AND NOT has_schema_privilege(r.oid,'${schema}','CREATE')`,
    );
  }
  for (const [name, columns, full] of tables) {
    const table = `'${name}'::regclass`;
    checks.push(
      `has_table_privilege(r.oid,${table},'SELECT') AND has_table_privilege(r.oid,${table},'INSERT')`,
      `has_table_privilege(r.oid,${table},'DELETE')=${full} AND has_table_privilege(r.oid,${table},'UPDATE')=${full}`,
      `NOT has_table_privilege(r.oid,${table},'TRUNCATE,TRIGGER,REFERENCES,MAINTAIN')`,
    );
    if (!full) {
      const expected = columns.length ? `attname IN ('${columns.join("','")}')` : "false";
      checks.push(`NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=${table} AND attnum>0 AND NOT attisdropped
 AND has_column_privilege(r.oid,${table},attnum,'UPDATE')<>(${expected}))`);
    }
  }
  if (version >= 21)
    checks.push(
      "has_column_privilege(r.oid,'public.activities','cover_image_id','UPDATE')",
      "has_column_privilege(r.oid,'public.activities','cover_image_id','INSERT')",
    );
  return `SELECT ${checks.join("\n AND ")} FROM pg_roles r WHERE r.rolname='${role}'`;
}
