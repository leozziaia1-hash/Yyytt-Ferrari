/**
 * WallScuffSystem.ts - Pooled Persistent Barrier Scuff & Paint-Transfer Decal System
 *
 * Projects lightweight feathered carbon/rubber/livery scrape streaks onto impacted track barriers
 * using a fixed FIFO mesh pool (zero per-impact GPU allocations, zero z-fighting via normal offset
 * and polygonOffset).
 */

import * as THREE from 'three';
import { BarrierMaterialType } from '../collisions/CollisionMath';
import { computeWallScuffTransform } from './CarbonFractureMath';
import { createWallScuffTexture } from './CarbonFractureTextures';

interface ScuffEntry {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
}

export class WallScuffSystem {
  public readonly group = new THREE.Group();
  private readonly texture: THREE.CanvasTexture;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly pool: ScuffEntry[] = [];
  private cursor = 0;
  private readonly maxScuffs: number;
  private lastStampTime = 0;
  private lastStampX = 0;
  private lastStampZ = 0;
  private readonly liveryColor = new THREE.Color('#cc0022');
  private readonly carbonColor = new THREE.Color('#1d2026');
  private readonly _tintColor = new THREE.Color();

  constructor(maxScuffs: number = 48) {
    this.group.name = 'WallScuffSystem';
    this.maxScuffs = Math.max(12, Math.min(96, maxScuffs));
    this.texture = createWallScuffTexture();
    this.geometry = new THREE.PlaneGeometry(1, 1);

    for (let i = 0; i < this.maxScuffs; i++) {
      const material = new THREE.MeshBasicMaterial({
        map: this.texture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.geometry, material);
      mesh.visible = false;
      mesh.renderOrder = 2;
      this.group.add(mesh);
      this.pool.push({ mesh, material });
    }
  }

  public setLiveryColor(hex: string): void {
    try {
      this.liveryColor.set(hex);
    } catch {
      // Keep previous valid color on malformed hex
    }
  }

  /**
   * Stamps a barrier scrape/paint-transfer decal at the contact point (distance & time throttled).
   */
  public addScuff(
    contactX: number,
    contactY: number,
    contactZ: number,
    normalX: number,
    normalZ: number,
    tangVx: number,
    tangVz: number,
    impactKmh: number,
    material: BarrierMaterialType
  ): void {
    if (material === 'wood_tree' || material === 'carbon_f1') return;

    const now = performance.now();
    const distSq = (contactX - this.lastStampX) ** 2 + (contactZ - this.lastStampZ) ** 2;
    if (now - this.lastStampTime < 110 && distSq < 0.85) return;

    this.lastStampTime = now;
    this.lastStampX = contactX;
    this.lastStampZ = contactZ;

    const t = computeWallScuffTransform(
      contactX,
      contactY,
      contactZ,
      normalX,
      normalZ,
      tangVx,
      tangVz,
      impactKmh,
      material
    );

    const entry = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.maxScuffs;

    entry.mesh.position.set(t.x, t.y, t.z);
    entry.mesh.rotation.set(0, t.rotY, (Math.random() - 0.5) * 0.08);
    entry.mesh.scale.set(t.length, t.height, 1);

    if (t.usePaintTransfer) {
      this._tintColor.copy(this.carbonColor).lerp(this.liveryColor, 0.34);
      entry.material.color.copy(this._tintColor);
    } else {
      entry.material.color.copy(this.carbonColor);
    }
    entry.material.opacity = t.opacity;
    entry.mesh.visible = true;
  }

  public clear(): void {
    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].mesh.visible = false;
      this.pool[i].material.opacity = 0;
    }
    this.cursor = 0;
    this.lastStampTime = 0;
  }

  public dispose(): void {
    this.clear();
    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].material.dispose();
    }
    this.geometry.dispose();
    this.texture.dispose();
  }
}
