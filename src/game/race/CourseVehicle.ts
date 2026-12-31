import * as T from 'three';
import { Batch, finishes, texture } from './mercedes/Bodywork';
import { coachwork } from './mercedes/Coachwork';
import { fascia } from './mercedes/Fascia';
import { wheels } from './mercedes/Wheels';

export function buildCourseVehicle() {
  const root = new T.Group();
  root.name = 'Mercedes-AMG ONE · Safety Car';
  const m = finishes(),
    body = new Batch();
  coachwork(body, m);
  fascia(body, m);
  body.flush(root);
  const axles = wheels(root, m);
  const shadow = texture(256, 512, (c) => {
    c.filter = 'blur(12px)';
    c.fillStyle = '#000';
    c.fillRect(38, 51, 180, 410);
    c.filter = 'blur(5px)';
    for (const x of [36, 220]) for (const y of [125, 387]) c.fillRect(x - 16, y - 13, 32, 26);
  });
  const shade = new T.Mesh(
    new T.PlaneGeometry(2.63, 5.32).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ map: shadow, color: 0, transparent: true, opacity: 0.67, depthWrite: false })
  );
  shade.position.y = 0.018;
  root.add(shade);
  return {
    root,
    update(time: number, dist: number, off: boolean, braking: boolean, steer: number) {
      if (m.brakeGlow) m.brakeGlow.opacity = braking ? 0.57 : 0.13;
      m.tail.color.setHex(braking ? 0xff3411 : 0xdd0406);
      m.stop.color.setHex(braking ? 0xff6242 : 0x480608);
      for (let i = 0; i < 2; i++) {
        const phase = (time * 1.65 + i * 0.5) % 1;
        const flash = !off && (phase < 0.144 || (phase > 0.212 && phase < 0.365));
        if (m.halo) m.halo[i].opacity = flash ? 0.83 : 0;
        m.warning[i].color.setHex(flash ? 0xffbe13 : off ? 0x372914 : 0x995000);
      }
      for (const { steering, rim, radius, front } of axles) {
        if (front) steering.rotation.y = steer;
        rim.rotation.x = dist / radius;
      }
    },
  };
}
