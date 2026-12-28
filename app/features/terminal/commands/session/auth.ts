import { TERMINAL } from "../../config";
import type { CommandDefinition } from "../../core/types";
import { authError, line, usage } from "../helpers";

export const authCommands: CommandDefinition[] = [
  {
    name: "login",
    group: "session",
    summary: "",
    summaryKey: "summary.login",
    usage: "login",
    sensitive: true,
    recordInvocation: true,
    timeoutMs: TERMINAL.limits.loginTimeout,
    execute: async (args, ctx, signal) => {
      if (args.length) return usage(ctx, "login");
      if (!ctx.services.auth) return [line(ctx.t("auth.unavailable"), "error")];
      const previous = ctx.identity().user;
      const result = await ctx.services.auth.login(ctx, signal);
      if (!result.ok) return [authError(result, ctx)];
      if (!ctx.setIdentity(result.value)) return [];
      const name = result.value.user;
      if (previous === name) {
        ctx.write(line(ctx.t("account.currentIdentity", { name }), "muted"), {
          type: "links",
          items: [{ label: ctx.t("account.personal"), route: "/account" }],
        });
      } else {
        ctx.write(line(ctx.t("command.welcomeMember", { name }), "success"));
      }
    },
  },
  {
    name: "logout",
    group: "session",
    summary: "",
    summaryKey: "summary.logout",
    usage: "logout",
    execute: async (args, ctx, signal) => {
      if (args.length) return usage(ctx, "logout");
      if (!ctx.services.auth) return [line(ctx.t("command.guest"), "muted")];
      const result = await ctx.services.auth.logout(signal);
      if (!result.ok) return [authError(result, ctx)];
      if (!ctx.setIdentity(null)) return [];
      ctx.clear();
      return [line(ctx.t("command.loggedOut"), "success")];
    },
  },
];
