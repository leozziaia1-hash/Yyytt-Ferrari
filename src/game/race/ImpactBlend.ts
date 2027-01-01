import * as T from 'three';

// Keep one outgoing frame on the GPU. The incoming shot is live and renders
// once per frame. Never read pixels back to the CPU or run two scenes.
export class ImpactBlend {
  private size = new T.Vector2();
  private texture?: T.FramebufferTexture;
  private duration = 0;
  private elapsed = 0;
  private uniforms = { previous: { value: null as T.Texture | null }, progress: { value: 1 } };
  readonly quad = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `
      varying vec2 coord;
      void main(){
        coord = uv;
        gl_Position = vec4(position.xy,0.,1.);
      }
    `,
      fragmentShader: `
      uniform sampler2D previous;
      uniform float progress;
      varying vec2 coord;
      void main(){
        // Short radial shutter trail. The stored frame is already display encoded.
        vec2 shift = (coord - .5) * (.028 * progress);
        vec3 c = texture2D(previous, coord).rgb * .4;
        c += texture2D(previous, coord - shift).rgb * .35;
        c += texture2D(previous, coord - 2. * shift).rgb * .25;
        gl_FragColor = vec4(c, 1. - progress);
      }
    `,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
  );

  constructor() {
    this.quad.visible = this.quad.frustumCulled = false;
    this.quad.renderOrder = 10000;
  }

  prepare(renderer: T.WebGLRenderer) {
    if (this.quad.visible || !renderer.getDrawingBufferSize || !renderer.copyFramebufferToTexture) return;
    const { x, y } = renderer.getDrawingBufferSize(this.size);
    if (!x || !y || (this.texture?.image.width === x && this.texture.image.height === y)) return;
    this.cancel();
    this.texture?.dispose();
    const tex = new T.FramebufferTexture(x, y);
    tex.minFilter = tex.magFilter = T.LinearFilter;
    this.uniforms.previous.value = this.texture = tex;
    renderer.initTexture(tex);
  }

  // At the cut draw the outgoing view one last time, before changing the
  // transforms. The next frame begins moving the incoming camera.
  cut(renderer: T.WebGLRenderer, seconds: number, outgoing?: { scene: T.Scene; camera: T.Camera }) {
    if (!this.texture) return false;
    const size = renderer.getDrawingBufferSize(this.size);
    if (size.x !== this.texture.image.width || size.y !== this.texture.image.height) return false;
    try {
      // If the player accepts the repair immediately, preserve any
      // remaining dissolve from the previous shot in the outgoing frame.
      if (outgoing) renderer.render(outgoing.scene, outgoing.camera);
      renderer.copyFramebufferToTexture(this.texture);
      this.duration = seconds;
      this.elapsed = 0;
      this.uniforms.progress.value = 0;
      this.quad.visible = true;
      return true;
    } catch (error) {
      this.cancel();
      console.warn('Se omite el fundido de cámara', error);
      return false;
    }
  }

  advance(dt: number) {
    if (!this.quad.visible) return;
    this.elapsed += dt;
    this.uniforms.progress.value = T.MathUtils.smoothstep(this.elapsed, 0, this.duration);
    if (this.elapsed >= this.duration) this.cancel();
  }

  cancel() {
    this.quad.visible = false;
    this.uniforms.progress.value = 1;
  }

  dispose() {
    this.cancel();
    this.quad.removeFromParent();
    this.texture?.dispose();
    this.texture = undefined;
    this.uniforms.previous.value = null;
    this.quad.material.dispose();
    this.quad.geometry.dispose();
  }
}
