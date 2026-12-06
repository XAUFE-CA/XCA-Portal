/**
 * Particle geometry for the home wordmark: sample text pixels, spread particles, ease them home.
 * 首页字标的粒子几何：采样文字像素、散开粒子并缓动归位。
 */

export interface TextTarget {
  x: number;
  y: number;
}

export interface TitleParticle extends TextTarget {
  originX: number;
  originY: number;
  size: number;
  delay: number;
  duration: number;
  sway: number;
  phase: number;
}

export interface ParticlePosition {
  x: number;
  y: number;
  alpha: number;
}

const TAU = Math.PI * 2;

// A fixed seed keeps the cloud identical across reloads instead of shimmering differently.
// 固定种子让粒子云在每次重载时保持一致，而不是随机变化。
function seededRandom(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Read every opaque sample cell from glyph pixels at the requested stride.
 * 按指定步幅读取字形像素中的每个不透明采样格。
 */
export function sampleTextTargets(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  step: number,
  alphaThreshold = 128,
): TextTarget[] {
  const targets: TextTarget[] = [];
  const gap = Math.max(1, Math.floor(step));
  for (let y = Math.floor(gap / 2); y < height; y += gap) {
    for (let x = Math.floor(gap / 2); x < width; x += gap) {
      const alpha = data[(y * width + x) * 4 + 3] ?? 0;
      if (alpha >= alphaThreshold) targets.push({ x, y });
    }
  }
  return targets;
}

/**
 * Seed each target with an off-centre origin, a delayed start and deterministic appearance.
 * 为每个采样点生成偏离中心的起点、延迟与确定的出场参数。
 */
export function createTitleParticles(
  targets: readonly TextTarget[],
  width: number,
  height: number,
): TitleParticle[] {
  if (targets.length === 0 || width <= 0 || height <= 0) return [];
  const random = seededRandom((targets.length * 397) ^ Math.round(width));
  const centerX = width / 2;
  const centerY = height / 2;
  const reach = Math.max(width, height);
  return targets.map((target) => {
    const angle = random() * TAU;
    const radius = reach * (0.35 + random() * 0.45);
    const distance = Math.abs(target.x - centerX) / Math.max(1, centerX);
    return {
      ...target,
      originX: centerX + Math.cos(angle) * radius,
      originY: centerY + Math.sin(angle) * radius,
      size: 1.25 + random() * 1.55,
      delay: distance * 0.18 + random() * 0.16,
      duration: 0.72 + random() * 0.42,
      sway: 3 + random() * 7,
      phase: random() * TAU,
    };
  });
}

/**
 * Place one particle at a moment of its own approach; progress zero is invisible.
 * 把单个粒子放在其汇聚过程中的某一时刻；进度为零时不可见。
 */
export function particlePosition(particle: TitleParticle, elapsed: number): ParticlePosition {
  const progress = Math.min(1, Math.max(0, (elapsed - particle.delay) / particle.duration));
  const eased = 1 - (1 - progress) ** 3;
  const remaining = 1 - progress;
  return {
    x:
      particle.originX +
      (particle.x - particle.originX) * eased +
      Math.cos(progress * TAU + particle.phase) * particle.sway * remaining,
    y:
      particle.originY +
      (particle.y - particle.originY) * eased +
      Math.sin(progress * TAU + particle.phase) * particle.sway * remaining,
    alpha: progress === 0 ? 0 : 0.15 + 0.85 * eased,
  };
}

/**
 * Return the moment the last particle has landed.
 * 返回最后一颗粒子落位的时刻。
 */
export function particleDuration(particles: readonly TitleParticle[]): number {
  return particles.reduce(
    (total, particle) => Math.max(total, particle.delay + particle.duration),
    0,
  );
}
