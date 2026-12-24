import { expect, test } from "bun:test";
import { createTranslator } from "../../../../i18n";
import { imageMenuEntries, runImageRow } from "./image-menu";

const t = createTranslator(() => "zh-CN");

test("a local preview keeps image copying but never offers its temporary URL", async () => {
  const image = {
    currentSrc: "blob:https://example.test/preview",
    src: "/old.png",
  } as HTMLImageElement;
  expect(imageMenuEntries(image, t).map(({ id }) => id)).toEqual(["copy-image"]);
  expect(runImageRow("copy-image-link", image, t)).toBeUndefined();
  expect(await runImageRow("copy-image", image, t)).toBe(t("contextMenu.copyFailed"));
});

test("a private media URL can be copied without exposing any separate storage address", () => {
  const image = { currentSrc: "", src: "/api/v1/media/images/abc" } as HTMLImageElement;
  expect(imageMenuEntries(image, t).map(({ id }) => id)).toEqual(["copy-image", "copy-image-link"]);
});
