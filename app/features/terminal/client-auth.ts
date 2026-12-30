import { getPasskeyWorkflow, type PasskeyWorkflow } from "../auth/passkey/workflow";
import { type AuthClient, getAuthClient } from "../auth/session/client";
import { type AcceptedCode, type AuthIdentity, type AuthResult, send } from "../auth/session/http";
import type { InvitationLink } from "../auth/session/invitation-link";
import type { OAuthProvider } from "../auth/session/oauth";
import { startOAuth } from "../auth/session/oauth-start";
import { TERMINAL } from "./config";
import type { AuthGateway, CommandContext, LoginResult } from "./core/types";

type LoginContext = Pick<CommandContext, "ask" | "choose" | "write" | "t">;

export function createTerminalAuth(
  client: AuthClient = getAuthClient(),
  invitation?: () => InvitationLink | undefined,
  oidcRequest?: () => string | undefined,
  shortcut?: () => OAuthProvider | undefined,
): AuthGateway {
  return {
    getSession: (signal) => client.getSessionForDisplay?.(signal) ?? client.getSession(signal),
    logout(signal) {
      invitation?.()?.clear();
      return client.logout(signal);
    },
    async login(ctx, signal) {
      const link = invitation?.();
      if (!link?.pending) {
        const provider = shortcut?.();
        return provider
          ? loginWithOAuth(client, provider, signal, oidcRequest?.())
          : login(client, ctx, signal, undefined, oidcRequest?.());
      }
      const discard = () => link.clear();
      signal.addEventListener("abort", discard, { once: true });
      try {
        const result = await login(client, ctx, signal, link);
        if (!result.ok) {
          const key =
            result.code === "already_authenticated"
              ? "auth.invitationSignedIn"
              : "auth.invitationRestart";
          ctx.write({ type: "line", text: ctx.t(key), tone: "muted" });
        }
        return result;
      } finally {
        signal.removeEventListener("abort", discard);
        discard();
      }
    },
  };
}

export async function loginCapabilities(signal: AbortSignal) {
  const result = await send(fetch, "/api/v1/auth/passkeys/capabilities", undefined, signal, 3_000);
  const flags = result?.response.status === 200 ? result.body : null;
  if (!flags || typeof flags !== "object") return;
  return {
    passkey: "authentication" in flags && flags.authentication === true,
    totp: "totp" in flags && flags.totp === true,
    github: "github" in flags && flags.github === true,
    qq: "qq" in flags && flags.qq === true,
  };
}

async function login(
  client: AuthClient,
  ctx: LoginContext,
  signal: AbortSignal,
  link?: InvitationLink,
  oidcRequest?: string,
): Promise<LoginResult> {
  const session = await client.getSession(signal);
  if (!session.ok) return session;
  if (session.value) {
    if (link) return { ok: false, code: "already_authenticated" };
    return { ok: true, value: session.value };
  }
  if (!(await client.canCoordinateWrites())) {
    return { ok: false, code: "write_coordination_unavailable" };
  }
  signal.throwIfAborted();
  if (link) return activateInvitation(client, ctx, signal, link);
  const passkeys = typeof window === "undefined" ? undefined : getPasskeyWorkflow();
  const capabilities = passkeys && (await loginCapabilities(signal));
  const passkeyAvailable = capabilities?.passkey && passkeys?.supported();
  signal.throwIfAborted();
  const method = await ctx.choose(ctx.t("auth.method"), [
    ...(passkeyAvailable ? [{ id: "passkey", label: ctx.t("passkey.login") }] : []),
    { id: "existing", label: ctx.t("account.emailMethod") },
    ...(!passkeys || capabilities?.totp ? [{ id: "totp", label: ctx.t("auth.totpMethod") }] : []),
    ...(["github", "qq"] as const).flatMap((id) =>
      capabilities?.[id]
        ? [{ id, label: ctx.t("oauth.login", { provider: ctx.t(`accountCenter.oauth_${id}`) }) }]
        : [],
    ),
    { id: "invitation", label: ctx.t("auth.invitation") },
  ]);
  signal.throwIfAborted();
  if (method === "passkey" && passkeys) return loginWithPasskey(client, ctx, signal, passkeys);
  if (method === "totp") return loginWithTotp(client, ctx, signal);
  if ((method === "github" || method === "qq") && capabilities?.[method])
    return loginWithOAuth(client, method, signal, oidcRequest);
  if (method !== "existing" && method !== "invitation")
    return { ok: false, code: "invalid_request" };
  const activate = method === "invitation";
  const requested = await requestCode(client, ctx, signal, activate);
  if (!requested.ok) return requested;
  const verified = await verifyOtp(client, ctx, signal, { method, challenge: requested.value });
  if (verified.ok && activate && passkeyAvailable) {
    ctx.write(
      { type: "line", text: ctx.t("account.activationGuide"), tone: "muted" },
      { type: "links", items: [{ label: ctx.t("account.personal"), route: "/account" }] },
    );
  }
  return verified;
}

async function loginWithOAuth(
  client: AuthClient,
  provider: OAuthProvider,
  signal: AbortSignal,
  oidcRequest?: string,
): Promise<LoginResult> {
  const current = window.location.href;
  const result = await startOAuth(client, { provider, purpose: "login", oidcRequest }, signal);
  signal.throwIfAborted();
  if (!result.ok) {
    if (result.code === "already_authenticated" || result.code === "write_coordination_unavailable")
      return { ok: false, code: result.code };
    if (result.code === "rate_limited") return result;
    return { ok: false, code: "service_unavailable" };
  }
  if (current !== window.location.href) return { ok: false, code: "invalid_request" };
  window.location.assign(result.value.href);
  return { ok: true, redirecting: true };
}

async function loginWithPasskey(
  client: AuthClient,
  ctx: LoginContext,
  signal: AbortSignal,
  passkeys: PasskeyWorkflow,
): Promise<AuthResult<AuthIdentity>> {
  const result = await passkeys.login(signal);
  if (result.ok) return result;
  if (result.code === "write_coordination_unavailable") return { ok: false, code: result.code };
  if (result.code === "already_authenticated") {
    const active = await client.getSession(signal);
    if (active.ok && active.value) return { ok: true, value: active.value };
  }
  ctx.write({ type: "line", text: ctx.t("account.passkeyCancelled"), tone: "muted" });
  return { ok: false, code: "invalid_request" };
}

async function loginWithTotp(
  client: AuthClient,
  ctx: LoginContext,
  signal: AbortSignal,
): Promise<AuthResult<AuthIdentity>> {
  const email = await ctx.ask({
    kind: "email",
    label: ctx.t("auth.totpEmail"),
    description: ctx.t("auth.totpHint"),
  });
  return verifyOtp(client, ctx, signal, { method: "totp", email: email.trim() });
}

async function requestCode(
  client: AuthClient,
  ctx: LoginContext,
  signal: AbortSignal,
  activate: boolean,
): Promise<AuthResult<AcceptedCode>> {
  const address = await ctx.ask({
    label: ctx.t(activate ? "auth.invitationEmail" : "auth.email"),
    kind: "email",
    submitLabel: ctx.t(activate ? "interaction.continue" : "auth.sendCode"),
  });
  signal.throwIfAborted();
  const email = address.trim();
  if (!activate) return client.requestCode({ email }, signal);
  const invitation = await ctx.ask({
    label: ctx.t("auth.invitationCode"),
    kind: "secret",
    submitLabel: ctx.t("auth.sendCode"),
  });
  signal.throwIfAborted();
  return client.requestCode({ email, invitation }, signal);
}

async function requestInvitationCode(
  client: AuthClient,
  ctx: LoginContext,
  signal: AbortSignal,
  link: InvitationLink,
): Promise<AuthResult<AcceptedCode>> {
  const email = await ctx.ask({
    kind: "email",
    label: ctx.t("auth.invitationLink"),
    description: ctx.t("auth.invitedEmail"),
    submitLabel: ctx.t("auth.sendCode"),
  });
  signal.throwIfAborted();
  const invitation = link.take();
  if (!invitation) return { ok: false, code: "invalid_request" };
  return client.requestCode({ email: email.trim(), invitation }, signal);
}

async function activateInvitation(
  client: AuthClient,
  ctx: LoginContext,
  signal: AbortSignal,
  link: InvitationLink,
): Promise<AuthResult<AuthIdentity>> {
  if (!link.pending) return { ok: false, code: "invalid_request" };
  const requested = await requestInvitationCode(client, ctx, signal, link);
  if (!requested.ok) return requested;
  const result = await verifyOtp(client, ctx, signal, {
    method: "link",
    challenge: requested.value,
  });
  if (result.ok) {
    ctx.write(
      { type: "line", text: ctx.t("auth.activated"), tone: "success" },
      { type: "links", items: [{ label: ctx.t("account.personal"), route: "/account" }] },
    );
  }
  return result;
}

type CodeSource =
  | { method: "totp"; email: string }
  | { method: "existing" | "invitation" | "link"; challenge: AcceptedCode };

// Match the per-challenge ceiling in backend/internal/auth/emailcode/verify.go.
// 与服务端每个邮件验证码流程的错误次数上限保持一致。
const emailAttemptLimit = 5;
const codeLabels = {
  existing: "auth.code",
  invitation: "auth.invitationOtp",
  link: "auth.activationCode",
  totp: "auth.totpCode",
} as const;

async function verifyOtp(
  client: AuthClient,
  ctx: LoginContext,
  signal: AbortSignal,
  source: CodeSource,
): Promise<AuthResult<AuthIdentity>> {
  const activate = source.method === "link" || source.method === "invitation";
  const expiresAt = source.method === "totp" ? undefined : Date.parse(source.challenge.expires_at);
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    const code = await ctx.ask({
      kind: "otp",
      label: ctx.t(codeLabels[source.method]),
      description:
        source.method === "totp"
          ? undefined
          : ctx.t(source.method === "link" ? "auth.activationMail" : "auth.codeSent"),
      submitLabel: ctx.t(activate ? "auth.activate" : "account.signin"),
      timeoutMs: TERMINAL.limits.otpInputTimeout,
      error: attempt > 1 ? ctx.t("auth.retryCode") : undefined,
    });
    signal.throwIfAborted();
    const result =
      source.method === "totp"
        ? await client.verifyTotp({ email: source.email, code }, signal)
        : await client.verifyCode({ flow_id: source.challenge.flow_id, code }, signal);
    if (result.ok || result.code !== "invalid_or_expired_code") return result;
    if (expiresAt !== undefined && (attempt >= emailAttemptLimit || expiresAt <= Date.now()))
      return result;
  }
}
