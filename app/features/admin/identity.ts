export function adminIdentity({
  real_name,
  login_name,
}: {
  real_name: string;
  login_name: string;
}) {
  return real_name && real_name !== login_name ? `${real_name} · ${login_name}` : login_name;
}
