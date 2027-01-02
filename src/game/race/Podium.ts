import * as T from 'three';
import type { DriverLeaderboardEntry } from '../career/CareerTypes';
import { TEAMS } from '../career/Teams';
import { canvasMap, seeded } from '../circuits/barcelona/BarcelonaMaterials';
import { podiumOrder } from './GridFlyover';
import { bakeDriver, PodiumDriver } from './PodiumDrivers';

type Entrant = Pick<DriverLeaderboardEntry, 'teamColorCss' | 'driverCode' | 'driverNumber'>;
const { smootherstep: ease, lerp } = T.MathUtils;
const medals = [0xffce70, 0xd3e2f5, 0xe5905b];

function trophy() {
  const cup = new T.Group();
  cup.name = 'Grand Prix';
  const gold = new T.MeshStandardMaterial({ color: 0xffbd54, roughness: 0.19, metalness: 0.82 });
  const silver = new T.MeshStandardMaterial({ color: 0xf0f6ff, roughness: 0.22, metalness: 0.78 });
  const stone = new T.MeshStandardMaterial({ color: 0x101523, roughness: 0.29, metalness: 0.42 });
  // Continuous turned profiles include the lip and inside of the bowl.
  function turn(mat: T.Material, points: number[][]) {
    cup.add(
      new T.Mesh(
        new T.LatheGeometry(
          points.map(([x, y]) => new T.Vector2(x, y)),
          64
        ),
        mat
      )
    );
  }
  turn(stone, [
    [0, -0.224],
    [0.086, -0.224],
    [0.092, -0.217],
    [0.092, -0.174],
    [0.085, -0.168],
    [0, -0.168],
  ]);
  turn(gold, [
    [0.092, -0.213],
    [0.093, -0.211],
    [0.093, -0.182],
    [0.092, -0.18],
  ]);
  turn(silver, [
    [0.075, -0.168],
    [0.075, -0.16],
    [0.056, -0.153],
    [0.033, -0.131],
    [0.023, -0.113],
    [0.018, -0.084],
    [0.028, -0.069],
  ]);
  turn(gold, [
    [0, -0.078],
    [0.032, -0.078],
    [0.044, -0.066],
    [0.064, -0.054],
    [0.083, -0.031],
    [0.099, 0.003],
    [0.11, 0.041],
    [0.12, 0.109],
    [0.125, 0.114],
    [0.125, 0.122],
    [0.115, 0.122],
    [0.108, 0.066],
    [0.093, 0.01],
    [0.067, -0.038],
    [0, -0.063],
  ]);
  turn(silver, [
    [0.116, 0.078],
    [0.12, 0.093],
    [0.12, 0.097],
  ]);
  for (const side of [-1, 1]) {
    const rail = new T.CatmullRomCurve3(
      [
        [0.115, 0.091],
        [0.164, 0.12],
        [0.19, 0.07],
        [0.175, -0.06],
        [0.175, -0.151],
        [0.146, -0.18],
        [0.085, -0.184],
      ].map(([x, y]) => new T.Vector3(x * side, y, 0))
    );
    const handle = new T.Mesh(new T.TubeGeometry(rail, 48, 0.0095, 12, false), gold);
    cup.add(handle);
  }
  return cup;
}

// Two timed salvos. Each foil strip has its own drag, tumble and flutter.
// No instance matrix uploads or particle allocation during the sequence.
function streamers(clock: { value: number }, winner: T.Color) {
  const g = new T.InstancedBufferGeometry();
  const plane = new T.PlaneGeometry(0.032, 0.065);
  g.setIndex(plane.index);
  g.setAttribute('position', plane.attributes.position);
  const rand = seeded(1729);
  g.instanceCount = 640;
  const data = new Float32Array(g.instanceCount * 4);
  for (let i = 0; i < data.length; i++) data[i] = rand();
  g.setAttribute('seed', new T.InstancedBufferAttribute(data, 4));
  const material = new T.ShaderMaterial({
    uniforms: { clock, winner: { value: winner } },
    side: T.DoubleSide,
    vertexShader: `
    uniform float clock;
    uniform vec3 winner;
    attribute vec4 seed;
    varying vec3 foil;
    void main(){
      float t=clock-2.66-seed.z*.58-step(.66,seed.w)*2.1;
      if(t<0. || t>5.){gl_Position=vec4(2.,2.,2.,1.);return;}
      float side=seed.x<.5?-1.:1.;
      float phase=seed.x*48.+t*(5.+seed.y*8.);
      float travel=1.-exp(-2.2*t);
      vec3 center=vec3(side*(2.67-(.44+4.4*seed.y)*travel)+.17*sin(phase*.52),
        .34+(4.2+seed.x*2.7)*travel-t*(1.29+.75*seed.w)+.12*sin(phase),
        -.98+1.94*seed.z+.21*sin(phase*.76));
      vec3 p=vec3(position.x,position.y*cos(phase),position.y*sin(phase));
      float a=phase*.62;
      p.xy=mat2(cos(a),sin(a),-sin(a),cos(a))*p.xy;
      foil=(seed.w<.21?winner:seed.w<.44?vec3(.85,.94,1.):vec3(1.,.61,.14))*(.58+1.45*abs(cos(phase)));
      gl_Position=projectionMatrix*modelViewMatrix*vec4(center+p,1.);
    }`,
    fragmentShader: `varying vec3 foil;
    void main(){
      gl_FragColor=vec4(foil,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  const mesh = new T.Mesh(g, material);
  mesh.frustumCulled = false;
  return mesh;
}

export class Podium {
  readonly scene = new T.Scene();
  readonly camera = new T.PerspectiveCamera(35, 1, 0.08, 44);
  private cast: PodiumDriver[] = [];
  private steps: T.Group[] = [];
  private stripes: T.MeshBasicMaterial[] = [];
  private badges: T.Vector2[] = [];
  private origins = new Map<string, T.Vector2>();
  private cup = trophy();
  private clock = { value: 0 };
  private winner = new T.Color(0xffcc88);
  private rim = new T.DirectionalLight(0xb7d8ff, 4.4);
  private atlas: T.Texture;

  constructor(
    rows: DriverLeaderboardEntry[],
    environment: T.Texture | null,
    roster: readonly Entrant[] = rows
  ) {
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.78;
    this.scene.background = new T.Color(0x070c17);
    const key = new T.DirectionalLight(0xffecd3, 3.35);
    key.position.set(3, 5, 4);
    this.scene.add(key, this.rim, new T.HemisphereLight(0xf0f6ff, 0x646e8a, 1.42));
    const boxGeo = new T.BoxGeometry();
    function box(
      parent: T.Object3D,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      mat: T.Material
    ) {
      const m = new T.Mesh(boxGeo, mat);
      m.position.set(x, y, z);
      m.scale.set(w, h, d);
      parent.add(m);
    }
    const basalt = new T.MeshStandardMaterial({ color: 0x101723, roughness: 0.32, metalness: 0.42 });
    const edge = new T.MeshStandardMaterial({ color: 0x82786a, roughness: 0.24, metalness: 0.8 });
    const glow = new T.MeshBasicMaterial({ color: 0xffdfa0, toneMapped: false });
    box(this.scene, 0, -0.08, 0, 24, 0.16, 18, basalt);
    const wall = new T.Mesh(
      new T.PlaneGeometry(24, 7),
      new T.ShaderMaterial({
        uniforms: { clock: this.clock, winner: { value: this.winner } },
        vertexShader: `varying vec2 p;
    void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `varying vec2 p;
    uniform float clock;
    uniform vec3 winner;
    void main(){
      vec2 q=vec2(abs(p.x)-p.y*.39,p.y+1.);
      float checker=mod(floor(q.x*4.)+floor(q.y*4.),2.);
      float bars=1.-smoothstep(.025,.051,abs(fract(q.x*3.)-.5));
      float band=smoothstep(1.7,2.1,q.x)*(1.-smoothstep(3.,4.7,q.x));
      float sweep=exp(-2.*pow(abs(p.x-3.6*sin(clock*.96)+p.y*.56),2.));
      vec3 base=vec3(.009,.018,.041)+vec3(.028,.052,.082)*exp(-.38*dot(q,q));
      base+=checker*.007+winner*(.08+.22*sweep)*band;
      base+=vec3(1.,.64,.24)*bars*band*(.12+1.8*sweep);
      base+=vec3(.12,.16,.22)*sweep*.37;
      gl_FragColor=vec4(base,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
      })
    );
    wall.position.set(0, 3.4, -1.62);
    this.scene.add(wall, streamers(this.clock, this.winner));
    for (const y of [0.14, 0.22, 3.43, 3.51]) box(this.scene, 0, y, -1.59, 24, 0.015, 0.022, glow);

    // Upload every possible nameplate before lights out. Classification
    // only changes UV offsets and colors, never shaders or texture contents.
    this.atlas = canvasMap(1024, 1024, (c) => {
      // The final row is reserved for the three metallic position markers.
      medals.forEach((tint, i) => {
        c.fillStyle = '#0c101b';
        c.fillRect(i * 128, 896, 128, 128);
        c.fillStyle = '#' + tint.toString(16);
        c.font = 'italic 900 106px sans-serif';
        c.textAlign = 'center';
        c.fillText(String(i + 1), i * 128 + 61, 998, 110);
      });
      roster.forEach((car, i) => {
        const x = (i % 4) * 256,
          y = Math.floor(i / 4) * 128;
        this.origins.set(car.driverCode, new T.Vector2(x / 1024, 1 - (y + 128) / 1024));
        c.fillStyle = '#0c101b';
        c.fillRect(x, y, 256, 128);
        c.fillStyle = car.teamColorCss;
        c.fillRect(x + 12, y + 28, 7, 72);
        c.fillStyle = '#ffffff';
        c.font = 'italic 900 68px sans-serif';
        c.textAlign = 'left';
        c.fillText(car.driverCode, x + 29, y + 88, 137);
        c.fillStyle = '#f6d69d';
        c.font = 'bold 40px sans-serif';
        c.fillText(car.driverNumber, x + 181, y + 80, 63);
      });
    });
    const shadowMat = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 p;void main(){
      vec2 d=vec2(abs(p.x)-.102,p.y+.043);
      gl_FragColor=vec4(.001,.002,.005,.79*exp(-dot(d,d)*75.)+.49*exp(-dot(p,p)*14.));
    }`,
    });
    const shadowGeo = new T.PlaneGeometry(1.34, 1.25);
    const template = bakeDriver();
    for (let i = 0; i < Math.min(3, roster.length); i++) {
      const x = [0, -1.54, 1.54][i],
        h = [0.8, 0.56, 0.45][i];
      const step = new T.Group();
      step.position.x = x;
      this.steps.push(step);
      this.scene.add(step);
      const stripe = new T.MeshBasicMaterial({ color: medals[i], toneMapped: false });
      this.stripes.push(stripe);
      box(step, 0, h / 2, 0, 1.51, h, 1.42, basalt);
      box(step, 0, h - 0.038, 0, 1.52, 0.036, 1.43, stripe);
      box(step, 0, h - 0.008, 0, 1.52, 0.016, 1.44, edge);
      box(step, 0, 0.026, 0, 1.52, 0.012, 1.43, new T.MeshBasicMaterial({ color: medals[i] }));
      const shadow = new T.Mesh(shadowGeo, shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = h + 0.002;
      step.add(shadow);
      const badge = new T.Vector2();
      this.badges.push(badge);
      const label = new T.MeshBasicMaterial({ map: this.atlas, toneMapped: false });
      label.customProgramCacheKey = () => 'podium-nameplate';
      label.onBeforeCompile = (shader) => {
        shader.uniforms.badgeOrigin = { value: badge };
        shader.uniforms.rankOffset = { value: i * 0.125 };
        shader.fragmentShader =
          'uniform vec2 badgeOrigin; uniform float rankOffset;\n' +
          shader.fragmentShader.replace(
            '#include <map_fragment>',
            `vec2 rankUv=vec2(rankOffset,0.)+clamp(vec2(vMapUv.x*3.,vMapUv.y),.015,.985)*.125;
             vec2 nameUv=badgeOrigin+clamp(vec2(vMapUv.x*1.5-.5,vMapUv.y),.015,.985)*vec2(.25,.125);
             diffuseColor*=mix(texture2D(map,rankUv),texture2D(map,nameUv),step(.33333,vMapUv.x));`
          );
      };
      const plate = new T.Mesh(new T.PlaneGeometry(1.27, Math.min(h - 0.105, 0.44)), label);
      plate.position.set(0, h * 0.48, 0.714);
      step.add(plate);
      const driver = new PodiumDriver(template, this.atlas, badge);
      this.cast.push(driver);
      driver.root.position.set(x, h, 0);
      driver.root.rotation.y = -x * 0.15;
      this.scene.add(driver.root);
      if (!i) driver.rig.torso.add(this.cup);
    }
    if (rows.length) this.setResults(rows);
    this.update(0, 1.78);
  }

  setResults(rows: DriverLeaderboardEntry[]) {
    const podium = podiumOrder(rows);
    this.cast.forEach((driver, i) => {
      const row = podium[i];
      driver.root.visible = this.steps[i].visible = !!row;
      if (!row) return;
      const team = TEAMS.find((t) => t.name === row.teamName);
      driver.dress(team?.colors[0] ?? row.teamColorCss, team?.colors[1] ?? '#ffffff');
      this.stripes[i].color.set(row.teamColorCss);
      const origin = this.origins.get(row.driverCode);
      if (origin) this.badges[i].copy(origin);
      if (!i) this.winner.set(row.teamColorCss);
    });
    return podium.length > 0;
  }

  prepare(renderer: T.WebGLRenderer) {
    const scissor = renderer.getScissor(new T.Vector4()),
      enabled = renderer.getScissorTest();
    try {
      this.update(6.6, 1.78);
      renderer.setScissorTest(true);
      renderer.setScissor(0, 0, 4, 4);
      renderer.render(this.scene, this.camera);
    } finally {
      renderer.setScissor(scissor);
      renderer.setScissorTest(enabled);
    }
  }

  update(t: number, aspect: number) {
    this.clock.value = t;
    this.rim.position.set(-3.2 + 1.8 * Math.sin(0.82 * t), 3, -3);
    for (let i = 0; i < this.cast.length; i++) this.cast[i].animate(t, i);
    if (this.cast.length) this.cup.position.copy(this.cast[0].grip);
    const wide = ease(t, 2.55, 6.45),
      rise = ease(t, 0.94, 3.05);
    const cam = this.camera;
    cam.aspect = aspect;
    cam.fov = 34 + 3 * wide;
    cam.updateProjectionMatrix();
    const radius = lerp(Math.max(2.26, 1.39 / aspect) + 0.65 * rise, Math.max(6.3, 8.35 / aspect), wide);
    const yaw = 0.62 - 0.76 * ease(t, -0.6, 6.85) + 0.32 * ease(t, 5.45, 12);
    cam.position.set(Math.sin(yaw) * radius, 1.77 + 0.47 * rise - 0.56 * wide, Math.cos(yaw) * radius + 0.14);
    cam.lookAt(0, lerp(2.16 + 0.31 * rise, 1.56, wide), 0.16);
  }
  dispose() {
    const geometries = new Set<T.BufferGeometry>(),
      mats = new Set<T.Material>();
    this.scene.traverse((o) => {
      if (o instanceof T.SkinnedMesh) o.skeleton.dispose();
      if (o instanceof T.Mesh) {
        geometries.add(o.geometry);
        mats.add(o.material);
      }
    });
    for (const g of geometries) g.dispose();
    for (const m of mats) m.dispose();
    this.atlas.dispose();
    this.scene.clear();
    this.scene.environment = null;
  }
}
