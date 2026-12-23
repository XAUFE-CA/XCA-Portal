import { expect, test } from "bun:test";
import { resolveErrorPage } from "../config/errors";
import { translate } from "./index";

test("unsupported features and temporarily unavailable services give different recovery advice", () => {
  const unsupported = resolveErrorPage(501);
  const unavailable = resolveErrorPage(503);
  expect(translate("en", `pageError.${unsupported.scene}.title`)).toBe("Feature not supported");
  expect(unsupported.link?.href).toBe("/activities");
  expect(translate("zh-CN", `pageError.${unavailable.scene}.title`)).toBe("服务暂不可用");
  expect(unavailable.link).toBeNull();
});

test("missing authentication leads to sign-in, not the account of an existing session", () => {
  expect(resolveErrorPage(401).link?.href).toBe("/#xca-terminal");
  expect(resolveErrorPage(403).link?.href).toBe("/account");
});

test("unlisted statuses keep the original code and the correct class of advice", () => {
  const client = resolveErrorPage(499);
  const server = resolveErrorPage(599);
  expect(client.status).toBe(499);
  expect(server.status).toBe(599);
  expect(translate("en", `pageError.${client.scene}.description`)).toContain("Check the address");
  expect(translate("en", `pageError.${server.scene}.description`)).toContain("Try again later");
  expect(resolveErrorPage(Number.NaN).status).toBe(500);
});
