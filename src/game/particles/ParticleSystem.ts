/**
 * ParticleSystem.ts - Next-Gen 3D Particle & Collision FX Engine
 * 
 * Includes:
 * 1. Camera-Facing Velocity Ribbons with Analytical Gaussian HDR Core & Blackbody Thermal Radiation
 * 2. Continuous High-Frequency Wall Scraping Spark Cascade (Fricción Continua de Titanio)
 * 3. Chassis Aerodynamic Slipstream Vortices & Wake Entrainment (Estela Turbulenta)
 * 4. Dynamic Specular Ground Contact Glow & Tarmac Scorch Decals (Reflejo en Asfalto y Quemaduras)
 * 5. 3D Carbon Fiber Fracture Shards, Volumetric Bilow Tire Smoke, and Flash Illumination
 */

import * as THREE from 'three';
import { smokeField, smokeVertex, smokeFragment, sparkVertex, sparkFragment } from './TrackEffects';
import { createF1SkidMaterial } from './F1SkidShader';
import { BarrierMaterialType } from '../collisions/CollisionMath';
import {
  classifyCarbonGeometryClass,
  classifyCarbonShard,
  computeCarbonFractureLayers,
} from '../damage/CarbonFractureMath';
import {
  createCarbonDelaminatedFlakeGeometry,
  createCarbonMicroFilamentGeometry,
  createCarbonNeedleSplinterGeometry,
  createCarbonTwillTexture,
  createHoneycombChunkGeometry,
  createNomexHoneycombTexture,
} from '../damage/CarbonFractureTextures';

interface Spark {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface SmokePuff {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  size: number;
  maxSize: number;
  rotation: number;
  rotationSpeed: number;
  opacity: number;
  maxOpacity: number;
  life: number;
  maxLife: number;
  colorR: number;
  colorG: number;
  colorB: number;
  growthExponent: number;
  buoyancy: number;
  drag: number;
  ground?: number;
}

interface DebrisChunk {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  rotation: THREE.Vector3;
  angVel: THREE.Vector3;
  life: number;
  maxLife: number;
  colorHex: number;
  scaleMult: number;
  geomClass?: 'splinter' | 'flake' | 'filament';
}

interface ScorchMark {
  x: number;
  z: number;
  radius: number;
  life: number;
  maxLife: number;
  rotation: number;
  opacity: number;
}

export class ParticleSystem {
  public elevationAt?: (x: number, z: number) => number;

  private floorAt(p: THREE.Vector3): number {
    return this.elevationAt?.(p.x, p.z) ?? 0;
  }

  public group: THREE.Group;

  // --- 1. Camera-Facing Velocity-Aligned Ribbon Sparks (Instanced Custom Shader) ---
  private sparks: Spark[] = [];
  private sparkPool: Spark[] = [];
  private sparkMesh!: THREE.Mesh;
  private sparkInstGeo!: THREE.InstancedBufferGeometry;
  private sparkInstPos!: Float32Array;
  private sparkInstVel!: Float32Array;
  private sparkInstLife!: Float32Array;
  private maxSparks = 288;
  private sparkSpawnAccumulator = 0;
  private plankAccumulator = 0;
  private dragSparkAccumulator = 0;
  private vortexTime = 0;

  // --- 2. Ultra-Realistic Volumetric Smoke System (Instanced Quads with Turbulent Density Fields) ---
  private smokePuffs: SmokePuff[] = [];
  private smokePool: SmokePuff[] = [];
  private smokeMesh!: THREE.Mesh;
  private smokeInstGeo!: THREE.InstancedBufferGeometry;
  private smokeMaterial!: THREE.ShaderMaterial;
  private smokeInstPos!: Float32Array;      // vec3 (x, y, z)
  private smokeInstParams!: Float32Array;   // vec4 (size, rotation, opacity, progress)
  private smokeInstColor!: Float32Array;    // vec4 (r, g, b, groundHeight)
  private smokeInstVel!: Float32Array;      // vec3 (vx, vy, vz)
  private maxSmoke = 144;
  private sunDirection = new THREE.Vector3(-0.6, 0.7, 0.4).normalize();
  private smokeTime = 0;
  private engineSmokeBudget = 0;
  private lastTireSmokePositions: THREE.Vector3[] = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];
  private tireSmokeBudget = [0, 0, 0, 0];
  private lastTireSmokeActive: boolean[] = [false, false, false, false];

  // --- 3. 3-Layer Carbon Fiber Fracture Shards (Splinters, Cambered Skin Flakes, Filaments + Nomex Honeycomb Core) ---
  private debrisList: DebrisChunk[] = [];
  private debrisPool: DebrisChunk[] = [];
  private debrisMesh!: THREE.InstancedMesh;      // Class A: Razor-thin wing strake splinters
  private flakeMesh!: THREE.InstancedMesh;       // Class B: Cambered delaminated aero flap/livery flakes
  private filamentMesh!: THREE.InstancedMesh;    // Class C: Frayed carbon fiber micro-strands
  private carbonTwillTexture: THREE.CanvasTexture | null = null;
  private maxDebris = 96;
  private maxClassCapacity = 48;
  private prevActiveSplinters = 0;
  private prevActiveFlakes = 0;
  private prevActiveFilaments = 0;
  private honeycombList: DebrisChunk[] = [];
  private honeycombPool: DebrisChunk[] = [];
  private honeycombMesh!: THREE.InstancedMesh;
  private honeycombTexture: THREE.CanvasTexture | null = null;
  private maxHoneycomb = 20;
  private prevActiveHoneycomb = 0;
  private playerLiveryHex = 0x1a263e;
  private readonly _shardColorScratch = new THREE.Color();

  // --- 4. Dynamic Collision Flash Light ---
  public impactLight!: THREE.PointLight;

  // --- 5. Ground Contact Glow (Specular Asphalt Reflection) ---
  private groundGlowMesh!: THREE.Mesh;
  private groundGlowMaterial!: THREE.MeshBasicMaterial;
  private groundGlowPos = new THREE.Vector3();
  private groundGlowIntensity = 0;

  // --- 6. Tarmac Scorch Marks (Quemaduras y Marcas de Hollín) ---
  private scorchList: ScorchMark[] = [];
  private scorchMesh!: THREE.InstancedMesh;
  private maxScorches = 32;
  private scorchTexture!: THREE.CanvasTexture;

  // --- 7. Dynamic 4-Wheel Persistent F1 Tire Skid Marks Mesh (Hiperrealista con F1SkidShader) ---
  private skidMesh!: THREE.Mesh;
  private skidPositions!: Float32Array;
  private skidUvs!: Float32Array;
  private skidData!: Float32Array;
  private maxSkidPoints = 6000; // Capacidad para múltiples vueltas (36.000 vértices, ~1.3 MB VRAM)
  private skidIndex = 0;
  private clockTime = 0;
  private lastWheelPositions: THREE.Vector3[] = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ]; // [FL, FR, RL, RR]
  private lastWheelActive: boolean[] = [false, false, false, false];
  private lastLeftPoints: THREE.Vector3[] = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];
  private lastRightPoints: THREE.Vector3[] = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];
  private lastSegmentValid: boolean[] = [false, false, false, false];
  private wheelSkidDistance: number[] = [0, 0, 0, 0];
  private lastLeftWheelPos: THREE.Vector3 | null = null;
  private lastRightWheelPos: THREE.Vector3 | null = null;

  // --- 8. Aerodynamic Wingtip Vortex Streamer Ribbons ---
  private vortexRibbonMesh!: THREE.Mesh;
  private vortexPositions!: Float32Array;
  private vortexColors!: Float32Array;
  private maxVortexPoints = 48; // 24 segments per wingtip
  private leftVortexHistory: THREE.Vector3[] = [];
  private rightVortexHistory: THREE.Vector3[] = [];

  // Procedural Textures
  private smokeTexture!: THREE.DataTexture;
  private groundGlowTexture!: THREE.CanvasTexture;

  // Scratch objects for zero runtime GC allocations
  private prevActiveScorches = 0;

  // Pools to eliminate GC allocation completely
  private scorchPool: ScorchMark[] = [];

  /**
   * High-Performance O(1) swap-and-pop to eliminate O(N) array shift memory reindexing
   */
  private popOldest<T>(list: T[]): T {
    if (list.length <= 1) return list.pop()!;
    const oldest = list[0];
    list[0] = list.pop()!;
    return oldest;
  }

  private _scratchVec1 = new THREE.Vector3();
  private _scratchVec2 = new THREE.Vector3();
  private _scratchVec3 = new THREE.Vector3();
  private _scratchVec4 = new THREE.Vector3();

  private _debrisMatrix = new THREE.Matrix4();
  private _debrisQuat = new THREE.Quaternion();
  private _debrisEuler = new THREE.Euler();
  private _debrisScale = new THREE.Vector3();

  private _scorchMatrix = new THREE.Matrix4();
  private _scorchQuat = new THREE.Quaternion();
  private _scorchEuler = new THREE.Euler(-Math.PI / 2, 0, 0);
  private _scorchScale = new THREE.Vector3();
  private _scorchPos = new THREE.Vector3();

  private _skidP1 = new THREE.Vector3();
  private _skidP2 = new THREE.Vector3();
  private _skidP3 = new THREE.Vector3();
  private _skidP4 = new THREE.Vector3();

  constructor() {
    this.group = new THREE.Group();

    // 1. Pre-allocate spark object pool
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparkPool.push({
        position: new THREE.Vector3(0, -99999, 0),
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 0,
      });
    }

    // 2. Pre-allocate volumetric smoke puff object pool
    for (let i = 0; i < this.maxSmoke; i++) {
      this.smokePool.push({
        position: new THREE.Vector3(0, -99999, 0),
        velocity: new THREE.Vector3(),
        size: 0.5,
        maxSize: 3.2,
        rotation: 0,
        rotationSpeed: 0,
        opacity: 0.8,
        maxOpacity: 0.8,
        life: 0,
        maxLife: 1.0,
        colorR: 0.95,
        colorG: 0.95,
        colorB: 0.97,
        growthExponent: 0.45,
        buoyancy: 0.35,
        drag: 1.3,
      });
    }

    // 3. Pre-allocate debris object pools (twill/livery serrated shards + honeycomb core chunks)
    for (let i = 0; i < this.maxDebris; i++) {
      this.debrisPool.push({
        position: new THREE.Vector3(0, -99999, 0),
        velocity: new THREE.Vector3(),
        rotation: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        life: 0,
        maxLife: 1.0,
        colorHex: 0x262c34,
        scaleMult: 1.0,
      });
    }
    for (let i = 0; i < this.maxHoneycomb; i++) {
      this.honeycombPool.push({
        position: new THREE.Vector3(0, -99999, 0),
        velocity: new THREE.Vector3(),
        rotation: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        life: 0,
        maxLife: 1.0,
        colorHex: 0xffffff,
        scaleMult: 1.0,
      });
    }

    // 4. Pre-allocate scorch marks pool
    for (let i = 0; i < this.maxScorches; i++) {
      this.scorchPool.push({
        x: 0,
        z: 0,
        radius: 0.2,
        life: 0,
        maxLife: 2.0,
        rotation: 0,
        opacity: 0.8,
      });
    }

    this.createTextures();
    this.initSparksShader();
    this.initVolumetricSmoke();
    this.initDebris();
    this.initGroundContactGlow();
    this.initScorchMarks();
    this.initSkidmarks();
    this.initWingtipVortices();
  }

  /**
   * Set directional sun vector for dynamic volumetric smoke lighting and forward scattering
   */
  public setSunDirection(dir: THREE.Vector3): void {
    this.sunDirection.copy(dir).normalize();
    if (this.smokeMaterial && this.smokeMaterial.uniforms.uSunDir) {
      this.smokeMaterial.uniforms.uSunDir.value.copy(this.sunDirection);
    }
  }

  /**
   * Updates the tint used for livery-painted outer-skin carbon fracture shards.
   */
  public setLiveryColor(hex: string): void {
    try {
      this._shardColorScratch.set(hex);
      this.playerLiveryHex = this._shardColorScratch.getHex();
    } catch {
      // Preserve previous valid color
    }
  }

  /**
   * Generates procedural radial alpha masks and scorch textures
   */
  private createTextures(): void {
    this.smokeTexture = smokeField();

    // 2. Specular Ground Reflection Glow Texture (Gaussian Radial)
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 128;
    glowCanvas.height = 128;
    const gCtx = glowCanvas.getContext('2d')!;
    const gGrad = gCtx.createRadialGradient(64, 64, 2, 64, 64, 62);
    gGrad.addColorStop(0.0, 'rgba(255, 240, 180, 1.0)');
    gGrad.addColorStop(0.25, 'rgba(255, 180, 60, 0.75)');
    gGrad.addColorStop(0.55, 'rgba(255, 100, 20, 0.35)');
    gGrad.addColorStop(0.85, 'rgba(180, 40, 0, 0.10)');
    gGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    gCtx.fillStyle = gGrad;
    gCtx.fillRect(0, 0, 128, 128);
    this.groundGlowTexture = new THREE.CanvasTexture(glowCanvas);

    // 3. Tarmac Scorch / Carbon Burn Texture
    const scorchCanvas = document.createElement('canvas');
    scorchCanvas.width = 128;
    scorchCanvas.height = 128;
    const scCtx = scorchCanvas.getContext('2d')!;
    const scGrad = scCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
    scGrad.addColorStop(0.0, 'rgba(10, 10, 12, 0.95)');
    scGrad.addColorStop(0.4, 'rgba(18, 18, 22, 0.75)');
    scGrad.addColorStop(0.7, 'rgba(25, 25, 30, 0.35)');
    scGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    scCtx.fillStyle = scGrad;
    scCtx.fillRect(0, 0, 128, 128);

    // Irregular splatter spots around scorch burn
    scCtx.fillStyle = 'rgba(8, 8, 10, 0.6)';
    for (let i = 0; i < 16; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 20 + Math.random() * 38;
      const rx = 64 + Math.cos(angle) * dist;
      const ry = 64 + Math.sin(angle) * dist;
      const rad = 3 + Math.random() * 8;
      scCtx.beginPath();
      scCtx.arc(rx, ry, rad, 0, Math.PI * 2);
      scCtx.fill();
    }
    this.scorchTexture = new THREE.CanvasTexture(scorchCanvas);
  }

  /**
   * Module 1: Camera-Facing Velocity Ribbons with Analytical Gaussian HDR Core & Blackbody Radiance
   */
  private initSparksShader(): void {
    const baseGeo = new THREE.PlaneGeometry(1.0, 1.0);
    this.sparkInstGeo = new THREE.InstancedBufferGeometry();
    this.sparkInstGeo.index = baseGeo.index;
    this.sparkInstGeo.attributes.position = baseGeo.attributes.position;
    this.sparkInstGeo.attributes.uv = baseGeo.attributes.uv;

    this.sparkInstPos = new Float32Array(this.maxSparks * 3);
    this.sparkInstVel = new Float32Array(this.maxSparks * 3);
    this.sparkInstLife = new Float32Array(this.maxSparks * 2);

    // Initialize all instances off-screen
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparkInstPos[i * 3 + 1] = -99999;
      this.sparkInstLife[i * 2 + 1] = 0;
    }

    const posAttr = new THREE.InstancedBufferAttribute(this.sparkInstPos, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    this.sparkInstGeo.setAttribute('aInstancePos', posAttr);

    const velAttr = new THREE.InstancedBufferAttribute(this.sparkInstVel, 3);
    velAttr.setUsage(THREE.DynamicDrawUsage);
    this.sparkInstGeo.setAttribute('aInstanceVel', velAttr);

    const lifeAttr = new THREE.InstancedBufferAttribute(this.sparkInstLife, 2);
    lifeAttr.setUsage(THREE.DynamicDrawUsage);
    this.sparkInstGeo.setAttribute('aInstanceLife', lifeAttr);

    const sparkMaterial = new THREE.ShaderMaterial({
      vertexShader: sparkVertex,
      fragmentShader: sparkFragment,
      forceSinglePass: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      side: THREE.DoubleSide,
    });

    this.sparkInstGeo.instanceCount = 0;
    this.sparkMesh = new THREE.Mesh(this.sparkInstGeo, sparkMaterial);
    this.sparkMesh.frustumCulled = false;
    this.group.add(this.sparkMesh);

    // Dynamic Collision Impact Flash Light
    this.impactLight = new THREE.PointLight(0xffdd66, 0, 18, 2.0);
    this.group.add(this.impactLight);
  }

  /**
   * Module 4: Dynamic Specular Ground Contact Glow (Reflejo en Asfalto)
   */
  public impactAssets() {
    return [this.sparkMesh, this.smokeMesh, this.scorchMesh, this.groundGlowMesh, this.debrisMesh, this.flakeMesh, this.filamentMesh, this.honeycombMesh];
  }

  private initGroundContactGlow(): void {
    const glowGeo = new THREE.PlaneGeometry(1.45, 1.45);
    glowGeo.rotateX(-Math.PI / 2);

    this.groundGlowMaterial = new THREE.MeshBasicMaterial({
      map: this.groundGlowTexture,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1.0,
      polygonOffsetUnits: -4.0,
    });

    this.groundGlowMesh = new THREE.Mesh(glowGeo, this.groundGlowMaterial);
    this.groundGlowMesh.position.set(0, 0.015, 0);
    this.groundGlowMesh.visible = false;
    this.group.add(this.groundGlowMesh);
  }

  /**
   * Module 4: Tarmac Scorch Marks (Marcas de Quemaduras y Hollín en el Asfalto)
   */
  private initScorchMarks(): void {
    const scorchGeo = new THREE.PlaneGeometry(1.0, 1.0);
    const scorchMat = new THREE.MeshBasicMaterial({
      map: this.scorchTexture,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1.5,
      polygonOffsetUnits: -6.0,
    });

    this.scorchMesh = new THREE.InstancedMesh(scorchGeo, scorchMat, this.maxScorches);
    this.scorchMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scorchMesh.frustumCulled = false;

    // Initialize all scorch instances off-screen
    const offMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    offMatrix.setPosition(0, -999, 0);
    for (let i = 0; i < this.maxScorches; i++) {
      this.scorchMesh.setMatrixAt(i, offMatrix);
    }
    this.scorchMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.scorchMesh);
  }

  private initVolumetricSmoke(): void {
    const baseGeo = new THREE.PlaneGeometry(1.0, 1.0);
    this.smokeInstGeo = new THREE.InstancedBufferGeometry();
    this.smokeInstGeo.index = baseGeo.index;
    this.smokeInstGeo.attributes.position = baseGeo.attributes.position;
    this.smokeInstGeo.attributes.uv = baseGeo.attributes.uv;

    this.smokeInstPos = new Float32Array(this.maxSmoke * 3);
    this.smokeInstParams = new Float32Array(this.maxSmoke * 4); // [size, rotation, opacity, progress]
    this.smokeInstColor = new Float32Array(this.maxSmoke * 4);  // [r, g, b, groundHeight]
    this.smokeInstVel = new Float32Array(this.maxSmoke * 3);

    // Initialize all instances off-screen
    for (let i = 0; i < this.maxSmoke; i++) {
      this.smokeInstPos[i * 3 + 1] = -99999;
      this.smokeInstParams[i * 4 + 2] = 0.0;
    }

    const posAttr = new THREE.InstancedBufferAttribute(this.smokeInstPos, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeInstGeo.setAttribute('aInstancePos', posAttr);

    const paramsAttr = new THREE.InstancedBufferAttribute(this.smokeInstParams, 4);
    paramsAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeInstGeo.setAttribute('aInstanceParams', paramsAttr);

    const colorAttr = new THREE.InstancedBufferAttribute(this.smokeInstColor, 4);
    colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeInstGeo.setAttribute('aInstanceColor', colorAttr);

    const velAttr = new THREE.InstancedBufferAttribute(this.smokeInstVel, 3);
    velAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeInstGeo.setAttribute('aInstanceVel', velAttr);

    this.smokeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTexture: { value: this.smokeTexture },
        uSunDir: { value: this.sunDirection },
        uTime: { value: 0.0 },
      },
      vertexShader: smokeVertex,
      fragmentShader: smokeFragment,
      forceSinglePass: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });

    this.smokeInstGeo.instanceCount = 0;
    this.smokeMesh = new THREE.Mesh(this.smokeInstGeo, this.smokeMaterial);
    this.smokeMesh.frustumCulled = false;
    this.group.add(this.smokeMesh);
  }

  private initDebris(): void {
    this.carbonTwillTexture = createCarbonTwillTexture();

    // Class A: Razor-thin carbon-epoxy wing splinters (matte-satin structural composite)
    const splinterGeo = createCarbonNeedleSplinterGeometry();
    const splinterMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.carbonTwillTexture,
      roughness: 0.44,
      metalness: 0.16,
      side: THREE.DoubleSide,
    });
    this.debrisMesh = new THREE.InstancedMesh(splinterGeo, splinterMat, this.maxClassCapacity);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.frustumCulled = false;

    // Class B: Cambered delaminated aero-skin / painted livery flakes (clearcoat outer skin)
    const flakeGeo = createCarbonDelaminatedFlakeGeometry();
    const flakeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.carbonTwillTexture,
      roughness: 0.28,
      metalness: 0.22,
      side: THREE.DoubleSide,
    });
    this.flakeMesh = new THREE.InstancedMesh(flakeGeo, flakeMat, this.maxClassCapacity);
    this.flakeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.flakeMesh.frustumCulled = false;

    // Class C: Frayed composite micro-filaments & graphite resin strands
    const filamentGeo = createCarbonMicroFilamentGeometry();
    const filamentMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.carbonTwillTexture,
      roughness: 0.56,
      metalness: 0.10,
      side: THREE.DoubleSide,
    });
    this.filamentMesh = new THREE.InstancedMesh(filamentGeo, filamentMat, this.maxClassCapacity);
    this.filamentMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.filamentMesh.frustumCulled = false;

    const offMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    offMatrix.setPosition(0, -999, 0);
    const defaultTwill = new THREE.Color(0x282f38);
    for (let i = 0; i < this.maxClassCapacity; i++) {
      this.debrisMesh.setMatrixAt(i, offMatrix);
      this.debrisMesh.setColorAt(i, defaultTwill);
      this.flakeMesh.setMatrixAt(i, offMatrix);
      this.flakeMesh.setColorAt(i, defaultTwill);
      this.filamentMesh.setMatrixAt(i, offMatrix);
      this.filamentMesh.setColorAt(i, defaultTwill);
    }
    this.debrisMesh.count = 0;
    this.flakeMesh.count = 0;
    this.filamentMesh.count = 0;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.flakeMesh.instanceMatrix.needsUpdate = true;
    this.filamentMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
    if (this.flakeMesh.instanceColor) this.flakeMesh.instanceColor.needsUpdate = true;
    if (this.filamentMesh.instanceColor) this.filamentMesh.instanceColor.needsUpdate = true;
    this.group.add(this.debrisMesh);
    this.group.add(this.flakeMesh);
    this.group.add(this.filamentMesh);

    // Layer 2b: Nomex aramid honeycomb sandwich core chunks exposed on heavy structural impacts
    this.honeycombTexture = createNomexHoneycombTexture();
    const coreGeo = createHoneycombChunkGeometry();
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.honeycombTexture,
      roughness: 0.78,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });

    this.honeycombMesh = new THREE.InstancedMesh(coreGeo, coreMat, this.maxHoneycomb);
    this.honeycombMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.honeycombMesh.frustumCulled = false;
    for (let i = 0; i < this.maxHoneycomb; i++) {
      this.honeycombMesh.setMatrixAt(i, offMatrix);
    }
    this.honeycombMesh.count = 0;
    this.honeycombMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.honeycombMesh);
  }

  private initSkidmarks(): void {
    const geo = new THREE.BufferGeometry();
    const totalVertices = this.maxSkidPoints * 6;
    this.skidPositions = new Float32Array(totalVertices * 3);
    this.skidUvs = new Float32Array(totalVertices * 2);
    this.skidData = new Float32Array(totalVertices * 4);

    geo.setAttribute('position', new THREE.BufferAttribute(this.skidPositions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(this.skidUvs, 2));
    geo.setAttribute('skidData', new THREE.BufferAttribute(this.skidData, 4));

    const mat = createF1SkidMaterial();

    this.skidMesh = new THREE.Mesh(geo, mat);
    this.skidMesh.frustumCulled = false;
    this.group.add(this.skidMesh);
  }

  /**
   * Spawn a persistent tarmac scorch mark decal that smoothly fades out
   */
  public addScorchMark(x: number, z: number, radius: number = 0.22): void {
    let sc: ScorchMark;
    if (this.scorchPool.length > 0) {
      sc = this.scorchPool.pop()!;
    } else if (this.scorchList.length >= this.maxScorches) {
      sc = this.popOldest(this.scorchList)!;
    } else {
      sc = { x: 0, z: 0, radius: 0.2, life: 0, maxLife: 2.0, rotation: 0, opacity: 0.8 };
    }

    sc.x = x;
    sc.z = z;
    sc.radius = Math.max(0.12, Math.min(0.45, radius));
    sc.life = 0;
    sc.maxLife = 2.2 + Math.random() * 1.0;
    sc.rotation = Math.random() * Math.PI * 2;
    sc.opacity = 0.85;
    this.scorchList.push(sc);
  }

  /**
   * Module 2: Continuous High-Frequency Wall Scraping Spark Cascade (Fricción Continua)
   * Emits dense stream of micro-sparks spraying tangentially along barriers during scraping
   */
  public emitContinuousScrapeSparks(
    contactPos: THREE.Vector3,
    wallNormal: THREE.Vector3,
    carVelocity: THREE.Vector3,
    dt: number,
    intensity: number = 0.5
  ): void {
    const carSpeed = carVelocity.length();
    if (carSpeed < 1.0) return;

    // Tangential direction along the wall (or trailing behind floor contact)
    const dot = carVelocity.dot(wallNormal);
    const tangX = carVelocity.x - wallNormal.x * dot;
    const tangZ = carVelocity.z - wallNormal.z * dot;
    const tangLen = Math.sqrt(tangX * tangX + tangZ * tangZ) || 1.0;
    const isFloorContact = Math.abs(wallNormal.y) > 0.85;
    const dirX = tangX / tangLen;
    const dirZ = tangZ / tangLen;

    // Spawn continuous micro-sparks based on friction intensity and dt (framerate invariant)
    this.sparkSpawnAccumulator += intensity * 180.0 * Math.max(0.001, Math.min(0.05, dt));
    const count = Math.min(12, Math.floor(this.sparkSpawnAccumulator));
    this.sparkSpawnAccumulator -= count;

    for (let i = 0; i < count; i++) {
      let spark: Spark;
      if (this.sparkPool.length > 0) {
        spark = this.sparkPool.pop()!;
      } else if (this.sparks.length < this.maxSparks) {
        spark = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), life: 0, maxLife: 0 };
      } else {
        spark = this.popOldest(this.sparks)!;
      }

      const spread = 0.25;
      spark.position.set(
        contactPos.x + (Math.random() - 0.5) * 0.14,
        isFloorContact ? this.floorAt(contactPos) + 0.024 : contactPos.y + Math.random() * 0.12,
        contactPos.z + (Math.random() - 0.5) * 0.14
      );
      if (isFloorContact) {
        // Floor contact: lag behind car velocity and spray backward so sparks never fly ahead of the nose
        const worldDrift = carSpeed * (0.14 + Math.random() * 0.26) - (3.0 + Math.random() * 4.5);
        spark.velocity.set(
          dirX * worldDrift + (Math.random() - 0.5) * spread * 8.0,
          Math.random() * 2.6 + 0.45,
          dirZ * worldDrift + (Math.random() - 0.5) * spread * 8.0
        );
      } else {
        const speed = carSpeed * (0.45 + Math.random() * 0.55) + 3.0;
        spark.velocity.set(
          dirX * speed + wallNormal.x * (Math.random() * 2.5 + 0.8) + (Math.random() - 0.5) * spread * 6.0,
          Math.random() * 3.2 + 0.4,
          dirZ * speed + wallNormal.z * (Math.random() * 2.5 + 0.8) + (Math.random() - 0.5) * spread * 6.0
        );
      }
      spark.life = 0;
      spark.maxLife = 0.22 + Math.random() * 0.36;
      this.sparks.push(spark);
    }

    // Trigger specular ground contact glow
    this.groundGlowPos.copy(contactPos);
    this.groundGlowIntensity = Math.min(1.0, this.groundGlowIntensity + intensity * 0.6);

    // Random scorch burn on ground under scraping contact
    if (Math.random() < 0.20) {
      this.addScorchMark(contactPos.x + (Math.random() - 0.5) * 0.3, contactPos.z + (Math.random() - 0.5) * 0.3, 0.18 + intensity * 0.15);
    }
  }

  /**
   * Module 2.5: Formula 1 Titanium Skid Block Sparks (Chispas F1 de Fondo Plano)
   * Real-time ejection of incandescent titanium micro-particles into the diffuser wake
   * when aerodynamic downforce compresses the floor against the asphalt at high speed.
   */
  public emitUnderbodyTitaniumSparks(
    floorPos: THREE.Vector3,
    rearDir: THREE.Vector3,
    carVelocity: THREE.Vector3,
    dt: number,
    intensity: number = 0.5
  ): void {
    const carSpeed = carVelocity.length();
    if (carSpeed < 12.0) return;

    const span = Math.min(0.06, Math.max(0, dt));
    this.plankAccumulator += intensity * (460 + 5.3 * carSpeed) * span;
    const count = Math.floor(this.plankAccumulator);
    this.plankAccumulator -= count;

    for (let i = 0; i < count; i++) {
      let spark: Spark;
      if (this.sparkPool.length > 0) {
        spark = this.sparkPool.pop()!;
      } else if (this.sparks.length < this.maxSparks) {
        spark = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), life: 0, maxLife: 0 };
      } else {
        spark = this.popOldest(this.sparks)!;
      }

      // Interpolate across the distance travelled during this video frame.
      // Fresh particles still follow the car, then quickly lose momentum.
      const age = (i + Math.random()) * span / count;
      const lateral = (Math.random() < 0.5 ? -1 : 1) * (0.13 + Math.random() * 0.085);
      const scatter = (Math.random() - 0.5) * (3 + carSpeed * 0.159);
      const carry = 0.24 + 0.58 * Math.random();
      const lift = 0.48 + Math.random() ** 2 * 5.42;
      spark.velocity.set(
        carVelocity.x * carry + rearDir.z * scatter, lift,
        carVelocity.z * carry - rearDir.x * scatter
      );
      spark.position.set(
        floorPos.x + lateral * rearDir.z + (spark.velocity.x - carVelocity.x) * age, 0,
        floorPos.z - lateral * rearDir.x + (spark.velocity.z - carVelocity.z) * age
      );
      spark.position.y = this.floorAt(spark.position) + 0.015 + age * lift;
      spark.life = age;
      spark.maxLife = 0.12 + Math.random() ** 1.42 * 0.43;
      this.sparks.push(spark);
    }

    // Warm specular road reflection under the floor/diffuser
    this.groundGlowPos.copy(floorPos);
    this.groundGlowIntensity = Math.min(1.0, this.groundGlowIntensity + intensity * 0.45);
  }

  /**
   * Module 2.6: Ground-Scraping Sparks for Hanging / Dragging Damaged Car Parts
   * Dedicated accumulator and rearward fan spray from asphalt contact points (wings, hubs, crumpled floor),
   * active down to low speeds (~6 km/h) so hanging carbon/metal fragments always shower visible asphalt sparks.
   */
  public emitGroundDragSparks(
    contactPos: THREE.Vector3,
    rearDir: THREE.Vector3,
    carVelocity: THREE.Vector3,
    dt: number,
    intensity: number = 0.7
  ): void {
    const carSpeed = carVelocity.length();
    if (carSpeed < 1.6 || intensity <= 0.02) return;

    const clampedDt = Math.max(0.001, Math.min(0.05, dt));
    this.dragSparkAccumulator += Math.max(0.25, intensity) * 240.0 * clampedDt;
    const count = Math.min(16, Math.floor(this.dragSparkAccumulator));
    this.dragSparkAccumulator -= count;

    for (let i = 0; i < count; i++) {
      let spark: Spark;
      if (this.sparkPool.length > 0) {
        spark = this.sparkPool.pop()!;
      } else if (this.sparks.length < this.maxSparks) {
        spark = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), life: 0, maxLife: 0 };
      } else {
        spark = this.popOldest(this.sparks)!;
      }

      const fanAngle = (Math.random() - 0.5) * 0.56;
      const cosA = Math.cos(fanAngle);
      const sinA = Math.sin(fanAngle);
      const sprayDirX = rearDir.x * cosA - rearDir.z * sinA;
      const sprayDirZ = rearDir.x * sinA + rearDir.z * cosA;

      // Trailing velocity in world space: always lags cleanly behind the car and ejects rearward at low speed
      const rearPush = 3.2 + Math.random() * 5.2;
      const carryRatio = 0.14 + Math.random() * 0.24;

      spark.position.set(
        contactPos.x + (Math.random() - 0.5) * 0.12,
        this.floorAt(contactPos) + 0.016 + Math.random() * 0.018,
        contactPos.z + (Math.random() - 0.5) * 0.12
      );
      spark.velocity.set(
        carVelocity.x * carryRatio + sprayDirX * rearPush + (Math.random() - 0.5) * 1.6,
        0.55 + Math.random() * 2.45,
        carVelocity.z * carryRatio + sprayDirZ * rearPush + (Math.random() - 0.5) * 1.6
      );
      spark.life = 0;
      spark.maxLife = 0.24 + Math.random() * 0.36;
      this.sparks.push(spark);
    }

    this.groundGlowPos.copy(contactPos);
    this.groundGlowIntensity = Math.min(1.0, this.groundGlowIntensity + intensity * 0.65);

    if (Math.random() < 0.22 * intensity) {
      this.addScorchMark(
        contactPos.x + (Math.random() - 0.5) * 0.22,
        contactPos.z + (Math.random() - 0.5) * 0.22,
        0.16 + intensity * 0.14
      );
    }
  }

  /**
   * Discrete High-Impact Burst on initial barrier collision
   */
  public emitSparks(pos: THREE.Vector3, normal: THREE.Vector3, count: number = 24): void {
    // 1. Dynamic Flash of Incandescent Light on Collision
    if (this.impactLight) {
      this.impactLight.position.copy(pos).addScaledVector(normal, 0.45);
      this.impactLight.intensity = Math.min(12.0, 4.0 + count * 0.20);
    }

    const actualCount = Math.min(count, 32);

    // 2. High-speed incandescent needle sparks
    for (let i = 0; i < actualCount; i++) {
      let spark: Spark;
      if (this.sparkPool.length > 0) {
        spark = this.sparkPool.pop()!;
      } else if (this.sparks.length < this.maxSparks) {
        spark = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), life: 0, maxLife: 0 };
      } else {
        spark = this.popOldest(this.sparks)!;
      }

      // Glancing fragments form a fan along the surface, with a handful
      // of heavier chips reaching above the cockpit.
      const angle = Math.atan2(normal.z, normal.x) +
        (Math.random() - 0.5) * (normal.y > 0.7 ? 2 * Math.PI : 2.6);
      const speed = 3.2 + Math.random() ** 1.3 * 15;
      spark.position.set(
        pos.x + (Math.random() - 0.5) * 0.18,
        pos.y + Math.random() * 0.12,
        pos.z + (Math.random() - 0.5) * 0.18
      );
      spark.velocity.set(Math.cos(angle) * speed, 0.6 + Math.random() ** 2 * 6.9, Math.sin(angle) * speed);
      spark.life = 0;
      spark.maxLife = 0.18 + Math.random() * 0.45;
      this.sparks.push(spark);
    }

    // 3. Trigger Ground Contact Glow & Scorch Mark (carbon fracture shards are emitted explicitly via emitCarbonFracture)
    this.groundGlowPos.copy(pos);
    this.groundGlowIntensity = Math.min(1.0, this.groundGlowIntensity + 0.85);
    this.addScorchMark(pos.x, pos.z, 0.28);

    // 5. Impact dust cloud
    this.emitImpactDust(pos, normal);
  }

  /**
   * Layer 1: Fine dark charcoal epoxy/carbon resin dust puff emitted at the fracture seam.
   */
  public emitResinDustPuff(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    count: number = 5,
    scale: number = 0.85,
    opacity: number = 0.62
  ): void {
    const actualCount = Math.min(12, Math.max(0, count));
    for (let i = 0; i < actualCount; i++) {
      let puff: SmokePuff;
      if (this.smokePool.length > 0) {
        puff = this.smokePool.pop()!;
      } else if (this.smokePuffs.length < this.maxSmoke) {
        puff = {
          position: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          size: 0.25,
          maxSize: 1.5,
          rotation: 0,
          rotationSpeed: 0,
          opacity: 0.6,
          maxOpacity: 0.6,
          life: 0,
          maxLife: 0.6,
          colorR: 0.16,
          colorG: 0.17,
          colorB: 0.20,
          growthExponent: 0.36,
          buoyancy: 0.12,
          drag: 2.8,
        };
      } else {
        puff = this.popOldest(this.smokePuffs)!;
      }

      puff.position.set(
        pos.x + (Math.random() - 0.5) * 0.28,
        Math.max(this.floorAt(pos) + 0.08, pos.y + (Math.random() - 0.5) * 0.18),
        pos.z + (Math.random() - 0.5) * 0.28
      );
      puff.velocity.set(
        normal.x * (1.8 + Math.random() * 2.4) + (Math.random() - 0.5) * 2.2,
        0.5 + Math.random() * 1.8,
        normal.z * (1.8 + Math.random() * 2.4) + (Math.random() - 0.5) * 2.2
      );
      puff.size = 0.22 * scale;
      puff.maxSize = (1.35 + Math.random() * 0.95) * scale;
      puff.rotation = Math.random() * Math.PI * 2;
      puff.rotationSpeed = (Math.random() - 0.5) * 2.8;
      puff.opacity = opacity;
      puff.maxOpacity = opacity;
      puff.life = 0;
      puff.maxLife = 0.48 + Math.random() * 0.38;
      // Dark composite graphite/epoxy dust tint
      const tone = 0.13 + Math.random() * 0.12;
      puff.colorR = tone;
      puff.colorG = tone * 1.03;
      puff.colorB = tone * 1.12;
      puff.growthExponent = 0.34;
      puff.buoyancy = 0.14;
      puff.drag = 2.6;
      this.smokePuffs.push(puff);
    }
  }

  /**
   * Full 3-layer carbon fiber fracture burst (resin dust + serrated twill/livery shards + Nomex honeycomb core).
   */
  public emitCarbonFracture(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    impactKmh: number,
    material: BarrierMaterialType = 'concrete_armco',
    carVel?: THREE.Vector3
  ): void {
    const layers = computeCarbonFractureLayers(impactKmh, material);
    if (layers.dustCount > 0) {
      this.emitResinDustPuff(pos, normal, layers.dustCount, layers.dustScale, layers.dustOpacity);
    }
    if (layers.shardCount > 0) {
      this.spawnSerratedShards(
        pos,
        normal,
        carVel,
        layers.shardCount,
        layers.liveryRatio,
        layers.shardSpeedMin,
        layers.shardSpeedMax,
        layers.spinSpeedMax
      );
    }
    if (layers.honeycombCount > 0) {
      this.spawnHoneycombChunks(
        pos,
        normal,
        carVel,
        layers.honeycombCount,
        layers.shardSpeedMin * 0.85,
        layers.shardSpeedMax * 0.9,
        layers.spinSpeedMax * 0.8
      );
    }
  }

  /**
   * Emit directional low-skimming carbon micro-splinters (for dragging wing tips & debris bounces).
   */
  public emitCarbonDebrisBurst(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    carVel?: THREE.Vector3,
    count: number = 6
  ): void {
    const capped = Math.min(8, Math.max(1, count));
    if (capped >= 4) {
      this.emitResinDustPuff(pos, normal, 2, 0.45, 0.42);
    }
    this.spawnSerratedShards(pos, normal, carVel, capped, 0.22, 2.2, 6.4, 24.0);
  }

  private spawnSerratedShards(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    carVel: THREE.Vector3 | undefined,
    count: number,
    liveryRatio: number,
    speedMin: number,
    speedMax: number,
    spinMax: number
  ): void {
    const debrisCount = Math.min(count, this.maxDebris);
    for (let d = 0; d < debrisCount; d++) {
      let shard: DebrisChunk;
      if (this.debrisPool.length > 0) {
        shard = this.debrisPool.pop()!;
      } else if (this.debrisList.length >= this.maxDebris) {
        shard = this.popOldest(this.debrisList)!;
      } else {
        shard = {
          position: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          rotation: new THREE.Vector3(),
          angVel: new THREE.Vector3(),
          life: 0,
          maxLife: 1.0,
          colorHex: 0x262c34,
          scaleMult: 1.0,
          geomClass: 'splinter',
        };
      }

      const gClass = classifyCarbonGeometryClass(Math.random());
      shard.geomClass = gClass;

      // Painted livery flakes occur primarily on cambered outer skin; splinters & filaments stay raw dark carbon weave
      const kind = gClass === 'flake'
        ? classifyCarbonShard(Math.random(), liveryRatio * 1.35, 0)
        : classifyCarbonShard(Math.random(), liveryRatio * 0.35, 0);

      shard.colorHex = kind === 'livery'
        ? this.playerLiveryHex
        : (0x5a6370 + Math.floor(Math.random() * 0x181a1e));

      // Realistic thin fragment scale variation (no oversized chunky blocks)
      shard.scaleMult = gClass === 'filament'
        ? 0.72 + Math.random() * 0.52
        : 0.68 + Math.random() * 0.58;

      const shardSpeed = speedMin + Math.random() * (speedMax - speedMin);
      const inheritFactor = 0.52 + Math.random() * 0.28;
      const fwdX = carVel ? carVel.x * inheritFactor : 0;
      const fwdZ = carVel ? carVel.z * inheritFactor : 0;

      // Shear along impact normal + lateral fan-out, keeping vertical launch low & authentic (no sky fireworks)
      const normImpulse = (0.45 + Math.random() * 0.85) * shardSpeed;
      const lateralAngle = Math.random() * Math.PI * 2;
      const lateralScatter = (0.25 + Math.random() * 0.55) * shardSpeed;
      const upHop = 0.55 + Math.random() * 2.35 + (gClass === 'flake' ? Math.random() * 0.85 : 0);

      shard.position.set(
        pos.x + (Math.random() - 0.5) * 0.28,
        Math.max(this.floorAt(pos) + 0.06, pos.y + (Math.random() - 0.3) * 0.16),
        pos.z + (Math.random() - 0.5) * 0.28
      );
      shard.velocity.set(
        fwdX + normal.x * normImpulse + Math.cos(lateralAngle) * lateralScatter,
        upHop,
        fwdZ + normal.z * normImpulse + Math.sin(lateralAngle) * lateralScatter
      );
      shard.rotation.set(Math.random() * Math.PI * 2, Math.random() * Math.PI * 2, Math.random() * Math.PI * 2);
      shard.angVel.set(
        (Math.random() - 0.5) * spinMax,
        (Math.random() - 0.5) * spinMax * 1.15,
        (Math.random() - 0.5) * spinMax
      );
      shard.life = 0;
      shard.maxLife = 2.4 + Math.random() * 1.8;
      this.debrisList.push(shard);
    }
  }

  private spawnHoneycombChunks(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    carVel: THREE.Vector3 | undefined,
    count: number,
    speedMin: number,
    speedMax: number,
    spinMax: number
  ): void {
    const coreCount = Math.min(count, this.maxHoneycomb);
    for (let d = 0; d < coreCount; d++) {
      let chunk: DebrisChunk;
      if (this.honeycombPool.length > 0) {
        chunk = this.honeycombPool.pop()!;
      } else if (this.honeycombList.length >= this.maxHoneycomb) {
        chunk = this.popOldest(this.honeycombList)!;
      } else {
        chunk = {
          position: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          rotation: new THREE.Vector3(),
          angVel: new THREE.Vector3(),
          life: 0,
          maxLife: 1.0,
          colorHex: 0xffffff,
          scaleMult: 1.0,
        };
      }

      const speed = speedMin + Math.random() * (speedMax - speedMin);
      const inheritFactor = 0.45 + Math.random() * 0.25;
      const fwdX = carVel ? carVel.x * inheritFactor : 0;
      const fwdZ = carVel ? carVel.z * inheritFactor : 0;
      const lateralAngle = Math.random() * Math.PI * 2;
      const lateralScatter = (0.25 + Math.random() * 0.45) * speed;

      chunk.position.set(
        pos.x + (Math.random() - 0.5) * 0.24,
        Math.max(this.floorAt(pos) + 0.08, pos.y + (Math.random() - 0.3) * 0.14),
        pos.z + (Math.random() - 0.5) * 0.24
      );
      chunk.velocity.set(
        fwdX + normal.x * speed * 0.65 + Math.cos(lateralAngle) * lateralScatter,
        0.75 + Math.random() * 2.1,
        fwdZ + normal.z * speed * 0.65 + Math.sin(lateralAngle) * lateralScatter
      );
      chunk.rotation.set(Math.random() * Math.PI * 2, Math.random() * Math.PI * 2, Math.random() * Math.PI * 2);
      chunk.angVel.set((Math.random() - 0.5) * spinMax, (Math.random() - 0.5) * spinMax, (Math.random() - 0.5) * spinMax);
      chunk.scaleMult = 0.72 + Math.random() * 0.48;
      chunk.life = 0;
      chunk.maxLife = 2.6 + Math.random() * 1.4;
      this.honeycombList.push(chunk);
    }
  }

  /**
   * Emit compressed air aerosol puffs from pneumatic impact wrenches and air jacks (clean white air blast)
   */
  public emitPneumaticBlast(pos: THREE.Vector3, dir: THREE.Vector3, count: number = 3): void {
    for (let i = 0; i < count; i++) {
      let puff: SmokePuff;
      if (this.smokePool.length > 0) {
        puff = this.smokePool.pop()!;
      } else if (this.smokePuffs.length < this.maxSmoke) {
        puff = {
          position: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          size: 0.048,
          maxSize: 0.29,
          rotation: 0,
          rotationSpeed: 0,
          opacity: 0.14,
          maxOpacity: 0.14,
          life: 0,
          maxLife: 0.16,
          colorR: 0.98,
          colorG: 0.99,
          colorB: 1.0,
          growthExponent: 0.35,
          buoyancy: 0.2,
          drag: 3.5,
        };
      } else {
        puff = this.popOldest(this.smokePuffs)!;
      }

      const speed = 1.4 + Math.random() * 1.8;
      puff.position.set(
        pos.x + (Math.random() - 0.5) * 0.08,
        pos.y + (Math.random() - 0.5) * 0.08,
        pos.z + (Math.random() - 0.5) * 0.08
      );
      puff.velocity.set(
        dir.x * speed + (Math.random() - 0.5) * 0.8,
        dir.y * speed + (Math.random() - 0.5) * 0.8,
        dir.z * speed + (Math.random() - 0.5) * 0.8
      );
      puff.size = 0.048;
      puff.maxSize = 0.24 + Math.random() * 0.10;
      puff.rotation = Math.random() * Math.PI * 2;
      puff.rotationSpeed = (Math.random() - 0.5) * 3.5;
      puff.opacity = 0.14;
      puff.maxOpacity = 0.14;
      puff.life = 0;
      puff.maxLife = 0.11 + Math.random() * 0.07;
      puff.colorR = 0.98;
      puff.colorG = 0.99;
      puff.colorB = 1.0;
      puff.growthExponent = 0.35;
      puff.buoyancy = 0.2;
      puff.drag = 3.5;

      this.smokePuffs.push(puff);
    }
  }

  /**
   * Emit dense cryogenic nitrogen vapor plume from pneumatic wheel gun exhaust valve (40 bar rapid decompression)
   */
  public emitCryogenicNitrogenPlume(pos: THREE.Vector3, dir: THREE.Vector3, count: number = 4): void {
    for (let i = 0; i < count; i++) {
      let puff: SmokePuff;
      if (this.smokePool.length > 0) {
        puff = this.smokePool.pop()!;
      } else if (this.smokePuffs.length < this.maxSmoke) {
        puff = {
          position: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          size: 0.14,
          maxSize: 0.75,
          rotation: 0,
          rotationSpeed: 0,
          opacity: 0.94,
          maxOpacity: 0.94,
          life: 0,
          maxLife: 0.25,
          colorR: 0.92,
          colorG: 0.96,
          colorB: 1.0,
          growthExponent: 0.30,
          buoyancy: 0.3,
          drag: 4.0,
        };
      } else {
        puff = this.popOldest(this.smokePuffs)!;
      }

      const coneSpread = 0.32;
      const speed = 4.8 + Math.random() * 5.2;
      puff.position.set(
        pos.x + (Math.random() - 0.5) * 0.05,
        pos.y + (Math.random() - 0.5) * 0.05,
        pos.z + (Math.random() - 0.5) * 0.05
      );
      puff.velocity.set(
        dir.x * speed + (Math.random() - 0.5) * coneSpread * speed,
        dir.y * speed + (Math.random() - 0.5) * coneSpread * speed + 0.3,
        dir.z * speed + (Math.random() - 0.5) * coneSpread * speed
      );
      puff.size = 0.14;
      puff.maxSize = 0.75 + Math.random() * 0.35;
      puff.rotation = Math.random() * Math.PI * 2;
      puff.rotationSpeed = (Math.random() - 0.5) * 6.0;
      puff.opacity = 0.94;
      puff.maxOpacity = 0.94;
      puff.life = 0;
      puff.maxLife = 0.25 + Math.random() * 0.15;
      puff.colorR = 0.92;
      puff.colorG = 0.96;
      puff.colorB = 1.0;
      puff.growthExponent = 0.30;
      puff.buoyancy = 0.3;
      puff.drag = 4.0;

      this.smokePuffs.push(puff);
    }
  }

  /**
   * Emit razor-sharp golden micro-sparks from wheel hub centerlock torquing (WITHOUT dust)
   */
  public emitNutTorqueSparks(pos: THREE.Vector3, count: number = 6): void {
    for (let i = 0; i < count; i++) {
      let spark: Spark;
      if (this.sparkPool.length > 0) {
        spark = this.sparkPool.pop()!;
      } else if (this.sparks.length < this.maxSparks) {
        spark = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), life: 0, maxLife: 0 };
      } else {
        spark = this.popOldest(this.sparks)!;
      }

      const angle = Math.random() * Math.PI * 2;
      const speed = 4.0 + Math.random() * 6.5;
      spark.position.set(
        pos.x + (Math.random() - 0.5) * 0.05,
        pos.y + (Math.random() - 0.5) * 0.05,
        pos.z + (Math.random() - 0.5) * 0.05
      );
      spark.velocity.set(
        Math.cos(angle) * speed,
        Math.sin(angle) * speed * 0.8 + 1.2,
        (Math.random() - 0.5) * 2.0
      );
      spark.life = 0;
      spark.maxLife = 0.18 + Math.random() * 0.15;

      this.sparks.push(spark);
    }
  }

  /**
   * Emit white/grey dust cloud upon crashing into barrier or ground
   */
  public emitImpactDust(pos: THREE.Vector3, normal: THREE.Vector3): void {
    for (let i = 0; i < 6; i++) {
      let puff: SmokePuff;
      if (this.smokePool.length > 0) {
        puff = this.smokePool.pop()!;
      } else if (this.smokePuffs.length < this.maxSmoke) {
        puff = {
          position: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          size: 0.55,
          maxSize: 3.2,
          rotation: 0,
          rotationSpeed: 0,
          opacity: 0.72,
          maxOpacity: 0.72,
          life: 0,
          maxLife: 0.95,
          colorR: 0.86,
          colorG: 0.86,
          colorB: 0.88,
          growthExponent: 0.42,
          buoyancy: 0.25,
          drag: 1.8,
        };
      } else {
        puff = this.popOldest(this.smokePuffs)!;
      }

      puff.position.set(
        pos.x + (Math.random() - 0.5) * 0.5,
        this.floorAt(pos) + 0.1,
        pos.z + (Math.random() - 0.5) * 0.5
      );
      puff.velocity.set(
        normal.x * 2.2 + (Math.random() - 0.5) * 2.0,
        0.9 + Math.random() * 1.6,
        normal.z * 2.2 + (Math.random() - 0.5) * 2.0
      );
      puff.size = 0.55;
      puff.maxSize = 3.2 + Math.random() * 1.6;
      puff.rotation = Math.random() * Math.PI * 2;
      puff.rotationSpeed = (Math.random() - 0.5) * 1.8;
      puff.opacity = 0.72;
      puff.maxOpacity = 0.72;
      puff.life = 0;
      puff.maxLife = 0.95 + Math.random() * 0.6;
      puff.colorR = 0.86;
      puff.colorG = 0.86;
      puff.colorB = 0.88;
      puff.growthExponent = 0.42;
      puff.buoyancy = 0.25;
      puff.drag = 1.8;

      this.smokePuffs.push(puff);
    }
  }

  public clearPlumes(): void {
    this.smokePool.push(...this.smokePuffs);
    this.smokePuffs.length = this.smokeInstGeo.instanceCount = 0;
    this.breakTireSmokeTrail();
  }

  // Dust shares the lit turbulence, wake and elevation clipping pass with smoke.
  // Reserve capacity for engine damage and impacts rather than evicting their plumes.
  public emitRunoffDust(x: number, y: number, z: number, vx: number, vz: number,
    energy: number, grass: boolean, residual: number): void {
    if (this.smokePuffs.length >= this.maxSmoke - 16) return;
    const fine = Math.random() < 0.51;
    const tone = 0.88 + Math.random() * 0.17;
    const p = this.smokePool.pop() ?? { position: new THREE.Vector3(), velocity: new THREE.Vector3() } as SmokePuff;
    p.position.set(x, y + 0.09 + Math.random() * 0.12, z);
    p.velocity.set(vx, (0.52 + Math.random() * (fine ? 2.22 : 0.94)) * energy, vz);
    p.size = 0.26 + 0.26 * Math.random();
    p.maxSize = (fine ? 3.75 : 1.62) * (0.6 + energy) + 0.75 * Math.random();
    p.maxLife = fine ? 2.3 + 1.55 * Math.random() : 0.68 + Math.random() * 0.7;
    p.buoyancy = fine ? 0.13 : -0.8;
    p.drag = fine ? 3.2 : 1.65;
    p.growthExponent = fine ? 0.51 : 0.66;
    p.maxOpacity = (fine ? 0.73 : 1.06) * (0.24 + 0.76 * energy) * (1 - 0.68 * residual);
    p.colorR = tone * (grass ? 0.64 : 0.99);
    p.colorG = tone * (grass ? 0.61 : 0.855);
    p.colorB = tone * (grass ? 0.43 : 0.69);
    p.rotation = Math.random() * 6.28;
    p.rotationSpeed = (Math.random() - 0.5) * 1.55;
    p.opacity = p.life = 0;
    this.smokePuffs.push(p);
  }

  /**
   * Emit billowing tire smoke during drift, burnout, or hard braking
   * Ejects smoke with real tire tangential velocity and aerodynamic wake turbulence
   */
  public emitTireSmoke(
    pos: THREE.Vector3,
    count: number = 3,
    slipRatio: number = 0.5,
    tireVelocity?: THREE.Vector3
  ): void {
    const opacityFactor = Math.min(0.81, 0.12 + slipRatio * 0.70);

    for (let i = 0; i < count; i++) {
      let puff: SmokePuff;
      if (this.smokePool.length > 0) {
        puff = this.smokePool.pop()!;
      } else if (this.smokePuffs.length < this.maxSmoke) {
        puff = {
          position: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          size: 0.45,
          maxSize: 3.4,
          rotation: 0,
          rotationSpeed: 0,
          opacity: opacityFactor,
          maxOpacity: opacityFactor,
          life: 0,
          maxLife: 1.2,
          colorR: 0.95,
          colorG: 0.95,
          colorB: 0.97,
          growthExponent: 0.45,
          buoyancy: 0.35,
          drag: 1.4,
        };
      } else {
        puff = this.popOldest(this.smokePuffs)!;
      }

      const dense = Math.random() < 0.53;
      const carry = 0.15 + Math.random() * 0.24;
      const heat = Math.min(1, Math.max(0, slipRatio));
      puff.position.set(
        pos.x + (Math.random() - 0.5) * 0.18,
        this.floorAt(pos) + 0.09 + Math.random() * 0.07,
        pos.z + (Math.random() - 0.5) * 0.18
      );
      puff.velocity.set(
        (tireVelocity?.x ?? 0) * carry + (Math.random() - 0.5) * 1.8,
        0.31 + Math.random() * 0.52 + heat * 0.54,
        (tireVelocity?.z ?? 0) * carry + (Math.random() - 0.5) * 1.8
      );
      puff.size = (dense ? 0.36 : 0.52) + Math.random() * 0.17;
      puff.maxSize = (dense ? 2.07 : 3.1) + Math.random() * 0.81 + heat;
      puff.growthExponent = dense ? 0.61 : 0.53;
      puff.maxLife = (dense ? 0.65 : 1.13) + 0.49 * Math.random() + 0.21 * heat;
      puff.maxOpacity = opacityFactor * (dense ? 0.98 : 0.65);
      puff.buoyancy = 0.44 + Math.random() * 0.45;
      puff.drag = 2.4 + Math.random() * 1.2;
      puff.colorR = 0.93;
      puff.colorG = 0.95;
      puff.colorB = 0.99;

      puff.rotation = Math.random() * Math.PI * 2;
      puff.rotationSpeed = (Math.random() - 0.5) * 2.6;
      puff.opacity = 0;
      puff.life = 0;

      this.smokePuffs.push(puff);
    }
  }

  /**
   * Emit seamless sub-frame interpolated continuous tire smoke trail without discrete gaps
   */
  public emitContinuousTireSmoke(
    wheelIdx: number,
    currentPos: THREE.Vector3,
    slipRatio: number,
    tireVelocity?: THREE.Vector3,
    _carSpeedKmh: number = 0,
    isBurnout: boolean = false,
    dt = 1 / 60
  ): void {
    if (slipRatio < 0.18 && !isBurnout) {
      this.breakTireSmokeTrail(wheelIdx);
      return;
    }
    const last = this.lastTireSmokePositions[wheelIdx];
    const distance = last.distanceTo(currentPos);
    const strength = isBurnout ? Math.max(0.85, slipRatio) : slipRatio;
    if (!this.lastTireSmokeActive[wheelIdx] || distance > 12) {
      last.copy(currentPos);
      this.lastTireSmokeActive[wheelIdx] = true;
      this.tireSmokeBudget[wheelIdx] = 0;
      this.emitTireSmoke(currentPos, 1, strength, tireVelocity);
      return;
    }
    // Combine a stationary burnout rate with a distance clock. Carry the
    // fractional step over, so changing frame rate never changes density.
    const delta = Math.min(0.08, dt);
    const units = Math.min(65 * delta, distance / 0.62 + delta * (isBurnout ? 26 : 9));
    const previous = this.tireSmokeBudget[wheelIdx];
    const steps = Math.floor(previous + units);
    this.tireSmokeBudget[wheelIdx] = previous + units - steps;
    for (let i = 1; i <= steps; i++) {
      this._scratchVec1.lerpVectors(last, currentPos, (i - previous) / units);
      this.emitTireSmoke(this._scratchVec1, 1, strength, tireVelocity);
    }
    last.copy(currentPos);
  }

  public breakTireSmokeTrail(wheelIdx?: number): void {
    if (wheelIdx !== undefined) {
      this.lastTireSmokeActive[wheelIdx] = false;
    } else {
      for (let w = 0; w < 4; w++) this.lastTireSmokeActive[w] = false;
    }
  }

  /**
   * Emit realistic exhaust smoke and backfire plumes
   */
  public emitRealisticExhaust(
    pos: THREE.Vector3,
    rearDir: THREE.Vector3,
    mode: 'idle' | 'power' | 'backfire'
  ): void {
    if (mode === 'idle') {
      let puff: SmokePuff;
      if (this.smokePool.length > 0) {
        puff = this.smokePool.pop()!;
      } else if (this.smokePuffs.length < this.maxSmoke) {
        puff = {
          position: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          size: 0.12,
          maxSize: 0.55,
          rotation: 0,
          rotationSpeed: 0,
          opacity: 0.35,
          maxOpacity: 0.35,
          life: 0,
          maxLife: 0.55,
          colorR: 0.88,
          colorG: 0.92,
          colorB: 0.96,
          growthExponent: 0.45,
          buoyancy: 0.4,
          drag: 1.5,
        };
      } else {
        puff = this.popOldest(this.smokePuffs)!;
      }

      puff.position.set(
        pos.x + (Math.random() - 0.5) * 0.05,
        pos.y + (Math.random() - 0.5) * 0.03,
        pos.z + (Math.random() - 0.5) * 0.05
      );
      puff.velocity.set(
        rearDir.x * 0.35 + (Math.random() - 0.5) * 0.15,
        0.32 + Math.random() * 0.22,
        rearDir.z * 0.35 + (Math.random() - 0.5) * 0.15
      );
      puff.size = 0.12;
      puff.maxSize = 0.55 + Math.random() * 0.2;
      puff.rotation = Math.random() * Math.PI * 2;
      puff.rotationSpeed = (Math.random() - 0.5) * 1.4;
      puff.opacity = 0.35;
      puff.maxOpacity = 0.35;
      puff.life = 0;
      puff.maxLife = 0.55 + Math.random() * 0.25;
      puff.colorR = 0.88;
      puff.colorG = 0.92;
      puff.colorB = 0.96;
      puff.growthExponent = 0.45;
      puff.buoyancy = 0.4;
      puff.drag = 1.5;

      this.smokePuffs.push(puff);
    } else if (mode === 'power') {
      let puff: SmokePuff;
      if (this.smokePool.length > 0) {
        puff = this.smokePool.pop()!;
      } else if (this.smokePuffs.length < this.maxSmoke) {
        puff = {
          position: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          size: 0.16,
          maxSize: 0.85,
          rotation: 0,
          rotationSpeed: 0,
          opacity: 0.42,
          maxOpacity: 0.42,
          life: 0,
          maxLife: 0.35,
          colorR: 0.72,
          colorG: 0.75,
          colorB: 0.80,
          growthExponent: 0.38,
          buoyancy: 0.5,
          drag: 2.2,
        };
      } else {
        puff = this.popOldest(this.smokePuffs)!;
      }

      const speed = 5.5 + Math.random() * 4.0;
      puff.position.set(
        pos.x + (Math.random() - 0.5) * 0.04,
        pos.y + (Math.random() - 0.5) * 0.04,
        pos.z + (Math.random() - 0.5) * 0.04
      );
      puff.velocity.set(
        rearDir.x * speed + (Math.random() - 0.5) * 0.25,
        rearDir.y * speed + 0.15,
        rearDir.z * speed + (Math.random() - 0.5) * 0.25
      );
      puff.size = 0.16;
      puff.maxSize = 0.85 + Math.random() * 0.35;
      puff.rotation = Math.random() * Math.PI * 2;
      puff.rotationSpeed = (Math.random() - 0.5) * 3.5;
      puff.opacity = 0.42;
      puff.maxOpacity = 0.42;
      puff.life = 0;
      puff.maxLife = 0.35 + Math.random() * 0.18;
      puff.colorR = 0.72;
      puff.colorG = 0.75;
      puff.colorB = 0.80;
      puff.growthExponent = 0.38;
      puff.buoyancy = 0.5;
      puff.drag = 2.2;

      this.smokePuffs.push(puff);
    } else if (mode === 'backfire') {
      // Hot turbulent dark unburnt fuel soot puffs
      for (let i = 0; i < 2; i++) {
        let puff: SmokePuff;
        if (this.smokePool.length > 0) {
          puff = this.smokePool.pop()!;
        } else if (this.smokePuffs.length < this.maxSmoke) {
          puff = {
            position: new THREE.Vector3(),
            velocity: new THREE.Vector3(),
            size: 0.32,
            maxSize: 1.5,
            rotation: 0,
            rotationSpeed: 0,
            opacity: 0.92,
            maxOpacity: 0.92,
            life: 0,
            maxLife: 0.45,
            colorR: 0.14,
            colorG: 0.14,
            colorB: 0.16,
            growthExponent: 0.35,
            buoyancy: 0.6,
            drag: 2.5,
          };
        } else {
          puff = this.popOldest(this.smokePuffs)!;
        }

        puff.position.set(
          pos.x + (Math.random() - 0.5) * 0.08,
          pos.y + (Math.random() - 0.5) * 0.08,
          pos.z + (Math.random() - 0.5) * 0.08
        );
        puff.velocity.set(
          rearDir.x * (9.5 + Math.random() * 6.5) + (Math.random() - 0.5) * 0.8,
          0.55 + Math.random() * 0.55,
          rearDir.z * (9.5 + Math.random() * 6.5) + (Math.random() - 0.5) * 0.8
        );
        puff.size = 0.32;
        puff.maxSize = 1.5 + Math.random() * 0.5;
        puff.rotation = Math.random() * Math.PI * 2;
        puff.rotationSpeed = (Math.random() - 0.5) * 5.0;
        puff.opacity = 0.92;
        puff.maxOpacity = 0.92;
        puff.life = 0;
        puff.maxLife = 0.45 + Math.random() * 0.22;
        puff.colorR = 0.14;
        puff.colorG = 0.14;
        puff.colorB = 0.16;
        puff.growthExponent = 0.35;
        puff.buoyancy = 0.6;
        puff.drag = 2.5;

        this.smokePuffs.push(puff);
      }

      // Burning liquid fuel droplet needle tracers
      for (let s = 0; s < 8; s++) {
        let spark: Spark;
        if (this.sparkPool.length > 0) {
          spark = this.sparkPool.pop()!;
        } else if (this.sparks.length < this.maxSparks) {
          spark = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), life: 0, maxLife: 0 };
        } else {
          spark = this.popOldest(this.sparks)!;
        }

        const dropletSpeed = 16.0 + Math.random() * 18.0;
        spark.position.set(
          pos.x + (Math.random() - 0.5) * 0.05,
          pos.y + (Math.random() - 0.5) * 0.05,
          pos.z + (Math.random() - 0.5) * 0.05
        );
        spark.velocity.set(
          rearDir.x * dropletSpeed + (Math.random() - 0.5) * 2.2,
          0.4 + Math.random() * 1.5,
          rearDir.z * dropletSpeed + (Math.random() - 0.5) * 2.2
        );
        spark.life = 0;
        spark.maxLife = 0.16 + Math.random() * 0.14;

        this.sparks.push(spark);
      }
    }
  }

  /**
   * Emit smoke from the damaged power unit with a time-based density budget
   */
  public emitEngineDamageSmoke(pos: THREE.Vector3, engineHealth: number, carVel?: THREE.Vector3, dt = 1 / 60): void {
    const severity = THREE.MathUtils.clamp((45 - engineHealth) / 45, 0, 1);
    this.engineSmokeBudget += Math.min(dt, 0.08) * (12 + severity * 26);
    while (this.engineSmokeBudget >= 1) {
      this.engineSmokeBudget--;
      this.enginePuff(pos, engineHealth, carVel);
    }
  }

  private enginePuff(pos: THREE.Vector3, engineHealth: number, carVel?: THREE.Vector3): void {
    const isSevere = engineHealth < 35;
    const isCritical = engineHealth < 20;

    let r = 0.5;
    let g = 0.5;
    let b = 0.52;

    if (isCritical) {
      r = 0.08;
      g = 0.08;
      b = 0.09;
    } else if (isSevere) {
      r = 0.18;
      g = 0.18;
      b = 0.20;
    }

    let puff: SmokePuff;
    if (this.smokePool.length > 0) {
      puff = this.smokePool.pop()!;
    } else if (this.smokePuffs.length < this.maxSmoke) {
      puff = {
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        size: 0.65,
        maxSize: 3.2,
        rotation: 0,
        rotationSpeed: 0,
        opacity: 0.65,
        maxOpacity: 0.65,
        life: 0,
        maxLife: 1.4,
        colorR: r,
        colorG: g,
        colorB: b,
        growthExponent: 0.48,
        buoyancy: 0.8,
        drag: 1.2,
      };
    } else {
      puff = this.popOldest(this.smokePuffs)!;
    }

    puff.position.set(
      pos.x + (Math.random() - 0.5) * 0.4,
      pos.y,
      pos.z + (Math.random() - 0.5) * 0.4
    );
    puff.velocity.set(
      (carVel?.x ?? 0) * 0.32 + (Math.random() - 0.5) * 0.6,
      1.8 + Math.random() * 1.4,
      (carVel?.z ?? 0) * 0.32 + (Math.random() - 0.5) * 0.6
    );
    puff.size = 0.65;
    puff.maxSize = (isSevere ? 3.45 : 2.36) + Math.random() * 0.82;
    puff.rotation = Math.random() * Math.PI * 2;
    puff.rotationSpeed = (Math.random() - 0.5) * 2.2;
    puff.opacity = puff.maxOpacity = isCritical ? 0.85 : isSevere ? 0.65 : 0.44;
    puff.life = 0;
    puff.maxLife = 1.4 + Math.random() * 0.8;
    puff.colorR = r;
    puff.colorG = g;
    puff.colorB = b;
    puff.growthExponent = 0.48;
    puff.buoyancy = 0.8 + (isCritical ? 0.6 : 0.2);
    puff.drag = 1.2;

    this.smokePuffs.push(puff);

    if (isCritical && Math.random() < 0.40) {
      let spark: Spark;
      if (this.sparkPool.length > 0) {
        spark = this.sparkPool.pop()!;
      } else if (this.sparks.length < this.maxSparks) {
        spark = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), life: 0, maxLife: 0 };
      } else {
        spark = this.popOldest(this.sparks)!;
      }

      spark.position.set(
        pos.x + (Math.random() - 0.5) * 0.3,
        pos.y,
        pos.z + (Math.random() - 0.5) * 0.3
      );
      spark.velocity.set(
        (Math.random() - 0.5) * 2.5,
        3.5 + Math.random() * 2.5,
        (Math.random() - 0.5) * 2.5
      );
      spark.life = 0;
      spark.maxLife = 0.4 + Math.random() * 0.3;

      this.sparks.push(spark);
    }
  }

  /**
   * Emit pressurized white-cyan glycol steam from damaged sidepod radiators
   */
  public emitCoolantSteam(pos: THREE.Vector3, intensity: number, carVel?: THREE.Vector3): void {
    const clamped = Math.min(1, Math.max(0.05, intensity));
    let puff: SmokePuff;
    if (this.smokePool.length > 0) {
      puff = this.smokePool.pop()!;
    } else if (this.smokePuffs.length < this.maxSmoke) {
      puff = {
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        size: 0.42,
        maxSize: 2.2,
        rotation: 0,
        rotationSpeed: 0,
        opacity: 0.5,
        maxOpacity: 0.5,
        life: 0,
        maxLife: 0.9,
        colorR: 0.86,
        colorG: 0.95,
        colorB: 1.0,
        growthExponent: 0.42,
        buoyancy: 1.9,
        drag: 1.7,
      };
    } else {
      puff = this.popOldest(this.smokePuffs)!;
    }

    puff.position.set(
      pos.x + (Math.random() - 0.5) * 0.18,
      Math.max(this.floorAt(pos) + 0.18, pos.y + (Math.random() - 0.5) * 0.12),
      pos.z + (Math.random() - 0.5) * 0.18
    );
    const vx = carVel ? carVel.x * 0.18 : 0;
    const vz = carVel ? carVel.z * 0.18 : 0;
    puff.velocity.set(
      vx + (Math.random() - 0.5) * 1.4,
      1.6 + clamped * 2.1 + Math.random() * 1.1,
      vz + (Math.random() - 0.5) * 1.4
    );
    puff.size = 0.34 + clamped * 0.25;
    puff.maxSize = 1.65 + clamped * 1.4;
    puff.rotation = Math.random() * Math.PI * 2;
    puff.rotationSpeed = (Math.random() - 0.5) * 4.5;
    const alpha = Math.min(0.68, 0.24 + clamped * 0.44);
    puff.opacity = alpha;
    puff.maxOpacity = alpha;
    puff.life = 0;
    puff.maxLife = 0.55 + Math.random() * 0.45;
    puff.colorR = 0.86;
    puff.colorG = 0.95;
    puff.colorB = 1.0;
    puff.growthExponent = 0.42;
    puff.buoyancy = 1.9;
    puff.drag = 1.75;

    this.smokePuffs.push(puff);
  }

  /**
   * Emit bluish-grey burning oil mist/smoke from rear power unit / gearbox leaks
   */
  public emitOilLeakSmoke(pos: THREE.Vector3, intensity: number, carVel?: THREE.Vector3): void {
    const clamped = Math.min(1, Math.max(0.05, intensity));
    let puff: SmokePuff;
    if (this.smokePool.length > 0) {
      puff = this.smokePool.pop()!;
    } else if (this.smokePuffs.length < this.maxSmoke) {
      puff = {
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        size: 0.48,
        maxSize: 2.8,
        rotation: 0,
        rotationSpeed: 0,
        opacity: 0.55,
        maxOpacity: 0.55,
        life: 0,
        maxLife: 1.25,
        colorR: 0.34,
        colorG: 0.40,
        colorB: 0.52,
        growthExponent: 0.5,
        buoyancy: 0.95,
        drag: 1.15,
      };
    } else {
      puff = this.popOldest(this.smokePuffs)!;
    }

    puff.position.set(
      pos.x + (Math.random() - 0.5) * 0.25,
      Math.max(this.floorAt(pos) + 0.16, pos.y + (Math.random() - 0.5) * 0.14),
      pos.z + (Math.random() - 0.5) * 0.25
    );
    const vx = carVel ? carVel.x * 0.28 : 0;
    const vz = carVel ? carVel.z * 0.28 : 0;
    puff.velocity.set(
      vx + (Math.random() - 0.5) * 0.9,
      0.95 + clamped * 1.15 + Math.random() * 0.7,
      vz + (Math.random() - 0.5) * 0.9
    );
    puff.size = 0.45 + clamped * 0.25;
    puff.maxSize = 2.2 + clamped * 1.65;
    puff.rotation = Math.random() * Math.PI * 2;
    puff.rotationSpeed = (Math.random() - 0.5) * 2.4;
    const alpha = Math.min(0.76, 0.28 + clamped * 0.48);
    puff.opacity = alpha;
    puff.maxOpacity = alpha;
    puff.life = 0;
    puff.maxLife = 1.05 + Math.random() * 0.65;
    puff.colorR = 0.34;
    puff.colorG = 0.40;
    puff.colorB = 0.52;
    puff.growthExponent = 0.5;
    puff.buoyancy = 0.95;
    puff.drag = 1.15;

    this.smokePuffs.push(puff);
  }

  /**
   * Genera marcas continuas e independientes de slicks de Fórmula 1 sobre el asfalto para las 4 ruedas [FL, FR, RL, RR].
   * Utiliza la tangente real del vector de desplazamiento de cada neumático para evitar torsiones en trompos/drifts,
   * continuidad sin costuras entre quads, coordenadas UV para estriado/hombros, y datos de deslizamiento en GPU.
   */
  public addFourWheelSkidmarks(
    wheels: THREE.Vector3[],
    slips: number[],
    forwardDir: THREE.Vector3
  ): void {
    let minModifiedIndex = Infinity;
    let maxModifiedIndex = -1;

    for (let w = 0; w < 4; w++) {
      const wheelPos = wheels[w];
      const slip = slips[w] || 0;

      // Umbral de depósito de goma para slicks F1: inicio suave a 0.14, denso en >0.35
      if (slip < 0.14) {
        this.lastWheelActive[w] = false;
        this.lastSegmentValid[w] = false;
        continue;
      }

      if (!this.lastWheelActive[w]) {
        this.lastWheelPositions[w].copy(wheelPos);
        this.lastWheelActive[w] = true;
        this.lastSegmentValid[w] = false;
        continue;
      }

      const lastPos = this.lastWheelPositions[w];
      const dx = wheelPos.x - lastPos.x;
      const dz = wheelPos.z - lastPos.z;
      const distSq = dx * dx + dz * dz;

      // Distancia mínima de 0.38m para evitar saturación de quads en VRAM y mantener 60/120 FPS impecables en frenadas de 345 km/h
      if (distSq < 0.1444) continue;

      const dist = Math.sqrt(distSq);

      // Reseteo ante saltos grandes (teletransporte / respawn de coche)
      if (dist > 3.0) {
        this.lastSegmentValid[w] = false;
        this.lastWheelPositions[w].copy(wheelPos);
        continue;
      }

      // Vector de avance real del neumático sobre el asfalto
      const invDist = 1.0 / dist;
      const dirX = dx * invDist;
      const dirZ = dz * invDist;

      // Perpendicular estricta a la trayectoria real de frotamiento (cero torsión en trompos)
      const perpX = -dirZ;
      const perpZ = dirX;

      // Anchos de neumáticos F1 reglamentarios: Delanteros 305mm (semiancho 0.152m), Traseros 405mm (semiancho 0.202m)
      const baseHalfWidth = w < 2 ? 0.152 : 0.202;
      // Expansión y deformación de la huella por carga lateral
      const widthSquish = baseHalfWidth * (1.0 + Math.min(0.24, slip * 0.32));

      const hx = perpX * widthSquish;
      const hz = perpZ * widthSquish;

      // Puntos del borde izquierdo y derecho del final de este segmento
      const currLeftX = wheelPos.x - hx;
      const currLeftZ = wheelPos.z - hz;
      const currRightX = wheelPos.x + hx;
      const currRightZ = wheelPos.z + hz;

      // Puntos de inicio de este quad
      let startLeftX: number, startLeftZ: number;
      let startRightX: number, startRightZ: number;

      if (this.lastSegmentValid[w]) {
        // Continuidad geométrica perfecta con el quad anterior (cero costuras ni discontinuidades)
        startLeftX = this.lastLeftPoints[w].x;
        startLeftZ = this.lastLeftPoints[w].z;
        startRightX = this.lastRightPoints[w].x;
        startRightZ = this.lastRightPoints[w].z;
      } else {
        // Primer quad de este rastro de derrape
        startLeftX = lastPos.x - hx;
        startLeftZ = lastPos.z - hz;
        startRightX = lastPos.x + hx;
        startRightZ = lastPos.z + hz;
      }

      const roadY = this.floorAt(wheelPos) + 0.024;
      const startY = this.floorAt(lastPos) + 0.024;
      this.lastLeftPoints[w].set(currLeftX, roadY, currLeftZ);
      this.lastRightPoints[w].set(currRightX, roadY, currRightZ);
      this.lastSegmentValid[w] = true;

      const lastV = this.wheelSkidDistance[w];
      const currV = lastV + dist;
      this.wheelSkidDistance[w] = currV;

      // Factor de depósito de goma carbón según carga y deslizamiento
      const intensity = Math.min(1.0, Math.max(0.18, (slip - 0.12) * 1.35));
      const isRear = w >= 2 ? 1.0 : 0.0;
      const birthTime = this.clockTime;

      const baseVert = (this.skidIndex % this.maxSkidPoints) * 6;
      if (baseVert < minModifiedIndex) minModifiedIndex = baseVert;
      if (baseVert + 5 > maxModifiedIndex) maxModifiedIndex = baseVert + 5;

      // Escritura sin asignación de memoria para los 6 vértices del quad (2 triángulos)
      // Triángulo 1: startLeft, startRight, currRight
      const v0 = (baseVert + 0) * 3;
      this.skidPositions[v0] = startLeftX; this.skidPositions[v0 + 1] = startY; this.skidPositions[v0 + 2] = startLeftZ;
      const v1 = (baseVert + 1) * 3;
      this.skidPositions[v1] = startRightX; this.skidPositions[v1 + 1] = startY; this.skidPositions[v1 + 2] = startRightZ;
      const v2 = (baseVert + 2) * 3;
      this.skidPositions[v2] = currRightX; this.skidPositions[v2 + 1] = roadY; this.skidPositions[v2 + 2] = currRightZ;

      // Triángulo 2: startLeft, currRight, currLeft
      const v3 = (baseVert + 3) * 3;
      this.skidPositions[v3] = startLeftX; this.skidPositions[v3 + 1] = startY; this.skidPositions[v3 + 2] = startLeftZ;
      const v4 = (baseVert + 4) * 3;
      this.skidPositions[v4] = currRightX; this.skidPositions[v4 + 1] = roadY; this.skidPositions[v4 + 2] = currRightZ;
      const v5 = (baseVert + 5) * 3;
      this.skidPositions[v5] = currLeftX; this.skidPositions[v5 + 1] = roadY; this.skidPositions[v5 + 2] = currLeftZ;

      // Coordenadas UV: u [0..1] a través del ancho de la banda, v acumulado a lo largo
      const u0 = (baseVert + 0) * 2;
      this.skidUvs[u0] = 0.0; this.skidUvs[u0 + 1] = lastV;
      const u1 = (baseVert + 1) * 2;
      this.skidUvs[u1] = 1.0; this.skidUvs[u1 + 1] = lastV;
      const u2 = (baseVert + 2) * 2;
      this.skidUvs[u2] = 1.0; this.skidUvs[u2 + 1] = currV;

      const u3 = (baseVert + 3) * 2;
      this.skidUvs[u3] = 0.0; this.skidUvs[u3 + 1] = lastV;
      const u4 = (baseVert + 4) * 2;
      this.skidUvs[u4] = 1.0; this.skidUvs[u4 + 1] = currV;
      const u5 = (baseVert + 5) * 2;
      this.skidUvs[u5] = 0.0; this.skidUvs[u5 + 1] = currV;

      // Atributo skidData (vec4 en GPU): x=intensidad, y=índice rueda, z=timestamp de nacimiento, w=es trasera
      for (let i = 0; i < 6; i++) {
        const dIdx = (baseVert + i) * 4;
        this.skidData[dIdx] = intensity;
        this.skidData[dIdx + 1] = w;
        this.skidData[dIdx + 2] = birthTime;
        this.skidData[dIdx + 3] = isRear;
      }

      this.skidIndex++;
      this.lastWheelPositions[w].copy(wheelPos);
    }

    // Subida selectiva a VRAM solo del rango modificado en este frame (Zero PCIe bottleneck)
    if (maxModifiedIndex >= 0) {
      const vertCount = maxModifiedIndex - minModifiedIndex + 1;
      const posAttr = this.skidMesh.geometry.attributes.position as THREE.BufferAttribute;
      const uvAttr = this.skidMesh.geometry.attributes.uv as THREE.BufferAttribute;
      const dataAttr = this.skidMesh.geometry.attributes.skidData as THREE.BufferAttribute;

      posAttr.clearUpdateRanges();
      posAttr.addUpdateRange(minModifiedIndex * 3, vertCount * 3);
      posAttr.needsUpdate = true;

      uvAttr.clearUpdateRanges();
      uvAttr.addUpdateRange(minModifiedIndex * 2, vertCount * 2);
      uvAttr.needsUpdate = true;

      dataAttr.clearUpdateRanges();
      dataAttr.addUpdateRange(minModifiedIndex * 4, vertCount * 4);
      dataAttr.needsUpdate = true;
    }
  }

  /**
   * Genera marcas de derrape para 2 ruedas (fallback secundario)
   */
  public addSkidmark(leftWheel: THREE.Vector3, rightWheel: THREE.Vector3, intensity: number): void {
    if (!this.lastLeftWheelPos || !this.lastRightWheelPos) {
      this.lastLeftWheelPos = new THREE.Vector3().copy(leftWheel);
      this.lastRightWheelPos = new THREE.Vector3().copy(rightWheel);
      return;
    }

    const dist = leftWheel.distanceTo(this.lastLeftWheelPos);
    if (dist < 0.20) return;

    const tireHalfWidth = 0.18;
    const roadY = 0.024;

    const dx = leftWheel.x - this.lastLeftWheelPos.x;
    const dz = leftWheel.z - this.lastLeftWheelPos.z;
    const invDist = 1.0 / Math.max(0.001, dist);
    const perpX = -dz * invDist * tireHalfWidth;
    const perpZ = dx * invDist * tireHalfWidth;

    const baseVert = (this.skidIndex % this.maxSkidPoints) * 6;
    const birthTime = this.clockTime;
    const alphaIntensity = Math.min(1.0, Math.max(0.20, intensity));

    // Vértices del quad para la rueda izquierda
    const v0 = (baseVert + 0) * 3;
    this.skidPositions[v0] = this.lastLeftWheelPos.x - perpX; this.skidPositions[v0 + 1] = roadY; this.skidPositions[v0 + 2] = this.lastLeftWheelPos.z - perpZ;
    const v1 = (baseVert + 1) * 3;
    this.skidPositions[v1] = this.lastLeftWheelPos.x + perpX; this.skidPositions[v1 + 1] = roadY; this.skidPositions[v1 + 2] = this.lastLeftWheelPos.z + perpZ;
    const v2 = (baseVert + 2) * 3;
    this.skidPositions[v2] = leftWheel.x + perpX; this.skidPositions[v2 + 1] = roadY; this.skidPositions[v2 + 2] = leftWheel.z + perpZ;

    const v3 = (baseVert + 3) * 3;
    this.skidPositions[v3] = this.lastLeftWheelPos.x - perpX; this.skidPositions[v3 + 1] = roadY; this.skidPositions[v3 + 2] = this.lastLeftWheelPos.z - perpZ;
    const v4 = (baseVert + 4) * 3;
    this.skidPositions[v4] = leftWheel.x + perpX; this.skidPositions[v4 + 1] = roadY; this.skidPositions[v4 + 2] = leftWheel.z + perpZ;
    const v5 = (baseVert + 5) * 3;
    this.skidPositions[v5] = leftWheel.x - perpX; this.skidPositions[v5 + 1] = roadY; this.skidPositions[v5 + 2] = leftWheel.z - perpZ;

    // UVs
    const u0 = (baseVert + 0) * 2; this.skidUvs[u0] = 0.0; this.skidUvs[u0 + 1] = 0.0;
    const u1 = (baseVert + 1) * 2; this.skidUvs[u1] = 1.0; this.skidUvs[u1 + 1] = 0.0;
    const u2 = (baseVert + 2) * 2; this.skidUvs[u2] = 1.0; this.skidUvs[u2 + 1] = dist;
    const u3 = (baseVert + 3) * 2; this.skidUvs[u3] = 0.0; this.skidUvs[u3 + 1] = 0.0;
    const u4 = (baseVert + 4) * 2; this.skidUvs[u4] = 1.0; this.skidUvs[u4 + 1] = dist;
    const u5 = (baseVert + 5) * 2; this.skidUvs[u5] = 0.0; this.skidUvs[u5 + 1] = dist;

    for (let i = 0; i < 6; i++) {
      const dIdx = (baseVert + i) * 4;
      this.skidData[dIdx] = alphaIntensity;
      this.skidData[dIdx + 1] = 2.0;
      this.skidData[dIdx + 2] = birthTime;
      this.skidData[dIdx + 3] = 1.0;
    }

    this.skidIndex++;

    const posAttr = this.skidMesh.geometry.attributes.position as THREE.BufferAttribute;
    const uvAttr = this.skidMesh.geometry.attributes.uv as THREE.BufferAttribute;
    const dataAttr = this.skidMesh.geometry.attributes.skidData as THREE.BufferAttribute;

    posAttr.clearUpdateRanges();
    posAttr.addUpdateRange(baseVert * 3, 18);
    posAttr.needsUpdate = true;

    uvAttr.clearUpdateRanges();
    uvAttr.addUpdateRange(baseVert * 2, 12);
    uvAttr.needsUpdate = true;

    dataAttr.clearUpdateRanges();
    dataAttr.addUpdateRange(baseVert * 4, 24);
    dataAttr.needsUpdate = true;

    this.lastLeftWheelPos.copy(leftWheel);
    this.lastRightWheelPos.copy(rightWheel);
  }

  public breakSkidmark(): void {
    this.lastLeftWheelPos = null;
    this.lastRightWheelPos = null;
    for (let i = 0; i < 4; i++) {
      this.lastWheelActive[i] = false;
      this.lastSegmentValid[i] = false;
    }
  }

  /**
   * Main Particle Simulation Frame Tick (High performance: zero splice, conditional buffer updates)
   * @param dt delta time in seconds
   * @param carPos optional vehicle position for aerodynamic slipstream wake computation
   * @param carForward optional vehicle forward vector
   * @param carVelocity optional vehicle velocity vector
   */
  public update(
    dt: number,
    carPos?: THREE.Vector3,
    carForward?: THREE.Vector3,
    carVelocity?: THREE.Vector3
  ): void {
    this.clockTime += dt;
    if (this.skidMesh) {
      const shaderMat = this.skidMesh.material as THREE.ShaderMaterial;
      if (shaderMat && shaderMat.uniforms?.uTime) {
        shaderMat.uniforms.uTime.value = this.clockTime;
      }
    }

    const hasCarAero = Boolean(carPos && carForward && carVelocity && carVelocity.lengthSq() > 4.0);
    const carSpeed = hasCarAero ? carVelocity!.length() : 0;
    const carRightX = hasCarAero ? -carForward!.z : 0;
    const carRightZ = hasCarAero ? carForward!.x : 0;

    // --- 1. Update Camera-Facing Velocity Ribbons & Slipstream Vortices ---
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.sparkPool.push(s);
        this.sparks[i] = this.sparks[this.sparks.length - 1];
        this.sparks.pop();
        continue;
      }

      // Module 3: Aerodynamic Slipstream & Wake Vortices Interaction
      if (hasCarAero) {
        const dx = s.position.x - carPos!.x;
        const dz = s.position.z - carPos!.z;
        const localZ = dx * carForward!.x + dz * carForward!.z; // along heading
        const localX = dx * carRightX + dz * carRightZ; // across width

        // If spark is in the car's aerodynamic envelope (near flanks or behind diffuser)
        if (localZ > -5.5 && localZ < 1.2 && Math.abs(localX) < 3.2) {
          const wakeFactor = Math.exp(-(localZ * localZ) / 10.0);
          
          // Inward Venturi suction towards vehicle centerline
          const suction = -Math.sign(localX) * carSpeed * 0.22 * wakeFactor * dt;
          s.velocity.x += carRightX * suction;
          s.velocity.z += carRightZ * suction;

          // Forward wake drag entrainment
          const wakeDrag = carSpeed * 0.36 * wakeFactor * dt;
          s.velocity.x += carForward!.x * wakeDrag;
          s.velocity.z += carForward!.z * wakeDrag;

          // Diffuser / Wing Upwash vortex swirl
          s.velocity.y += carSpeed * 0.12 * wakeFactor * dt;
        }
      }

      // Fast, fine particles decelerate faster than the heavy fragments.
      const drag = Math.exp(-dt * (0.67 + 0.49 / s.maxLife + 0.029 * s.velocity.length()));
      s.velocity.multiplyScalar(drag);
      s.velocity.y -= 9.81 * dt;
      s.position.addScaledVector(s.velocity, dt);

      const floorY = this.floorAt(s.position) + 0.014;
      if (s.position.y < floorY) {
        s.position.y = floorY;
        const rebound = Math.max(0, -s.velocity.y);
        s.velocity.y = rebound * (0.26 + 0.29 * Math.random());
        const friction = rebound < 0.3 ? Math.exp(-dt * 13) : 0.68;
        s.velocity.x *= friction;
        s.velocity.z *= friction;
        s.life += Math.min(0.024, rebound * 0.009);

        // Ground contact scorch probability
        if (Math.random() < 0.08 && Math.abs(s.velocity.y) > 0.8) {
          this.addScorchMark(s.position.x, s.position.z, 0.14);
        }
      }
    }

    // Limit both buffer uploads and draw counts to live particles.
    const activeSparks = this.sparkInstGeo.instanceCount = this.sparks.length;
    if (activeSparks > 0) {
      const updateLimit = activeSparks;
      for (let i = 0; i < updateLimit; i++) {
        const pIdx = i * 3;
        const lIdx = i * 2;

        const s = this.sparks[i];
        this.sparkInstPos[pIdx] = s.position.x;
        this.sparkInstPos[pIdx + 1] = s.position.y;
        this.sparkInstPos[pIdx + 2] = s.position.z;

        this.sparkInstVel[pIdx] = s.velocity.x - (carVelocity?.x ?? 0);
        this.sparkInstVel[pIdx + 1] = s.velocity.y - (carVelocity?.y ?? 0);
        this.sparkInstVel[pIdx + 2] = s.velocity.z - (carVelocity?.z ?? 0);

        this.sparkInstLife[lIdx] = s.life;
        this.sparkInstLife[lIdx + 1] = s.maxLife;
      }
      const posAttr = this.sparkInstGeo.getAttribute('aInstancePos') as THREE.InstancedBufferAttribute;
      const velAttr = this.sparkInstGeo.getAttribute('aInstanceVel') as THREE.InstancedBufferAttribute;
      const lifeAttr = this.sparkInstGeo.getAttribute('aInstanceLife') as THREE.InstancedBufferAttribute;

      posAttr.clearUpdateRanges();
      posAttr.addUpdateRange(0, updateLimit * 3);
      posAttr.needsUpdate = true;

      velAttr.clearUpdateRanges();
      velAttr.addUpdateRange(0, updateLimit * 3);
      velAttr.needsUpdate = true;

      lifeAttr.clearUpdateRanges();
      lifeAttr.addUpdateRange(0, updateLimit * 2);
      lifeAttr.needsUpdate = true;
    }

    // --- 2. Update 3D Carbon Fiber Shards (Splinters, Cambered Flakes, Filaments + Ground-Flat Settling) ---
    for (let i = this.debrisList.length - 1; i >= 0; i--) {
      const d = this.debrisList[i];
      d.life += dt;
      if (d.life >= d.maxLife) {
        this.debrisPool.push(d);
        this.debrisList[i] = this.debrisList[this.debrisList.length - 1];
        this.debrisList.pop();
        continue;
      }

      if (hasCarAero) {
        const dx = d.position.x - carPos!.x;
        const dz = d.position.z - carPos!.z;
        const localZ = dx * carForward!.x + dz * carForward!.z;
        if (localZ > -4.5 && localZ < 0.5) {
          const wakeFactor = Math.exp(-(localZ * localZ) / 8.0);
          d.velocity.x += carForward!.x * carSpeed * 0.18 * wakeFactor * dt;
          d.velocity.z += carForward!.z * carSpeed * 0.18 * wakeFactor * dt;
        }
      }

      d.velocity.y -= 19.8 * dt;
      const airDrag = Math.max(0, 1.0 - 0.65 * dt);
      d.velocity.x *= airDrag;
      d.velocity.z *= airDrag;
      d.position.addScaledVector(d.velocity, dt);

      d.rotation.x += d.angVel.x * dt;
      d.rotation.y += d.angVel.y * dt;
      d.rotation.z += d.angVel.z * dt;

      const floorY = this.floorAt(d.position) + 0.014;
      if (d.position.y <= floorY) {
        d.position.y = floorY;
        if (d.velocity.y < -1.2) {
          d.velocity.y *= -0.22;
        } else {
          d.velocity.y = 0;
        }
        const slideDamp = Math.exp(-4.8 * dt);
        d.velocity.x *= slideDamp;
        d.velocity.z *= slideDamp;

        // Settle pitch & roll flush onto the tarmac while spinning out around Y
        const flatRate = Math.min(1.0, dt * 14.0);
        d.rotation.x += (0 - d.rotation.x) * flatRate;
        d.rotation.z += (0 - d.rotation.z) * flatRate;
        d.angVel.x *= 0.45;
        d.angVel.z *= 0.45;
        d.angVel.y *= Math.exp(-5.0 * dt);
      }
    }

    let splinterIdx = 0;
    let flakeIdx = 0;
    let filamentIdx = 0;
    if (
      this.debrisList.length > 0 ||
      this.prevActiveSplinters > 0 ||
      this.prevActiveFlakes > 0 ||
      this.prevActiveFilaments > 0
    ) {
      for (let i = 0; i < this.debrisList.length; i++) {
        const d = this.debrisList[i];
        const fadeProgress = d.life / d.maxLife;
        const scale = Math.max(0.01, (1.0 - Math.pow(fadeProgress, 4) * 0.72) * d.scaleMult);
        this._debrisScale.set(scale, scale, scale);
        this._debrisEuler.set(d.rotation.x, d.rotation.y, d.rotation.z);
        this._debrisQuat.setFromEuler(this._debrisEuler);
        this._debrisMatrix.compose(d.position, this._debrisQuat, this._debrisScale);
        this._shardColorScratch.setHex(d.colorHex);

        const gClass = d.geomClass ?? 'splinter';
        if (gClass === 'flake' && flakeIdx < this.maxClassCapacity) {
          this.flakeMesh.setMatrixAt(flakeIdx, this._debrisMatrix);
          this.flakeMesh.setColorAt(flakeIdx, this._shardColorScratch);
          flakeIdx++;
        } else if (gClass === 'filament' && filamentIdx < this.maxClassCapacity) {
          this.filamentMesh.setMatrixAt(filamentIdx, this._debrisMatrix);
          this.filamentMesh.setColorAt(filamentIdx, this._shardColorScratch);
          filamentIdx++;
        } else if (splinterIdx < this.maxClassCapacity) {
          this.debrisMesh.setMatrixAt(splinterIdx, this._debrisMatrix);
          this.debrisMesh.setColorAt(splinterIdx, this._shardColorScratch);
          splinterIdx++;
        }
      }

      this._debrisMatrix.makeScale(0, 0, 0);
      this._debrisMatrix.setPosition(0, -999, 0);
      for (let i = splinterIdx; i < this.prevActiveSplinters; i++) {
        this.debrisMesh.setMatrixAt(i, this._debrisMatrix);
      }
      for (let i = flakeIdx; i < this.prevActiveFlakes; i++) {
        this.flakeMesh.setMatrixAt(i, this._debrisMatrix);
      }
      for (let i = filamentIdx; i < this.prevActiveFilaments; i++) {
        this.filamentMesh.setMatrixAt(i, this._debrisMatrix);
      }

      this.debrisMesh.count = splinterIdx;
      this.debrisMesh.instanceMatrix.needsUpdate = true;
      if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;

      this.flakeMesh.count = flakeIdx;
      this.flakeMesh.instanceMatrix.needsUpdate = true;
      if (this.flakeMesh.instanceColor) this.flakeMesh.instanceColor.needsUpdate = true;

      this.filamentMesh.count = filamentIdx;
      this.filamentMesh.instanceMatrix.needsUpdate = true;
      if (this.filamentMesh.instanceColor) this.filamentMesh.instanceColor.needsUpdate = true;
    }
    this.prevActiveSplinters = splinterIdx;
    this.prevActiveFlakes = flakeIdx;
    this.prevActiveFilaments = filamentIdx;

    // Layer 2b: Nomex honeycomb sandwich core chunks update (flush ground settling)
    for (let i = this.honeycombList.length - 1; i >= 0; i--) {
      const c = this.honeycombList[i];
      c.life += dt;
      if (c.life >= c.maxLife) {
        this.honeycombPool.push(c);
        this.honeycombList[i] = this.honeycombList[this.honeycombList.length - 1];
        this.honeycombList.pop();
        continue;
      }
      c.velocity.y -= 20.5 * dt;
      c.position.addScaledVector(c.velocity, dt);
      c.rotation.x += c.angVel.x * dt;
      c.rotation.y += c.angVel.y * dt;
      c.rotation.z += c.angVel.z * dt;
      const floorY = this.floorAt(c.position) + 0.016;
      if (c.position.y <= floorY) {
        c.position.y = floorY;
        if (c.velocity.y < -1.2) {
          c.velocity.y *= -0.22;
        } else {
          c.velocity.y = 0;
        }
        const slideDamp = Math.exp(-5.0 * dt);
        c.velocity.x *= slideDamp;
        c.velocity.z *= slideDamp;
        const flatRate = Math.min(1.0, dt * 14.0);
        c.rotation.x += (0 - c.rotation.x) * flatRate;
        c.rotation.z += (0 - c.rotation.z) * flatRate;
        c.angVel.x *= 0.45;
        c.angVel.z *= 0.45;
        c.angVel.y *= Math.exp(-5.2 * dt);
      }
    }
    if (this.honeycombMesh && (this.honeycombList.length > 0 || this.prevActiveHoneycomb > 0)) {
      const maxH = Math.max(this.honeycombList.length, this.prevActiveHoneycomb);
      for (let i = 0; i < maxH; i++) {
        if (i < this.honeycombList.length) {
          const c = this.honeycombList[i];
          const fade = c.life / c.maxLife;
          const sc = Math.max(0.01, (1.0 - Math.pow(fade, 4) * 0.65) * c.scaleMult);
          this._debrisScale.set(sc, sc, sc);
          this._debrisEuler.set(c.rotation.x, c.rotation.y, c.rotation.z);
          this._debrisQuat.setFromEuler(this._debrisEuler);
          this._debrisMatrix.compose(c.position, this._debrisQuat, this._debrisScale);
          this.honeycombMesh.setMatrixAt(i, this._debrisMatrix);
        } else {
          this._debrisMatrix.makeScale(0, 0, 0);
          this._debrisMatrix.setPosition(0, -999, 0);
          this.honeycombMesh.setMatrixAt(i, this._debrisMatrix);
        }
      }
      this.honeycombMesh.count = this.honeycombList.length;
      this.honeycombMesh.instanceMatrix.needsUpdate = true;
    }
    this.prevActiveHoneycomb = this.honeycombList.length;

    // --- 3. Update Impact Point Light & Specular Ground Glow ---
    if (this.impactLight && this.impactLight.intensity > 0.01) {
      this.impactLight.intensity = Math.max(0, this.impactLight.intensity - dt * 32.0);
    }

    if (this.groundGlowIntensity > 0.01) {
      this.groundGlowIntensity = Math.max(0, this.groundGlowIntensity - dt * 6.2);
      this.groundGlowMesh.visible = true;
      this.groundGlowMesh.position.set(this.groundGlowPos.x, this.floorAt(this.groundGlowPos) + 0.012, this.groundGlowPos.z);
      this.groundGlowMaterial.opacity = this.groundGlowIntensity * 0.31;
    } else {
      this.groundGlowMesh.visible = false;
    }

    // --- 4. Update Tarmac Scorch Marks (Smooth Alpha Fade-Out) ---
    for (let i = this.scorchList.length - 1; i >= 0; i--) {
      const sc = this.scorchList[i];
      sc.life += dt;
      if (sc.life >= sc.maxLife) {
        this.scorchPool.push(sc);
        this.scorchList[i] = this.scorchList[this.scorchList.length - 1];
        this.scorchList.pop();
      }
    }

    if (this.scorchList.length > 0 || this.prevActiveScorches > 0) {
      const maxActive = Math.max(this.scorchList.length, this.prevActiveScorches);
      for (let i = 0; i < maxActive; i++) {
        if (i < this.scorchList.length) {
          const sc = this.scorchList[i];
          const fade = Math.max(0, 1.0 - sc.life / sc.maxLife);
          const currentRadius = sc.radius * (0.9 + 0.1 * fade);

          this._scorchScale.set(currentRadius * 2, currentRadius * 2, 1);
          this._scorchEuler.set(-Math.PI / 2, 0, sc.rotation);
          this._scorchQuat.setFromEuler(this._scorchEuler);

          this._scorchPos.set(sc.x, 0.008, sc.z);
          this._scorchMatrix.compose(
            this._scorchPos,
            this._scorchQuat,
            this._scorchScale
          );
          this.scorchMesh.setMatrixAt(i, this._scorchMatrix);
        } else {
          this._scorchScale.set(0, 0, 0);
          this._scorchMatrix.makeScale(0, 0, 0);
          this._scorchMatrix.setPosition(0, -999, 0);
          this.scorchMesh.setMatrixAt(i, this._scorchMatrix);
        }
      }
      this.scorchMesh.count = this.scorchList.length;
      this.scorchMesh.instanceMatrix.needsUpdate = true;
    }
    this.prevActiveScorches = this.scorchList.length;

    // --- 5. Update Volumetric Smoke Puffs (GPU Instanced Attributes) ---
    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const p = this.smokePuffs[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.smokePool.push(p);
        this.smokePuffs[i] = this.smokePuffs[this.smokePuffs.length - 1];
        this.smokePuffs.pop();
        continue;
      }

      // Aerodynamic wake entrainment on smoke clouds
      if (hasCarAero) {
        const dx = p.position.x - carPos!.x;
        const dz = p.position.z - carPos!.z;
        const localZ = dx * carForward!.x + dz * carForward!.z;
        const localX = dx * carRightX + dz * carRightZ;

        if (localZ > -6.0 && localZ < 1.0 && Math.abs(localX) < 3.0) {
          const wakeFactor = Math.exp(-(localZ * localZ) / 12.0);
          const swirl = localX * 0.34 + Math.sin(p.rotation + localZ * 0.8) * 0.26;
          const across = swirl * carSpeed * wakeFactor * dt;
          p.velocity.x += carRightX * across + carForward!.x * carSpeed * 0.23 * wakeFactor * dt;
          p.velocity.z += carRightZ * across + carForward!.z * carSpeed * 0.23 * wakeFactor * dt;
          p.velocity.y += carSpeed * 0.16 * wakeFactor * dt;
        }
      }

      const drag = 1 - Math.exp(-(p.drag || 1.3) * dt);
      const eddy = this.smokeTime * 1.92 + p.rotation + p.position.x * 0.16 + p.position.z * 0.11;
      p.velocity.x += (0.84 + Math.cos(eddy) * 0.46 - p.velocity.x) * drag;
      p.velocity.z += (0.26 + Math.sin(eddy) * 0.52 - p.velocity.z) * drag;
      p.velocity.y += (p.buoyancy - p.velocity.y * 0.93 + 0.3 * Math.sin(eddy)) * dt;
      p.position.addScaledVector(p.velocity, dt);

      // Store each plume's own ground elevation for the fragment shader.
      p.ground = this.floorAt(p.position);
      if (p.position.y < p.ground + 0.06) {
        p.position.y = p.ground + 0.06;
        p.velocity.y = Math.max(0, p.velocity.y * 0.5);
      }
      p.rotation += p.rotationSpeed * dt * (0.77 - 0.52 * p.life / p.maxLife);
    }

    const activeSmoke = this.smokeInstGeo.instanceCount = this.smokePuffs.length;
    this.smokeTime += dt;
    if (this.smokeMaterial && this.smokeMaterial.uniforms.uTime) {
      this.smokeMaterial.uniforms.uTime.value = this.smokeTime;
    }
    if (activeSmoke > 0) {
      const updateLimit = activeSmoke;
      for (let i = 0; i < updateLimit; i++) {
        const pIdx = i * 3;
        const paramIdx = i * 4;
        const colIdx = i * 4;
        const vIdx = i * 3;

        const p = this.smokePuffs[i];
        this.smokeInstPos[pIdx] = p.position.x;
        this.smokeInstPos[pIdx + 1] = p.position.y;
        this.smokeInstPos[pIdx + 2] = p.position.z;

        const progress = p.life / p.maxLife;

        // Non-linear volumetric expansion: fast thermal pop, steady billow
        const growth = Math.pow(progress, p.growthExponent || 0.45);
        const currentSize = p.size + (p.maxSize - p.size) * growth;

        // Smooth attack / sustain / cubic fade-out
        let opacityEnvelope: number;
        if (progress < 0.042) {
          opacityEnvelope = (progress / 0.042);
        } else if (progress < 0.45) {
          opacityEnvelope = 1.0;
        } else {
          const decayT = (progress - 0.45) / 0.55;
          opacityEnvelope = Math.pow(1.0 - decayT, 1.6);
        }
        const currentOpacity = p.maxOpacity * opacityEnvelope;

        this.smokeInstParams[paramIdx] = currentSize;
        this.smokeInstParams[paramIdx + 1] = p.rotation;
        this.smokeInstParams[paramIdx + 2] = currentOpacity;
        this.smokeInstParams[paramIdx + 3] = progress;

        this.smokeInstColor[colIdx] = p.colorR;
        this.smokeInstColor[colIdx + 1] = p.colorG;
        this.smokeInstColor[colIdx + 2] = p.colorB;
        this.smokeInstColor[colIdx + 3] = p.ground ?? 0;

        this.smokeInstVel[vIdx] = p.velocity.x;
        this.smokeInstVel[vIdx + 1] = p.velocity.y;
        this.smokeInstVel[vIdx + 2] = p.velocity.z;
      }

      const posAttr = this.smokeInstGeo.getAttribute('aInstancePos') as THREE.InstancedBufferAttribute;
      const paramsAttr = this.smokeInstGeo.getAttribute('aInstanceParams') as THREE.InstancedBufferAttribute;
      const colAttr = this.smokeInstGeo.getAttribute('aInstanceColor') as THREE.InstancedBufferAttribute;
      const velAttr = this.smokeInstGeo.getAttribute('aInstanceVel') as THREE.InstancedBufferAttribute;

      posAttr.clearUpdateRanges();
      posAttr.addUpdateRange(0, updateLimit * 3);
      posAttr.needsUpdate = true;

      paramsAttr.clearUpdateRanges();
      paramsAttr.addUpdateRange(0, updateLimit * 4);
      paramsAttr.needsUpdate = true;

      colAttr.clearUpdateRanges();
      colAttr.addUpdateRange(0, updateLimit * 4);
      colAttr.needsUpdate = true;

      velAttr.clearUpdateRanges();
      velAttr.addUpdateRange(0, updateLimit * 3);
      velAttr.needsUpdate = true;
    }
  }

  /**
   * Initialize dynamic aerodynamic wingtip condensation vortex ribbon mesh
   */
  private initWingtipVortices(): void {
    const segments = 24; // 24 segments per wingtip
    const totalQuads = segments * 2;
    const totalVerts = totalQuads * 6;

    this.vortexPositions = new Float32Array(totalVerts * 3);
    this.vortexColors = new Float32Array(totalVerts * 4);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.vortexPositions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.vortexColors, 4));

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    this.vortexRibbonMesh = new THREE.Mesh(geo, mat);
    this.vortexRibbonMesh.frustumCulled = false;
    this.vortexRibbonMesh.visible = false;
    this.group.add(this.vortexRibbonMesh);

    for (let i = 0; i < 24; i++) {
      this.leftVortexHistory.push(new THREE.Vector3(0, -1000, 0));
      this.rightVortexHistory.push(new THREE.Vector3(0, -1000, 0));
    }
  }

  /**
   * Update aerodynamic wingtip condensation vortex ribbons trailing from rear wingtips
   * @param leftTip World position of left rear wingtip
   * @param rightTip World position of right rear wingtip
   * @param _rearDir Normalized rearward heading direction
   * @param speedKmh Vehicle speed in km/h
   */
  public updateWingtipVortices(
    leftTip: THREE.Vector3,
    rightTip: THREE.Vector3,
    _rearDir: THREE.Vector3,
    speedKmh: number,
    dt: number = 0.016
  ): void {
    if (speedKmh <= 115) {
      if (this.vortexRibbonMesh.visible) {
        this.vortexRibbonMesh.visible = false;
      }
      return;
    }

    this.vortexRibbonMesh.visible = true;
    this.vortexTime += dt;
    const intensity = Math.min(1.0, (speedKmh - 115) / 135);

    // Shift ring history
    for (let i = this.leftVortexHistory.length - 1; i > 0; i--) {
      this.leftVortexHistory[i].copy(this.leftVortexHistory[i - 1]);
      this.rightVortexHistory[i].copy(this.rightVortexHistory[i - 1]);
    }

    this.leftVortexHistory[0].copy(leftTip);
    this.rightVortexHistory[0].copy(rightTip);

    const halfRibbonW = 0.024; // 24mm razor-sharp aerodynamic filament
    let vertOffset = 0;

    const buildSideRibbon = (history: THREE.Vector3[], isRight: boolean) => {
      const segCount = history.length - 1;
      for (let s = 0; s < segCount; s++) {
        const p1 = history[s];
        const p2 = history[s + 1];

        if (p1.y < -500 || p2.y < -500) {
          for (let k = 0; k < 6; k++) {
            const vIdx = (vertOffset + k) * 3;
            const cIdx = (vertOffset + k) * 4;
            this.vortexPositions[vIdx] = 0;
            this.vortexPositions[vIdx + 1] = -1000;
            this.vortexPositions[vIdx + 2] = 0;
            this.vortexColors[cIdx + 3] = 0;
          }
          vertOffset += 6;
          continue;
        }

        const t = s / segCount;
        const fade = Math.pow(1.0 - t, 1.8) * intensity * 0.55;

        // Slight vortex spiral swirl
        const swirlAngle = this.vortexTime * 15.0 + s * 0.45 * (isRight ? 1 : -1);
        const swirlY = Math.sin(swirlAngle) * 0.015;
        const swirlX = Math.cos(swirlAngle) * 0.015;

        const p1L_x = p1.x - halfRibbonW + swirlX, p1L_y = p1.y + swirlY, p1L_z = p1.z;
        const p1R_x = p1.x + halfRibbonW + swirlX, p1R_y = p1.y + swirlY, p1R_z = p1.z;
        const p2L_x = p2.x - halfRibbonW, p2L_y = p2.y, p2L_z = p2.z;
        const p2R_x = p2.x + halfRibbonW, p2R_y = p2.y, p2R_z = p2.z;

        // Direct zero-allocation writes for the 6 quad vertices
        const v0 = vertOffset * 3;
        this.vortexPositions[v0] = p1L_x; this.vortexPositions[v0 + 1] = p1L_y; this.vortexPositions[v0 + 2] = p1L_z;
        const v1 = (vertOffset + 1) * 3;
        this.vortexPositions[v1] = p1R_x; this.vortexPositions[v1 + 1] = p1R_y; this.vortexPositions[v1 + 2] = p1R_z;
        const v2 = (vertOffset + 2) * 3;
        this.vortexPositions[v2] = p2R_x; this.vortexPositions[v2 + 1] = p2R_y; this.vortexPositions[v2 + 2] = p2R_z;
        const v3 = (vertOffset + 3) * 3;
        this.vortexPositions[v3] = p1L_x; this.vortexPositions[v3 + 1] = p1L_y; this.vortexPositions[v3 + 2] = p1L_z;
        const v4 = (vertOffset + 4) * 3;
        this.vortexPositions[v4] = p2R_x; this.vortexPositions[v4 + 1] = p2R_y; this.vortexPositions[v4 + 2] = p2R_z;
        const v5 = (vertOffset + 5) * 3;
        this.vortexPositions[v5] = p2L_x; this.vortexPositions[v5 + 1] = p2L_y; this.vortexPositions[v5 + 2] = p2L_z;

        for (let k = 0; k < 6; k++) {
          const cIdx = (vertOffset + k) * 4;
          // Luminous cyan-white aerodynamic condensation core
          this.vortexColors[cIdx] = 0.85;
          this.vortexColors[cIdx + 1] = 0.95;
          this.vortexColors[cIdx + 2] = 1.0;
          this.vortexColors[cIdx + 3] = fade;
        }

        vertOffset += 6;
      }
    };

    buildSideRibbon(this.leftVortexHistory, false);
    buildSideRibbon(this.rightVortexHistory, true);

    this.vortexRibbonMesh.geometry.attributes.position.needsUpdate = true;
    (this.vortexRibbonMesh.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  /**
   * Complete GPU resource cleanup
   */
  public dispose(): void {
    if (this.smokeTexture) this.smokeTexture.dispose();
    if (this.groundGlowTexture) this.groundGlowTexture.dispose();
    if (this.scorchTexture) this.scorchTexture.dispose();

    if (this.sparkMesh) {
      this.sparkMesh.geometry.dispose();
      (this.sparkMesh.material as THREE.Material).dispose();
    }
    if (this.smokeMesh) {
      this.smokeMesh.geometry.dispose();
      if (this.smokeMaterial) this.smokeMaterial.dispose();
    }
    if (this.debrisMesh) {
      this.debrisMesh.geometry.dispose();
      (this.debrisMesh.material as THREE.Material).dispose();
    }
    if (this.flakeMesh) {
      this.flakeMesh.geometry.dispose();
      (this.flakeMesh.material as THREE.Material).dispose();
    }
    if (this.filamentMesh) {
      this.filamentMesh.geometry.dispose();
      (this.filamentMesh.material as THREE.Material).dispose();
    }
    if (this.carbonTwillTexture) {
      this.carbonTwillTexture.dispose();
      this.carbonTwillTexture = null;
    }
    if (this.honeycombMesh) {
      this.honeycombMesh.geometry.dispose();
      (this.honeycombMesh.material as THREE.Material).dispose();
    }
    if (this.honeycombTexture) {
      this.honeycombTexture.dispose();
      this.honeycombTexture = null;
    }
    if (this.groundGlowMesh) {
      this.groundGlowMesh.geometry.dispose();
      this.groundGlowMaterial.dispose();
    }
    if (this.scorchMesh) {
      this.scorchMesh.geometry.dispose();
      (this.scorchMesh.material as THREE.Material).dispose();
    }
    if (this.vortexRibbonMesh) {
      this.vortexRibbonMesh.geometry.dispose();
      (this.vortexRibbonMesh.material as THREE.Material).dispose();
    }
    if (this.skidMesh) {
      this.skidMesh.geometry.dispose();
      (this.skidMesh.material as THREE.Material).dispose();
    }
  }
}
