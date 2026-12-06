import { onBeforeUnmount, onMounted, type Ref, ref, watch } from "vue";

let measureContext: CanvasRenderingContext2D | null = null;

interface CursorMotion {
  ready: boolean;
  text: string;
  x: number;
  y: number;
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
  const glyph = context.measureText(content);
  const reference = /\p{P}/u.test(content) ? (letter.previousElementSibling ?? letter) : letter;
  const ink = context.measureText(reference.textContent ?? content);
  const textRect = textBox.getBoundingClientRect();
  const letterBox = letter.getBoundingClientRect();
  // A zero-width measurement element can be laid out at the previous line's end; the glyph's own
  // inline box plus the font ascent always reports the baseline of the line it wrapped onto.
  // 零宽测量元素可能被排到上一行行末；字符自身的内联盒加字体上伸部始终给出其所在行的基线。
  const baselineY = letterBox.top + ink.fontBoundingBoxAscent;
  const centerY =
    baselineY + (ink.actualBoundingBoxDescent - ink.actualBoundingBoxAscent) / 2 - textRect.top;
  const x =
    letterBox.left -
    textRect.left +
    (visible.value === 0 ? 0 : content.trim() ? glyph.actualBoundingBoxRight : glyph.width);
  const height = ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent;
  const targetY = centerY - height / 2;
  const sameText = motion.text === textValue;

  const distance = motion.ready && sameText ? Math.hypot(x - motion.x, targetY - motion.y) : 0;
  if (distance > 0.5 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const raw = getComputedStyle(caret).getPropertyValue("--neoverse-motion-caret-glide-duration");
    const parsed = Number.parseFloat(raw);
    const cap =
      Number.isFinite(parsed) && parsed > 0 ? (raw.endsWith("ms") ? parsed : parsed * 1000) : 200;
    const duration = Math.round(Math.min(cap, Math.max(80, distance * 1.8)));
    const easing =
      getComputedStyle(caret).getPropertyValue("--neoverse-motion-easing-standard").trim() ||
      "linear";
    caret.style.transition = `transform ${duration}ms ${easing}`;
  } else {
    caret.style.transition = "none";
  }
  caret.style.setProperty("--xca-typewriter-caret-height", `${height}px`);
  caret.style.transform = `translate(${x}px, ${targetY}px)`;
  motion.ready = true;
  motion.text = textValue;
  motion.x = x;
  motion.y = targetY;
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
  const motion: CursorMotion = { ready: false, text: "", x: 0, y: 0 };
  function measure() {
    measureCaret(root.value, text.value, visible, ready, motion);
  }
  function schedule() {
    if (!mounted) return;
    cancelAnimationFrame(frame);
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
