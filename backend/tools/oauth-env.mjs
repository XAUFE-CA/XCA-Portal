export const oauthKey = /^(?:GITHUB|QQ)_OAUTH_CLIENT_(?:ID|SECRET)$/i;

// Isolate inherited credentials before spawning tools, retaining them only for the development API.
// 启动工具前移除继承的凭据，仅为开发环境 API 保留这些值。
export function isolateOAuthCredentials(apiCredentials) {
  for (const key of Object.keys(process.env)) {
    if (!oauthKey.test(key)) continue;
    if (apiCredentials) apiCredentials[key] = process.env[key];
    delete process.env[key];
  }
}
