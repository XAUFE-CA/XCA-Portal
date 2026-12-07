import { onBeforeUnmount, onMounted, type Ref, ref, watch } from "vue";

let measureContext: CanvasRenderingContext2D | null = null;

interface CursorMotion {
  ready: boolean;
  text: string;
  x: number;
  y: number;
  lineTop: number;
}

// One shared measurement context is enough: calls only read glyph metrics synchronously.
// 一个共享测量上下文已足够：调用只同步读取字形度量。
function measureCaret(
  root: HTMLElement | null,
  textValue: string,
  visible: Ref<number>,
  ready: Ref<boolean>,
  motion: CursorMotion,
) {
  const textBox = root?.querySelector<HTMLElement>(".xca-typewriter__text");
  const caret = root?.querySelector<HTMLElement>(".xca-typewriter__caret");
  const letter = root?.querySelector<HTMLElement>(".xca-typewriter__letter--cursor");
  if (!textBox || !caret || !letter) return;
  measureContext ??= document.createElement("canvas").getContext("2d");
  if (!measureContext) return;
  const context = measureContext;
  const style = getComputedStyle(letter);
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const content = letter.textContent ?? "";
  const hasInk = content.trim().length > 0;
  const glyph = context.measureText(content);
  const reference =
    !hasInk || /\p{P}/u.test(content) ? (letter.previousElementSibling ?? letter) : letter;
  const ink = reference === letter ? glyph : context.measureText(reference.textContent ?? "");
  const textRect = textBox.getBoundingClientRect();
  const letterBox = letter.getBoundingClientRect();
  // A zero-width measurement element can be laid out at the previous line's end; the glyph's own
  // inline box plus the font ascent always reports the baseline of the line it wrapped onto.
  // 零宽测量元素可能被排到上一行行末；字符自身的内联盒加字体上伸部始终给出其所在行的基线。
  const lineTop = letterBox.top - textRect.top;
  const baselineY = lineTop + ink.fontBoundingBoxAscent;
  const centerY = baselineY + (ink.actualBoundingBoxDescent - ink.actualBoundingBoxAscent) / 2;
  const x =
    letterBox.left -
    textRect.left +
    (visible.value === 0 ? 0 : hasInk ? glyph.actualBoundingBoxRight : glyph.width);
  const height = ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent;
  const targetY = centerY - height / 2;
  // Move directly to the next line instead of sliding diagonally across the paragraph.
  // 折行时直接定位到新行，不沿对角线滑过整段文字。
  const sameLine = motion.text === textValue && Math.abs(lineTop - motion.lineTop) < 0.5;
  const distance = motion.ready && sameLine ? Math.hypot(x - motion.x, targetY - motion.y) : 0;
  if (distance > 0.5 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const raw = style.getPropertyValue("--neoverse-motion-caret-glide-duration") || "200ms";
    const parsed = Number.parseFloat(raw);
    const cap =
      Number.isFinite(parsed) && parsed > 0 ? (raw.endsWith("ms") ? parsed : parsed * 1000) : 200;
    const duration = Math.round(Math.min(cap, Math.max(80, distance * 1.8)));
    caret.style.transition = `transform ${duration}ms var(--neoverse-motion-easing-standard, linear)`;
  } else {
    caret.style.transition = "none";
  }
  caret.style.setProperty("--xca-typewriter-caret-height", `${height}px`);
  caret.style.transform = `translate(${x}px, ${targetY}px)`;
  motion.ready = true;
  motion.text = textValue;
  motion.x = x;
  motion.y = targetY;
  motion.lineTop = lineTop;
  // The first placement is instant; only later moves glide.
  // 首次定位立即生效，之后的移动才使用过渡。
  ready.value = true;
}

/**
 * Position one typewriter caret from the selected shared font's real glyph metrics.
 * 依据所选共享字体的真实字形度量定位唯一的打字机光标。
 */
export function useTypewriterCursor(
  root: Ref<HTMLElement | null>,
  text: Ref<string>,
  visible: Ref<number>,
): Ref<boolean> {
  let observer: ResizeObserver | undefined;
  let frame = 0;
  let mounted = false;
  // Vue owns the caret's class attribute, so the ready state is component state rather
  // than a class written straight to the node: a later render would drop it.
  // 光标的 class 属性由 Vue 管理，因此就绪状态属于组件状态而不是直接写节点；
  // 后续渲染会把它清掉。
  const ready = ref(false);
  const motion: CursorMotion = { ready: false, text: "", x: 0, y: 0, lineTop: 0 };
  function measure() {
    frame = 0;
    measureCaret(root.value, text.value, visible, ready, motion);
  }
  function schedule() {
    if (!mounted || frame) return;
    frame = requestAnimationFrame(measure);
  }
  watch([text, visible], schedule, { flush: "post" });
  onMounted(() => {
    mounted = true;
    observer = new ResizeObserver(schedule);
    if (root.value) observer.observe(root.value);
    void document.fonts.ready.then(schedule);
    document.fonts.addEventListener("loadingdone", schedule);
    schedule();
  });
  onBeforeUnmount(() => {
    mounted = false;
    observer?.disconnect();
    cancelAnimationFrame(frame);
    document.fonts.removeEventListener("loadingdone", schedule);
  });
  return ready;
}
