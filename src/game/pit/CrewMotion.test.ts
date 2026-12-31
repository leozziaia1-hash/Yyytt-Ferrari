import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import * as THREE from 'three';
import { TEAMS } from '../career/Teams';
import { makeCrewMaterial } from './CrewSuit';
import { body, jointCount } from './CrewAnatomy';
import { CrewModelRigFactory as Crew, OFFICIAL_TEAM_CONFIGS, curlFingers } from './CrewModelRigFactory';
import { CrewMotion, animateStandby } from './CrewMotion';
import { computeJackKinematics } from './PitCrewChoreographyMath';

const pos = (obj: THREE.Object3D) => obj.getWorldPosition(new THREE.Vector3());

describe('Procedural pit crew', () => {
  before(() => Crew.acquire());
  after(() => Crew.release());

  it('shares indexed meshes across teams with separate uniforms and rigs', () => {
    const a = Crew.buildPhotorealisticMechanic('tyre_tech_fl');
    const b = Crew.buildPhotorealisticMechanic('front_jack', OFFICIAL_TEAM_CONFIGS.rival_p2);
    const meshes = (group: THREE.Group) =>
      group.getObjectsByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh[];
    const main = meshes(a.proceduralBody),
      other = meshes(b.proceduralBody);
    assert.equal(main.length, 2);
    assert.notEqual(a.skeleton, b.skeleton);
    assert.equal(a.skeleton.bones.length, jointCount);
    assert.notEqual(main[0].material, other[0].material);
    assert.equal(main[0].material, main[1].material);
    assert.equal(other[0].material, other[1].material);
    assert.ok(main[0].geometry.index!.count > main[1].geometry.index!.count);
    for (const [lod, mesh] of main.entries()) {
      assert.equal(mesh.geometry, other[lod].geometry);
      const { skinIndex, skinWeight, position, normal } = mesh.geometry.attributes;
      assert.equal(position.count, skinIndex.count);
      const active = new Set<number>();
      for (let v = 0; v < position.count; v++) {
        let weight = 0;
        for (let i = 0; i < 4; i++) {
          const index = skinIndex.getComponent(v, i);
          const w = skinWeight.getComponent(v, i);
          assert.ok(index >= 0 && index < jointCount && w >= 0 && w <= 1);
          if (w > 0) active.add(index);
          weight += w;
        }
        assert.ok(Math.abs(weight - 1) < 1e-6);
      }
      assert.equal(active.size, jointCount);
      for (const attr of [position, normal]) assert.ok(attr.array.every(Number.isFinite));
    }
    const before = b.fingers[0][1].rotation.z;
    curlFingers(a, 0, 1);
    assert.equal(b.fingers[0][1].rotation.z, before);
    assert.notEqual(a.fingers[0][1].rotation.z, before);
  });

  it('re-dresses the existing rig for either seat without recolouring another pit box', () => {
    const rig = Crew.buildPhotorealisticMechanic('tyre_tech_fl', OFFICIAL_TEAM_CONFIGS.apex, true);
    const skins = rig.proceduralBody.getObjectsByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh[];
    const geometry = skins.map((mesh) => mesh.geometry);
    const visitor = Crew.buildPhotorealisticMechanic('front_jack');
    const uniforms = new Set<string>();
    for (const team of TEAMS) {
      Crew.dress(visitor, team);
      const shared = Crew.teamFabric(team);
      const other = visitor.proceduralBody.getObjectByName('CrewSuit') as THREE.SkinnedMesh;
      assert.equal(other.material, shared);
      for (const [, , number] of team.drivers) {
        const driver = makeCrewMaterial(team, number);
        Crew.dress(rig, team, driver);
        uniforms.add(driver.name);
        assert.equal(other.material, shared);
        assert.notEqual(other.material, driver);
        for (const [i, mesh] of skins.entries()) {
          assert.equal(mesh.material, driver);
          assert.equal(mesh.skeleton, rig.skeleton);
          assert.equal(mesh.geometry, geometry[i]);
        }
        let bands = 0;
        rig.toolMesh!.traverse((node) => {
          if (node instanceof THREE.Mesh && node.material.name === 'WheelGunTrim') {
            assert.equal('#' + node.material.color.getHexString(), team.colors[2]);
            bands++;
          }
        });
        assert.ok(bands > 0);
        driver.dispose();
      }
    }
    assert.equal(uniforms.size, 2 * TEAMS.length);
    rig.skeleton.dispose();
    visitor.skeleton.dispose();
  });

  it('holds both wheel-gun grips through torque and opens the signalling glove', () => {
    const rig = Crew.buildPhotorealisticMechanic('tyre_tech_fl', OFFICIAL_TEAM_CONFIGS.apex, true);
    const root = new THREE.Group(),
      motion = new CrewMotion(rig, 4);
    root.add(rig.proceduralBody);
    root.position.set(-22, 0, -110.5);
    root.rotation.y = Math.PI / 2;
    const gun = rig.toolMesh!;
    gun.position.set(0, 0.553, 0.49);
    for (let i = 0; i < 90; i++) {
      motion.begin();
      rig.leftArmIK.tracking = rig.rightArmIK.tracking = true;
      rig.leftArmIK.target.copy(pos(gun.userData.leftGrip));
      rig.rightArmIK.target.copy(pos(gun.userData.rightGrip));
      motion.update(root, 1 / 90, i / 90, 0.83, true);
      if (i > 35) {
        for (const arm of [rig.leftArmIK, rig.rightArmIK])
          assert.ok(pos(arm.hand).distanceTo(arm.target) < 0.002);
      }
    }
    assert.ok(rig.pelvisGroup.position.y < body.pelvis - 0.26);
    const closed = Math.abs(rig.fingers[0][1].rotation.z);
    for (let i = 0; i < 60; i++) {
      motion.begin();
      rig.leftArmIK.tracking = rig.rightArmIK.tracking = true;
      rig.leftArmIK.target.copy(root.localToWorld(new THREE.Vector3(0.29, 1.87, 0.17)));
      motion.update(root, 1 / 60, 1 + i / 60, 0.97, true);
    }
    assert.ok(Math.abs(rig.fingers[0][1].rotation.z) < closed * 0.4);
    assert.ok(pos(rig.leftArmIK.hand).y > 1.8);
    assert.ok(rig.pelvisGroup.position.y > body.pelvis - 0.05);
  });

  it('keeps the handle ahead of the knees and follows it through a lift', () => {
    const rig = Crew.buildPhotorealisticMechanic('rear_jack');
    const motion = new CrewMotion(rig, 1);
    for (let i = 0; i < 120; i++) {
      const k = computeJackKinematics(Math.max(0, i - 24) / 60);
      assert.ok(k.leftGripLocal.z > 0.25);
      motion.begin();
      rig.leftArmIK.tracking = rig.rightArmIK.tracking = true;
      rig.leftArmIK.target.copy(k.leftGripLocal);
      rig.rightArmIK.target.copy(k.rightGripLocal);
      motion.update(rig.proceduralBody, 1 / 120, i / 120, 0, true);
      if (i > 18) {
        for (const arm of [rig.leftArmIK, rig.rightArmIK])
          assert.ok(pos(arm.hand).distanceTo(arm.target) < 0.006);
      }
    }
  });

  it('plants one boot while the other swings and settles both boots after a step', () => {
    for (const fps of [30, 60, 120]) {
      const rig = Crew.buildPhotorealisticMechanic('tyre_on_fr');
      const root = rig.proceduralBody;
      const motion = new CrewMotion(rig, 2);
      let leftHigh = 0,
        rightHigh = 0;
      for (let i = 0; i < fps * 3; i++) {
        const t = i / fps;
        root.position.z = THREE.MathUtils.smootherstep(t, 0, 1.64);
        motion.begin();
        motion.update(root, 1 / fps, t, 0, true);
        const left = pos(rig.leftLeg.ankle).y - body.ankle;
        const right = pos(rig.rightLeg.ankle).y - body.ankle;
        assert.ok(Math.abs(Math.min(left, right)) < 0.001);
        leftHigh = Math.max(leftHigh, left);
        rightHigh = Math.max(rightHigh, right);
        if (t > 2.6) assert.ok(Math.max(left, right) < 0.001);
      }
      assert.ok(leftHigh > 0.04 && rightHigh > 0.04);
    }
  });

  it('keeps the neighbouring garage active without moving its grounded boots', () => {
    const rig = Crew.buildPhotorealisticMechanic('tyre_tech_fr', OFFICIAL_TEAM_CONFIGS.rival_p2, true);
    Crew.poseStaticMechanic(rig, rig.role, true, true);
    const motion = new CrewMotion(rig, 2);
    const gun = rig.toolMesh!;
    const start = pos(rig.rightLeg.ankle);
    const heading = rig.headGroup.quaternion.clone();
    for (let i = 0; i <= 480; i++) {
      animateStandby(rig, i / 60, true);
      motion.hold(rig.proceduralBody, gun.userData.leftGrip, gun.userData.rightGrip, 1 / 60);
      assert.ok(pos(rig.leftArmIK.hand).distanceTo(pos(gun.userData.leftGrip)) < 0.002);
      assert.ok(pos(rig.rightArmIK.hand).distanceTo(pos(gun.userData.rightGrip)) < 0.002);
    }
    assert.ok(heading.angleTo(rig.headGroup.quaternion) > 0.04);
    assert.ok(pos(rig.rightLeg.ankle).distanceTo(start) < 1e-6);
  });
});
