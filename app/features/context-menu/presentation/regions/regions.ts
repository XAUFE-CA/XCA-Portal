import type { ContextMenuEntry } from "@neoverse-ui/vue";
import { SITE } from "~/config/site";
import { selectionWithin } from "../actions/clipboard";
import { copyLinkResult, copyResult } from "../actions/copy-result";
import { anchorWithin, linkMenuEntries } from "../actions/entries";
import { applyPreferenceRow, preferenceMenuEntries } from "../actions/preferences";
import { type ContextMenuResult, type ContextMenuState, useContextMenu } from "../useContextMenu";

/**
 * Open a destination in a new tab through a real anchor click. `window.open` is treated
 * as a popup by some browsers once the panel has taken focus, while a synthetic anchor
 * click keeps the current page untouched and the new tab in the foreground.
 * 通过真实链接点击在新标签页打开目标。面板获得焦点后，部分浏览器会把 window.open 当作弹窗，
 * 而合成的链接点击不会替换当前页面，并让新标签页保持在前台。
 */
function openInNewTab(href: string) {
  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.click();
}

/**
 * Rows a region adds after the shared link rows, computed from the pressed element so a
 * row can belong to one anchor instead of the whole region. `select` handles only those
 * ids and returns `undefined` for the rest, so the shared rows keep one implementation.
 * 区域在共享链接行之后追加的行。行按被按下的元素计算，使某一行只属于单个链接而不是整个区域。
 * `select` 只处理自己的标识，其余返回 `undefined`，使共享行保持单一实现。
 */
export interface LinkMenuExtras {
  entries: (target: Element | null) => ContextMenuEntry[];
  select: (id: string) => ContextMenuResult;
}

/**
 * Link regions (footer and navigation) share one menu shape: copy the anchor and open it
 * in a new tab. Each region passes its own label so the panel is named for where it opened,
 * and an optional extras set for rows only that region can offer.
 * 链接区域（页脚与导航）共用一种菜单：复制链接、在新标签页打开。
 * 每个区域传入自己的名称，使面板按打开位置命名，并可传入仅该区域提供的附加行。
 */
export function useLinkMenu(label?: () => string, extras?: LinkMenuExtras) {
  const { t } = useSiteLocale();

  return useContextMenu({
    label: label ?? (() => t("contextMenu.label")),
    entries: (target) => [
      ...linkMenuEntries(anchorWithin(target), t),
      ...(extras?.entries(target) ?? []),
    ],
    select: (id, target) => {
      const extra = extras?.select(id);
      if (extra !== undefined) return extra;
      const anchor = anchorWithin(target);
      if (id === "copy-link" && anchor) return copyLinkResult(anchor.href, t);
      if (id === "open-link" && anchor) openInNewTab(anchor.href);
      return undefined;
    },
  });
}

/**
 * Navigation rows for the tab-style header: copy the current page address, then the shared
 * site preferences. Tabs carry no href, so link rows would only appear disabled.
 * 标签式页头的导航行：复制当前页面地址与共用站点偏好。标签没有链接地址，链接行只会禁用。
 */
export function useNavigationMenu() {
  const { t, locale, setLocale } = useSiteLocale();
  const { theme, setTheme } = useSiteTheme();
  const pageUrl = () => (typeof window === "undefined" ? SITE.routes.home : window.location.href);
  const preferences = { setTheme, setLocale };

  return useContextMenu({
    label: () => t("contextMenu.navigation"),
    entries: () => [{ id: "copy-page-url", label: t("contextMenu.copyPageUrl") }],
    sharedEntries: () => preferenceMenuEntries(t, theme.value, locale.value),
    select: (id, _target, point) => {
      if (applyPreferenceRow(id, preferences, point)) return undefined;
      if (id === "copy-page-url") return copyResult(pageUrl(), t);
      return undefined;
    },
  });
}

/**
 * About-page rows: copy the current selection, the page title or the canonical address, then
 * the site preferences shared with the other menus.
 * 关于学社的行：复制当前选区、页面标题或规范地址，随后是与其他菜单共用的站点偏好。
 */
export function useAboutMenu(title: () => string | undefined, root: () => Element | null) {
  const { t, locale, setLocale } = useSiteLocale();
  const { theme, setTheme } = useSiteTheme();
  const pageUrl = () => (typeof window === "undefined" ? SITE.routes.about : window.location.href);
  const preferences = { setTheme, setLocale };

  return useContextMenu({
    label: () => t("contextMenu.about"),
    entries: () => {
      const selection = selectionWithin(root());
      return [
        {
          id: "copy-selection",
          label: t("contextMenu.copySelection"),
          disabled: selection.length === 0,
        },
        { id: "copy-page-title", label: t("contextMenu.copyPageTitle"), disabled: !title() },
        { id: "copy-page-url", label: t("contextMenu.copyPageUrl") },
      ];
    },
    sharedEntries: () => preferenceMenuEntries(t, theme.value, locale.value),
    select: (id, _target, point) => {
      if (applyPreferenceRow(id, preferences, point)) return undefined;
      if (id === "copy-selection") return copyResult(selectionWithin(root()), t);
      if (id === "copy-page-title") return copyResult(title() ?? "", t);
      if (id === "copy-page-url") return copyResult(pageUrl(), t);
      return undefined;
    },
  });
}

/**
 * Hero title rows: copy the two lines, then the shared page actions. Theme and language
 * open a submenu so the current value stays visible as a checked row.
 * 首页标题行：复制两行文案，然后提供共用页面操作。主题与语言展开二级菜单，当前值以勾选行显示。
 */
export function useTitleMenu(title: () => string, subtitle: () => string, replayIntro: () => void) {
  const { t, locale, setLocale } = useSiteLocale();
  const { theme, setTheme } = useSiteTheme();
  const preferences = { setTheme, setLocale };

  return useContextMenu({
    label: () => t("contextMenu.title"),
    entries: () => [
      { id: "copy-title", label: t("contextMenu.copyTitle"), disabled: !title() },
      { id: "copy-subtitle", label: t("contextMenu.copySubtitle"), disabled: !subtitle() },
      { type: "separator", id: "sep-page" },
      { id: "replay-intro", label: t("contextMenu.replayIntro") },
      { id: "reload", label: t("contextMenu.reload") },
    ],
    sharedEntries: () => preferenceMenuEntries(t, theme.value, locale.value),
    select: (id, _target, point) => {
      if (applyPreferenceRow(id, preferences, point)) return undefined;
      if (id === "reload") {
        if (typeof window !== "undefined") window.location.reload();
        return undefined;
      }
      if (id === "replay-intro") replayIntro();
      if (id === "copy-title") return copyResult(title(), t);
      if (id === "copy-subtitle") return copyResult(subtitle(), t);
      return undefined;
    },
  });
}

// Delegate to one panel per list or dialog. Non-image targets, especially form fields, stay native.
// 每个列表或弹窗只挂载一份面板。仅接管封面，表单控件等其他元素保留原生菜单。
export function useCoverMenu(kind: "gallery" | "activity") {
  const { t, locale, setLocale } = useSiteLocale();
  const { theme, setTheme } = useSiteTheme();
  return useContextMenu({
    label: () => t(kind === "gallery" ? "media.gallery" : "media.activity"),
    keepNativeMenu: (target) => !target?.matches("img[data-cover]"),
    entries: () => [],
    sharedEntries: () => preferenceMenuEntries(t, theme.value, locale.value),
    select: (id, _target, point) => {
      applyPreferenceRow(id, { setTheme, setLocale }, point);
      return undefined;
    },
  });
}

/** Ref callback shape for a region element, matching the shared menu state. */
export type { ContextMenuState };
