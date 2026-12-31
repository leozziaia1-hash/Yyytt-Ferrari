import * as T from 'three';
import { Batch, Finishes, alloy, black, sides, teal } from './Bodywork';

export function wheels(root: T.Group, m: Finishes) {
  const drives: { steering: T.Group; rim: T.Group; radius: number; front: boolean }[] = [];
  for (const f of sides) {
    const front = f > 0;
    const radius = front ? 0.348 : 0.357,
      half = front ? 0.14 : 0.166;
    const rotating = new Batch(),
      upright = new Batch();
    const profile = [
      [0.245, half - 0.013],
      [0.261, half],
      [0.287, half + 0.003],
      [radius - 0.032, half],
      [radius - 0.012, half - 0.009],
      [radius - 0.002, half - 0.025],
      [radius, half - 0.04],
    ];
    // Grooved contact band with rounded shoulders and shallow sidewall beads.
    for (const z of [0.6, 0.21, -0.21, -0.6]) {
      const x = half * z;
      profile.push([radius, x + 0.005], [radius - 0.006, x], [radius, x - 0.005]);
    }
    profile.push(
      [radius, -half + 0.033],
      [radius - 0.018, -half + 0.009],
      [0.263, -half],
      [0.245, -half + 0.013],
      [0.245, half - 0.013]
    );
    rotating.add(
      m.rubber,
      new T.LatheGeometry(
        profile.map(([r, x]) => new T.Vector2(r, x)),
        44
      ).rotateZ(-Math.PI / 2),
      0x202126
    );
    function ring(r: number, section: number, x: number, color: number) {
      rotating.add(
        m.trim,
        new T.TorusGeometry(r, section, 5, 40).rotateY(Math.PI / 2).translate(x, 0, 0),
        color
      );
    }
    ring(0.258, 0.009, half, 0x15181e);
    ring(0.248, 0.005, half + 0.002, alloy);
    ring(0.237, 0.004, half + 0.004, teal);
    ring(0.073, 0.008, half - 0.004, 0x393e43);
    rotating.rod(m.trim, [half - 0.026, 0, 0], [half + 0.009, 0, 0], 0.065, 0x24292f, 20);
    rotating.rod(m.trim, [half, 0, 0], [half + 0.018, 0, 0], 0.038, 0xdedede, 6);
    rotating.rod(m.trim, [half + 0.018, 0, 0], [half + 0.021, 0, 0], 0.024, black, 12);
    rotating.rod(m.trim, [half - 0.102, 0, 0], [half - 0.064, 0, 0], 0.214, 0x696b6c, 36);
    rotating.rod(m.trim, [half - 0.068, 0, 0], [half - 0.059, 0, 0], 0.106, 0x303338, 28);
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5;
      for (const s of sides) {
        const rib = rotating.profile(
          m.trim,
          [
            [0.051, 0],
            [0.083, s * 0.021],
            [0.231, s * 0.054],
            [0.246, s * 0.04],
            [0.121, s * 0.012],
            [0.07, -0.005 * s],
          ],
          -0.008,
          0.016,
          0x4e565f,
          0.003
        );
        rib
          .rotateY(-Math.PI / 2)
          .rotateX(a)
          .translate(half - 0.006, 0, 0);
      }
      for (let j = 0; j < 4; j++) {
        const r = 0.139 + j * 0.018,
          angle = a + j * 0.127,
          y = r * Math.sin(angle),
          z = r * Math.cos(angle);
        rotating.rod(m.trim, [half - 0.065, y, z], [half - 0.061, y, z], 0.005, black, 5);
      }
    }
    const caliper = upright.profile(
      m.trim,
      [
        [0.102, -0.111],
        [0.175, -0.109],
        [0.216, -0.047],
        [0.216, 0.066],
        [0.17, 0.109],
        [0.119, 0.101],
      ],
      -0.031,
      0.031,
      0xffb019
    );
    caliper.rotateY((Math.PI / 2) * f).translate(half - 0.025, 0, 0);
    const assembly = new T.Group(),
      spindle = new T.Group();
    rotating.flush(spindle);
    upright.flush(assembly);
    assembly.add(spindle);
    // Past 24 m the drilled rotors and tread are smaller than a pixel.
    // Replace each corner with a single draw, keeping the contact radius.
    const distant = new Batch(),
      proxy = new T.Group();
    distant.rod(m.rubber, [-half, 0, 0], [half, 0, 0], radius, 0x1b1c20, 20);
    distant.rod(m.rubber, [half, 0, 0], [half + 0.005, 0, 0], 0.25, 0x51555c, 20);
    distant.rod(m.rubber, [half + 0.005, 0, 0], [half + 0.009, 0, 0], 0.212, 0x33363a, 20);
    distant.flush(proxy);
    spindle.name = 'AMG forged rim';
    for (const k of sides) {
      const steering = new T.Group();
      steering.position.set(k * (0.999 - half), radius, 1.36 * f);
      steering.name = (front ? 'Front' : 'Rear') + (k < 0 ? ' left' : ' right');
      const wheel = k > 0 ? assembly : assembly.clone();
      wheel.scale.x = k;
      const low = k > 0 ? proxy : proxy.clone();
      low.scale.x = k;
      const levels = new T.LOD();
      levels.addLevel(wheel, 0).addLevel(low, 24, 0.12);
      steering.add(levels);
      root.add(steering);
      drives.push({ steering, rim: wheel.getObjectByName(spindle.name)! as T.Group, radius, front });
    }
  }
  return drives;
}
