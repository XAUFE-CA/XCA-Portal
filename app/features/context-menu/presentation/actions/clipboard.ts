/**
 * Region-level actions shared by every mounted context menu: copying text and
 * reading the current selection. Kept apart from the menu state so a region can
 * reuse them without opening a panel.
 * 各挂载区域共用的操作：复制文本与读取当前选区。与菜单状态分开，区域无需打开面板也能复用。
 */
// Touch browsers can lose the gesture when an asynchronous write is refused.
// 触屏浏览器拒绝异步写入后可能丢失手势授权，因此先尝试同步复制。
function copyFromSelection(text: string): boolean {
  if (typeof document.execCommand !== "function") return false;
  const active = document.activeElement;
  const selection = document.getSelection();
  const anchor = selection?.anchorNode;
  const focus = selection?.focusNode;
  const anchorOffset = selection?.anchorOffset ?? 0;
  const focusOffset = selection?.focusOffset ?? 0;
  const input = document.createElement("textarea");
  input.value = text;
  input.readOnly = true;
  input.tabIndex = -1;
  input.style.cssText =
    "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;font-size:16px";
  document.body.append(input);
  try {
    input.focus({ preventScroll: true });
    input.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    input.remove();
    if (active instanceof HTMLElement) active.focus({ preventScroll: true });
    if (selection && anchor?.isConnected && focus?.isConnected) {
      selection.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset);
    }
  }
}

export async function copyText(text: string): Promise<boolean> {
  if (!text || typeof navigator === "undefined") return false;
  const touch = navigator.maxTouchPoints > 0;
  if (touch && copyFromSelection(text)) return true;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Desktop can still use the selection path if asynchronous clipboard access is blocked.
    // 桌面浏览器无法异步写入时，仍可尝试通过选区复制。
  }
  return !touch && copyFromSelection(text);
}

/**
 * Selected text inside a region. A text field keeps its own selection in
 * `selectionStart`/`selectionEnd` rather than the document selection, so a selected
 * editor inside the region is read first; the document selection covers everything else.
 * 区域内选中的文本。文本输入框的选区保存在自身的 selectionStart/selectionEnd，而不是文档选区，
 * 因此先读取区域内已选中的编辑器，其余情况再读文档选区。
 */
export function selectionWithin(root: Element | null): string {
  if (root === null || typeof window === "undefined") return "";

  // A page selection wins: selecting inside a text field never populates it, so a
  // non-empty document selection always describes what the visitor highlighted.
  // 页面选区优先：在输入框内选择不会写入文档选区，因此非空的文档选区总是访客真正高亮的内容。
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) {
    const anchor = selection.anchorNode;
    if (anchor !== null && root.contains(anchor)) return selection.toString();
  }

  // The editor keeps its own range, which survives the right-click that opened the menu.
  // 编辑器维护自己的选区范围，右键打开菜单后仍然保留。
  for (const editor of root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    "input, textarea",
  )) {
    const start = editor.selectionStart ?? 0;
    const end = editor.selectionEnd ?? 0;
    if (end > start) return editor.value.slice(start, end);
  }

  return "";
}

/**
 * Read text from the clipboard. Browsers gate this behind a user gesture and a
 * permission, so an empty result is reported as a failed paste rather than silence.
 * 从剪贴板读取文本。浏览器以用户手势与权限为前提，因此空结果按粘贴失败报告，而不是静默忽略。
 */
export async function readClipboard(): Promise<string> {
  if (typeof navigator === "undefined" || !navigator.clipboard) return "";
  try {
    return await navigator.clipboard.readText();
  } catch {
    return "";
  }
}

/**
 * Initiate the PNG write inside the click; only the item data waits for fetch and decoding.
 * 在点击事件内发起 PNG 写入，只有图片数据等待读取和解码。
 */
export function copyImage(element: HTMLImageElement): Promise<boolean> | undefined {
  if (
    typeof navigator === "undefined" ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === "undefined"
  ) {
    return undefined;
  }
  const png = imagePng(element.currentSrc || element.src);
  // A browser can refuse the write without reading the item's data.
  // 浏览器可能在读取图片数据前就拒绝写入。
  void png.catch(() => undefined);
  try {
    const item = new ClipboardItem({ "image/png": png });
    return navigator.clipboard.write([item]).then(
      () => true,
      () => false,
    );
  } catch {
    return undefined;
  }
}

/**
 * Same-origin address for reading image bytes. The banner asset host sends no CORS headers,
 * so a direct cross-origin fetch is blocked; the portal relays those files for the clipboard
 * while the page itself still displays them from the host.
 * 用于读取图片字节的同源地址。横幅资产主机不发送 CORS 头，直接跨源读取会被拦截；
 * 门户只为剪贴板转发这些文件，页面显示仍直接使用资产主机。
 */
function readableImageSource(source: string): string {
  const url = new URL(source, window.location.href);
  if (url.origin === window.location.origin) return url.href;
  return /^\/xca-banner-(?:light|dark)\.webp$/.test(url.pathname)
    ? `/media/remote?src=${encodeURIComponent(url.href)}`
    : url.href;
}

async function imagePng(source: string): Promise<Blob> {
  const response = await fetch(readableImageSource(source));
  if (!response.ok) throw new Error("Image request failed");
  const blob = await response.blob();
  if (blob.type === "image/png") return blob;

  const image = new Image();
  const url = URL.createObjectURL(blob);
  const canvas = document.createElement("canvas");
  try {
    image.src = url;
    await image.decode();
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image encoding canvas is unavailable");
    context.drawImage(image, 0, 0);
  } finally {
    URL.revokeObjectURL(url);
  }
  const { promise, resolve, reject } = Promise.withResolvers<Blob>();
  canvas.toBlob((png) => {
    if (png) resolve(png);
    else reject(new Error("PNG encoding failed"));
  }, "image/png");
  return promise;
}
