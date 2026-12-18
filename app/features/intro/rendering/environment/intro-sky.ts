import {
  ClampToEdgeWrapping,
  EquirectangularReflectionMapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  NoBlending,
  OrthographicCamera,
  type PerspectiveCamera,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  type WebGLRenderer,
} from "three";
import type { IntroPanorama, IntroPanoramas } from "./intro-panoramas";
import type { IntroPalette } from "./intro-scene-palette";

const VERTEX = `
varying vec2 skyUv;
void main() {
  skyUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
const FRAGMENT = `
uniform mat4 inverseProjection;
uniform mat4 cameraWorld;
uniform sampler2D panorama;
uniform float opacity;
uniform float stars;
uniform float daylight;
varying vec2 skyUv;
float skyHash(vec2 cell) {
  vec3 value = fract(vec3(cell.xyx) * 0.1031);
  value += dot(value, value.yzx + 33.33);
  return fract((value.x + value.y) * value.z);
}
vec3 starfield(vec2 angular, vec3 direction, vec3 cloud) {
  vec2 field = angular * vec2(512.0, 256.0);
  vec2 cell = mod(floor(field), vec2(512.0, 256.0));
  vec2 footprint = max(fwidth(field), vec2(0.0001));
  float density = 0.022 * sqrt(max(0.0, 1.0 - direction.y * direction.y));
  if (skyHash(cell) >= density) return vec3(0.0);
  vec2 center = 0.2 + vec2(skyHash(cell + 19.7), skyHash(cell + 41.3)) * 0.6;
  vec2 distance = (fract(field) - center) / footprint;
  float point = exp(-dot(distance, distance) * 1.8);
  float filtering = min(1.0, 0.020 / dot(footprint, footprint));
  float clearSky = 1.0 - smoothstep(0.012, 0.060, dot(cloud, vec3(0.2126, 0.7152, 0.0722)));
  float altitude = smoothstep(0.04, 0.22, direction.y);
  float magnitude = mix(0.35, 1.0, skyHash(cell + 7.2));
  vec3 color = mix(vec3(0.68, 0.84, 1.0), vec3(1.0, 0.91, 0.78), step(0.8, skyHash(cell + 3.1)));
  return color * point * filtering * clearSky * altitude * magnitude * stars * 5.0;
}
void main() {
  vec4 eye = inverseProjection * vec4(skyUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 direction = normalize((cameraWorld * vec4(normalize(eye.xyz), 0.0)).xyz);
  // Match Three's equirectangular PMREM orientation, including the vertical image flip.
  // 与 Three 等距柱状 PMREM 的方向一致，包括图像的垂直翻转。
  vec2 angular = vec2(
    atan(direction.z, direction.x) * 0.15915494309189535 + 0.5,
    asin(clamp(direction.y, -1.0, 1.0)) * 0.3183098861837907 + 0.5);
  // SRGB texture sampling already returns linear radiance; HDR targets remain linear.
  // SRGB 纹理采样已经返回线性辐射值，HDR 目标始终保持线性。
  vec3 radiance = texture2D(panorama, angular).rgb;
  if (stars > 0.0) radiance += starfield(angular, direction, radiance);
  gl_FragColor = vec4(radiance, opacity);
  #include <tonemapping_fragment>
  // Day imagery is display-referred; a second filmic curve washes out blue and cloud contrast.
  // 日景素材已按显示效果生成，重复胶片映射会冲淡蓝天与云层对比。
  if (daylight > 0.5) gl_FragColor.rgb = radiance;
  #include <colorspace_fragment>
  gl_FragColor.rgb *= opacity;
}`;

function panoramaTexture({ bitmap, url }: IntroPanorama) {
  const texture = new Texture(bitmap);
  texture.name = url;
  texture.colorSpace = SRGBColorSpace;
  texture.mapping = EquirectangularReflectionMapping;
  // ImageBitmap ignores Texture.flipY, so the decoder owns the one required flip.
  // ImageBitmap 忽略 Texture.flipY，因此由解码器完成唯一一次必要翻转。
  texture.flipY = false;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export interface IntroSky {
  prepare(signal: AbortSignal): Promise<void>;
  texture(): Texture;
  update(palette: IntroPalette): void;
  draw(camera: PerspectiveCamera, opacity: number): void;
  dispose(): void;
}

/** World-space clouds and filtered stars stay fixed during travel and enter reflection capture.
    世界方向云层与像素过滤星点在运动中保持固定，并参与城市反射捕获。 */
export function createIntroSky(renderer: WebGLRenderer, panoramas: IntroPanoramas): IntroSky {
  let day: Texture | null = null;
  let night: Texture | null = null;
  let disposed = false;
  const geometry = new PlaneGeometry(2, 2);
  const uniforms = {
    inverseProjection: { value: new Matrix4() },
    cameraWorld: { value: new Matrix4() },
    panorama: { value: null as Texture | null },
    opacity: { value: 0 },
    stars: { value: 0 },
    daylight: { value: 0 },
  };
  const material = new ShaderMaterial({
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    depthTest: false,
    depthWrite: false,
    blending: NoBlending,
    transparent: false,
  });
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new Mesh(geometry, material);
  quad.frustumCulled = false;
  scene.add(quad);
  return {
    async prepare(signal) {
      const images = await panoramas.ready;
      signal.throwIfAborted();
      if (!images || disposed) throw new Error("Intro sky is unavailable");
      day = panoramaTexture(images.day);
      night = panoramaTexture(images.night);
      day.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      renderer.initTexture(day);
      renderer.initTexture(night);
    },
    texture() {
      if (!uniforms.panorama.value) throw new Error("Intro sky has not been prepared");
      return uniforms.panorama.value;
    },
    update(palette) {
      uniforms.daylight.value = palette.daylight;
      uniforms.stars.value = palette.sky.starIntensity;
      uniforms.panorama.value = palette.sky.mode === "day" ? day : night;
    },
    draw(current, opacity) {
      if (!uniforms.panorama.value) return;
      uniforms.inverseProjection.value.copy(current.projectionMatrixInverse);
      uniforms.cameraWorld.value.copy(current.matrixWorld);
      uniforms.opacity.value = Math.max(0, Math.min(1, opacity));
      renderer.render(scene, camera);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      day?.dispose();
      night?.dispose();
      panoramas.dispose();
      uniforms.panorama.value = null;
      geometry.dispose();
      material.dispose();
      scene.clear();
    },
  };
}
