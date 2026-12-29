import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FRONT_JACK_WING_ASIDE_LOCAL,
  MIN_CREW_SPACING_M,
  PIT_CREW_LOCAL_SLOTS,
  evalScramblePathLocal,
  type Local2D,
  type PitCrewLayoutRole,
} from './PitBoxLayoutMath';
import {
  computeDrsCalibrationTargetLocal,
  computeFrontJackWingClearancePhase,
  computeFrontWingDockLocal,
  computeFrontWingSwapPhase,
  computeJackKinematics,
  computePitStopTiming,
  computeRearDrsSwapPhase,
  FRONT_WING_MOUNT_FWD,
  JACK_DIMENSIONS,
  MAX_PIT_STOP_TOTAL_SECONDS,
  gunPhase,
  noseGripShift,
  rearCarrierStep,
  drsCalibrationStroke,
  wheelCarrierPhase,
  wheelServiceClock,
} from './PitCrewChoreographyMath';

function quinticSmooth(tRaw: number): number {
  const t = Math.max(0, Math.min(1, tRaw));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp2D(a: Local2D, b: Local2D, u: number): Local2D {
  return { fwd: a.fwd + (b.fwd - a.fwd) * u, latL: a.latL + (b.latL - a.latL) * u };
}

describe('PitCrewChoreographyMath — Jack Lever, Wing Carry & DRS Kinematics', () => {
  it('lowers the T-handle grip and raises the cradle monotonically as jack lift increases', () => {
    const rest = computeJackKinematics(0);
    const mid = computeJackKinematics(0.5);
    const lifted = computeJackKinematics(1);

    assert.ok(lifted.cradleHeightY > mid.cradleHeightY);
    assert.ok(mid.cradleHeightY > rest.cradleHeightY);
    assert.ok(Math.abs(rest.cradleHeightY - JACK_DIMENSIONS.cradleBaseY) < 1e-6);
    assert.ok(
      Math.abs(lifted.cradleHeightY - (JACK_DIMENSIONS.cradleBaseY + JACK_DIMENSIONS.cradleMaxLiftY)) < 1e-6
    );

    // Handle lowers toward operator hips as it pulls back
    assert.ok(lifted.leftGripLocal.y < mid.leftGripLocal.y);
    assert.ok(mid.leftGripLocal.y < rest.leftGripLocal.y);
    assert.ok(lifted.leftGripLocal.z < rest.leftGripLocal.z);

    // Left/right grips remain symmetric around centerline and never touch tarmac
    assert.ok(Math.abs(lifted.leftGripLocal.x + lifted.rightGripLocal.x) < 1e-6);
    assert.ok(lifted.leftGripLocal.y > 0.45);
    assert.ok(lifted.operatorPelvisDrop > rest.operatorPelvisDrop);
    assert.ok(lifted.operatorTorsoPitch > rest.operatorTorsoPitch);
  });

  it('produces symmetric endplate grip offsets and smooth arch trajectory for dual-mechanic front wing swap', () => {
    const start = computeFrontWingDockLocal(0);
    const mid = computeFrontWingDockLocal(0.5);
    const end = computeFrontWingDockLocal(1);

    assert.ok(mid.position.y > end.position.y);
    assert.ok(end.position.z < start.position.z);
    assert.equal(end.pitchX, 0);
    assert.ok(Math.abs(start.leftEndplateGripLocal.x + start.rightEndplateGripLocal.x) < 1e-6);
    assert.ok(Math.abs(start.leftEndplateGripLocal.x) > 0.75);
  });

  it('keeps DRS calibration target tightly bounded around rear wing actuator height', () => {
    for (let t = 0; t < 2.0; t += 0.1) {
      const target = computeDrsCalibrationTargetLocal(t, 0.20);
      assert.ok(Math.abs(target.fwd + 2.32) <= .061);
      assert.ok(target.latL >= 0.48 && target.latL <= 0.64);
      assert.ok(Math.abs(target.y - 1.155) <= .031);
    }
  });

  it('caps total pit stop time at 10.0s max and decouples tyre speed from wing repair window', () => {
    const heavyPrepared = computePitStopTiming(3.1, 5.4);
    assert.ok(heavyPrepared.totalDuration <= MAX_PIT_STOP_TOTAL_SECONDS);
    assert.equal(heavyPrepared.tyreServiceDuration, 3.1);
    assert.ok(heavyPrepared.serviceDuration > heavyPrepared.tyreServiceDuration);

    const heavyUnprepared = computePitStopTiming(6.8, 5.4);
    assert.equal(heavyUnprepared.totalDuration, MAX_PIT_STOP_TOTAL_SECONDS);
    assert.equal(heavyUnprepared.tyreServiceDuration, 6.8);

    const clean = computePitStopTiming(2.9, 0);
    assert.equal(clean.serviceDuration, 2.9);
    assert.equal(clean.tyreServiceDuration, 2.9);
  });

  it('removes the damaged front wing seamlessly before installing the spare wing with zero pop', () => {
    const unlatch = computeFrontWingSwapPhase(0.18);
    assert.equal(unlatch.carWingAttached, true);
    assert.equal(unlatch.showDamagedWing, false);
    assert.equal(unlatch.showNewWing, true);

    // Exact detach moment: detached damaged wing starts at (0,0,0) matching car wing root!
    const detachStart = computeFrontWingSwapPhase(0.20);
    assert.equal(detachStart.carWingAttached, false);
    assert.equal(detachStart.showDamagedWing, true);
    assert.ok(Math.abs(detachStart.damagedWingPose.fwd) < 1e-6);
    assert.ok(Math.abs(detachStart.damagedWingPose.latL) < 1e-6);
    assert.ok(Math.abs(detachStart.damagedWingPose.y) < 1e-6);

    // Parked old & new wings sit clear of the nose and front jack center
    const pickup = computeFrontWingSwapPhase(0.50);
    assert.equal(pickup.carWingAttached, false);
    assert.ok(pickup.damagedWingPose.latL > 1.5);
    assert.ok(pickup.newWingPose.latL < -1.5);

    // Just before lock: new wing slides right onto (0,0,0)
    const almostLocked = computeFrontWingSwapPhase(0.7999);
    assert.equal(almostLocked.carWingAttached, false);
    assert.equal(almostLocked.showNewWing, true);
    assert.ok(Math.abs(almostLocked.newWingPose.fwd) < 0.01);
    assert.ok(Math.abs(almostLocked.newWingPose.latL) < 0.01);

    // Lock moment: car wing re-attaches and spare prop hides while damaged wing rests on apron
    const locked = computeFrontWingSwapPhase(0.82);
    assert.equal(locked.carWingAttached, true);
    assert.equal(locked.showNewWing, false);
    assert.equal(locked.showDamagedWing, true);
  });

  it('keeps both rear assemblies distinct while exchanging them and cycling the DRS', () => {
    const start = computeRearDrsSwapPhase(0.10);
    assert.equal(start.carDrsAttached, true);
    const pull = computeRearDrsSwapPhase(0.35);
    assert.equal(pull.carDrsAttached, false);
    assert.equal(pull.showDamagedFlap, true);
    const slot = computeRearDrsSwapPhase(0.60);
    assert.equal(slot.carDrsAttached, false);
    assert.equal(slot.showNewFlap, true);
    const cal = computeRearDrsSwapPhase(0.82);
    assert.equal(cal.carDrsAttached, true);
    assert.equal(cal.showNewFlap, false);
    assert.equal(cal.showDamagedFlap, true);
    assert.deepEqual(cal.damagedFlapOffset, slot.damagedFlapOffset);
    assert.deepEqual(start.newFlapOffset, pull.newFlapOffset);
    assert.ok(start.newFlapOffset.latL - cal.damagedFlapOffset.latL > 1.3);
    assert.equal(drsCalibrationStroke(.53), 0);
    assert.ok(drsCalibrationStroke(.81 * .94) > .99);
    assert.equal(drsCalibrationStroke(.9), 0);
  });

  it('steps front_jack clear before wing detachment, avoids wing-mesh intersection, and returns before jacks_down', () => {
    const slotByRole = new Map(PIT_CREW_LOCAL_SLOTS.map((s) => [s.role, s]));
    const aeroL = slotByRole.get('aero_front')!.serviceLocal;
    const aeroR = slotByRole.get('aero_front_r')!.serviceLocal;
    const frontJackService = slotByRole.get('front_jack')!.serviceLocal;
    const lollipop = slotByRole.get('lollipop')!.serviceLocal;
    const tyreOffFL = slotByRole.get('tyre_off_fl')!.serviceLocal;
    const tyreOffFR = slotByRole.get('tyre_off_fr')!.serviceLocal;

    // Without wing swap, front_jack stays pinned at servicePos with jack raised
    const noSwap = computeFrontJackWingClearancePhase(0.5, false);
    assert.equal(noSwap.stage, 'hold');
    assert.equal(noSwap.asideBlend, 0);
    assert.equal(noSwap.jackLift, 1);

    // Must already be fully parked aside BEFORE damaged wing detaches at fwSwapT = 0.20 (serviceT = 0.176)
    const beforeDetach = computeFrontJackWingClearancePhase(0.15, true);
    assert.equal(beforeDetach.stage, 'aside');
    assert.equal(beforeDetach.asideBlend, 1);
    assert.equal(beforeDetach.jackLift, 0);

    // Must be fully back at nose with jack re-engaged BEFORE jacks_down at serviceT = 1.0
    const beforeDrop = computeFrontJackWingClearancePhase(0.98, true);
    assert.equal(beforeDrop.stage, 'reengage_hold');
    assert.equal(beforeDrop.asideBlend, 0);
    assert.equal(beforeDrop.jackLift, 1);

    for (let s = 0; s <= 100; s++) {
      const serviceT = s / 100;
      const fjPhase = computeFrontJackWingClearancePhase(serviceT, true);
      const frontJack = lerp2D(frontJackService, FRONT_JACK_WING_ASIDE_LOCAL, fjPhase.asideBlend);
      const fwSwapT = Math.max(0, Math.min(1, serviceT / 0.88));
      const p = computeFrontWingSwapPhase(fwSwapT);

      // Verify neither carried wing bounding box overlaps front_jack operator OR his 1.04m jack cradle
      const yawFromBase = Math.PI + fjPhase.facingAngleOffset;
      const jackFwdX = Math.cos(yawFromBase);
      const jackFwdLat = Math.sin(yawFromBase);
      const jackPoints: Local2D[] = [
        frontJack,
        { fwd: frontJack.fwd + jackFwdX * 0.55, latL: frontJack.latL + jackFwdLat * 0.55 },
        { fwd: frontJack.fwd + jackFwdX * 1.04, latL: frontJack.latL + jackFwdLat * 1.04 },
      ];

      for (const [visible, pose] of [
        [p.showDamagedWing, p.damagedWingPose],
        [p.showNewWing, p.newWingPose],
      ] as const) {
        if (!visible) continue;
        const wingFwd = FRONT_WING_MOUNT_FWD + pose.fwd;
        const wingLat = pose.latL;
        for (const jp of jackPoints) {
          const df = Math.abs(jp.fwd - wingFwd);
          const dl = Math.abs(jp.latL - wingLat);
          const insideWingEnvelope = df < 0.28 && dl < 1.02;
          assert.equal(
            insideWingEnvelope,
            false,
            `Front wing intersects front_jack/trolley at serviceT=${serviceT.toFixed(2)}: wing(${wingFwd.toFixed(2)},${wingLat.toFixed(2)}) vs jackPt(${jp.fwd.toFixed(2)},${jp.latL.toFixed(2)})`
          );
        }
      }

      if (p.exitBlend > 0) continue;
      for (const missing of [true, false]) {
        const curL = {
          fwd: lerp2D(slotByRole.get('aero_front')!.standbyLocal, aeroL, p.enterBlend).fwd + p.mechanicOffsetFwd,
          latL: lerp2D(slotByRole.get('aero_front')!.standbyLocal, aeroL, p.enterBlend).latL + p.mechanicOffsetLatL - noseGripShift(fwSwapT, missing),
        };
        const curR = {
          fwd: lerp2D(slotByRole.get('aero_front_r')!.standbyLocal, aeroR, p.enterBlend).fwd + p.mechanicOffsetFwd,
          latL: lerp2D(slotByRole.get('aero_front_r')!.standbyLocal, aeroR, p.enterBlend).latL + p.mechanicOffsetLatL + noseGripShift(fwSwapT, missing),
        };
        assert.ok(Math.abs(curL.latL - curR.latL) >= MIN_CREW_SPACING_M);
        for (const [name, pt] of [
          ['aero_front', curL],
          ['aero_front_r', curR],
        ] as const) {
          for (const [obsName, obs] of [
            ['front_jack', frontJack],
            ['lollipop', lollipop],
            ['tyre_off_fl', tyreOffFL],
            ['tyre_off_fr', tyreOffFR],
          ] as const) {
            const d = Math.hypot(pt.fwd - obs.fwd, pt.latL - obs.latL);
            assert.ok(
              d >= MIN_CREW_SPACING_M,
              `Collision during wing swap serviceT=${serviceT.toFixed(2)}: ${name} vs ${obsName} = ${d.toFixed(3)}m`
            );
          }
        }
      }
    }
  });

  it('guarantees all 20 mechanics stay >= MIN_CREW_SPACING_M apart at every 0.02s frame across all 5 scenarios', () => {
    const scenarios = [
      { name: 'Prepared tyres only', isPrepared: true, rawTyre: 2.9, repairExtra: 0, fwSwap: false, fwMinor: false, rwSwap: false, rwMinor: false },
      { name: 'Prepared full front+rear wing swap', isPrepared: true, rawTyre: 2.9, repairExtra: 5.5, fwSwap: true, fwMinor: true, rwSwap: true, rwMinor: true },
      { name: 'Prepared minor aero trim', isPrepared: true, rawTyre: 2.9, repairExtra: 1.5, fwSwap: false, fwMinor: true, rwSwap: false, rwMinor: true },
      { name: 'Unprepared scramble tyres only', isPrepared: false, rawTyre: 5.4, repairExtra: 0, fwSwap: false, fwMinor: false, rwSwap: false, rwMinor: false },
      { name: 'Unprepared scramble + full aero swap', isPrepared: false, rawTyre: 5.4, repairExtra: 5.5, fwSwap: true, fwMinor: true, rwSwap: true, rwMinor: true },
    ] as const;

    const slotByRole = new Map(PIT_CREW_LOCAL_SLOTS.map((s) => [s.role, s]));
    const corners = ['fl', 'fr', 'rl', 'rr'] as const;

    for (const sc of scenarios) {
      const timing = computePitStopTiming(sc.rawTyre, sc.repairExtra);
      const total = timing.totalDuration;
      const serviceDuration = Math.max(0.5, total - 1.6);
      const tyreDur = Math.max(2.4, Math.min(serviceDuration, timing.tyreServiceDuration));

      // Initialize positions at pre-entry state (t = 0.25s)
      const currentPos = new Map<PitCrewLayoutRole, Local2D>();
      for (const s of PIT_CREW_LOCAL_SLOTS) {
        if (!sc.isPrepared && s.role.startsWith('tyre_tech_') && s.wheelIndex !== undefined) {
          const p = evalScramblePathLocal(s.wheelIndex, 0);
          currentPos.set(s.role, { fwd: p.fwd, latL: p.latL });
        } else {
          currentPos.set(s.role, { ...s.standbyLocal });
        }
      }

      const dt = 0.02;
      for (let t = 0.2; t <= total; t += dt) {
        if (t < 1.0) {
          // Entry approach + jacks_up
          const stepT = Math.max(0, Math.min(1, t / 0.5));
          for (const role of ['front_jack', 'rear_jack', 'lollipop'] as const) {
            const spec = slotByRole.get(role)!;
            currentPos.set(role, lerp2D(spec.standbyLocal, spec.serviceLocal, stepT));
          }
        } else if (t < total - 0.6) {
          const serviceT = Math.max(0, Math.min(1, (t - 1.0) / serviceDuration));
          const tyreClock = Math.max(0, Math.min(1, (t - 1.0) / tyreDur));

          const fjSpec = slotByRole.get('front_jack')!;
          const fjPhase = computeFrontJackWingClearancePhase(serviceT, sc.fwSwap);
          currentPos.set('front_jack', lerp2D(fjSpec.serviceLocal, FRONT_JACK_WING_ASIDE_LOCAL, fjPhase.asideBlend));
          for (const role of ['rear_jack', 'lollipop'] as const) {
            currentPos.set(role, { ...slotByRole.get(role)!.serviceLocal });
          }

          // Fresh-wheel carriers start independently, as in PitStopManager.
          for (let i = 0; i < 4; i++) {
            const role = `tyre_on_${corners[i]}` as PitCrewLayoutRole;
            const spec = slotByRole.get(role)!;
            const clock = wheelServiceClock(t - 1, tyreDur, i);
            const {carry, exit} = wheelCarrierPhase(clock, sc.isPrepared);
            const inbound = lerp2D(spec.standbyLocal, spec.serviceLocal, carry);
            currentPos.set(role, lerp2D(inbound, spec.exitLocal, exit));
          }

          // Tyre techs
          for (let i = 0; i < 4; i++) {
            const tyreClock = wheelServiceClock(t - 1, tyreDur, i);
            const role = `tyre_tech_${corners[i]}` as PitCrewLayoutRole;
            const spec = slotByRole.get(role)!;
            if (sc.isPrepared) {
              if (tyreClock < 0.08) {
                currentPos.set(role, lerp2D(spec.standbyLocal, spec.serviceLocal, quinticSmooth(tyreClock / 0.08)));
              } else if (tyreClock < 0.88) {
                currentPos.set(role, { ...spec.serviceLocal });
              } else {
                currentPos.set(role, lerp2D(spec.serviceLocal, spec.exitLocal, quinticSmooth((tyreClock - 0.88) / 0.12)));
              }
            } else {
              if (tyreClock < 0.12) {
                const p = evalScramblePathLocal(i, 0);
                currentPos.set(role, { fwd: p.fwd, latL: p.latL });
              } else if (tyreClock < 0.48) {
                const p = evalScramblePathLocal(i, quinticSmooth((tyreClock - 0.12) / 0.36));
                currentPos.set(role, { fwd: p.fwd, latL: p.latL });
              } else if (tyreClock < 0.58) {
                const pEnd = evalScramblePathLocal(i, 1.0);
                currentPos.set(role, lerp2D({ fwd: pEnd.fwd, latL: pEnd.latL }, spec.serviceLocal, quinticSmooth((tyreClock - 0.48) / 0.10)));
              } else if (tyreClock < 0.92) {
                currentPos.set(role, { ...spec.serviceLocal });
              } else {
                const w = quinticSmooth((tyreClock - 0.92) / 0.08);
                if (w >= 0.55) {
                  currentPos.set(role, lerp2D(spec.serviceLocal, spec.exitLocal, quinticSmooth((w - 0.55) / 0.45)));
                } else {
                  currentPos.set(role, { ...spec.serviceLocal });
                }
              }
            }
          }

          // Tyre-off specialists
          const offStart = sc.isPrepared ? 0.0 : 0.48;
          for (let i = 0; i < 4; i++) {
            const tyreClock = wheelServiceClock(t - 1, tyreDur, i);
            const role = `tyre_off_${corners[i]}` as PitCrewLayoutRole;
            const spec = slotByRole.get(role)!;
            if (tyreClock < offStart) {
              currentPos.set(role, { ...spec.standbyLocal });
            } else {
              const localT = (tyreClock - offStart) / Math.max(0.2, 1 - offStart);
              const enterW = quinticSmooth(Math.min(1, localT / 0.14));
              const exitW = localT > 0.66 ? quinticSmooth(Math.min(1, (localT - 0.66) / 0.24)) : 0;
              currentPos.set(
                role,
                exitW > 0
                  ? lerp2D(spec.serviceLocal, spec.exitLocal, exitW)
                  : lerp2D(spec.standbyLocal, spec.serviceLocal, enterW)
              );
            }
          }

          // Side stabilizers
          for (const role of ['side_stab_l', 'side_stab_r'] as const) {
            const spec = slotByRole.get(role)!;
            const enterW = quinticSmooth(Math.min(1, tyreClock / 0.12));
            const exitW = tyreClock > 0.88 ? quinticSmooth(Math.min(1, (tyreClock - 0.88) / 0.12)) : 0;
            currentPos.set(
              role,
              exitW > 0
                ? lerp2D(spec.serviceLocal, spec.exitLocal, exitW)
                : lerp2D(spec.standbyLocal, spec.serviceLocal, enterW)
            );
          }

          // Front aero pair
          for (const role of ['aero_front', 'aero_front_r'] as const) {
            const spec = slotByRole.get(role)!;
            if (sc.fwSwap) {
              const fw = computeFrontWingSwapPhase(Math.max(0, Math.min(1, serviceT / 0.88)));
              if (fw.exitBlend > 0) {
                currentPos.set(role, lerp2D(spec.serviceLocal, spec.exitLocal, fw.exitBlend));
              } else {
                const base = lerp2D(spec.standbyLocal, spec.serviceLocal, fw.enterBlend);
                currentPos.set(role, {
                  fwd: base.fwd + fw.mechanicOffsetFwd,
                  latL: base.latL + fw.mechanicOffsetLatL,
                });
              }
            } else if (sc.fwMinor) {
              if (serviceT < 0.14) {
                currentPos.set(role, lerp2D(spec.standbyLocal, spec.serviceLocal, quinticSmooth(serviceT / 0.14)));
              } else if (serviceT < 0.45) {
                currentPos.set(role, { ...spec.serviceLocal });
              } else {
                currentPos.set(role, lerp2D(spec.serviceLocal, spec.exitLocal, quinticSmooth(Math.min(1, (serviceT - 0.45) / 0.18))));
              }
            } else {
              currentPos.set(role, { ...spec.standbyLocal });
            }
          }

          // Rear aero DRS (with exact -0.24 * sin bow)
          const rearSpec = slotByRole.get('aero_rear')!;
          if (sc.rwSwap) {
            const rw = computeRearDrsSwapPhase(Math.max(0, Math.min(1, serviceT / 0.94)));
            if (rw.exitBlend > 0) {
              const pt = lerp2D(rearSpec.serviceLocal, rearSpec.exitLocal, rw.exitBlend);
              pt.fwd -= 0.24 * Math.sin(rw.exitBlend * Math.PI);
              currentPos.set('aero_rear', pt);
            } else {
              const pt = lerp2D(rearSpec.standbyLocal, rearSpec.serviceLocal, rw.enterBlend);
              const step = rearCarrierStep(serviceT / .94);
              pt.fwd -= 0.24 * Math.sin(rw.enterBlend * Math.PI) + .48 * step;
              pt.latL += .95 * step;
              currentPos.set('aero_rear', pt);
            }
          } else if (sc.rwMinor) {
            if (serviceT < 0.14) {
              const w = quinticSmooth(serviceT / 0.14);
              const pt = lerp2D(rearSpec.standbyLocal, rearSpec.serviceLocal, w);
              pt.fwd -= 0.24 * Math.sin(w * Math.PI);
              currentPos.set('aero_rear', pt);
            } else if (serviceT < 0.72) {
              currentPos.set('aero_rear', { ...rearSpec.serviceLocal });
            } else {
              const u = quinticSmooth(Math.min(1, (serviceT - 0.72) / 0.14));
              const pt = lerp2D(rearSpec.serviceLocal, rearSpec.exitLocal, u);
              pt.fwd -= 0.24 * Math.sin(u * Math.PI);
              currentPos.set('aero_rear', pt);
            }
          } else {
            currentPos.set('aero_rear', { ...rearSpec.standbyLocal });
          }
        } else {
          // STAGE 4: JACKS_DOWN
          const dropU = Math.max(0, Math.min(1, (t - (total - 0.6)) / 0.6));
          const exitLerp = 1 - Math.exp(-12.0 * dt);
          for (const spec of PIT_CREW_LOCAL_SLOTS) {
            if (spec.role === 'front_jack' || spec.role === 'rear_jack') {
              currentPos.set(spec.role, lerp2D(spec.serviceLocal, spec.exitLocal, dropU));
            } else if (spec.role === 'lollipop') {
              currentPos.set(spec.role, lerp2D(spec.serviceLocal, spec.exitLocal, quinticSmooth(dropU)));
            } else {
              currentPos.set(spec.role, lerp2D(currentPos.get(spec.role)!, spec.exitLocal, exitLerp));
            }
          }
        }

        // Assert all 190 pairs maintain >= MIN_CREW_SPACING_M
        for (let a = 0; a < PIT_CREW_LOCAL_SLOTS.length; a++) {
          for (let b = a + 1; b < PIT_CREW_LOCAL_SLOTS.length; b++) {
            const ra = PIT_CREW_LOCAL_SLOTS[a].role;
            const rb = PIT_CREW_LOCAL_SLOTS[b].role;
            const pa = currentPos.get(ra)!;
            const pb = currentPos.get(rb)!;
            const d = Math.hypot(pa.fwd - pb.fwd, pa.latL - pb.latL);
            assert.ok(
              d >= MIN_CREW_SPACING_M,
              `[${sc.name}] t=${t.toFixed(2)}s overlap ${ra}(${pa.fwd.toFixed(2)},${pa.latL.toFixed(2)}) vs ${rb}(${pb.fwd.toFixed(2)},${pb.latL.toFixed(2)}) = ${d.toFixed(3)}m`
            );
          }
        }
      }
    }
  });
});


it('stages each wheel independently and completes torque before jack release', () => {
  for (const prepared of [true, false]) {
    const duration = prepared ? 2.9 : 5.7;
    const clocks = new Set<number>();
    for (let i = 0; i < 4; i++) {
      clocks.add(wheelServiceClock(.25, duration, i));
      const phases = new Set<string>();
      for (let frame = 0; frame < duration * 120; frame++) {
        const clock = wheelServiceClock(frame / 120, duration, i);
        const phase = gunPhase(clock, prepared);
        const carrier = wheelCarrierPhase(clock, prepared);
        if (phase === 'loosen') assert.equal(carrier.carry, 0);
        if (phase === 'torque') assert.equal(carrier.carry, 1);
        phases.add(phase);
      }
      assert.deepEqual([...phases], ['idle', 'loosen', 'torque']);
      assert.equal(wheelServiceClock(duration, duration, i), 1);
      assert.equal(wheelCarrierPhase(1, prepared).exit, 1);
    }
    assert.equal(clocks.size, 4);
  }
});
