/** Gain computer of the master compressor when it listens to a sidechain
 * (a track, or the filtered mix itself; see MasterProcessor). Input: the
 * filtered sidechain signal. Output: the linear gain for the compressor's
 * VCA, without lookahead, so dry and compressed signal stay aligned for the
 * dry/wet mix. Peak level of both channels, soft knee as the native
 * compressor (10 dB), attack and release smooth the reduction in dB. With
 * `report` it posts its deepest reduction and the peak of its input about
 * 30 times per second. */
export const sidechainProcessor = `
class PhaseSidechainDetector extends AudioWorkletProcessor {
  static get parameterDescriptors(){return [
    {name:'threshold',defaultValue:-18,minValue:-100,maxValue:0,automationRate:'k-rate'},
    {name:'ratio',defaultValue:3,minValue:1,maxValue:20,automationRate:'k-rate'},
    {name:'knee',defaultValue:10,minValue:0,maxValue:40,automationRate:'k-rate'},
    {name:'attack',defaultValue:.015,minValue:.0001,maxValue:1,automationRate:'k-rate'},
    {name:'release',defaultValue:.2,minValue:.001,maxValue:2,automationRate:'k-rate'}
  ];}
  constructor(options){
    super();this.env=0;this.report=!!(options.processorOptions&&options.processorOptions.report);this.frames=0;this.deepest=0;this.peak=0;this.disposed=false;
    this.port.onmessage=({data})=>{if(data==='dispose'){this.disposed=true;this.port.close();}};
  }
  process(inputs,outputs,params){
    if(this.disposed)return false;
    const out=outputs[0]&&outputs[0][0];if(!out)return true;
    const input=inputs[0]||[],left=input[0],right=input[1]||left;
    const threshold=params.threshold[0],knee=Math.max(params.knee[0],1e-6),slope=1/params.ratio[0]-1;
    const attack=Math.exp(-1/(params.attack[0]*sampleRate)),release=Math.exp(-1/(params.release[0]*sampleRate));
    let env=this.env,deepest=0,peak=0;
    for(let i=0;i<out.length;i++){
      const x=left?Math.max(Math.abs(left[i]),Math.abs(right[i])):0;if(x>peak)peak=x;
      const over=(x>1e-6?20*Math.log10(x):-120)-threshold;
      const target=2*over<-knee?0:2*over<=knee?slope*(over+knee/2)*(over+knee/2)/(2*knee):slope*over;
      env=target<env?attack*env+(1-attack)*target:release*env+(1-release)*target;
      if(!(env>-150))env=env<=-150?-150:0;
      out[i]=Math.pow(10,env/20);
      if(env<deepest)deepest=env;
    }
    this.env=env;
    if(this.report){
      this.frames+=out.length;if(deepest<this.deepest)this.deepest=deepest;if(peak>this.peak)this.peak=peak;
      if(this.frames>=sampleRate/30){this.frames=0;this.port.postMessage({reduction:this.deepest,input:this.peak});this.deepest=0;this.peak=0;}
    }
    return true;
  }
}
registerProcessor('phase-sidechain-detector',PhaseSidechainDetector);
`;
