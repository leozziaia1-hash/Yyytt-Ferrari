import { createV12, type EngineFrame } from './V12Synth';

/** One processor module per context, shared by the player's and rival's voices. */
const modules = new WeakMap<AudioContext, Promise<void>>();
function register(ctx: AudioContext) {
  const registered = modules.get(ctx);
  if (registered) return registered;
  const source = `
 const synth=${createV12.toString()};
 class V12 extends AudioWorkletProcessor{
   constructor(options){
     super();
     this.run=synth(sampleRate,options.processorOptions.seed);
     this.port.onmessage=e=>{this.state=e.data};
   }
   process(_,outputs){
     if(this.state===null)return false;
     const [a,b]=outputs[0];
     if(a&&b&&this.state)this.run(a,b,this.state);
     return true;
   }
 }
 registerProcessor('apex-v12',V12);`;
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const pending = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
  modules.set(ctx, pending);
  return pending;
}
export class V12Audio {
  private worklet?: AudioWorkletNode;
  private fallback?: ScriptProcessorNode;
  private stopped = false;
  readonly frame: EngineFrame = {
    rpm: 0,
    throttle: 0,
    health: 1,
    gear: 1,
    braking: false,
    speed: 0,
    mix: 31,
    bang: 0,
  };
  constructor(ctx: AudioContext, destination: AudioNode, seed: number) {
    const legacy = () => {
      if (this.stopped || ctx.state === 'closed') return;
      // Non-secure origins and older browsers have no AudioWorklet.
      const render = createV12(ctx.sampleRate, seed);
      const node = (this.fallback = ctx.createScriptProcessor(1024, 0, 2));
      node.onaudioprocess = ({ outputBuffer: b }) =>
        render(b.getChannelData(0), b.getChannelData(1), this.frame);
      node.connect(destination);
    };
    if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
      legacy();
      return;
    }
    register(ctx)
      .then(() => {
        if (this.stopped || ctx.state === 'closed') return;
        const node = (this.worklet = new AudioWorkletNode(ctx, 'apex-v12', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          processorOptions: { seed },
        }));
        node.onprocessorerror = () => {
          node.disconnect();
          this.worklet = undefined;
          legacy();
        };
        node.connect(destination);
        this.send();
      })
      .catch(legacy);
  }
  send() {
    this.worklet?.port.postMessage(this.frame);
  }
  dispose() {
    this.stopped = true;
    if (this.worklet) {
      this.worklet.port.postMessage(null);
      this.worklet.port.close();
      this.worklet.disconnect();
    }
    if (this.fallback) {
      this.fallback.onaudioprocess = null;
      this.fallback.disconnect();
    }
  }
}
