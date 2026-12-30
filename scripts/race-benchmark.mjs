// node --import tsx scripts/race-benchmark.mjs [laps=0] [grid=20] [seed=4]
// Measure a pair of 120 Hz physics steps, without WebGL, audio or DOM.
import { Group, Scene, Vector3 } from 'three';
import { AICarController } from '../src/game/ai/AICarController.ts';
import { CareerRaceManager } from '../src/game/career/CareerRaceManager.ts';
import { RACE_TEAMS } from '../src/game/career/CareerTypes.ts';
import { CollisionSubsystem } from '../src/game/collisions/CollisionSubsystem.ts';
import { getCircuit } from '../src/game/circuits/CircuitRegistry.ts';

const [laps = 0, gridSize = 20, seed = 4] = process.argv.slice(2).map(Number);
const dt = 1 / 120,
  far = new Vector3(-500, 0, -500),
  model = { ferrari: true };
function run(id, frames, report) {
  let r = seed;
  Math.random = () => (r = (Math.imul(1664525, r) + 1013904223) >>> 0) / 4294967296;
  const circuit = getCircuit(id);
  const race = new CareerRaceManager(new Scene(), { gridSize, totalLaps: laps || 9, difficulty: 'medium' });
  race.setCircuit(circuit);
  const cars = Array.from(
    { length: gridSize },
    (_, i) =>
      new AICarController(RACE_TEAMS[i], 'medium', 'medium', laps || 9, {
        group: new Group(),
        setTireCompoundVisuals() {},
        repairWingVisuals() {},
      })
  );
  const lead = cars[0],
    player = lead.physics;
  lead.setCircuit(circuit);
  lead.setGridPosition(1);
  race.aiCars = cars.slice(1);
  race.startRace(player);
  lead.pose.locate(circuit.waypoints, player.position.x, player.position.z, player.yaw, 0);
  lead.initialLaneOffset = lead.targetLateralOffset = lead.lateralOffset = lead.pose.d;
  lead.planPitStrategy(laps || 9);
  lead.hasReactedToLights = true;
  const collisions = new CollisionSubsystem();
  const inPit = (a) => a.isInPitLane || a.isEnteringPitTransition;
  const skip = (slot) => inPit(slot.isPlayer ? lead : slot.aiRef);
  race.onLightsOut();
  const costs = [],
    before = new Float64Array(gridSize);
  let contacts = 0,
    contact = false,
    overlaps = 0,
    stuck = 0,
    maxStuck = 0;
  for (let i = 0; i < frames && !race.isRaceFinished; i++) {
    const start = performance.now();
    for (let n = 0; n < 2; n++) {
      lead.update(dt, far, 0, cars, null, true);
      if (lead.isStationaryInBox && lead.hasServicedInBox && race.playerPitStopsCount === lead.pitStopsCount)
        race.registerPlayerPitStop(lead.currentCompound);
      race.update(
        dt,
        player,
        lead.currentLap,
        lead.currentSector,
        lead.currentLapTime,
        null,
        inPit(lead),
        null
      );
      lead.isFinished = race.playerDone;
      if (laps) for (let k = 0; k < gridSize; k++) before[k] = cars[k].physics.position.x;
      collisions.checkCarToCarCollisions(
        dt,
        player,
        model,
        race.aiCars,
        undefined,
        undefined,
        false,
        false,
        false,
        undefined,
        undefined,
        undefined,
        skip
      );
      if (laps) {
        const hit = cars.some((a, k) => a.physics.position.x !== before[k]);
        if (hit && !contact) contacts++;
        contact = hit;
        for (const a of cars)
          if (inPit(a))
            for (const b of cars)
              if (a !== b && !b.retired) {
                const p = a.physics.position,
                  q = b.physics.position;
                if (Math.hypot(p.x - q.x, p.z - q.z) < 2) overlaps++;
              }
        stuck = i > 600 && cars.some((a) => a.speedMs < 1 && !a.retired && !inPit(a)) ? stuck + 1 : 0;
        maxStuck = Math.max(maxStuck, stuck);
      }
    }
    costs.push(performance.now() - start);
  }
  costs.sort((a, b) => a - b);
  if (report)
    console.log(
      JSON.stringify({
        id,
        gridSize,
        seed,
        frames: costs.length,
        ...(laps
          ? {
              laps,
              classified: race.isRaceFinished,
              finishers: race.leaderboard.filter((a) => a.isFinished).length,
              contacts,
              overlaps,
              maxStuck: maxStuck * dt,
              stops: cars.map((a) => a.pitStopsCount),
              penalties: race.leaderboard.filter((a) => a.hasPenalty).length,
            }
          : { milliseconds: [0.5, 0.95, 0.99].map((q) => +costs[Math.floor(q * costs.length)].toFixed(3)) }),
      })
    );
}
for (const id of ['square_apex', 'barcelona_catalunya']) {
  if (!laps) run(id, 480, false);
  run(id, laps ? (id === 'square_apex' ? 36 : 125) * (laps + 1) * 60 : 1800, true);
}
