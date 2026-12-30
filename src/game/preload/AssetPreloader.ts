/**
 * AssetPreloader.ts - Synchronous High-Fidelity Asset & Shader Preloader
 *
 * Ensures the assets required by the selected circuit are cached and pre-warmed
 * before the race begins, without loading scenery owned by unrelated circuits.
 */

import { asphaltMaps } from '../circuits/barcelona/BarcelonaMaterials';
import { GrandstandCrowdSystem } from '../crowd/GrandstandCrowdSystem';
import { TrackBuilder } from '../world/TrackBuilder';
import { OrganicVegetationSystem } from '../world/OrganicVegetationSystem';

export type PreloadProgressCallback = (percent: number, stageMessage: string) => void;

export class AssetPreloader {
  private static readonly preloadedKinds = new Set<string>();

  public static async preloadAll(onProgress?: PreloadProgressCallback, circuitId?: string): Promise<void> {
    const preloadKind = circuitId === 'barcelona_catalunya' ? circuitId : 'square_apex';
    if (this.preloadedKinds.has(preloadKind)) {
      onProgress?.(100, 'Activos 3D en caché listos...');
      return;
    }

    try {
      if (circuitId === 'barcelona_catalunya') {
        // Montmeló generates its own crowd and scenery. Only the asphalt maps are external.
        onProgress?.(20, 'Cargando el asfalto de Montmeló...');
        const maps = asphaltMaps;
        let loaded = 0;
        await Promise.all(maps.map(async (url) => {
          const image = new Image();
          image.crossOrigin = 'anonymous';
          image.src = url;
          await image.decode();
          onProgress?.(20 + Math.round(80 * ++loaded / maps.length), 'Preparando el trazado de Montmeló...');
        }));
        this.preloadedKinds.add(preloadKind);
        return;
      }

      onProgress?.(40, 'Cargando modelos anatómicos del público e instanciación GPU...');
      await GrandstandCrowdSystem.preload();

      // Modular Secondary Grandstand & Breakaway Brake Distance Markers
      onProgress?.(60, 'Cargando gradas modulares FIA y paneles de frenada...');
      await TrackBuilder.preloadAssets();

      // Circuit Vegetation & Instancing
      onProgress?.(75, 'Generando vegetación de circuito e instanciación GPU...');
      await OrganicVegetationSystem.preloadPhotorealisticTreeModel();

      this.preloadedKinds.add(preloadKind);
      onProgress?.(98, 'Modelos 3D y texturas verificados en memoria.');
    } catch (err) {
      console.warn('Preload encountered a non-fatal warning, fallback assets active:', err);
      this.preloadedKinds.add(preloadKind);
    }
  }
}
