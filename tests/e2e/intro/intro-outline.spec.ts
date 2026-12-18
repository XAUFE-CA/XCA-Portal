import { expect, test } from "@playwright/test";
import { approachPositions, freezeApproach } from "../support/journey";
import { SCENE_TIMEOUT } from "../support/timing";

declare global {
  interface Window {
    outlineSamples: number[];
    outlineFinished: boolean;
    introSetup: { renderer: number; programs: number; outline: number };
  }
}

test("CA outline advances without jumping while a cold renderer initializes @cinematic", async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    const samples: number[] = [];
    const setup = { renderer: 0, programs: 0, outline: 0 };
    Object.assign(window, { outlineSamples: samples, outlineFinished: false, introSetup: setup });
    performance.setResourceTimingBufferSize(2000);
    let delayed = false;
    const context = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args) {
      if (!delayed && args[0] === "webgl2" && this.classList.contains("xca-ca-intro__mesh")) {
        delayed = true;
        // Model a cold driver on a slower device without relying on the runner's GPU speed.
        // 模拟较慢设备的冷启动驱动，不依赖运行器的 GPU 速度。
        const until = performance.now() + 320;
        while (performance.now() < until) {
          // Keep the simulated driver call synchronous.
          // 保持模拟驱动调用的同步行为。
        }
        const gl = Reflect.apply(context, this, args);
        if (gl instanceof WebGL2RenderingContext) {
          const getParameter = gl.getParameter.bind(gl);
          gl.getParameter = (parameter) => {
            if (!setup.renderer) setup.renderer = performance.now();
            return getParameter(parameter);
          };
          const linkProgram = gl.linkProgram.bind(gl);
          gl.linkProgram = (program) => {
            if (!setup.outline) setup.programs++;
            linkProgram(program);
          };
        }
        return gl;
      }
      return Reflect.apply(context, this, args);
    } as typeof context;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options);
      if (
        !(this instanceof SVGPathElement) ||
        samples.length ||
        !Array.isArray(frames) ||
        !frames.some((frame) => "strokeDashoffset" in frame)
      )
        return animation;
      setup.outline = performance.now();
      samples.push(1);
      const sample = () => {
        const offset = Number.parseFloat(getComputedStyle(this).strokeDashoffset);
        samples.push(offset);
        if (offset <= 0.001) Object.assign(window, { outlineFinished: true });
        else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      return animation;
    };
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.outlineFinished, undefined, { timeout: SCENE_TIMEOUT });
  const { samples, setup, skies } = await page.evaluate(() => ({
    samples: window.outlineSamples,
    setup: window.introSetup,
    skies: performance
      .getEntriesByType("resource")
      .filter((entry) => new URL(entry.name).pathname.startsWith("/intro/"))
      .map((entry) => ({ path: new URL(entry.name).pathname, start: entry.startTime })),
  }));
  await testInfo.attach("cold-intro", {
    contentType: "application/json",
    body: JSON.stringify({ ...setup, skies }),
  });
  // Both requests must already be in flight when Three.js first queries the probed context.
  // Three.js 首次查询探测得到的上下文时，两张全景都应已发起请求。
  expect(skies.map(({ path }) => path).sort()).toEqual([
    "/intro/sky-day.webp",
    "/intro/sky-night.webp",
  ]);
  for (const sky of skies) expect(sky.start).toBeLessThanOrEqual(setup.renderer);
  expect(setup.programs).toBeGreaterThan(0);
  expect(setup.outline).toBeGreaterThan(setup.renderer);
  await expect(page.locator(".xca-ca-intro")).toHaveAttribute("data-render-engine", "three");
  const maximumJump = samples.reduce(
    (maximum, value, index) => Math.max(maximum, Math.abs(value - (samples[index - 1] ?? value))),
    0,
  );
  expect(maximumJump).toBeLessThan(0.2);
  expect(samples.some((value) => value > 0.3 && value < 0.7)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator(".xca-ca-intro")).toHaveCount(0);
});

test("a failed panorama releases the loading scene and plays the flat mark @cinematic", async ({
  page,
}) => {
  await page.route("**/intro/sky-night.webp", (route) => route.abort());
  await Promise.all([
    page.waitForRequest("**/intro/sky-night.webp"),
    page.goto("/", { waitUntil: "domcontentloaded" }),
  ]);
  const scene = page.locator(".xca-ca-intro");
  await expect(scene).toHaveAttribute("data-intro-scene", "flat", { timeout: SCENE_TIMEOUT });
  await expect(scene.locator(".xca-ca-intro__loading, canvas")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(scene).toHaveCount(0);
});

test.describe("integrated GPU Intro at DPR 2", () => {
  test.use({ viewport: { width: 960, height: 640 }, deviceScaleFactor: 2 });

  test("the 3D CA mark stays sharp through slow frames and the road can downscale @cinematic", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const getParameter = WebGL2RenderingContext.prototype.getParameter;
      WebGL2RenderingContext.prototype.getParameter = function (parameter) {
        // Override UNMASKED_RENDERER_WEBGL only for the actual scene context.
        // 只覆盖实际场景上下文的 UNMASKED_RENDERER_WEBGL。
        if (
          parameter === 0x9246 &&
          this.canvas instanceof HTMLCanvasElement &&
          this.canvas.classList.contains("xca-ca-intro__mesh")
        )
          return "Intel(R) Iris(R) Xe Graphics";
        return getParameter.call(this, parameter);
      };
    });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const scene = page.locator(
      '.xca-ca-intro[data-journey="approach"][data-render-engine="three"]',
    );
    await expect(scene).toBeVisible({ timeout: SCENE_TIMEOUT });
    const [mark, road] = await approachPositions(page, [2000, -1500]);
    if (mark === undefined || road === undefined) throw new Error("Journey positions required");
    const canvas = scene.locator("canvas.xca-ca-intro__mesh");
    const drawingBuffer = () =>
      canvas.evaluate((element: HTMLCanvasElement) => {
        const gl = element.getContext("webgl2");
        if (!gl) throw new Error("Journey WebGL context required");
        return [gl.drawingBufferWidth, gl.drawingBufferHeight];
      });

    await freezeApproach(page, mark);
    const simulateSlowFrames = () =>
      scene.evaluate(async (root) => {
        const camera = root.querySelector(".xca-ca-intro__camera");
        const track = camera
          ?.getAnimations()
          .find((effect) => effect.effect?.getTiming().iterations === 1);
        if (!track) throw new Error("Journey camera animation required");
        track.playbackRate = 0;
        track.play();
        await track.ready;
        const nativeFrame = window.requestAnimationFrame;
        let previousTime = -1;
        let delay = 0;
        window.requestAnimationFrame = (callback) =>
          nativeFrame.call(window, (time) => {
            if (time !== previousTime) {
              previousTime = time;
              delay += 40;
            }
            callback(time + delay);
          });
        try {
          for (let frame = 0; frame < 10; frame++) {
            const { promise, resolve } = Promise.withResolvers<void>();
            nativeFrame.call(window, () => resolve());
            await promise;
          }
        } finally {
          window.requestAnimationFrame = nativeFrame;
        }
      });
    await simulateSlowFrames();
    expect(await drawingBuffer()).toEqual([1920, 1280]);

    await freezeApproach(page, road);
    await expect.poll(drawingBuffer).toEqual([960, 640]);
    await simulateSlowFrames();
    const [width, height] = await drawingBuffer();
    expect(width).toBeLessThan(960);
    expect(height).toBeLessThan(640);
    await page.keyboard.press("Escape");
    await expect(page.locator(".xca-ca-intro")).toHaveCount(0);
  });
});
