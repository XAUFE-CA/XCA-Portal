import {
  Color,
  CubeCamera,
  HalfFloatType,
  LinearSRGBColorSpace,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  type Texture,
  Vector4,
  WebGLCubeRenderTarget,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from "three";
import { JOURNEY } from "../../core/intro-geometry";
import { INTRO_LAYERS } from "../scene/intro-scene";
import type { IntroPalette } from "./intro-scene-palette";
import type { IntroSky } from "./intro-sky";

export interface IntroEnvironment {
  update(palette: IntroPalette, travel: number): Texture;
  dispose(): void;
}

// Capture actual sky and neighboring buildings once, never once per animation frame.
// 只在配色准备时捕获真实天空与相邻楼宇，不在动画帧中重复捕获。
function captureCity(
  renderer: WebGLRenderer,
  generator: PMREMGenerator,
  scene: Scene,
  sky: IntroSky,
  size: number,
  travel: number,
) {
  const target = new WebGLCubeRenderTarget(size, { type: HalfFloatType, depthBuffer: true });
  target.texture.colorSpace = LinearSRGBColorSpace;
  const camera = new CubeCamera(JOURNEY.near, 60000, target);
  camera.layers.set(INTRO_LAYERS.city);
  for (const face of camera.children) face.layers.set(INTRO_LAYERS.city);
  camera.position.set(JOURNEY.roadX, -JOURNEY.floorY + 3500, -9000 + travel);
  const previous = {
    environment: scene.environment,
    intensity: scene.environmentIntensity,
    background: scene.background,
    before: scene.onBeforeRender,
    clearColor: renderer.getClearColor(new Color()),
    clearAlpha: renderer.getClearAlpha(),
    viewport: renderer.getViewport(new Vector4()),
    scissor: renderer.getScissor(new Vector4()),
    scissorTest: renderer.getScissorTest(),
    xr: renderer.xr.enabled,
    clear: renderer.autoClear,
    shadow: renderer.shadowMap.enabled,
    target: renderer.getRenderTarget(),
    face: renderer.getActiveCubeFace(),
    mip: renderer.getActiveMipmapLevel(),
  };
  const materials = new Map<MeshStandardMaterial, Texture | null>();
  let base: WebGLRenderTarget | undefined;
  try {
    scene.traverse((object) => {
      if (!(object instanceof Mesh) || !object.layers.isEnabled(INTRO_LAYERS.city)) return;
      const list = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of list) {
        if (!(material instanceof MeshStandardMaterial) || materials.has(material)) continue;
        materials.set(material, material.envMap);
        material.envMap = null;
      }
    });
    scene.environmentIntensity = 1;
    scene.background = null;
    renderer.shadowMap.enabled = false;
    renderer.setClearColor(0, 0);
    renderer.setScissorTest(false);
    scene.onBeforeRender = (_renderer, _scene, view) => {
      renderer.autoClear = false;
      renderer.clear();
      if (view instanceof PerspectiveCamera) sky.draw(view, 1);
    };
    // Reuse the city faces for sky-only lighting. Filtering the 4K panorama directly would
    // build a temporary 1024px PMREM even when the final reflections use only 256px faces.
    // 天空光照和城市反射复用同一组立方体面，避免按 4K 原图额外生成 1024 像素的临时反射。
    const background = new Scene();
    background.onBeforeRender = scene.onBeforeRender;
    camera.update(renderer, background);
    base = generator.fromCubemap(target.texture);
    scene.environment = base.texture;
    camera.update(renderer, scene);
    return generator.fromCubemap(target.texture);
  } finally {
    base?.dispose();
    scene.environment = previous.environment;
    scene.environmentIntensity = previous.intensity;
    scene.background = previous.background;
    scene.onBeforeRender = previous.before;
    renderer.autoClear = previous.clear;
    renderer.shadowMap.enabled = previous.shadow;
    renderer.xr.enabled = previous.xr;
    renderer.setClearColor(previous.clearColor, previous.clearAlpha);
    renderer.setRenderTarget(previous.target, previous.face, previous.mip);
    renderer.setViewport(previous.viewport);
    renderer.setScissor(previous.scissor);
    renderer.setScissorTest(previous.scissorTest);
    for (const [material, environment] of materials) material.envMap = environment;
    target.dispose();
  }
}

export function createIntroEnvironment(
  renderer: WebGLRenderer,
  scene: Scene,
  sky: IntroSky,
  reflectionSize: number,
): IntroEnvironment {
  const generator = new PMREMGenerator(renderer);
  const cache = new Map<string, WebGLRenderTarget>();
  return {
    update(palette, travel) {
      const source = sky.texture();
      const colors = [
        palette.haze,
        palette.pavement,
        palette.keyLight,
        palette.rimLight,
        palette.architecture,
        palette.glazing,
        palette.alloy,
        palette.fillLight,
        palette.officeLight,
        palette.accentLight,
        palette.accentSecondary,
        palette.ledBlue,
        palette.ledAccent,
        palette.ledWarm,
        palette.ledRose,
        palette.ledGreen,
        palette.ledSurface,
        palette.ledFrame,
      ];
      const key = [
        palette.daylight,
        palette.sky.mode,
        source.uuid,
        source.version,
        ...colors.flatMap((color) => [color.r, color.g, color.b]),
      ].join(":");
      const existing = cache.get(key);
      if (existing) return existing.texture;
      const target = captureCity(renderer, generator, scene, sky, reflectionSize, travel);
      if (cache.size === 2) {
        const oldest = cache.entries().next().value;
        if (oldest) {
          cache.delete(oldest[0]);
          oldest[1].dispose();
        }
      }
      cache.set(key, target);
      return target.texture;
    },
    dispose() {
      for (const target of cache.values()) target.dispose();
      cache.clear();
      generator.dispose();
    },
  };
}
