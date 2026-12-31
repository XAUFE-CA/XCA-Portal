import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSanitizedDockerEnv } from "../../deploy/scripts/lib/env.mjs";

const nginx = "nginx@sha256:7fc0fb4af7bf006aeb31aea88069976060f8f0a0a86b667126742cc17f4e31ae";
const runner =
  "mcr.microsoft.com/playwright@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579";
const root = mkdtempSync(join(tmpdir(), "xca-nginx-"));
const file = (name) => join(root, name);
const put = (name, data) => writeFileSync(file(name), data);
const docker = (...args) =>
  execFileSync("docker", args, {
    env: buildSanitizedDockerEnv(),
    encoding: "utf8",
    timeout: 60000,
    windowsHide: true,
  }).trim();
const name = `xca-nginx-${randomUUID()}`;
const secret = randomUUID();
const legacy = randomUUID();
const common = {
  TLS_CERT_PATH: "/case/cert.pem",
  TLS_KEY_PATH: "/case/key.pem",
  ACCESS_LOG: "/tmp/access",
  ERROR_LOG: "/tmp/failures",
  PORTAL_JS: "/case/portal.js",
  PROJECT: "drill",
  EO_SECRET: secret,
  XCA_PROXY_SECRET: legacy,
  API_PORT: "8080",
  PORTAL_PORT: "3000",
};
function render(source, options) {
  let text = readFileSync(`deploy/nginx/${source}.conf.template`, "utf8");
  for (const [key, value] of Object.entries({ ...common, ...options })) {
    text = text.replaceAll(`__${key}__`, value);
  }
  return text;
}

const created = [];
try {
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=portal.test",
      "-keyout",
      file("key.pem"),
      "-out",
      file("cert.pem"),
    ],
    { stdio: "ignore" },
  );
  copyFileSync("deploy/nginx/portal.js", file("portal.js"));
  put("allowed", "127.0.0.1/32 1;\n");
  put("denied", "192.0.2.0/24 1;\n");
  put(
    "nginx.conf",
    `load_module modules/ngx_http_js_module.so;
    worker_processes 1;
    events {}
    http {
      ${render("portal", { SITE: "test", HOST: "portal.test", EO_CIDRS: "/case/allowed", ROBOTS: "noindex, nofollow, noarchive" })}
      ${render("portal", { SITE: "other", HOST: "other.test", EO_CIDRS: "/case/denied", ROBOTS: "" })}
      ${render("api.xcac.net")}
      ${render("api.xca.shenshijun.space")}
    }`,
  );
  put(
    "exercise.mjs",
    `import assert from 'node:assert/strict';\nawait (${exercise.toString()})('${secret}', '${legacy}');`,
  );
  docker(
    "create",
    "--pull=never",
    "--name",
    name,
    "--network=none",
    "--entrypoint",
    "nginx",
    nginx,
    "-c",
    "/case/nginx.conf",
    "-g",
    "daemon off;",
  );
  created.push(name);
  docker("cp", root, `${name}:/case`);
  docker("start", name);
  if (docker("inspect", "-f", "{{.State.Running}}", name) !== "true") {
    throw new Error(docker("logs", name));
  }
  docker("exec", name, "nginx", "-t", "-c", "/case/nginx.conf");
  const test = `${name}-test`;
  docker(
    "create",
    "--pull=never",
    "--name",
    test,
    "--network",
    `container:${name}`,
    runner,
    "node",
    "/exercise.mjs",
  );
  created.push(test);
  docker("cp", file("exercise.mjs"), `${test}:/exercise.mjs`);
  docker("start", "-a", test);
  assert.equal(docker("inspect", "-f", "{{.State.ExitCode}}", test), "0");
  const assets = "/var/lib/xca-portal-assets/drill/_nuxt";
  docker("exec", name, "mkdir", "-p", assets);
  put("previous.js", "export const previous = true;");
  docker("cp", file("previous.js"), `${name}:${assets}/Prev1234.js`);
  docker("exec", name, "ln", "-s", `${assets}/Prev1234.js`, `${assets}/Link1234.js`);
  const ssr = `${name}-ssr`;
  put(
    "ssr.mjs",
    `import assert from 'node:assert/strict';\nawait (${checkSSR.toString()})('${secret}');`,
  );
  docker(
    "create",
    "--pull=never",
    "--name",
    ssr,
    "--network",
    `container:${name}`,
    "--user",
    "65532:65532",
    "--cap-drop=ALL",
    "-e",
    "XCA_DISABLE_BACKEND_PROXY=1",
    "-e",
    "NUXT_SITE_NOINDEX=true",
    "-e",
    "NITRO_HOST=127.0.0.1",
    "-e",
    "NITRO_PORT=3000",
    runner,
    "node",
    "/ssr.mjs",
  );
  created.push(ssr);
  docker("cp", ".output", `${ssr}:/.output`);
  docker("cp", file("ssr.mjs"), `${ssr}:/ssr.mjs`);
  docker("start", "-a", ssr);
  assert.equal(docker("inspect", "-f", "{{.State.ExitCode}}", ssr), "0");
  const logs = docker("exec", name, "cat", "/tmp/access", "/tmp/failures") + docker("logs", name);
  assert.match(logs, /GET \/api\/v1\/auth\/session/);
  assert.match(logs, /PUT \/api\/v1\/media\/uploads\/one" 408 /);
  assert.match(logs, /GET \/api\/v1\/auth\/session" 504 /);
  for (const value of [secret, legacy, "sensitive", "?"]) assert.equal(logs.includes(value), false);
  console.log("Nginx portal and legacy API routes passed");
} finally {
  if (created.length) docker("rm", "-f", ...created.reverse());
  rmSync(root, { recursive: true, force: true });
}

async function checkSSR(edge) {
  const { request } = await import("node:https");
  const { once } = await import("node:events");
  const { spawn } = await import("node:child_process");
  const server = spawn(process.execPath, ["/.output/server/index.mjs"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    await once(server.stdout, "data", { signal: AbortSignal.timeout(10000) });
    async function page(path, locale, status = 200, cache = "no-store") {
      const req = request({
        host: "127.0.0.1",
        servername: "portal.test",
        rejectUnauthorized: false,
        agent: false,
        path,
        headers: {
          host: "portal.test",
          "x-xca-origin-secret": edge,
          "eo-connecting-ip": "192.0.2.5",
          cookie: `session=sensitive; xca-locale=${locale}; xca-theme=dark`,
        },
      });
      const response = once(req, "response");
      req.end();
      const [res] = await response;
      const chunks = [];
      for await (const chunk of res) chunks.push(chunk);
      assert.equal(res.statusCode, status, path);
      assert.equal(res.headers["cache-control"], cache);
      assert.match(res.headers["x-robots-tag"], /noindex/);
      assert.equal(res.headers["set-cookie"], undefined);
      return Buffer.concat(chunks).toString();
    }
    assert.match(await page("/about", "zh-CN"), /<h1\b[^>]*>\s*关于我们/);
    const english = await page("/about", "en");
    assert.match(english, /lang="en"/);
    assert.match(english, /<h1\b[^>]*>\s*About us/);
    await page("/admin", "en");
    await page("/admin/gallery-audit", "zh-CN");
    await page("/account", "zh-CN");
    assert.equal(
      await page("/_nuxt/Prev1234.js", "en", 200, "public, max-age=31536000, immutable"),
      "export const previous = true;",
    );
    await page("/_nuxt/Link1234.js", "en", 404);
  } finally {
    server.kill();
  }
}

// Both HTTP recorders and the HTTPS client share only the disconnected loopback namespace.
// 上游记录器和 HTTPS 客户端只共享断网容器的回环网络。
async function exercise(edge, old) {
  const { createServer } = await import("node:http");
  const { request } = await import("node:https");
  const { once } = await import("node:events");
  const visits = [];
  const oauth = "/api/v1/auth/oauth";
  const managementEmail = /^\/api\/v1\/auth\/(totp|passkeys|admin)\/email\/(code|verify)$/;
  const unbind = "/api/v1/auth/oauth/unbind";
  const attributes = "=sensitive; Path=/; HttpOnly; Secure; SameSite=Lax";
  const replacement = `__Host-xca_session${attributes}`;
  let managementStatus;
  let managementCookie;
  let oauthReturn;
  function contentType(path, url) {
    if (url.endsWith("?html")) return "text/html";
    if (path.endsWith(".woff2")) return "font/woff2";
    if (path.endsWith(".svg")) return "image/svg+xml";
    if (path.endsWith(".webp")) return "image/webp";
    if (path.endsWith(".js")) return "application/javascript";
    return "application/octet-stream";
  }
  function setAuthResponse(path, body, res) {
    const route = /^\/api\/v1\/auth\/oauth\/(github|qq)\/(start|step-up\/(?:options|verify))$/.exec(
      path,
    );
    const email = managementEmail.exec(path);
    if (route || path === unbind || path === `${oauth}/finish` || email) {
      if (path.endsWith("/start")) {
        res.setHeader("Set-Cookie", `__Host-xca_${route[1]}${attributes}`);
      } else if (path.endsWith("/finish")) {
        res.setHeader("Set-Cookie", replacement);
      } else if (path.endsWith("/options") || path.endsWith("/code")) {
        res.removeHeader("Set-Cookie");
        if (email || body.toString() === '{"method":"email"}') {
          res.statusCode = 202;
          res.setHeader("Retry-After", "60");
        }
      } else {
        res.statusCode = 204;
        const key = email ? (email[1] === "passkeys" ? "passkey" : email[1]) : route?.[1];
        res.setHeader(
          "Set-Cookie",
          path === unbind ? replacement : `__Host-xca_${key}_verify${attributes}`,
        );
      }
      if (managementStatus) res.statusCode = managementStatus;
      if (managementCookie) res.setHeader("Set-Cookie", managementCookie);
    }
  }
  function upstreamStatus(url, callback) {
    if (url.endsWith("?error")) return 403;
    return callback || url.startsWith("/api/v1/oidc/authorize") ? 303 : 200;
  }
  const servers = [3000, 8080, 8081].map((port) =>
    createServer(async (req, res) => {
      if (req.url.endsWith("?partial")) {
        req.resume();
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      visits.push({ port, headers: req.headers, path: req.url, method: req.method, body });
      if (req.url.endsWith("?slow")) return;
      const asset = req.url.startsWith("/_nuxt/");
      const callback = /^\/api\/v1\/auth\/oauth\/(github|qq)\/callback/.test(req.url);
      res.statusCode = upstreamStatus(req.url, callback);
      const path = req.url.split("?", 1)[0];
      res.setHeader("Content-Type", contentType(path, req.url));
      res.setHeader("Cache-Control", "public");
      res.setHeader("X-Secret", "sensitive");
      res.setHeader("X-Accel-Redirect", "/sensitive");
      res.setHeader("Location", callback ? oauthReturn : "/auth/login#sensitive");
      res.setHeader("Content-Security-Policy", "default-src 'self'");
      if (
        (!asset && !/^\/(?:brand\/|intro\/|intro-gate\.js$)/.test(path)) ||
        req.url.endsWith("?cookie")
      ) {
        res.setHeader("Set-Cookie", ["session=sensitive; HttpOnly", "second=1"]);
      }
      setAuthResponse(path, body, res);
      res.end(res.statusCode === 204 ? undefined : Buffer.from([0, 255, 128]));
    }).listen(port, "127.0.0.1"),
  );
  await Promise.all(servers.map((server) => once(server, "listening")));
  const token = "sensitive";
  const cookie = "session=sensitive; xca-theme=dark; xca-locale=en; unwanted=a";
  const auth = "Bearer sensitive";
  const pulse = "x-xca-pulse-display";
  const ip = "eo-connecting-ip";
  const operation = "x-xca-auth-operation";
  const secretHeader = "x-xca-origin-secret";
  const client = "2001:db8::2";
  const defaults = {
    [secretHeader]: edge,
    [ip]: client,
    authorization: auth,
    cookie,
    [pulse]: token,
    [operation]: token,
    "x-xca-expected-user": token,
    "x-forwarded-for": "192.0.2.7",
    "x-xca-proxy-secret": old,
    forwarded: "for=192.0.2.7",
    origin: "https://portal.test",
  };
  async function send(path, options = {}) {
    const {
      host = "portal.test",
      method = "GET",
      status = 200,
      headers = {},
      body,
      cache = "no-store",
    } = options;
    const before = visits.length;
    const req = request({
      host: "127.0.0.1",
      servername: host,
      path,
      method,
      agent: false,
      rejectUnauthorized: false,
      headers: { ...defaults, host, ...headers },
    });
    const response = once(req, "response");
    if (body) req.write(body);
    req.end();
    const [res] = await response;
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    assert.equal(res.statusCode, status, `${method} ${path}`);
    assert.equal(res.headers["cache-control"], cache, path);
    if (options.reject) assert.equal(visits.length, before, path);
    else {
      assert.equal(visits.length, before + 1, path);
      if (status === 204) assert.equal(chunks.length, 0);
      else if (method !== "HEAD" && status !== 504)
        assert.deepEqual(Buffer.concat(chunks), Buffer.from([0, 255, 128]));
    }
    return { ...visits.at(-1), response: res.headers };
  }
  try {
    const session = "/api/v1/auth/session";
    const display = "/api/v1/activities/demo/pulse/display";
    const upload = "/api/v1/media/uploads/one";
    const deny = (path, status, options) => send(path, { ...options, status, reject: true });
    for (const headers of [
      { [secretHeader]: "" },
      { [secretHeader]: old },
      { host: "unknown.test" },
      { [ip]: "" },
      { [ip]: "999.1.1.1" },
      { [ip]: "::bad::" },
      { [ip]: "1.2.3.4, 2.3.4.5" },
    ]) {
      await deny(session, 403, { headers });
    }
    await deny(session, 403, { host: "other.test" });
    for (const path of [
      "/api//v1/auth",
      "/api/v1/%74oken",
      "/api/v1/../x",
      "/%2Fapi",
      "/api/v1/./token",
      "/api/v1/a\\b",
      "/api/v1/a;b",
    ])
      await deny(path, 400);
    for (const path of [
      "/api",
      "/api/v1",
      "/api/other",
      "/healthz",
      "/readyz",
      "/.well-known/unknown",
    ])
      await deny(path, 404);
    const query = "?state=sensitive%2Ffoo&state=2";
    const browser = await send(session + query, { headers: { [ip]: "192.0.2.5" } });
    assert.equal(browser.port, 8080);
    assert.equal(browser.path, session + query);
    assert.equal(browser.headers.cookie, cookie);
    assert.equal(browser.headers[operation], token);
    assert.equal(browser.headers["x-xca-expected-user"], token);
    assert.equal(browser.headers["x-forwarded-for"], "192.0.2.5");
    assert.equal(browser.headers.origin, defaults.origin);
    const auditPath = "/api/v1/gallery/audit?operation=auto_purge&limit=25";
    const audit = await send(auditPath);
    assert.equal(audit.port, 8080);
    assert.equal(audit.path, auditPath);
    assert.equal(audit.headers.cookie, cookie);
    assert.equal(audit.headers["x-xca-expected-user"], token);
    assert.equal(audit.headers.authorization, undefined);
    for (const key of ["authorization", "forwarded", ip, pulse, secretHeader, "x-xca-proxy-secret"])
      assert.equal(browser.headers[key], undefined);
    for (const key of ["location", "set-cookie", "x-secret"])
      assert.equal(browser.response[key], undefined);
    for (const route of ["email/verify", "totp/login"]) {
      const login = await send(`/api/v1/auth/${route}`, { method: "POST" });
      assert.equal(login.response["set-cookie"].length, 2);
    }
    const json = { "content-type": "application/json" };
    const method = "POST";
    async function checkOAuth(provider, other) {
      const callback = `${oauth}/${provider}/callback`;
      const flow = `__Host-xca_${provider}${attributes}`;
      for (const [route, allowed] of [
        [`${provider}/start`, flow],
        ["finish", replacement],
        ["bindings", null],
        [`${provider}/start/extra`, null],
      ]) {
        const path = `${oauth}/${route}`;
        assert.equal((await send(path)).response["set-cookie"], undefined);
        const rejected = await send(`${path}?error`, { method, status: 403 });
        assert.equal(rejected.response["set-cookie"], undefined);
        assert.deepEqual(
          (await send(path, { method })).response["set-cookie"],
          allowed ? [allowed] : undefined,
        );
        if (!allowed) continue;
        managementCookie = `__Host-xca_${other}${attributes}`;
        assert.equal((await send(path, { method })).response["set-cookie"], undefined);
        managementCookie = undefined;
      }
      const handle = `${"a_1-".repeat(10)}abQ`;
      for (const path of ["/", "/account?section=security"]) {
        for (const result of [handle, "invalid", "denied", "unavailable"]) {
          oauthReturn = `${path}#${provider}=${result}`;
          const url = `${callback}?code=sensitive&state=sensitive`;
          const scoped = `${cookie}; __Host-xca_${provider}=browser`;
          const headers = {
            cookie: `${scoped}; __Host-xca_${other}=wrong; __Host-xca_${other}_verify=wrong`,
          };
          const reply = await send(url, { status: 303, headers });
          assert.equal(reply.path, url);
          assert.equal(reply.headers.cookie, scoped);
          assert.equal(reply.response.location, oauthReturn);
          assert.equal(reply.response["set-cookie"], undefined);
          assert.equal(reply.response["referrer-policy"], "no-referrer");
        }
      }
      for (const path of [callback, `${callback}/extra`]) {
        const method = path === callback ? "POST" : "GET";
        assert.equal((await send(path, { method, status: 303 })).response.location, undefined);
      }
      assert.equal((await send(`${callback}?error`, { status: 403 })).response.location, undefined);
      for (oauthReturn of [
        `https://other.test/#${provider}=invalid`,
        `//other.test/#${provider}=denied`,
        `/account#${provider}=invalid`,
        `/?code=sensitive#${provider}=invalid`,
        `/#${provider}=invalid&state=sensitive`,
        `/#${provider}=${handle}=`,
        `/#${provider}=short`,
        `/#${other}=${handle}`,
      ]) {
        assert.equal((await send(callback, { status: 303 })).response.location, undefined);
      }
    }
    async function checkStepUp(provider, other) {
      const stepUp = `${oauth}/${provider}/step-up`;
      const optionsPath = `${stepUp}/options`;
      const verifyPath = `${stepUp}/verify`;
      const proof = `__Host-xca_${provider}_verify${attributes}`;
      for (const host of ["portal.test", "api.xcac.net", "api.xca.shenshijun.space"]) {
        for (const [path, status, body, allowed] of [
          [optionsPath, 202, '{"method":"email"}', undefined],
          [optionsPath, 200, '{"method":"passkey"}', undefined],
          [verifyPath, 204, '{"method":"totp","code":"123456"}', proof],
          [unbind, 204, JSON.stringify({ binding_id: "sensitive", provider }), replacement],
        ]) {
          const result = await send(path, { host, method, status, body, headers: json });
          assert.equal(result.port, host === "api.xca.shenshijun.space" ? 8081 : 8080);
          assert.equal(result.path, path);
          assert.equal(result.body.toString(), body);
          assert.equal(result.headers["content-type"], json["content-type"]);
          assert.equal(result.headers.cookie, cookie);
          assert.equal(result.headers["x-xca-expected-user"], token);
          assert.equal(result.headers[operation], path === unbind ? token : undefined);
          assert.equal(result.headers.origin, defaults.origin);
          assert.equal(result.headers.authorization, undefined);
          assert.equal(result.response["referrer-policy"], "no-referrer");
          if (status === 202) assert.equal(result.response["retry-after"], "60");
          if (allowed) assert.deepEqual(result.response["set-cookie"], [allowed]);
          else assert.equal(result.response["set-cookie"], undefined);
        }
      }
      await checkRejectedCookies(verifyPath, optionsPath, proof, other);
      for (const path of [stepUp, `${verifyPath}/`, `${optionsPath}/extra`])
        await deny(path, 404, { method });
      await deny(`${stepUp}/%76erify`, 400, { method });
    }
    async function checkRejectedCookies(verifyPath, optionsPath, proof, other) {
      for (const path of [verifyPath, unbind]) {
        for (const status of [200, 400, 403, 429]) {
          managementStatus = status;
          assert.equal((await send(path, { method, status })).response["set-cookie"], undefined);
        }
        managementStatus = 204;
        if (path.includes("/email/")) await deny(path, 405);
        else assert.equal((await send(path, { status: 204 })).response["set-cookie"], undefined);
        for (const invalid of [
          path === unbind ? proof : replacement,
          `__Host-xca_${other}_verify${attributes}`,
          [proof, replacement],
        ]) {
          managementCookie = invalid;
          assert.equal(
            (await send(path, { method, status: 204 })).response["set-cookie"],
            undefined,
          );
        }
        managementCookie = undefined;
      }
      for (const path of [`${verifyPath}?unexpected`, `${unbind}?unexpected`]) {
        assert.equal((await send(path, { method, status: 204 })).response["set-cookie"], undefined);
      }
      managementCookie = proof;
      for (const status of [200, 202, 204]) {
        managementStatus = status;
        assert.equal(
          (await send(optionsPath, { method, status })).response["set-cookie"],
          undefined,
        );
      }
      managementCookie = undefined;
      managementStatus = undefined;
    }
    await checkOAuth("github", "qq");
    await checkStepUp("github", "qq");
    await checkOAuth("qq", "github");
    await checkStepUp("qq", "github");
    const proofs = `${cookie}; __Host-xca_totp_verify=sensitive; __Host-xca_passkey_verify=sensitive; __Host-xca_admin_verify=sensitive; xca_admin_verify_dev=wrong`;
    for (const path of [
      session,
      "/api/v1/rbac/step-up/verify",
      "/api/v1/gallery/purge",
      "/api/v1/auth/passkeys/step-up/options",
    ]) {
      assert.equal(
        (await send(path, { method, headers: { cookie: proofs } })).headers.cookie,
        cookie,
      );
    }
    const managementRoutes = {
      totp: ["status", "setup", "confirm", "disable"].map((route) => `auth/totp/${route}`),
      passkeys: ["registration/options", "registration/verify", "revoke"].map(
        (route) => `auth/passkeys/${route}`,
      ),
      admin: [
        "rbac",
        "admin/invitations",
        "admin/members/b20591af-3907-413d-a5b5-daa88d7ebfe2",
        "activities",
        "gallery/purge",
      ].map((route) => `${route}/step-up/options`),
    };
    for (const [kind, routes] of Object.entries(managementRoutes)) {
      const email = `/api/v1/auth/${kind}/email`;
      const key = kind === "passkeys" ? "passkey" : kind;
      const other = kind === "totp" ? "passkey" : "totp";
      const proof = `__Host-xca_${key}_verify${attributes}`;
      const verified = `${cookie}; __Host-xca_${key}_verify=sensitive`;
      for (const host of ["portal.test", "api.xcac.net", "api.xca.shenshijun.space"]) {
        for (const [route, status, body] of [
          ["code", 202, "{}"],
          ["verify", 204, '{"flow_id":"challenge","code":"123456"}'],
        ]) {
          const result = await send(`${email}/${route}`, {
            host,
            method,
            status,
            body,
            headers: host === "portal.test" ? { ...json, cookie: proofs } : json,
          });
          assert.equal(result.headers.cookie, cookie);
          assert.equal(result.headers[operation], undefined);
          assert.equal(result.headers["x-xca-expected-user"], token);
          assert.equal(result.headers.origin, defaults.origin);
          assert.equal(result.body.toString(), body);
          if (status === 202) assert.equal(result.response["retry-after"], "60");
          assert.deepEqual(result.response["set-cookie"], status === 204 ? [proof] : undefined);
        }
      }
      await checkRejectedCookies(`${email}/verify`, `${email}/code`, proof, other);
      await deny(`${email}/verify/extra`, 404, { method });
      for (const route of routes) {
        for (const method of ["GET", "POST"]) {
          const result = await send(`/api/v1/${route}`, {
            method,
            headers: { cookie: proofs },
          });
          const allowed = method === (route === "auth/totp/status" ? "GET" : "POST");
          assert.equal(result.headers.cookie, allowed ? verified : cookie);
          assert.equal(result.headers["x-xca-expected-user"], token);
          assert.equal(result.response["set-cookie"], undefined);
        }
      }
    }
    async function checkOidc() {
      const redirect = await send("/api/v1/oidc/authorize", { status: 303 });
      assert.equal(redirect.response.location, "/auth/login#sensitive");
      for (const route of [
        "token",
        "revoke",
        "userinfo",
        "jwks",
        "openid-configuration",
        "oauth-authorization-server",
      ]) {
        const path = `/api/v1/oidc/${route}`;
        const result = await send(path);
        assert.equal(
          result.headers.authorization,
          ["token", "userinfo", "revoke"].includes(route) ? auth : undefined,
        );
        assert.equal(result.headers.cookie, undefined);
        assert.equal(result.headers[operation], undefined);
        assert.equal(result.response["set-cookie"], undefined);
        if (route.includes("-")) {
          const discovery = `/.well-known/${route}`;
          for (const method of ["GET", "HEAD"]) {
            const found = await send(discovery + query, { method });
            assert.equal(found.path, path + query);
            assert.equal(found.headers.cookie, undefined);
            assert.equal(found.headers.authorization, undefined);
          }
          await deny(discovery, 405, { method: "POST" });
        }
      }
    }
    await checkOidc();
    for (const host of ["portal.test", "api.xcac.net", "api.xca.shenshijun.space"]) {
      if (host !== "portal.test")
        await deny(display, 403, { host, headers: { "x-xca-proxy-secret": edge } });
      assert.equal((await send(display + query, { host })).headers[pulse], token);
      assert.equal((await send(display, { host, method: "POST" })).headers[pulse], undefined);
      assert.equal((await send(`${display}/other`, { host })).headers[pulse], undefined);
      assert.equal((await send(`${display}?error`, { host, status: 403 })).headers[pulse], token);
    }
    for (const value of ["gzip", "identity", ""])
      await deny(upload, 415, { method: "PUT", headers: { "content-encoding": value } });
    const body = Buffer.alloc(768 * 1024, Buffer.from([0, 255, 128, 17]));
    for (const headers of [{}, { "content-length": body.length }]) {
      const sent = await send(upload, { method: "PUT", body, headers });
      assert.deepEqual(sent.body, body);
      assert.equal(sent.method, "PUT");
    }
    await deny(upload, 413, { method: "PUT", headers: { "content-length": 1048577 } });
    for (const path of [
      "/",
      "/account",
      "/admin",
      "/admin/gallery-audit",
      "/api/documents/about",
      "/robots.txt",
      "/media/remote",
    ]) {
      const page = await send(path);
      assert.equal(page.port, 3000);
      assert.equal(page.headers.cookie, "xca-theme=dark; xca-locale=en");
      assert.equal(page.headers["x-forwarded-for"], client);
      for (const key of ["authorization", "origin", secretHeader, operation, pulse])
        assert.equal(page.headers[key], undefined);
      assert.match(page.response["x-robots-tag"], /noindex/);
      assert.equal(page.response["content-security-policy"], "default-src 'self'");
    }
    const chunk = "/_nuxt/Abc_1234.js";
    await send(chunk, { cache: "public, max-age=31536000, immutable" });
    await send(`${chunk}?cookie`);
    await send(`${chunk}?error`, { status: 403 });
    await send("/_nuxt/builds/latest.json");
    await send("/_nuxt/manifest.js");
    const font = "/_nuxt/maple-mono-nf-cn-regular.ymBllpvs.woff2";
    await send(font, { cache: "public, max-age=31536000, immutable" });
    await send(`${font}?html`);
    await send(`${font}?cookie`);
    await send("/_nuxt/regular.woff2");
    for (const image of ["/brand/ca-mark.svg", "/intro/sky-day.webp"]) {
      await send(image, { cache: "public, max-age=300, s-maxage=3600, must-revalidate" });
      await send(`${image}?html`);
      await send(`${image}?cookie`);
    }
    await send("/intro-gate.js", { cache: "public, max-age=0, must-revalidate" });
    // Nginx may close an incomplete request without a response. Verify the 408 in the safe log.
    // 正文不完整时 Nginx 可直接断开连接，通过脱敏日志校验 408。
    const partial = request({
      host: "127.0.0.1",
      servername: "portal.test",
      rejectUnauthorized: false,
      agent: false,
      method: "PUT",
      path: `${upload}?partial`,
      headers: { ...defaults, host: "portal.test", "content-length": 100 },
    });
    const closed = new Promise((resolve, reject) => {
      partial.on("error", (error) => {
        if (error.code !== "ECONNRESET") reject(error);
      });
      partial.on("response", (res) => res.resume());
      partial.on("close", resolve);
    });
    const started = Date.now();
    partial.write("sensitive");
    await Promise.all([closed, send(`${session}?slow`, { status: 504 })]);
    assert.ok(Date.now() - started >= 14500);
  } finally {
    for (const server of servers) server.close();
  }
}
