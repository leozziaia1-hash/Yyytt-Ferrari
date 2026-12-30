import { TIRE_COMPOUNDS, type TireCompoundType } from '../physics/TireCompound';
import type { DamageState } from '../physics/VehiclePhysics';
import { computePitRepairEstimate, hasBrokenSuspension } from '../damage/VehicleDamageMath';
import { computePitStopTiming } from '../pit/PitCrewChoreographyMath';

// Estimate wear in percentage points per lap on a medium. Ignore in/out laps
// and blend observations so one lock-up doesn't dictate the rest of the race.
export class StintStrategy {
  mediumWear: number;
  private baseline = 0;
  private partial = false;
  constructor(barcelona: boolean) {
    this.mediumWear = barcelona ? 11.8 : 2.7;
  }
  finishLap(wear: number, compound: TireCompoundType, inPit: boolean) {
    const delta = wear - this.baseline;
    if (!this.partial && !inPit && delta > 0) {
      const observed = delta / TIRE_COMPOUNDS[compound].wearRateMultiplier;
      this.mediumWear +=
        0.4 * (Math.min(this.mediumWear * 1.8, Math.max(this.mediumWear * 0.5, observed)) - this.mediumWear);
    }
    this.baseline = wear;
    this.partial = inPit;
  }
  service() {
    this.baseline = 0;
    this.partial = true;
  }
  lapsLeft(wear: number, compound: TireCompoundType) {
    const tyre = TIRE_COMPOUNDS[compound];
    return (tyre.cliffThreshold - 4 - wear) / (this.mediumWear * tyre.wearRateMultiplier);
  }
  select(laps: number, current: TireCompoundType, needChange: boolean) {
    const compounds = ['soft', 'medium', 'hard'] as const;
    for (const c of compounds) {
      if (needChange && c === current) continue;
      if (this.lapsLeft(0, c) >= laps + 0.35) return c;
    }
    return needChange && current === 'hard' ? 'medium' : 'hard';
  }
}

// A damaged wishbone needs a separate crew. Work overlaps with the wing
// change and the tyres, using the same service clock as the player's crew.
export function serviceTime(d: DamageState, prepared: boolean, slot: number) {
  const repair = computePitRepairEstimate(d, d);
  return computePitStopTiming((prepared ? 2.7 : 5) + ((slot * 7) % 5) * 0.09, repair.extraSeconds)
    .totalDuration;
}

export function damageUrgency(d: DamageState, puncture: boolean) {
  if (d.isTotaled) return 'retire';
  if (
    puncture ||
    hasBrokenSuspension(d) ||
    d.overallHealth < 30 ||
    d.engineHealth < 40 ||
    d.frontWingLeftDragging ||
    d.frontWingRightDragging ||
    d.frontWingLeftDetached ||
    d.frontWingRightDetached ||
    d.rearWingLeftDetached ||
    d.rearWingRightDetached ||
    d.wingDamageAmount > 0.65 ||
    Math.max(d.frontWingLeftDamage, d.frontWingRightDamage) > 0.6
  )
    return 'urgent';
  if (
    d.drsFlapBroken ||
    d.endplateLeftDetached ||
    d.endplateRightDetached ||
    d.frontWingLeftUpperFlapDetached ||
    d.frontWingRightUpperFlapDetached ||
    d.wingDamageAmount >= 0.35 ||
    d.frontCrumple >= 0.36 ||
    d.engineHealth < 72 ||
    Math.max(d.frontWingLeftDamage, d.frontWingRightDamage) > 0.35
  )
    return 'repair';
  return 'normal';
}

// Resolve a predicted double-stack before the entry. Only move a discretionary
// stop if the tyres can cover the extra lap with a margin to the cliff.
export function coordinateStops(
  a: import('./AICarController').AICarController,
  b: import('./AICarController').AICarController,
  secondsApart: number
) {
  if (a.team.pitStallX !== b.team.pitStallX || a.isFinished || b.isFinished || a.retired || b.retired) return;
  const committed = (car: typeof a) => car.isEnteringPitTransition || car.isInPitLane;
  const due = (car: typeof a) =>
    committed(car) || car.isInEmergencyPitLap || car.plannedPitLaps.includes(car.currentLap);
  if (!due(a) || !due(b) || secondsApart > Math.max(a.pitDuration, b.pitDuration) + 3) return;
  const canWait = (car: typeof a) =>
    !committed(car) &&
    !car.isInEmergencyPitLap &&
    damageUrgency(car.damage, car.physics.hasAnyPuncture) === 'normal' &&
    car.currentLap + 1 < car.totalLaps &&
    car.stint.lapsLeft(Math.max(...car.tireWear), car.currentCompound) > 2.1;
  const defer = canWait(b) ? b : canWait(a) ? a : null;
  if (!defer) return;
  defer.plannedPitLaps = [
    defer.currentLap + 1,
    ...defer.plannedPitLaps.filter((l) => l > defer.currentLap + 2),
  ];
}
