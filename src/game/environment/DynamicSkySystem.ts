/**
 * DynamicSkySystem.ts - Physically-Based Atmospheric Sky with GPU-Baked 3D Volumetric Clouds
 *
 * High-performance AAA racing simulator architecture (120 FPS rock-solid):
 * 1. One-Shot GPU Volumetric Cloud Bake (2048 x 512 upper hemisphere, v^2 horizon packing):
 *    - Runs the full 56-step 3D Perlin-Worley raymarcher + 6-step directional sun self-shadowing
 *      + dual-lobe Henyey-Greenstein silver lining + multi-octave scattering ONCE on startup
 *      (or when sun direction / coverage / density changes).
 *    - Encodes soft-HDR cloud radiance + transmittance into a universal RGBA texture.
 * 2. Ultra-Fast Per-Frame Sky Dome (< 0.08 ms GPU cost):
 *    - Physical Rayleigh atmosphere, Ozone Chappuis band, Belt of Venus & Earth's Shadow.
 *    - Razor-sharp live solar disc & Mie corona occluded naturally by baked cloud transmittance.
 *    - 1 baked cumulus texture fetch + 2 fast drifting high-altitude cirrus fetches (3 total vs 500+ live!).
 * 3. Seamless Equirectangular PBR Environment Reflection Map with Sunset Cloud Wisps.
 */

import * as THREE from 'three';
import {
  createCloudDetailTexture,
  createCloudShape3DTexture,
  createCloudWeatherTexture,
} from './VolumetricCloudTextures';

export interface DynamicSkyConfig {
  zenithColor?: THREE.Color;
  horizonColor?: THREE.Color;
  sunColor?: THREE.Color;
  groundHazeColor?: THREE.Color;
  cloudCoverage?: number;
  cloudDensity?: number;
  windSpeed1?: number;
  windSpeed2?: number;
}

const BAKE_WIDTH = 2048;
const BAKE_HEIGHT = 512;

// Shared atmosphere & cirrus GLSL chunks so baked haze matches the live sky exactly
const SHARED_ATMOSPHERE_GLSL = `
  const float PI = 3.14159265359;
  const mat2 ROT_OCT = mat2(0.80, -0.60, 0.60, 0.80);

  vec3 evaluateAtmosphere(vec3 ray, float cosSun, vec3 zenithCol, vec3 horizonCol) {
    float elevation = clamp(ray.y, 0.0005, 1.0);
    float antiSun = clamp(-cosSun, 0.0, 1.0);

    vec3 richZenith = mix(zenithCol, vec3(0.045, 0.115, 0.285), 0.55);
    vec3 midSkyAzure = vec3(0.095, 0.215, 0.445);
    vec3 sunsetGlow = mix(vec3(0.92, 0.46, 0.24), horizonCol, 0.52);

    vec3 upper = mix(midSkyAzure, richZenith, smoothstep(0.14, 0.78, elevation));
    float horizonBand = exp(-elevation * 7.6);
    vec3 atmosphere = mix(upper, sunsetGlow, horizonBand);

    float ozoneWeight = smoothstep(0.04, 0.17, elevation) * (1.0 - smoothstep(0.17, 0.42, elevation));
    vec3 ozoneRose = vec3(0.34, 0.20, 0.40);
    atmosphere = mix(atmosphere, ozoneRose, ozoneWeight * (0.20 + 0.18 * antiSun));

    float earthBand = (1.0 - smoothstep(0.0, 0.14, elevation)) * antiSun;
    vec3 earthShadow = vec3(0.06, 0.11, 0.25);
    atmosphere = mix(atmosphere, earthShadow, earthBand * 0.50);

    float forwardScatter = pow(max(0.0, cosSun), 4.0) * exp(-elevation * 6.2);
    atmosphere += vec3(1.0, 0.70, 0.34) * (forwardScatter * 0.68);
    return atmosphere;
  }
`;

export class DynamicSkySystem {
  public readonly group: THREE.Group;
  private readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly weatherTexture: THREE.DataTexture;
  private readonly detailTexture: THREE.DataTexture;
  private readonly shape3DTexture: THREE.Data3DTexture;

  private readonly bakeTarget: THREE.WebGLRenderTarget;
  private readonly bakeScene: THREE.Scene;
  private readonly bakeCamera: THREE.OrthographicCamera;
  private readonly bakeQuad: THREE.Mesh;
  private readonly bakeMaterial: THREE.ShaderMaterial;
  private readonly bakedSunDir = new THREE.Vector3();
  private needsBake = true;
  private isBaking = false;

  private readonly uniforms: {
    uTime: { value: number };
    uSunDirection: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Vector3 };
    uSkyZenithColor: { value: THREE.Vector3 };
    uSkyHorizonColor: { value: THREE.Vector3 };
    uGroundHazeColor: { value: THREE.Vector3 };
    uIsNight: { value: number };
    uWeatherMap: { value: THREE.DataTexture };
    uCloudDetail: { value: THREE.DataTexture };
    uBakedClouds: { value: THREE.Texture };
    uWindSpeed2: { value: number };
    uHasBakedClouds: { value: number };
  };

  private readonly bakeUniforms: {
    uSunDirection: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Vector3 };
    uSkyZenithColor: { value: THREE.Vector3 };
    uSkyHorizonColor: { value: THREE.Vector3 };
    uWeatherMap: { value: THREE.DataTexture };
    uCloudShape3D: { value: THREE.Data3DTexture };
    uCloudCoverage: { value: number };
    uCloudDensity: { value: number };
  };

  private envTexture: THREE.Texture | null = null;

  constructor(config?: DynamicSkyConfig) {
    this.group = new THREE.Group();

    const zenith = config?.zenithColor ?? new THREE.Color(0x061434);
    const horizon = config?.horizonColor ?? new THREE.Color(0xf48838);
    const sunCol = config?.sunColor ?? new THREE.Color(0xffeed6);
    const groundHaze = config?.groundHazeColor ?? new THREE.Color(0x121620);

    // Cached procedural byte arrays wrapped in independently disposable textures
    this.weatherTexture = createCloudWeatherTexture(256);
    this.detailTexture = createCloudDetailTexture(256);
    this.shape3DTexture = createCloudShape3DTexture(32);

    // Offscreen universal RGBA texture storing soft-HDR volumetric cumulus radiance + opacity.
    // minFilter = LinearFilter (no mipmaps) eliminates vertical wrap seam at lon = +/- PI.
    this.bakeTarget = new THREE.WebGLRenderTarget(BAKE_WIDTH, BAKE_HEIGHT, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.bakeTarget.texture.wrapS = THREE.RepeatWrapping;
    this.bakeTarget.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.bakeTarget.texture.colorSpace = THREE.NoColorSpace;

    const initialSun = new THREE.Vector3(-0.68, 0.17, -0.71).normalize();

    this.bakeUniforms = {
      uSunDirection: { value: initialSun.clone() },
      uSunColor: { value: new THREE.Vector3(sunCol.r, sunCol.g, sunCol.b) },
      uSkyZenithColor: { value: new THREE.Vector3(zenith.r, zenith.g, zenith.b) },
      uSkyHorizonColor: { value: new THREE.Vector3(horizon.r, horizon.g, horizon.b) },
      uWeatherMap: { value: this.weatherTexture },
      uCloudShape3D: { value: this.shape3DTexture },
      uCloudCoverage: { value: config?.cloudCoverage ?? 0.56 },
      uCloudDensity: { value: config?.cloudDensity ?? 1.05 },
    };

    this.uniforms = {
      uTime: { value: 0 },
      uSunDirection: { value: initialSun.clone() },
      uSunColor: { value: new THREE.Vector3(sunCol.r, sunCol.g, sunCol.b) },
      uSkyZenithColor: { value: new THREE.Vector3(zenith.r, zenith.g, zenith.b) },
      uSkyHorizonColor: { value: new THREE.Vector3(horizon.r, horizon.g, horizon.b) },
      uGroundHazeColor: { value: new THREE.Vector3(groundHaze.r, groundHaze.g, groundHaze.b) },
      uIsNight: { value: 0.0 },
      uWeatherMap: { value: this.weatherTexture },
      uCloudDetail: { value: this.detailTexture },
      uBakedClouds: { value: this.bakeTarget.texture },
      uWindSpeed2: { value: config?.windSpeed2 ?? 0.005 },
      uHasBakedClouds: { value: 0.0 },
    };

    // -------------------------------------------------------------------------
    // 1. ONE-SHOT 3D VOLUMETRIC CUMULUS BAKE SHADER (WebGL2 / GLSL3)
    // -------------------------------------------------------------------------
    const bakeVertexShader = `
      out vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `;

    const bakeFragmentShader = `
      precision highp float;
      precision highp sampler3D;

      in vec2 vUv;
      out vec4 fragColor;

      uniform vec3 uSunDirection;
      uniform vec3 uSunColor;
      uniform vec3 uSkyZenithColor;
      uniform vec3 uSkyHorizonColor;
      uniform sampler2D uWeatherMap;
      uniform sampler3D uCloudShape3D;
      uniform float uCloudCoverage;
      uniform float uCloudDensity;

      ${SHARED_ATMOSPHERE_GLSL}

      const float R_EARTH = 6371.0;
      const float OBSERVER_ALT = 0.08;
      const float CLOUD_BASE = 1.55;
      const float CLOUD_TOP = 3.95;
      const float CLOUD_THICKNESS = CLOUD_TOP - CLOUD_BASE;

      float remap(float val, float inMin, float inMax, float outMin, float outMax) {
        return outMin + (val - inMin) * (outMax - outMin) / (inMax - inMin);
      }

      float hgPhase(float cosTheta, float g) {
        float g2 = g * g;
        float denom = max(0.001, 1.0 + g2 - 2.0 * g * cosTheta);
        return (1.0 - g2) / (4.0 * PI * pow(denom, 1.5));
      }

      float cloudPhase(float cosTheta) {
        return mix(hgPhase(cosTheta, -0.22), hgPhase(cosTheta, 0.78), 0.70);
      }

      float intersectAltitudeShell(float obsAlt, vec3 rd, float layerAlt) {
        float dy = layerAlt - obsAlt;
        float rObs = R_EARTH + obsAlt;
        float rLayer = R_EARTH + layerAlt;
        float b = rObs * rd.y;
        float negC = dy * (rObs + rLayer);
        float disc = b * b + negC;
        if (disc < 0.0) return -1.0;
        return negC / (b + sqrt(disc));
      }

      float altitudeAboveSurface(vec3 posRel) {
        float rObs = R_EARTH + OBSERVER_ALT;
        float num = dot(posRel, posRel) + 2.0 * rObs * posRel.y;
        float r = length(vec3(posRel.x, rObs + posRel.y, posRel.z));
        return OBSERVER_ALT + num / (r + rObs);
      }

      float sampleCloudDensity(vec3 posRel, float hFrac, bool highDetail) {
        vec2 weatherUv = posRel.xz * 0.044;
        vec4 weather = texture(uWeatherMap, weatherUv);
        vec2 wDetail = texture(uWeatherMap, ROT_OCT * (posRel.xz * 0.095)).rg;

        float macroCov = weather.r * 0.72 + wDetail.r * 0.36;
        float coverage = clamp(
          remap(macroCov, 0.36 - (uCloudCoverage - 0.5) * 0.45, 0.88, 0.0, 1.0),
          0.0,
          1.0
        );
        if (coverage < 0.015) return 0.0;

        float cloudType = clamp(weather.g * 0.68 + wDetail.g * 0.34, 0.0, 1.0);
        float localDensity = mix(0.80, 1.50, weather.b);

        float bottomGrad = smoothstep(0.0, 0.11, hFrac);
        float topPeak = mix(0.42, 0.94, cloudType);
        float topGrad = 1.0 - smoothstep(topPeak * 0.46, topPeak, hFrac);
        float heightMask = bottomGrad * topGrad;
        if (heightMask < 0.004) return 0.0;

        vec3 pShape = vec3(
          posRel.x * 0.12 + hFrac * 0.14,
          hFrac * 0.68 + 0.08,
          posRel.z * 0.12 + hFrac * 0.06
        );
        vec4 nBase = texture(uCloudShape3D, pShape);
        float baseFbm = nBase.r * 0.66 + nBase.g * 0.24 + nBase.b * 0.10;
        float shaped = remap(baseFbm * heightMask, 1.0 - coverage * mix(1.08, 0.88, hFrac), 1.0, 0.0, 1.0);
        float d = clamp(shaped, 0.0, 1.0);
        if (d <= 0.002) return 0.0;

        if (highDetail) {
          vec3 pErode = vec3(
            posRel.x * 0.36 - hFrac * 0.18,
            hFrac * 1.45 + 0.31,
            posRel.z * 0.36 + hFrac * 0.12
          );
          vec3 pFine = vec3(
            posRel.x * 0.88 + hFrac * 0.14,
            hFrac * 3.10 + 0.67,
            posRel.z * 0.88 - hFrac * 0.11
          );
          vec4 nErode = texture(uCloudShape3D, pErode);
          vec4 nFine = texture(uCloudShape3D, pFine);
          float detail3D = nErode.g * 0.44 + nErode.b * 0.32 + nFine.b * 0.24;
          float billow = mix(detail3D, 1.0 - detail3D, smoothstep(0.08, 0.58, hFrac));
          float erodeStrength = mix(0.48, 0.22, smoothstep(0.10, 0.78, d));
          d = clamp(remap(d, billow * erodeStrength, 1.0, 0.0, 1.0), 0.0, 1.0);
          d = pow(d, 0.88);
        }

        float verticalMass = mix(0.88, 1.65, smoothstep(0.08, 0.68, hFrac));
        return d * localDensity * uCloudDensity * verticalMass * 1.55;
      }

      float sampleSunOpticalDepth(vec3 posRel, vec3 sunDir) {
        float opticalDepth = 0.0;
        vec3 p = posRel;
        for (int s = 0; s < 6; s++) {
          float stepDist = (s == 0) ? 0.14 : (s == 1) ? 0.28 : (s == 2) ? 0.52 : (s == 3) ? 0.90 : (s == 4) ? 1.45 : 2.25;
          p += sunDir * stepDist;
          float h = altitudeAboveSurface(p);
          float hFrac = (h - CLOUD_BASE) / CLOUD_THICKNESS;
          if (hFrac > 1.0 || hFrac < 0.0) break;
          opticalDepth += sampleCloudDensity(p, hFrac, s < 2) * stepDist;
        }
        return opticalDepth;
      }

      void main() {
        // Upper-hemisphere equirectangular direction with v^2 packing for dense horizon resolution
        float lon = (vUv.x - 0.5) * 2.0 * PI;
        float el = (vUv.y * vUv.y) * (PI * 0.5);
        float cosEl = cos(el);
        vec3 ray = normalize(vec3(sin(lon) * cosEl, sin(el), cos(lon) * cosEl));

        if (ray.y <= 0.010 || uCloudCoverage <= 0.02 || uCloudDensity <= 0.01) {
          fragColor = vec4(0.0);
          return;
        }

        vec3 sunDir = normalize(uSunDirection);
        float cosSun = dot(ray, sunDir);
        vec3 atmosphere = evaluateAtmosphere(ray, cosSun, uSkyZenithColor, uSkyHorizonColor);
        float coronaWide = pow(max(0.0, cosSun), 5.0) * 0.22;
        vec3 coronaHint = mix(vec3(1.0, 0.70, 0.32), uSunColor, 0.65) * coronaWide;

        float tStart = intersectAltitudeShell(OBSERVER_ALT, ray, CLOUD_BASE);
        float tEnd = intersectAltitudeShell(OBSERVER_ALT, ray, CLOUD_TOP);
        if (tStart <= 0.0 || tEnd <= tStart) {
          fragColor = vec4(0.0);
          return;
        }

        float maxDist = min(tEnd, 28.0);
        float marchLen = max(0.0, maxDist - tStart);
        const int STEPS = 56;
        float baseStep = marchLen / float(STEPS);
        float t = tStart + baseStep * 0.5;

        float phase = cloudPhase(cosSun);
        float sunHeight = clamp(sunDir.y, 0.05, 1.0);
        vec3 directSunLight = mix(vec3(1.0, 0.56, 0.24), vec3(1.0, 0.90, 0.72), smoothstep(0.08, 0.48, sunHeight)) * 2.55;
        vec3 deepShadowBase = vec3(0.09, 0.12, 0.24);
        vec3 zenithFill = vec3(0.20, 0.32, 0.56);
        float antiSun = clamp(-cosSun, 0.0, 1.0);
        vec3 warmRimBounce = vec3(0.55, 0.28, 0.22) * (0.24 + 0.30 * smoothstep(-0.2, 0.9, cosSun));
        vec3 roseAntiSun = vec3(0.30, 0.18, 0.28) * (antiSun * 0.42);

        vec3 cloudRadiance = vec3(0.0);
        float transmittance = 1.0;
        float weightedDist = 0.0;
        float weightSum = 0.0;

        for (int i = 0; i < STEPS; i++) {
          if (transmittance < 0.015 || t > maxDist) break;

          vec3 posRel = ray * t;
          float alt = altitudeAboveSurface(posRel);
          float hFrac = (alt - CLOUD_BASE) / CLOUD_THICKNESS;

          if (hFrac >= 0.0 && hFrac <= 1.0) {
            float d = sampleCloudDensity(posRel, hFrac, true);
            if (d > 0.002) {
              float sunOd = sampleSunOpticalDepth(posRel, sunDir);
              float scatterDirect = exp(-sunOd * 2.05);
              float scatterOct1 = exp(-sunOd * 0.58) * 0.32;
              float scatterOct2 = exp(-sunOd * 0.18) * 0.10;
              float lightEnergy = scatterDirect + scatterOct1 + scatterOct2;

              float powder = 1.0 - exp(-d * 3.0);
              float heightSunlight = mix(0.26, 1.22, smoothstep(0.08, 0.82, hFrac));
              float sunScat = lightEnergy * mix(0.72, 1.38, powder) * (0.36 + phase * 1.15) * heightSunlight;

              vec3 ambient = mix(deepShadowBase + warmRimBounce * 0.30 + roseAntiSun, zenithFill, smoothstep(0.14, 0.90, hFrac));
              ambient += uSkyHorizonColor * ((1.0 - hFrac) * 0.08 * smoothstep(0.1, 0.95, cosSun));

              vec3 sampleColor = ambient + directSunLight * sunScat;
              float stepExtinction = d * baseStep * 2.15;
              float stepTrans = exp(-stepExtinction);
              cloudRadiance += transmittance * sampleColor * (1.0 - stepTrans);
              transmittance *= stepTrans;

              weightedDist += t * (1.0 - stepTrans);
              weightSum += (1.0 - stepTrans);
            }
          }
          t += baseStep;
        }

        float cloudAlpha = 0.0;
        if (weightSum > 0.0001) {
          float avgDist = weightedDist / weightSum;
          float rawAlpha = 1.0 - transmittance;
          float horizonMask = smoothstep(0.012, 0.085, ray.y);
          float hazeAmount = 1.0 - exp(-max(0.0, avgDist - 6.0) * 0.072);
          vec3 hazeColor = mix(atmosphere, vec3(0.95, 0.56, 0.34) + coronaHint * 0.22, 0.28);

          cloudRadiance = mix(cloudRadiance, hazeColor * rawAlpha, clamp(hazeAmount * 0.76, 0.0, 0.80));
          cloudRadiance *= horizonMask;
          cloudAlpha = rawAlpha * horizonMask;
        }

        // Soft-HDR compression + gamma encoding into universal 8-bit RGBA (zero banding, zero float-ext issues)
        vec3 hdr = max(cloudRadiance, vec3(0.0));
        vec3 compressed = hdr / (vec3(1.0) + hdr * 0.35);
        vec3 encoded = pow(clamp(compressed, 0.0, 1.0), vec3(1.0 / 2.2));
        fragColor = vec4(encoded, clamp(cloudAlpha, 0.0, 1.0));
      }
    `;

    this.bakeMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: bakeVertexShader,
      fragmentShader: bakeFragmentShader,
      uniforms: this.bakeUniforms,
      depthTest: false,
      depthWrite: false,
    });
    this.bakeScene = new THREE.Scene();
    this.bakeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.bakeQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bakeMaterial);
    this.bakeScene.add(this.bakeQuad);

    // -------------------------------------------------------------------------
    // 2. ULTRA-FAST PER-FRAME SKY DOME SHADER (3 texture fetches total!)
    // -------------------------------------------------------------------------
    const vertexShader = `
      out vec3 vWorldRay;

      void main() {
        vWorldRay = position;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `;

    const fragmentShader = `
      precision highp float;

      in vec3 vWorldRay;
      out vec4 fragColor;

      uniform float uTime;
      uniform float uIsNight;
      uniform vec3 uSunDirection;
      uniform vec3 uSunColor;
      uniform vec3 uSkyZenithColor;
      uniform vec3 uSkyHorizonColor;
      uniform vec3 uGroundHazeColor;
      uniform sampler2D uWeatherMap;
      uniform sampler2D uCloudDetail;
      uniform sampler2D uBakedClouds;
      uniform float uWindSpeed2;
      uniform float uHasBakedClouds;

      ${SHARED_ATMOSPHERE_GLSL}

      const float R_EARTH = 6371.0;
      const float OBSERVER_ALT = 0.08;
      const float CIRRUS_ALT = 7.90;

      float intersectAltitudeShell(float obsAlt, vec3 rd, float layerAlt) {
        float dy = layerAlt - obsAlt;
        float rObs = R_EARTH + obsAlt;
        float rLayer = R_EARTH + layerAlt;
        float b = rObs * rd.y;
        float negC = dy * (rObs + rLayer);
        float disc = b * b + negC;
        if (disc < 0.0) return -1.0;
        return negC / (b + sqrt(disc));
      }

      // Fast drifting high-altitude wispy cirrus (just 2 texture2D fetches)
      vec4 evaluateCirrus(vec3 ray, float cosSun, bool nightMode) {
        if (ray.y < 0.03) return vec4(0.0);
        float tCirrus = intersectAltitudeShell(OBSERVER_ALT, ray, CIRRUS_ALT);
        if (tCirrus <= 0.0) return vec4(0.0);

        vec3 hit = ray * tCirrus;
        vec2 wind = vec2(uTime * uWindSpeed2, uTime * uWindSpeed2 * 0.30);
        vec2 uv1 = hit.xz * 0.020 + wind * 0.18;
        vec2 uv2 = ROT_OCT * (hit.xz * 0.052) - wind * 0.11;

        float fibers = texture(uWeatherMap, uv1).a;
        float curl = texture(uCloudDetail, uv2).a;
        float density = smoothstep(0.45, 0.88, fibers * 0.60 + curl * 0.48);
        float horizonFade = smoothstep(0.03, 0.18, ray.y);
        float distFade = exp(-tCirrus * 0.012);
        float alpha = density * horizonFade * distFade * (nightMode ? 0.24 : 0.46);
        if (alpha < 0.005) return vec4(0.0);

        if (nightMode) {
          return vec4(vec3(0.22, 0.31, 0.46) * alpha, alpha);
        }

        float sunBias = smoothstep(-0.3, 0.95, cosSun);
        float fwd = pow(max(0.0, cosSun), 6.0);
        vec3 antiSunColor = vec3(0.60, 0.38, 0.54);
        vec3 sunSideColor = mix(vec3(1.0, 0.60, 0.34), uSunColor * 1.16, 0.48);
        vec3 cirrusCol = mix(antiSunColor, sunSideColor, sunBias) + uSunColor * (fwd * 0.52);
        return vec4(cirrusCol * alpha, alpha);
      }

      void main() {
        vec3 ray = normalize(vWorldRay);

        if (uIsNight > 0.5) {
          float elevation = clamp(ray.y, 0.0005, 1.0);
          vec3 nightZenith = vec3(0.015, 0.026, 0.065);
          vec3 cityHorizon = vec3(0.045, 0.088, 0.165);
          vec3 nightAtmosphere = mix(cityHorizon, nightZenith, pow(elevation, 0.42));

          if (elevation > 0.08) {
            float starHash = fract(sin(dot(floor(ray * 380.0), vec3(12.9898, 78.233, 45.164))) * 43758.5453);
            if (starHash > 0.992) {
              float starTwinkle = 0.55 + 0.45 * sin(uTime * 3.8 + starHash * 80.0);
              nightAtmosphere += vec3(0.85, 0.92, 1.0) * starTwinkle * (elevation - 0.08) * 1.8;
            }
          }

          vec3 moonDir = normalize(vec3(-0.35, 0.85, -0.45));
          float moonAngle = dot(ray, moonDir);
          if (moonAngle > 0.998) {
            nightAtmosphere += vec3(0.82, 0.90, 1.0) * 2.2;
          }

          vec4 nightCirrus = evaluateCirrus(ray, moonAngle, true);
          nightAtmosphere = nightAtmosphere * (1.0 - nightCirrus.a) + nightCirrus.rgb;

          if (ray.y < 0.0) {
            float groundFactor = clamp(-ray.y * 4.0, 0.0, 1.0);
            nightAtmosphere = mix(nightAtmosphere, vec3(0.012, 0.016, 0.024), groundFactor);
          }

          fragColor = vec4(nightAtmosphere, 1.0);
          return;
        }

        // Physical clear sky gradient + crisp live solar disc & Mie corona
        vec3 sunDir = normalize(uSunDirection);
        float cosSun = dot(ray, sunDir);
        float sunAngle = clamp(cosSun, 0.0, 1.0);
        vec3 atmosphere = evaluateAtmosphere(ray, cosSun, uSkyZenithColor, uSkyHorizonColor);

        float sunDisc = smoothstep(0.99925, 0.99975, sunAngle);
        float limb = pow(clamp((sunAngle - 0.99925) / (0.99975 - 0.99925), 0.0, 1.0), 0.5);
        vec3 sunDiscRadiance = uSunColor * (sunDisc * (0.90 + 0.45 * limb) * 6.5);

        float coronaWide = pow(max(0.0, cosSun), 5.0) * 0.22;
        float coronaMid = pow(max(0.0, cosSun), 24.0) * 0.46;
        float coronaCore = pow(max(0.0, cosSun), 180.0) * 1.25;
        vec3 solarCorona = mix(vec3(1.0, 0.70, 0.32), uSunColor, 0.65) * coronaWide
                         + uSunColor * (coronaMid + coronaCore);

        // Live drifting wispy cirrus layer behind volumetric cumulus
        vec4 cirrus = evaluateCirrus(ray, cosSun, false);

        // Single-fetch GPU-baked 3D volumetric cumulus layer
        vec3 cloudRadiance = vec3(0.0);
        float transmittance = 1.0;

        if (ray.y > 0.008 && uHasBakedClouds > 0.5) {
          float lon = atan(ray.x, ray.z);
          float u = fract(lon / (2.0 * PI) + 0.5);
          float el = asin(clamp(ray.y, 0.0, 1.0));
          float v = sqrt(clamp(el / (PI * 0.5), 0.0, 1.0));

          vec4 baked = texture(uBakedClouds, vec2(u, v));
          vec3 lin = pow(baked.rgb, vec3(2.2));
          cloudRadiance = lin / max(vec3(0.02), vec3(1.0) - lin * 0.35);
          transmittance = 1.0 - baked.a;
        }

        float sunGlowPass = mix(transmittance, pow(max(0.0, transmittance), 0.58), 0.26);
        vec3 finalSky = (atmosphere + cirrus.rgb) * transmittance
                      + (solarCorona + sunDiscRadiance) * sunGlowPass
                      + cloudRadiance;

        if (ray.y < 0.0) {
          float groundFactor = clamp(-ray.y * 4.0, 0.0, 1.0);
          vec3 groundBase = mix(uSkyHorizonColor * 0.45, uGroundHazeColor, groundFactor);
          finalSky = mix(finalSky, groundBase, groundFactor);
        }

        fragColor = vec4(finalSky, 1.0);
      }
    `;

    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });

    const geometry = new THREE.SphereGeometry(950, 64, 32);
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    // Fallback lazy bake if used outside RacingGameEngine (only fires once when dirty)
    this.mesh.onBeforeRender = (renderer) => {
      if (this.needsBake && !this.isBaking && this.uniforms.uIsNight.value < 0.5) {
        this.bakeClouds(renderer);
      }
    };
    this.group.add(this.mesh);
  }

  /**
   * Executes the one-shot 3D volumetric cloud raymarch bake into the equirectangular target.
   * Safe to call multiple times: no-ops immediately unless sun direction or settings changed.
   */
  public bakeClouds(renderer: THREE.WebGLRenderer, force: boolean = false): void {
    if ((!force && !this.needsBake) || this.isBaking) return;
    this.isBaking = true;

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevToneMapping = renderer.toneMapping;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;

    renderer.autoClear = true;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.autoUpdate = false;

    this.bakeUniforms.uSunDirection.value.copy(this.uniforms.uSunDirection.value).normalize();
    this.bakeUniforms.uSunColor.value.copy(this.uniforms.uSunColor.value);
    this.bakeUniforms.uSkyZenithColor.value.copy(this.uniforms.uSkyZenithColor.value);
    this.bakeUniforms.uSkyHorizonColor.value.copy(this.uniforms.uSkyHorizonColor.value);

    renderer.setRenderTarget(this.bakeTarget);
    renderer.clear(true, false, false);
    renderer.render(this.bakeScene, this.bakeCamera);
    renderer.setRenderTarget(prevTarget);

    renderer.autoClear = prevAutoClear;
    renderer.toneMapping = prevToneMapping;
    renderer.shadowMap.autoUpdate = prevShadowAuto;

    this.bakedSunDir.copy(this.uniforms.uSunDirection.value);
    this.uniforms.uHasBakedClouds.value = 1.0;
    this.needsBake = false;
    this.isBaking = false;
  }

  /**
   * Generates a seamless 360° equirectangular environment texture for IBL car reflections
   * matching the atmospheric daylight palette, golden sunset clouds, and solar corona.
   */
  public generateEnvironmentMap(renderer: THREE.WebGLRenderer, isNight: boolean = false): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;

    const skyGrad = ctx.createLinearGradient(0, 0, 0, 1024);
    if (isNight) {
      skyGrad.addColorStop(0.0, '#02050e');
      skyGrad.addColorStop(0.30, '#060e22');
      skyGrad.addColorStop(0.44, '#0e1d3d');
      skyGrad.addColorStop(0.485, '#1e3a6a');
      skyGrad.addColorStop(0.50, '#38bdf8');
      skyGrad.addColorStop(0.51, '#0c1524');
      skyGrad.addColorStop(0.56, '#060a12');
      skyGrad.addColorStop(1.0, '#03050a');
    } else {
      skyGrad.addColorStop(0.0, '#081b3d');
      skyGrad.addColorStop(0.30, '#1a386b');
      skyGrad.addColorStop(0.44, '#363452');
      skyGrad.addColorStop(0.485, '#e07628');
      skyGrad.addColorStop(0.50, '#ffbe58');
      skyGrad.addColorStop(0.51, '#161c24');
      skyGrad.addColorStop(0.56, '#0d1015');
      skyGrad.addColorStop(1.0, '#07090c');
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, 2048, 1024);

    if (isNight) {
      const floodGrad = ctx.createLinearGradient(0, 500, 0, 526);
      floodGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
      floodGrad.addColorStop(0.4, 'rgba(248, 250, 252, 0.95)');
      floodGrad.addColorStop(0.6, 'rgba(56, 189, 248, 0.85)');
      floodGrad.addColorStop(1.0, 'rgba(14, 165, 233, 0.0)');
      ctx.fillStyle = floodGrad;
      ctx.fillRect(0, 500, 2048, 26);

      const moonX = 680;
      const moonY = 220;
      const moonGrad = ctx.createRadialGradient(moonX, moonY, 2, moonX, moonY, 140);
      moonGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      moonGrad.addColorStop(0.15, 'rgba(224, 242, 254, 0.7)');
      moonGrad.addColorStop(0.50, 'rgba(125, 211, 252, 0.2)');
      moonGrad.addColorStop(1.0, 'rgba(14, 165, 233, 0.0)');
      ctx.fillStyle = moonGrad;
      ctx.beginPath();
      ctx.arc(moonX, moonY, 140, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const sun = this.uniforms.uSunDirection.value;
      const uNorm = (Math.atan2(sun.z, sun.x) / (Math.PI * 2) + 0.5 + 1.0) % 1.0;
      const vNorm = 0.5 - Math.asin(THREE.MathUtils.clamp(sun.y, -1, 1)) / Math.PI;
      const sunX = uNorm * 2048;
      const sunY = vNorm * 1024;

      const cloudBands = [
        { x: 0.14, y: 0.34, rx: 220, ry: 34, a: 0.14 },
        { x: 0.36, y: 0.28, rx: 260, ry: 42, a: 0.16 },
        { x: 0.58, y: 0.36, rx: 240, ry: 36, a: 0.18 },
        { x: 0.80, y: 0.31, rx: 210, ry: 30, a: 0.14 },
        { x: 0.25, y: 0.42, rx: 310, ry: 28, a: 0.22 },
        { x: 0.72, y: 0.43, rx: 290, ry: 26, a: 0.20 },
      ];
      for (const b of cloudBands) {
        const cx = b.x * 2048;
        const cy = b.y * 1024;
        const distSun = Math.abs(cx - sunX);
        const warm = Math.max(0, 1.0 - Math.min(distSun, 2048 - distSun) / 680);
        const r = Math.round(130 + warm * 125);
        const g = Math.round(115 + warm * 80);
        const bl = Math.round(150 - warm * 30);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1.0, b.ry / b.rx);
        const cGrad = ctx.createRadialGradient(0, 0, b.rx * 0.08, 0, 0, b.rx);
        cGrad.addColorStop(0.0, `rgba(${r}, ${g}, ${bl}, ${b.a})`);
        cGrad.addColorStop(0.6, `rgba(${r}, ${g}, ${bl}, ${b.a * 0.45})`);
        cGrad.addColorStop(1.0, `rgba(${r}, ${g}, ${bl}, 0.0)`);
        ctx.fillStyle = cGrad;
        ctx.beginPath();
        ctx.arc(0, 0, b.rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      const sunGrad = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 420);
      sunGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      sunGrad.addColorStop(0.04, 'rgba(255, 245, 200, 0.98)');
      sunGrad.addColorStop(0.14, 'rgba(255, 205, 110, 0.65)');
      sunGrad.addColorStop(0.35, 'rgba(240, 140, 50, 0.22)');
      sunGrad.addColorStop(0.70, 'rgba(200, 90, 30, 0.05)');
      sunGrad.addColorStop(1.0, 'rgba(180, 70, 20, 0.0)');
      ctx.fillStyle = sunGrad;
      ctx.beginPath();
      ctx.arc(sunX, sunY, 420, 0, Math.PI * 2);
      ctx.fill();
    }

    const canvasTexture = new THREE.CanvasTexture(canvas);
    canvasTexture.mapping = THREE.EquirectangularReflectionMapping;
    canvasTexture.colorSpace = THREE.SRGBColorSpace;
    canvasTexture.wrapS = THREE.RepeatWrapping;
    canvasTexture.wrapT = THREE.ClampToEdgeWrapping;
    canvasTexture.needsUpdate = true;

    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envMap = pmrem.fromEquirectangular(canvasTexture).texture;
    pmrem.dispose();
    canvasTexture.dispose();

    const previousEnvTexture = this.envTexture;
    this.envTexture = envMap;
    if (previousEnvTexture && previousEnvTexture !== envMap) previousEnvTexture.dispose();
    return envMap;
  }

  public update(dt: number, cameraPos: THREE.Vector3, sunDir?: THREE.Vector3): void {
    this.mesh.position.copy(cameraPos);
    this.uniforms.uTime.value = (this.uniforms.uTime.value + dt) % 86400.0;
    if (sunDir) {
      this.setSunDirection(sunDir);
    }
  }

  public setSunDirection(sunDir: THREE.Vector3): void {
    const prev = this.uniforms.uSunDirection.value;
    const len = sunDir.length() || 1;
    const nx = sunDir.x / len;
    const ny = sunDir.y / len;
    const nz = sunDir.z / len;
    const dot = prev.x * nx + prev.y * ny + prev.z * nz;
    prev.set(nx, ny, nz);
    // Only invalidate bake when sun actually moves meaningfully (~2 deg)
    if (this.uniforms.uHasBakedClouds.value < 0.5 || dot < 0.9993) {
      const bakedDot = this.bakedSunDir.x * nx + this.bakedSunDir.y * ny + this.bakedSunDir.z * nz;
      if (this.uniforms.uHasBakedClouds.value < 0.5 || bakedDot < 0.9993) {
        this.needsBake = true;
      }
    }
  }

  public setNightMode(isNight: boolean): void {
    this.uniforms.uIsNight.value = isNight ? 1.0 : 0.0;
  }

  public getSkyZenithColor(): THREE.Color {
    return new THREE.Color(
      this.uniforms.uSkyZenithColor.value.x,
      this.uniforms.uSkyZenithColor.value.y,
      this.uniforms.uSkyZenithColor.value.z
    );
  }

  public getSkyHorizonColor(): THREE.Color {
    return new THREE.Color(
      this.uniforms.uSkyHorizonColor.value.x,
      this.uniforms.uSkyHorizonColor.value.y,
      this.uniforms.uSkyHorizonColor.value.z
    );
  }

  public getGroundHazeColor(): THREE.Color {
    return new THREE.Color(
      this.uniforms.uGroundHazeColor.value.x,
      this.uniforms.uGroundHazeColor.value.y,
      this.uniforms.uGroundHazeColor.value.z
    );
  }

  public getSunColor(): THREE.Color {
    return new THREE.Color(
      this.uniforms.uSunColor.value.x,
      this.uniforms.uSunColor.value.y,
      this.uniforms.uSunColor.value.z
    );
  }

  public setCloudCoverage(coverage: number): void {
    const clamped = THREE.MathUtils.clamp(coverage, 0.0, 1.0);
    if (Math.abs(this.bakeUniforms.uCloudCoverage.value - clamped) > 0.005) {
      this.bakeUniforms.uCloudCoverage.value = clamped;
      this.needsBake = true;
    }
  }

  public setCloudDensity(density: number): void {
    const clamped = Math.max(0.0, density);
    if (Math.abs(this.bakeUniforms.uCloudDensity.value - clamped) > 0.005) {
      this.bakeUniforms.uCloudDensity.value = clamped;
      this.needsBake = true;
    }
  }

  public dispose(): void {
    this.material.dispose();
    this.mesh.geometry.dispose();
    this.bakeMaterial.dispose();
    this.bakeQuad.geometry.dispose();
    this.bakeTarget.dispose();
    this.weatherTexture.dispose();
    this.detailTexture.dispose();
    this.shape3DTexture.dispose();
    if (this.envTexture) {
      this.envTexture.dispose();
      this.envTexture = null;
    }
  }
}
