import { RivalVoice, rivalGain } from './RivalVoice';
import type { AICarController } from '../ai/AICarController';
import type { VehiclePhysics } from '../physics/VehiclePhysics';
import type { BarcelonaRunoff } from '../circuits/barcelona/BarcelonaRunoff';
import { GravelAudio, GravelMix } from './GravelAudio';
import { V12Audio } from './V12Audio';
import { acousticRpm } from './V12Synth';
import { loadAuthenticSkidBuffer } from './skidAudioData';
import {
  BARRIER_MATERIAL_PROPS,
  BarrierMaterialType,
  ImpactZoneId,
} from '../collisions/CollisionMath';

export interface EngineAudioLayersState {
  base: boolean;
  v12: boolean;
  whistle: boolean;
  intake: boolean;
  engineFilter: boolean;
  dcBlock: boolean;
}

export class EngineSound {
  private ctx: AudioContext | null = null;
  private isMuted: boolean = false;
  private isEngineSoundEnabled: boolean = true;
  private isInitialized: boolean = false;

  // Master Graph
  private masterGain: GainNode | null = null;
  private masterDcBlocker: BiquadFilterNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private engineBusGain: GainNode | null = null;

  private player?: V12Audio;
  private voices: RivalVoice[] = [];
  private rivalSeen = 0;

  private windBuffer: AudioBuffer | null = null;
  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  private lastAudioUpdateTimestamp: number = 0;

  // Tire Skid & Drift Audio
  private bufferSkid: AudioBuffer | null = null;
  private sourceSkid: AudioBufferSourceNode | null = null;
  private skidGain: GainNode | null = null;
  private smoothSlipRatio: number = 0;
  private isSkidLoading: boolean = false;

  // Ancillary Audio Nodes
  private flatTireGain: GainNode | null = null;
  private flatTireFilter: BiquadFilterNode | null = null;
  private flatTireOsc: OscillatorNode | null = null;
  private flatTireThumpGain: GainNode | null = null;
  private lastHadPuncture: boolean = false;
  private crashBuffer: AudioBuffer | null = null;
  private carbonSnapBuffer: AudioBuffer | null = null;

  // Continuous Scrape / Carbon-on-Asphalt Audio Synth (Zero-GC persistent nodes)
  private scrapeBuffer: AudioBuffer | null = null;
  private scrapeSource: AudioBufferSourceNode | null = null;
  private scrapeBandpass: BiquadFilterNode | null = null;
  private scrapeGain: GainNode | null = null;
  private scrapeMetallicOsc: OscillatorNode | null = null;
  private scrapeMetallicGain: GainNode | null = null;
  private smoothScrapeIntensity: number = 0;

  // Live engine mix
  private layersState: EngineAudioLayersState = {
    base: true,
    v12: true,
    whistle: true,
    intake: true,
    engineFilter: true,
    dcBlock: true,
  };
  private soloLayer: keyof EngineAudioLayersState | 'all' | 'none' = 'all';

  constructor() {
    // Initialized on first user interaction
  }

  public init(): void {
    if (this.isInitialized && this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      // 1. Master Brickwall Limiter & Sub-audible DC Blocker (Ultra-fast 1ms attack prevents DAC clipping pops)
      this.masterLimiter = this.ctx.createDynamicsCompressor();
      this.masterLimiter.threshold.setValueAtTime(-1.0, this.ctx.currentTime);
      this.masterLimiter.knee.setValueAtTime(3.0, this.ctx.currentTime);
      this.masterLimiter.ratio.setValueAtTime(20.0, this.ctx.currentTime);
      this.masterLimiter.attack.setValueAtTime(0.001, this.ctx.currentTime); // 1ms true brickwall prevents any digital spike
      this.masterLimiter.release.setValueAtTime(0.08, this.ctx.currentTime);

      this.masterDcBlocker = this.ctx.createBiquadFilter();
      this.masterDcBlocker.type = 'highpass';
      this.masterDcBlocker.frequency.setValueAtTime(20.0, this.ctx.currentTime);
      this.masterDcBlocker.Q.setValueAtTime(0.707, this.ctx.currentTime);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.isMuted ? 0.0 : 1.0, this.ctx.currentTime);

      this.masterGain.connect(this.masterDcBlocker);
      this.masterDcBlocker.connect(this.masterLimiter);
      this.masterLimiter.connect(this.ctx.destination);

      // 2. Dedicated Engine Bus
      this.engineBusGain = this.ctx.createGain();
      this.engineBusGain.gain.setValueAtTime(this.isEngineSoundEnabled ? 1.0 : 0.0, this.ctx.currentTime);
      this.engineBusGain.connect(this.masterGain);

      this.player = new V12Audio(this.ctx, this.engineBusGain, 42012);
      this.voices.push(new RivalVoice(this.ctx, this.engineBusGain, 6123));
      this.applyMix();
      this.setupWindNodes();

      // 6. Setup Tire Skid & Ancillary Nodes
      this.skidGain = this.ctx.createGain();
      this.skidGain.gain.setValueAtTime(0.0000, this.ctx.currentTime);
      this.skidGain.connect(this.masterGain);

      this.setupFlatTireSound();
      this.prebakeCrashBuffer();
      this.setupScrapeNodes();
      this.loadSkidAudioAsync();

      this.isInitialized = true;
    } catch (e) {
      console.warn('Web Audio could not initialize automatically:', e);
    }
  }

  private createPinkNoiseBuffer(ctx: AudioContext, durationSeconds: number = 2.0): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const numSamples = Math.floor(sampleRate * durationSeconds);
    const buffer = ctx.createBuffer(2, numSamples, sampleRate);
    const fadeLen = 1024;
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < numSamples; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
        b6 = white * 0.115926;
      }
      // Seamless crossfade across the loop boundary to guarantee zero click
      for (let i = 0; i < fadeLen; i++) {
        const factor = i / fadeLen;
        const endSample = data[numSamples - fadeLen + i];
        data[i] = data[i] * factor + endSample * (1 - factor);
      }
    }
    return buffer;
  }

  private setupWindNodes(): void {
    if (!this.ctx || !this.engineBusGain) return;

    const t = this.ctx.currentTime;

    // 1. Aerodynamic Wind Rush Node
    this.windBuffer = this.createPinkNoiseBuffer(this.ctx);
    this.windSource = this.ctx.createBufferSource();
    this.windSource.buffer = this.windBuffer;
    this.windSource.loop = true;

    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.setValueAtTime(320, t);
    this.windFilter.Q.setValueAtTime(0.707, t);

    this.windGain = this.ctx.createGain();
    this.windGain.gain.setValueAtTime(0.0, t);

    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.engineBusGain);
    this.windSource.start(0);
  }

  private prebakeCrashBuffer(): void {
    if (!this.ctx) return;
    const sr = this.ctx.sampleRate;
    const crSize = Math.floor(sr * 0.45);
    this.crashBuffer = this.ctx.createBuffer(1, crSize, sr);
    const crData = this.crashBuffer.getChannelData(0);
    for (let i = 0; i < crSize; i++) {
      crData[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sr * 0.085));
    }

    // Short sharp fibrous carbon-weave snap buffer (~95 ms)
    const snapSize = Math.floor(sr * 0.095);
    this.carbonSnapBuffer = this.ctx.createBuffer(1, snapSize, sr);
    const snapData = this.carbonSnapBuffer.getChannelData(0);
    for (let i = 0; i < snapSize; i++) {
      const env = Math.exp(-i / (sr * 0.018));
      const crackle = (Math.random() > 0.72 ? 1.8 : 0.55) * (Math.random() * 2 - 1);
      snapData[i] = Math.max(-1, Math.min(1, crackle * env));
    }
  }

  private setupScrapeNodes(): void {
    if (!this.ctx || !this.masterGain) return;
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * 1.25);
    this.scrapeBuffer = this.ctx.createBuffer(1, len, sr);
    const data = this.scrapeBuffer.getChannelData(0);

    // Granular rough abrasion loop simulating asphalt aggregate & corrugated Armco seams
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      const roughnessGrain = 0.65 + 0.35 * Math.sin((i / sr) * 2 * Math.PI * 31.0);
      last = last * 0.38 + white * 0.62;
      data[i] = Math.max(-1, Math.min(1, (white * 0.58 + last * 0.42) * roughnessGrain));
    }

    this.scrapeBandpass = this.ctx.createBiquadFilter();
    this.scrapeBandpass.type = 'bandpass';
    this.scrapeBandpass.frequency.setValueAtTime(1200, this.ctx.currentTime);
    this.scrapeBandpass.Q.setValueAtTime(1.8, this.ctx.currentTime);

    this.scrapeGain = this.ctx.createGain();
    this.scrapeGain.gain.setValueAtTime(0.0, this.ctx.currentTime);

    this.scrapeSource = this.ctx.createBufferSource();
    this.scrapeSource.buffer = this.scrapeBuffer;
    this.scrapeSource.loop = true;
    this.scrapeSource.connect(this.scrapeBandpass);
    this.scrapeBandpass.connect(this.scrapeGain);
    this.scrapeGain.connect(this.masterGain);
    this.scrapeSource.start(0);

    // Subtle titanium / Armco harmonic ring layered during metallic scraping
    this.scrapeMetallicOsc = this.ctx.createOscillator();
    this.scrapeMetallicOsc.type = 'sawtooth';
    this.scrapeMetallicOsc.frequency.setValueAtTime(360, this.ctx.currentTime);

    this.scrapeMetallicGain = this.ctx.createGain();
    this.scrapeMetallicGain.gain.setValueAtTime(0.0, this.ctx.currentTime);

    this.scrapeMetallicOsc.connect(this.scrapeBandpass);
    this.scrapeMetallicOsc.connect(this.scrapeMetallicGain);
    this.scrapeMetallicGain.connect(this.masterGain);
    this.scrapeMetallicOsc.start(0);
  }

  private async loadSkidAudioAsync(): Promise<void> {
    if (!this.ctx || this.isSkidLoading) return;
    this.isSkidLoading = true;
    try {
      this.bufferSkid = await loadAuthenticSkidBuffer(this.ctx);
      this.setupSkidSourceNode();
    } catch (err) {
      console.warn('Could not load authentic skid buffer:', err);
    } finally {
      this.isSkidLoading = false;
    }
  }

  private setupSkidSourceNode(): void {
    if (!this.ctx || !this.bufferSkid) return;
    if (this.sourceSkid) {
      try { this.sourceSkid.stop(); this.sourceSkid.disconnect(); } catch {}
      this.sourceSkid = null;
    }

    this.sourceSkid = this.ctx.createBufferSource();
    this.sourceSkid.buffer = this.bufferSkid;
    this.sourceSkid.loop = true;
    this.sourceSkid.playbackRate.setValueAtTime(1.0, this.ctx.currentTime);

    if (!this.skidGain) {
      this.skidGain = this.ctx.createGain();
      this.skidGain.gain.setValueAtTime(0.0000, this.ctx.currentTime);
      if (this.masterGain) {
        this.skidGain.connect(this.masterGain);
      }
    }

    this.sourceSkid.connect(this.skidGain);
    this.sourceSkid.start(0);
  }

  private fadingFinish = false;

  public fadeFinish(): void {
    if (!this.masterGain || !this.ctx) return;
    const gain = this.masterGain.gain;
    const now = this.ctx.currentTime;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(0, now, .56);
    this.fadingFinish = true;
  }

  public resume(): void {
    if (this.fadingFinish && this.masterGain && this.ctx) {
      const gain = this.masterGain.gain;
      gain.cancelScheduledValues(this.ctx.currentTime);
      gain.setTargetAtTime(this.isMuted ? 0 : 1, this.ctx.currentTime, .02);
      this.fadingFinish = false;
    }
    if (!this.isInitialized) {
      this.init();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this.engineBusGain && this.ctx) {
      try {
        this.engineBusGain.gain.setValueAtTime(this.isEngineSoundEnabled ? 1.0 : 0.0, this.ctx.currentTime);
      } catch {}
    }
  }

  /**
   * Main audio frame update for the Player Car
   */
  public update(
    rpm: number,
    throttle: number,
    slipRatio: number,
    speedMs: number,
    engineHealth: number = 1.0,
    isDrifting: boolean = false,
    gear: number = 1,
    isBraking: boolean = false
  ): void {
    if (!this.isInitialized || !this.ctx || this.isMuted || !this.isEngineSoundEnabled) return;

    const now = performance.now();
    const currentTime = this.ctx.currentTime;
    const speedKmh = speedMs * 3.6;

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastAudioUpdateTimestamp) * 0.001));
    this.lastAudioUpdateTimestamp = now;
    const schedTime = currentTime;
    if (this.player) {
      const f = this.player.frame;
      f.rpm = acousticRpm(rpm);
      f.throttle = throttle;
      f.health = engineHealth;
      f.gear = gear;
      f.speed = speedMs;
      f.braking = isBraking;
      this.player.send();
    }
    if (this.rivalSeen && (!rpm || now - this.rivalSeen > 350)) this.silenceRival();

    if (this.windGain && this.windFilter) {
      let targetWindVol = 0.0;
      let targetWindFreq = 300;
      if (speedKmh > 75.0 && this.soloLayer === 'all') {
        const windNorm = Math.min(1.0, (speedKmh - 75.0) / 240.0);
        targetWindVol = Math.pow(windNorm, 1.35) * 0.14;
        targetWindFreq = 320 + Math.pow(windNorm, 1.15) * 720; // 320 Hz -> 1040 Hz
      }
      this.windGain.gain.setTargetAtTime(this.isEngineSoundEnabled ? targetWindVol : 0.0, schedTime, 0.040);
      this.windFilter.frequency.setTargetAtTime(targetWindFreq, schedTime, 0.040);
    }

    // =========================================================================
    // Tire skid and drift
    const effectiveSlip = Math.max(slipRatio, isDrifting ? 0.45 : 0.0);
    const slipAlpha = 1.0 - Math.exp(-22.0 * dt);
    this.smoothSlipRatio += (effectiveSlip - this.smoothSlipRatio) * slipAlpha;

    if (this.skidGain) {
      let targetSkidVol = 0.0;
      let targetSkidPitch = 1.0;

      if (this.smoothSlipRatio > 0.10 && speedMs > 2.0) {
        const slipIntensity = Math.min(1.0, (this.smoothSlipRatio - 0.10) / 0.40);
        const speedIntensity = Math.min(1.0, (speedMs - 2.0) / 7.0);

        targetSkidVol = Math.pow(slipIntensity, 1.10) * speedIntensity * 0.68;
        targetSkidPitch = 0.95 + 0.08 * slipIntensity;
      }

      this.skidGain.gain.setTargetAtTime(targetSkidVol, schedTime, 0.028);
      if (this.sourceSkid) {
        this.sourceSkid.playbackRate.setTargetAtTime(targetSkidPitch, schedTime, 0.028);
      }
    }
  }

  /**
   * 3D Spatial Audio Update for AI Rival Car
   */
  public updateRival(
    rivalPos: { x: number; y: number; z: number },
    playerPos: { x: number; y: number; z: number },
    playerYaw: number,
    rivalRpm: number,
    rivalGear: number = 1,
    rivalSpeedMs: number = 0,
    dt = 1 / 120
  ): void {
    if (!this.isInitialized || !this.isEngineSoundEnabled || this.isMuted) return;
    this.voices[1]?.silence();
    const dx = rivalPos.x - playerPos.x,
      dz = rivalPos.z - playerPos.z;
    this.voices[0]?.update(
      'online',
      dx,
      dz,
      playerYaw,
      rivalRpm,
      rivalGear,
      rivalSpeedMs,
      dt,
      rivalGain(Math.hypot(dx, dz))
    );
    this.rivalSeen = performance.now();
  }

  // Two spatial voices at most, with hysteresis and a shared gain budget.
  public updateGrid(cars: readonly AICarController[], player: VehiclePhysics, dt: number, level: number) {
    if (!this.isInitialized || !this.ctx || !this.engineBusGain || !this.isEngineSoundEnabled || this.isMuted)
      return;
    if (level <= 0 || !cars.length) {
      this.silenceRival();
      return;
    }
    const a = this.voices[0];
    if (cars.length > 1 && !this.voices[1]) {
      const b = new RivalVoice(this.ctx, this.engineBusGain, 9173);
      b.synth.frame.mix = a.synth.frame.mix;
      this.voices.push(b);
    }
    const b = this.voices[1];
    let first: AICarController | undefined, second: AICarController | undefined;
    let near = Infinity,
      next = Infinity;
    for (const car of cars) {
      const p = car.physics.position;
      const d = Math.hypot(p.x - player.position.x, p.z - player.position.z);
      if (car.retired || d >= 90 || !car.physics.rpm) continue;
      const rank = d - (car.team.id === a.id || car.team.id === b?.id ? 3 : 0);
      if (rank < near) {
        second = first;
        next = near;
        first = car;
        near = rank;
      } else if (rank < next) {
        second = car;
        next = rank;
      }
    }
    if (b && (first?.team.id === b.id || second?.team.id === a.id)) {
      const swap = first;
      first = second;
      second = swap;
    }
    const left = first
      ? rivalGain(
          Math.hypot(
            first.physics.position.x - player.position.x,
            first.physics.position.z - player.position.z
          )
        )
      : 0;
    const right = second
      ? rivalGain(
          Math.hypot(
            second.physics.position.x - player.position.x,
            second.physics.position.z - player.position.z
          )
        )
      : 0;
    const scale = Math.min(1, level) * Math.min(1, 0.18 / Math.max(0.001, left + right));
    for (let i = 0; i < this.voices.length; i++) {
      const car = i ? second : first;
      if (!car) {
        this.voices[i].silence();
        continue;
      }
      const p = car.physics;
      this.voices[i].update(
        car.team.id,
        p.position.x - player.position.x,
        p.position.z - player.position.z,
        player.yaw,
        p.rpm,
        p.gear,
        p.speed,
        dt,
        (i ? right : left) * scale,
        car.currentInputs.throttle,
        car.currentInputs.brake
      );
    }
    this.rivalSeen = performance.now();
  }

  private silenceRival(): void {
    this.rivalSeen = 0;
    for (const v of this.voices) v.silence();
  }

  public triggerBackfire(_isHighRpm = false): void {
    if (this.player && this.isEngineSoundEnabled && !this.isMuted) {
      this.player.frame.bang++;
      this.player.send();
    }
  }

  public updateScrape(
    intensity: number,
    speedKmh: number,
    material: BarrierMaterialType = 'concrete_armco'
  ): void {
    if (!this.isInitialized || !this.ctx || !this.scrapeGain || !this.scrapeBandpass || !this.scrapeSource) {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.isMuted || !this.isEngineSoundEnabled || intensity <= 0.015) {
      this.smoothScrapeIntensity += (0 - this.smoothScrapeIntensity) * 0.35;
      this.scrapeGain.gain.setTargetAtTime(0.0, now, 0.045);
      this.scrapeMetallicGain?.gain.setTargetAtTime(0.0, now, 0.045);
      return;
    }

    const props = BARRIER_MATERIAL_PROPS[material];
    const clamped = Math.min(1.0, Math.max(0.0, intensity));
    this.smoothScrapeIntensity += (clamped - this.smoothScrapeIntensity) * 0.4;

    const speedFactor = Math.min(1.8, Math.max(0.35, speedKmh / 140));
    const freq = props.scrapeCenterHz * (0.72 + speedFactor * 0.55);

    this.scrapeBandpass.frequency.setTargetAtTime(Math.min(4200, freq), now, 0.03);
    this.scrapeBandpass.Q.setTargetAtTime(props.scrapeQ, now, 0.04);
    this.scrapeSource.playbackRate.setTargetAtTime(0.70 + speedFactor * 0.75, now, 0.04);

    // Master scraping gain kept balanced so it feels intense without clipping
    const gainLevel = this.smoothScrapeIntensity * (0.20 + props.scrapeMetallicMix * 0.08);
    this.scrapeGain.gain.setTargetAtTime(gainLevel, now, 0.025);

    if (this.scrapeMetallicOsc && this.scrapeMetallicGain) {
      const ringHz = 280 + speedFactor * 420 + (props.scrapeMetallicMix * 240);
      this.scrapeMetallicOsc.frequency.setTargetAtTime(ringHz, now, 0.035);
      this.scrapeMetallicGain.gain.setTargetAtTime(
        this.smoothScrapeIntensity * props.scrapeMetallicMix * 0.045,
        now,
        0.03
      );
    }
  }

  public triggerCrash(
    impactForce: number,
    material: BarrierMaterialType = 'concrete_armco',
    _zoneId?: ImpactZoneId
  ): void {
    if (!this.isInitialized || !this.ctx || this.isMuted || !this.masterGain) return;

    const t = this.ctx.currentTime;
    const normalizedForce = Math.min(1.0, Math.max(0.12, impactForce / 32));

    // 1. Structural chassis thump tuned per barrier material
    const osc = this.ctx.createOscillator();
    osc.type = material === 'tire_wall' ? 'sine' : 'triangle';

    let startHz = 138;
    let endHz = 30;
    let thumpDur = 0.34;
    let thumpGainScale = 0.65;
    let filterType: BiquadFilterType = 'bandpass';
    let filterHz = 950;
    let filterQ = 1.9;
    let noiseGainScale = 0.78;

    if (material === 'tecpro') {
      startHz = 96;
      endHz = 26;
      thumpDur = 0.42;
      thumpGainScale = 0.78;
      filterType = 'lowpass';
      filterHz = 420;
      filterQ = 0.8;
      noiseGainScale = 0.48;
    } else if (material === 'tire_wall') {
      startHz = 115;
      endHz = 42;
      thumpDur = 0.32;
      thumpGainScale = 0.72;
      filterType = 'lowpass';
      filterHz = 620;
      filterQ = 1.1;
      noiseGainScale = 0.42;
    } else if (material === 'wood_tree') {
      startHz = 128;
      endHz = 34;
      thumpDur = 0.30;
      thumpGainScale = 0.75;
      filterType = 'bandpass';
      filterHz = 540;
      filterQ = 1.3;
      noiseGainScale = 0.68;
    } else if (material === 'catch_fence') {
      startHz = 195;
      endHz = 65;
      thumpDur = 0.28;
      thumpGainScale = 0.50;
      filterType = 'bandpass';
      filterHz = 2250;
      filterQ = 3.2;
      noiseGainScale = 0.85;
    } else if (material === 'carbon_f1') {
      startHz = 165;
      endHz = 44;
      thumpDur = 0.24;
      thumpGainScale = 0.58;
      filterType = 'bandpass';
      filterHz = 1480;
      filterQ = 2.0;
      noiseGainScale = 0.82;
    }

    osc.frequency.setValueAtTime(startHz, t);
    osc.frequency.exponentialRampToValueAtTime(endHz, t + thumpDur);

    const oscGain = this.ctx.createGain();
    oscGain.gain.setValueAtTime(0.001, t);
    oscGain.gain.linearRampToValueAtTime(normalizedForce * thumpGainScale, t + 0.005);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + thumpDur + 0.04);

    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + thumpDur + 0.06);

    // 2. Material impact noise body
    if (this.crashBuffer) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.crashBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(filterHz * (0.85 + normalizedForce * 0.35), t);
      filter.Q.setValueAtTime(filterQ, t);

      const noiseGain = this.ctx.createGain();
      noiseGain.gain.setValueAtTime(0.001, t);
      noiseGain.gain.linearRampToValueAtTime(normalizedForce * noiseGainScale, t + 0.004);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, t + 0.38);

      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(this.masterGain);

      noise.start(t);
      noise.stop(t + 0.42);
    }

    // 3. Dry fibrous carbon delamination crackle bursts (carbon-on-carbon, Armco & hard tree impacts)
    if (
      this.carbonSnapBuffer &&
      (material === 'carbon_f1' || material === 'concrete_armco' || material === 'wood_tree' || material === 'catch_fence')
    ) {
      const bursts = normalizedForce > 0.55 ? 3 : 2;
      for (let b = 0; b < bursts; b++) {
        const delay = b * (0.022 + Math.random() * 0.024);
        const snap = this.ctx.createBufferSource();
        snap.buffer = this.carbonSnapBuffer;
        snap.playbackRate.setValueAtTime(0.9 + Math.random() * 0.45, t + delay);

        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(material === 'carbon_f1' ? 1650 : 1200, t + delay);

        const snapGain = this.ctx.createGain();
        const peak = normalizedForce * (material === 'carbon_f1' ? 0.55 : 0.34) * (1 - b * 0.22);
        snapGain.gain.setValueAtTime(0.001, t + delay);
        snapGain.gain.linearRampToValueAtTime(peak, t + delay + 0.003);
        snapGain.gain.exponentialRampToValueAtTime(0.001, t + delay + 0.088);

        snap.connect(hp);
        hp.connect(snapGain);
        snapGain.connect(this.masterGain);

        snap.start(t + delay);
        snap.stop(t + delay + 0.095);
      }
    }
  }

  public triggerTireBlowout(): void {
    if (!this.isInitialized || !this.ctx || this.isMuted || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const pulseCount = 6;
    for (let p = 0; p < pulseCount; p++) {
      const pt = t + p * 0.038;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1400 + Math.random() * 400, pt);
      osc.frequency.exponentialRampToValueAtTime(350, pt + 0.03);

      gain.gain.setValueAtTime(0.001, pt);
      gain.gain.linearRampToValueAtTime(0.22, pt + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, pt + 0.035);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(pt);
      osc.stop(pt + 0.04);
    }
  }

  private setupFlatTireSound(): void {
    if (!this.ctx || !this.masterGain) return;

    this.flatTireFilter = this.ctx.createBiquadFilter();
    this.flatTireFilter.type = 'bandpass';
    this.flatTireFilter.frequency.setValueAtTime(450, this.ctx.currentTime);
    this.flatTireFilter.Q.setValueAtTime(2.5, this.ctx.currentTime);

    this.flatTireGain = this.ctx.createGain();
    this.flatTireGain.gain.setValueAtTime(0, this.ctx.currentTime);
    this.flatTireFilter.connect(this.flatTireGain);
    this.flatTireGain.connect(this.masterGain);

    this.flatTireThumpGain = this.ctx.createGain();
    this.flatTireThumpGain.gain.setValueAtTime(0, this.ctx.currentTime);
    this.flatTireThumpGain.connect(this.masterGain);
  }

  private runoffSound?: { source: AudioBufferSourceNode; gain: GainNode; tone: BiquadFilterNode };

  private gravelLoad?: AbortController;
  private gravelBuffer?: AudioBuffer;
  private gravelAudio?: GravelAudio;
  private gravelRelease = 0;
  private readonly gravelMix = new GravelMix();
  private rolling = false;

  // Preload once on entering a circuit with loose surfaces, outside the
  // physics loop. The procedural rolling sound also covers offline loads.
  private async preloadGravel(ctx: AudioContext) {
    const request = new AbortController();
    this.gravelLoad = request;
    try {
      const response = await fetch(new URL('./gravel.wav', import.meta.url), { signal: request.signal });
      if (!response.ok) return;
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      if (!request.signal.aborted && this.ctx === ctx) this.gravelBuffer = buffer;
    } catch {
      // The rolling sound retains wheelspin if the sample is unavailable.
    }
  }

  public silenceRunoff() {
    this.gravelAudio?.dispose();
    this.gravelAudio = undefined;
    this.gravelRelease = 0;
    if (this.rolling && this.ctx) this.runoffSound?.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.015);
    this.rolling = false;
  }

  public updateRunoff(surface: BarcelonaRunoff, speed: number) {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain || this.isMuted || !this.isEngineSoundEnabled) return;
    if (!this.gravelLoad) void this.preloadGravel(ctx);
    const gravel = surface.gravel;
    const grass = surface.loose - gravel;
    const left = surface.wheels[2], right = surface.wheels[3];
    const spin = 0.5 * (left.spin + right.spin);
    if (speed < 0.01) speed = 0;
    const mix = this.gravelBuffer && gravel ? this.gravelMix : undefined;
    mix?.read(surface, speed);
    if (this.gravelBuffer && mix?.churn) {
      this.gravelAudio ??= new GravelAudio(this.masterGain, this.gravelBuffer);
      this.gravelAudio.update(mix);
      this.gravelRelease = ctx.currentTime + 0.65;
    } else if (this.gravelAudio) {
      this.gravelAudio.release();
      if (ctx.currentTime >= this.gravelRelease) {
        this.gravelAudio.dispose();
        this.gravelAudio = undefined;
      }
    }

    // Keep the original bed for rolling and grass. Avoid counting rear
    // wheelspin twice when the dedicated low-speed gravel mix is audible.
    speed += 12 * spin * (1 - (mix?.blend ?? 0));
    const intensity = Math.min(1, speed / 32) * (gravel + grass * 0.34);
    if (!intensity && !this.rolling) return;
    this.rolling = intensity > 0;
    if (!this.runoffSound && this.rolling) {
      const source = ctx.createBufferSource(), gain = ctx.createGain(), tone = ctx.createBiquadFilter();
      const rate = ctx.sampleRate, buffer = ctx.createBuffer(1, rate * 3, rate);
      const data = buffer.getChannelData(0);
      let low = 0;
      for (let i = 0; i < data.length; i++) {
        low += (Math.random() * 2 - 1 - low) * 0.055;
        data[i] = low * 1.3;
      }
      for (let i = 0; i < data.length; i += Math.ceil(rate * (0.001 + Math.random() ** 2 * 0.018))) {
        const f = 2 * Math.PI * (360 + Math.random() * 3200) / rate;
        const level = 0.08 + 0.59 * Math.random() ** 3;
        for (let j = 0; j < rate * 0.019 && i + j < data.length; j++) {
          data[i + j] += level * Math.exp(-320 * j / rate) * (Math.sin(f * j) + Math.random() - 0.5);
        }
      }
      source.buffer = buffer;
      source.loop = true;
      tone.type = 'lowpass';
      gain.gain.value = 0;
      source.connect(tone).connect(gain).connect(this.masterGain);
      source.start();
      this.runoffSound = { source, gain, tone };
    }
    if (!this.runoffSound) return;
    const { source, gain, tone } = this.runoffSound;
    gain.gain.setTargetAtTime(0.75 * Math.sqrt(intensity), ctx.currentTime, 0.065);
    tone.frequency.setTargetAtTime(470 + gravel * 6100, ctx.currentTime, 0.06);
    source.playbackRate.setTargetAtTime(0.52 + Math.min(1.18, speed / 53), ctx.currentTime, 0.08);
  }

  public updateFlatTireSound(hasPuncture: boolean, speedMs: number): void {
    if (!this.isInitialized || !this.ctx || this.isMuted) return;
    if (!hasPuncture && !this.lastHadPuncture) return;
    this.lastHadPuncture = hasPuncture;

    const t = this.ctx.currentTime;
    const safeTime = t + 0.015;
    const speedKmh = speedMs * 3.6;

    if (hasPuncture && speedKmh > 2.0) {
      if (!this.flatTireOsc && this.ctx) {
        this.flatTireOsc = this.ctx.createOscillator();
        this.flatTireOsc.type = 'sawtooth';
        this.flatTireOsc.frequency.setValueAtTime(14, safeTime);
        const thumpFilter = this.ctx.createBiquadFilter();
        thumpFilter.type = 'lowpass';
        thumpFilter.frequency.setValueAtTime(160, safeTime);
        this.flatTireOsc.connect(thumpFilter);
        if (this.flatTireThumpGain) thumpFilter.connect(this.flatTireThumpGain);
        this.flatTireOsc.start();
      }

      const flapFreq = Math.max(3, Math.min(35, speedMs * 2.8));
      const targetGain = Math.min(0.65, 0.15 + (speedKmh / 50.0) * 0.45);

      if (this.flatTireOsc) {
        this.flatTireOsc.frequency.linearRampToValueAtTime(flapFreq, safeTime);
      }
      if (this.flatTireThumpGain) {
        this.flatTireThumpGain.gain.linearRampToValueAtTime(targetGain, safeTime);
      }
    } else {
      if (this.flatTireThumpGain) {
        this.flatTireThumpGain.gain.linearRampToValueAtTime(0, safeTime);
      }
    }
  }

  public triggerPitChime(): void {
    if (!this.isInitialized || !this.ctx || this.isMuted) return;

    const notes = [523.25, 659.25, 783.99, 1046.5];
    const t = this.ctx.currentTime;

    notes.forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + idx * 0.08);

      gain.gain.setValueAtTime(0.001, t + idx * 0.08);
      gain.gain.linearRampToValueAtTime(0.2, t + idx * 0.08 + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.08 + 0.25);

      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(t + idx * 0.08);
      osc.stop(t + idx * 0.08 + 0.3);
    });
  }

  public triggerPitRadio(_cue: 'box' | 'tyres' | 'go' | 'puncture'): void {
    return;
  }

  /**
   * FIA Stewards Penalty Alert Tone (Distinct two-tone authoritative chime: 880Hz -> 659.25Hz)
   */
  public triggerPenaltyAlertTone(): void {
    if (!this.isInitialized || !this.ctx || this.isMuted || !this.masterGain) return;
    const t = this.ctx.currentTime;

    const osc1 = this.ctx.createOscillator();
    const gain1 = this.ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(880, t);
    gain1.gain.setValueAtTime(0.001, t);
    gain1.gain.linearRampToValueAtTime(0.30, t + 0.015);
    gain1.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc1.connect(gain1);
    gain1.connect(this.masterGain);
    osc1.start(t);
    osc1.stop(t + 0.20);

    const osc2 = this.ctx.createOscillator();
    const gain2 = this.ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(659.25, t + 0.14);
    gain2.gain.setValueAtTime(0.001, t + 0.14);
    gain2.gain.linearRampToValueAtTime(0.35, t + 0.155);
    gain2.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    osc2.connect(gain2);
    gain2.connect(this.masterGain);
    osc2.start(t + 0.14);
    osc2.stop(t + 0.45);
  }

  public triggerPneumaticJack(_isUp: boolean): void {
    if (!this.isInitialized || !this.ctx || this.isMuted || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(_isUp ? 280 : 210, t);
    osc.frequency.exponentialRampToValueAtTime(80, t + 0.18);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.18, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.20);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.22);
  }

  public triggerWheelGunRattle(): void {
    if (!this.isInitialized || !this.ctx || this.isMuted || !this.masterGain) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 4; i++) {
      const pt = t + i * 0.028;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(650 + Math.random() * 200, pt);
      osc.frequency.exponentialRampToValueAtTime(180, pt + 0.024);
      gain.gain.setValueAtTime(0.001, pt);
      gain.gain.linearRampToValueAtTime(0.20, pt + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.001, pt + 0.025);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(pt);
      osc.stop(pt + 0.028);
    }
  }

  public isEngineSoundOn(): boolean {
    return this.isEngineSoundEnabled;
  }

  public setEngineSoundEnabled(enabled: boolean): void {
    this.isEngineSoundEnabled = enabled;
    if (!enabled) this.silenceRunoff();
    if (this.ctx && this.engineBusGain) {
      const t = this.ctx.currentTime;
      this.engineBusGain.gain.setTargetAtTime(enabled ? 1.0 : 0.0, t + 0.005, 0.020);

      if (!enabled) {
        this.silenceRival();
        this.skidGain?.gain.setTargetAtTime(0, t, 0.020);
        this.windGain?.gain.setTargetAtTime(0, t, 0.020);
      }
    }
  }

  public toggleEngineSound(): boolean {
    this.setEngineSoundEnabled(!this.isEngineSoundEnabled);
    return this.isEngineSoundEnabled;
  }

  // Live engine mix
  public getLayersState(): EngineAudioLayersState {
    return { ...this.layersState };
  }

  public getSoloLayer(): keyof EngineAudioLayersState | 'all' | 'none' {
    return this.soloLayer;
  }

  public setSoloLayer(layer: keyof EngineAudioLayersState | 'all' | 'none'): void {
    this.soloLayer = layer;
    for (const key of ['base', 'v12', 'intake', 'whistle'] as const) {
      this.layersState[key] = layer === 'all' || key === layer;
    }
    if (!this.isEngineSoundEnabled) this.setEngineSoundEnabled(true);
    this.applyMix();
  }

  public toggleLayer(layer: keyof EngineAudioLayersState): void {
    const s = this.layersState;
    s[layer] = !s[layer];
    if (layer !== 'engineFilter' && layer !== 'dcBlock') {
      const active = (['base', 'v12', 'intake', 'whistle'] as const).filter(key => s[key]);
      this.soloLayer = !active.length ? 'none' : active.length === 1 ? active[0] : 'all';
    }
    this.applyMix();
  }

  private applyMix(): void {
    const s = this.layersState;
    const mix = +s.base | (+s.v12 << 1) | (+s.intake << 2) | (+s.whistle << 3) | (+s.engineFilter << 4);
    for (const voice of [this.player, ...this.voices.map((v) => v.synth)]) {
      if (!voice) continue;
      voice.frame.mix = mix;
      voice.send();
    }
    if (this.masterDcBlocker && this.ctx) {
      this.masterDcBlocker.frequency.setTargetAtTime(s.dcBlock ? 20 : 0, this.ctx.currentTime, 0.02);
    }
  }

  public toggleMute(): boolean {
    this.isMuted = !this.isMuted;
    if (this.isMuted) this.silenceRunoff();
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.masterGain.gain.linearRampToValueAtTime(this.isMuted ? 0 : 1.0, this.ctx.currentTime + 0.020);
    }
    return this.isMuted;
  }

  public getMuted(): boolean {
    return this.isMuted;
  }

  public pause(): void {
    this.silenceRunoff();
    if (this.engineBusGain && this.ctx) {
      try {
        this.engineBusGain.gain.setValueAtTime(0.0, this.ctx.currentTime);
        this.scrapeGain?.gain.setValueAtTime(0.0, this.ctx.currentTime);
        this.scrapeMetallicGain?.gain.setValueAtTime(0.0, this.ctx.currentTime);
      } catch {}
    }
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  public dispose(): void {
    try {
      this.gravelLoad?.abort();
      this.gravelLoad = undefined;
      this.gravelBuffer = undefined;
      this.silenceRunoff();
      this.runoffSound?.source.stop();
      this.runoffSound?.source.disconnect();
      this.runoffSound?.gain.disconnect();
      this.runoffSound?.tone.disconnect();
      this.runoffSound = undefined;
      this.player?.dispose();
      for (const v of this.voices) v.dispose();
      this.voices = [];
      this.rivalSeen = 0;
      this.windSource?.stop(); this.windSource?.disconnect();
      this.sourceSkid?.stop(); this.sourceSkid?.disconnect();
      this.skidGain?.disconnect();
      this.windGain?.disconnect();
      this.flatTireOsc?.stop(); this.flatTireOsc?.disconnect();
      this.scrapeSource?.stop(); this.scrapeSource?.disconnect();
      this.scrapeMetallicOsc?.stop(); this.scrapeMetallicOsc?.disconnect();
      this.scrapeBandpass?.disconnect();
      this.scrapeGain?.disconnect();
      this.scrapeMetallicGain?.disconnect();
      this.engineBusGain?.disconnect();
      this.masterGain?.disconnect();
      this.masterDcBlocker?.disconnect();
      this.masterLimiter?.disconnect();
    } catch {}

    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.isInitialized = false;
  }
}
