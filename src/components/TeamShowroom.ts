import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CarModel } from '../game/models/CarModel';
import { findTeam } from '../game/career/Teams';
import { liverySettingsToTeamConfig, type CustomLiverySettings } from '../game/career/CareerTypes';

export function showroom(canvas: HTMLCanvasElement, model: T.Group) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.07;
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(26, 1, 0.05, 110);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.105;
  controls.rotateSpeed = 0.64;
  controls.minPolarAngle = 0.16;
  controls.maxPolarAngle = Math.PI / 2 - 0.024;
  controls.autoRotateSpeed = 1.2;
  controls.target.set(0, 0.44, 0.2);

  const studio = new RoomEnvironment();
  const pmrem = new T.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(studio, 0.035);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.62;
  pmrem.dispose();
  studio.dispose();

  const key = new T.DirectionalLight(0xfffaf0, 2.25);
  key.position.set(-5, 7, 3);
  const rim = new T.DirectionalLight(0xe4eeff, 2.6);
  rim.position.set(3, 3, -4);
  const accent = new T.PointLight(0xffffff, 16, 8);
  accent.position.set(2, 1.4, 1.5);
  scene.add(key, rim, accent, new T.HemisphereLight(0xdce9ff, 0x382e35, 0.72));

  const stand = new T.Group();
  const base = new T.Mesh(
    new T.CylinderGeometry(3.55, 3.59, 0.085, 128),
    new T.MeshStandardMaterial({ color: 0x30333c, metalness: 0.58, roughness: 0.43 })
  );
  base.position.y = -0.0425;
  stand.add(base);
  const line = new T.MeshBasicMaterial({ toneMapped: false });
  for (const [r, w, mat] of [
    [3.51, 0.018, line],
    [3.38, 0.006, new T.MeshBasicMaterial({ color: 0x646976 })],
    [3.31, 0.003, new T.MeshBasicMaterial({ color: 0x444955 })],
  ] as const) {
    const edge = new T.Mesh(new T.RingGeometry(r - w, r, 192), mat);
    edge.rotation.x = -Math.PI / 2;
    edge.position.y = 0.002;
    stand.add(edge);
  }
  stand.position.z = 0.2;
  const car = new CarModel(undefined, false, model);
  car.group.position.y = 0.347;
  scene.add(car.group, stand);

  // Render on demand when parked. OrbitControls produces further change
  // events during inertial motion, without an idle render loop.
  let frame = 0,
    previous = 0,
    distance = 10;
  function paint(time: number) {
    frame = 0;
    if (document.hidden) return;
    controls.update(Math.min(0.05, (time - previous) / 1000));
    previous = time;
    renderer.render(scene, camera);
    if (controls.autoRotate) request();
  }
  function request() {
    if (!frame) frame = requestAnimationFrame(paint);
  }
  function reset() {
    camera.position.set(-0.83, 0.29, 0.51).normalize().multiplyScalar(distance).add(controls.target);
    controls.update();
    request();
  }
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (w < 1 || h < 1) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // At wide aspect ratios reserve enough vertical space for the front
    // wing when it swings towards the camera.
    camera.fov = T.MathUtils.radToDeg(2 * Math.atan(Math.min(0.32, 0.44 / camera.aspect)));
    camera.updateProjectionMatrix();
    distance = Math.max(3.43 / camera.aspect, 1.52) / Math.tan(T.MathUtils.degToRad(camera.fov * 0.5));
    controls.minDistance = distance * 0.43;
    controls.maxDistance = distance * 1.35;
    reset();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  controls.addEventListener('change', request);
  document.addEventListener('visibilitychange', request);
  resize();
  return {
    reset,
    auto(active: boolean) {
      controls.autoRotate = active;
      request();
    },
    show(settings: CustomLiverySettings) {
      car.setLivery(liverySettingsToTeamConfig(settings));
      line.color.set(findTeam(settings.teamId).colors[3]);
      accent.color.copy(line.color);
      request();
    },
    dispose() {
      observer.disconnect();
      document.removeEventListener('visibilitychange', request);
      controls.removeEventListener('change', request);
      controls.dispose();
      cancelAnimationFrame(frame);
      car.dispose();
      stand.traverse((obj) => {
        if (obj instanceof T.Mesh) {
          obj.geometry.dispose();
          obj.material.dispose();
        }
      });
      environment.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
