import { cssTimeToMilliseconds } from "@neoverse-ui/motion";

/**
 * Text reading interval; independent of reduced-motion's 1ms spatial effects.
 * 文字阅读间隔。它独立于减少动效的 1ms 空间效果。
 */
export const INTRO_READING_UNIT_MS = 420;

/**
 * Read the expressive duration token, falling back to the reading interval.
 * 读取表现型时长 token，缺失时回退到文字阅读间隔。
 */
export function expressiveDuration(element: HTMLElement): number {
  const duration = cssTimeToMilliseconds(
    getComputedStyle(element).getPropertyValue("--neoverse-motion-duration-expressive"),
  );
  return duration > 0 ? duration : INTRO_READING_UNIT_MS;
}
