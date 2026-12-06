import { describe, expect, test } from "bun:test";
import {
  createTitleParticles,
  particleDuration,
  particlePosition,
  sampleTextTargets,
} from "./particle-title";

function pixelData(width: number, height: number, points: [number, number, number][]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [x, y, alpha] of points) data[(y * width + x) * 4 + 3] = alpha;
  return data;
}

describe("particle title geometry", () => {
  test("samples only opaque glyph pixels at the requested stride", () => {
    const data = pixelData(6, 4, [
      [1, 1, 255],
      [3, 1, 120],
      [5, 2, 200],
    ]);
    expect(sampleTextTargets(data, 6, 4, 1)).toEqual([
      { x: 1, y: 1 },
      { x: 5, y: 2 },
    ]);
    expect(sampleTextTargets(data, 6, 4, 2)).toEqual([{ x: 1, y: 1 }]);
  });

  test("each target reaches its exact pixel after its own duration", () => {
    const particles = createTitleParticles(
      [
        { x: 10, y: 5 },
        { x: 30, y: 5 },
      ],
      40,
      10,
    );
    expect(particles).toHaveLength(2);
    const first = particles[0];
    if (!first) throw new Error("A target must produce a particle");
    expect(particlePosition(first, 0).alpha).toBe(0);
    const landed = particlePosition(first, particleDuration(particles) + 1);
    expect(landed.x).toBeCloseTo(first.x, 5);
    expect(landed.y).toBeCloseTo(first.y, 5);
    expect(landed.alpha).toBe(1);
  });

  test("the same targets produce the same cloud", () => {
    const targets = [{ x: 12, y: 8 }];
    expect(createTitleParticles(targets, 30, 16)).toEqual(createTitleParticles(targets, 30, 16));
  });
});
