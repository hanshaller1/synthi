import { GRAIN_CONTROL_SET } from "./grain-tools";
import { FX_PARAMETERS, FX_PARAMETER_META } from "./fx-spec";
import { KICK_CONTROLS, isKickParameter } from "./kick-config";
import { SNARE_CONTROLS, isSnareParameter } from "./snare-config";
import { HAT_CONTROLS, isHatParameter } from "./hat-config";
import { ELEKTRON_CONTROLS, isElektronParameter } from "./elektron-config";
import { ENGINE_DISCRETE } from "./engine-config";
import { FILTER_DISCRETE } from "./filter-config";
import { FM_KEYS } from "./fm-config";
import { PARAMS, MOD_TARGETS } from "./model";
import type { Modulation, Numbers, Param, Patch } from "./model";
import { DYNAMIC_META, getParameter, isDynamicParameter, normalizeModulationPatch, setParameters } from "./parameter-spec";
import type { ParameterMeta } from "./parameter-spec";
import { addPluginParameterSink } from "./plugin-parameters";
export { getParameter, isDynamicParameter, setParameters };
export const FX_GLOBALS=[...FX_PARAMETERS];
export const PARAMETER_REGISTRY = Object.fromEntries(Object.entries(PARAMS).map(([id,[min,max,fallback]])=>{
  const target=MOD_TARGETS[id as Param];
  const scale=FX_PARAMETER_META[id]?.log||min>0&&max/min>=100?"log":"linear";
  const meta:ParameterMeta=DYNAMIC_META[id as keyof typeof DYNAMIC_META]??{min,max,default:fallback,label:FX_PARAMETER_META[id]?.label??target.label,group:FX_PARAMETER_META[id]?.group??target.group,trigger:target.trigger,scale,scope:FX_PARAMETERS.has(id as Param)?"fx":/^(macro|random|modEnv)/.test(id)?"generator":"voice"};
  const drumOptions = isKickParameter(id) ? KICK_CONTROLS[id].options
    : isSnareParameter(id) ? SNARE_CONTROLS[id].options
    : isHatParameter(id) ? HAT_CONTROLS[id].options
    : isElektronParameter(id) ? ELEKTRON_CONTROLS[id].options : undefined;
  if (drumOptions) {
    const options = drumOptions.map((label, value) => ({ label, value })), order = isElektronParameter(id) ? ELEKTRON_CONTROLS[id].order : undefined;
    return [id, { ...meta, options: order?.map((value) => options[value]) ?? options }];
  }
  if(GRAIN_CONTROL_SET.has(id))return [id,{...meta,evaluation:"grain"}];
  if(meta.canonical){const canonical=PARAMS[meta.canonical as Param];return [id,{...meta,min:canonical[0],max:canonical[1],default:canonical[2],scale:FX_PARAMETER_META[meta.canonical]?.log?"log":"linear"}];}
  return [id,meta];
})) as Record<Param,ParameterMeta>;
// Effect plugin parameters are registered at run time (plugin-parameters.ts);
// Knob/Slider still check every id against this registry.
addPluginParameterSink((id,meta)=>{(PARAMETER_REGISTRY as Record<string,ParameterMeta>)[id]=meta;});
/** `p` with the locks of a step. A locked built-in wavetable plays instead of
 * the sound's own one. */
export function withLocks(p:Patch,locks:Partial<Numbers>):Patch {
  const next=setParameters(p,locks);
  return locks.wavetable===undefined||p.engine!=="wavetable"?next:{...next,wtTable:null};
}
/** Parameters with whole-number values only, besides those with options. */
export const integral = new Set<Param>(["tune", "osc2Tune", "sampleRoot", "unison", "harmonics", "wavetable", "sampleReverse", ...FILTER_DISCRETE, ...ENGINE_DISCRETE, ...FM_KEYS.filter((key) => /(?:Wave|Mode)$/.test(key))]);
export function parameterEdits(p:Patch,partial:Partial<Patch>):Patch {
  const values=Object.fromEntries(Object.entries(partial).filter(([id,value])=>isDynamicParameter(id)&&typeof value==="number")) as Partial<Numbers>;
  const base={...p,...partial};
  // Choosing a built-in wavetable replaces the sound's own one.
  if(partial.wavetable!==undefined&&!("wtTable" in partial)&&base.engine==="wavetable")base.wtTable=null;
  for(const id of Object.keys(values))delete base[id as Param];
  let result=setParameters(base,values);
  for(const id of Object.keys(values))if(/^lfo\.[1-3]\.mode$/.test(id))result.lfos[+id.split(".")[1]-1].legacyTriggerMod=false;
  if(partial.lfos||Object.keys(partial).some(id=>/^(macro|modEnv|random)/.test(id)))result.modVersion=2;
  if(partial.fxSettings||partial.fxPlugins||partial.pluginValues||["saturationOutputTrim","reverbLowCut","reverbHighCut","reverbWidth"].some(id=>id in partial))result.fxVersion=2;
  return normalizeModulationPatch(result);
}
export function routeCurve(value:number,curve:Modulation["curve"]="linear") {
  const x=Math.min(1,Math.abs(value));
  return curve==="exponential"?Math.sign(value)*x*x:curve==="logarithmic"?Math.sign(value)*Math.log1p(9*x)/Math.log(10):value;
}
export function modulationValue(base:number,amount:number,meta:Pick<ParameterMeta,"min"|"max"|"scale"> & {amountScale?:number}) {
  const {min,max}=meta;if(max===min)return min;
  if(meta.scale==="log"&&min>0)return Math.max(min,Math.min(max,Math.max(min,base)*Math.pow(max/min,amount/2)));
  return Math.max(min,Math.min(max,base+amount*(meta.amountScale??(max-min)/2)));
}
