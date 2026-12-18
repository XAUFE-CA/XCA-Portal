const reserved = [
  "guest",
  "anonymous",
  "admin",
  "administrator",
  "root",
  "system",
  "support",
  "null",
];

export function normalizedLogin(value: string) {
  const login = value.trim();
  if (/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(login) && !reserved.includes(login.toLowerCase()))
    return login;
}
