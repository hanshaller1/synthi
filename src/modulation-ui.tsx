import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import type { Param, Patch, FxSlot } from "./model";
import { fxValues, FX_SLOT_MODES } from "./fx-spec";
import { DYNAMIC_META } from "./parameter-spec";
import { setParameters } from "./parameters";
import { ModulationDisplayStore } from "./modulation-display";
import type { ModulationReadings, ControlModulation, ModulationPoint } from "./modulation-display";
import { parameterPosition } from "./parameter-scale";
import type { ControlScale } from "./parameter-scale";
const Context=createContext<{store:ModulationDisplayStore;patch:Patch}|null>(null);
type StepLocks = Partial<Record<Param, number>>;
const NO_LOCKS: StepLocks = {};
const StepLocksContext = createContext<StepLocks>(NO_LOCKS);

export function useParameterLocked(id?: Param | readonly Param[], override?: boolean): boolean {
  const locks = useContext(StepLocksContext);
  if (override !== undefined) return override;
  if (typeof id === "string") return Object.hasOwn(locks, id);
  return id?.some((key) => Object.hasOwn(locks, key)) ?? false;
}
const noSubscribe=()=>()=>{};
const noFx=()=>undefined;
/** Live displays refresh 15 times per second; the worklets report at that rate. */
const DISPLAY_RATE=15;

export function ModulationProvider({patch,locks=NO_LOCKS,track,read,release,children}:{
  patch:Patch;locks?:Partial<Record<Param,number>>;track:number;
  read:()=>ModulationReadings|undefined;release:()=>void;children:ReactNode;
}){
  const effective=useMemo(()=>Object.keys(locks).length?setParameters(patch,locks):patch,[patch,locks]);
  const store=useMemo(()=>new ModulationDisplayStore(effective),[track]);
  const readRef=useRef(read),releaseRef=useRef(release);readRef.current=read;releaseRef.current=release;
  const value=useMemo(()=>({store,patch:effective}),[store,effective]);
  useLayoutEffect(()=>store.setPatch(effective),[store,effective]);
  useEffect(()=>{
    let frame=0,last=0,observing=false;
    const stop=releaseRef.current;
    const suspend=()=>{if(observing){stop();store.clear();observing=false;}};
    const visibility=()=>{if(document.hidden)suspend();};
    const tick=(at:number)=>{
      if(document.hidden||!store.observed)suspend();
      else if(at-last>=1000/DISPLAY_RATE){last=at-(at-last)%(1000/DISPLAY_RATE);store.update(readRef.current());observing=true;}
      frame=requestAnimationFrame(tick);
    };
    document.addEventListener("visibilitychange",visibility);frame=requestAnimationFrame(tick);
    return()=>{cancelAnimationFrame(frame);document.removeEventListener("visibilitychange",visibility);suspend();};
  },[store]);
  return <Context.Provider value={value}>
    <StepLocksContext.Provider value={locks}>{children}</StepLocksContext.Provider>
  </Context.Provider>;
}
/** Override only the range preview for a selected parameter-lock edit. Live
 * points keep their own voice/FX bases and are never moved to the selected step. */
export function ModulationPatchScope({patch,locks,children}:{patch:Patch;locks:Partial<Record<Param,number>>;children:ReactNode}){
  const context=useContext(Context),effective=useMemo(()=>setParameters(patch,locks),[patch,locks]);
  const value=useMemo(()=>context?{store:context.store,patch:effective}:null,[context,effective]);
  const selectedLocks = useContext(StepLocksContext);
  // A note or a step opened independently in the lock list has its own preview.
  return <Context.Provider value={value}>
    <StepLocksContext.Provider value={locks === selectedLocks ? selectedLocks : NO_LOCKS}>
      {children}
    </StepLocksContext.Provider>
  </Context.Provider>;
}
const visibilityListeners=new Map<Element,(visible:boolean)=>void>();
let visibilityObserver:IntersectionObserver|undefined;
function observeOverlay(element:Element,listener:(visible:boolean)=>void){
  if(typeof IntersectionObserver==="undefined")return()=>{};
  visibilityObserver??=new IntersectionObserver(entries=>{
    for(const entry of entries)visibilityListeners.get(entry.target)?.(entry.isIntersecting);
  });
  visibilityListeners.set(element,listener);visibilityObserver.observe(element);
  return()=>{
    visibilityObserver?.unobserve(element);visibilityListeners.delete(element);
    if(!visibilityListeners.size){visibilityObserver?.disconnect();visibilityObserver=undefined;}
  };
}
const ARC="M 11.494 52.506 A 29 29 0 1 1 52.506 52.506";
const POINTS=32;
const VOICE_COLORS=["#b5c49e","#9dc7c6","#d5b38e","#b1adda","#c9a9b9","#a5c2d7"];
function displayPoints(points:ModulationPoint[]){
  return points.length<=POINTS?points:Array.from({length:POINTS},(_,i)=>points[Math.floor(i*(points.length-1)/(POINTS-1))]);
}
function tooltip(state: ControlModulation, base: number, format: (v: number) => string) {
  const values = state.points.map((point) => point.value);
  const low = Math.min(...values), high = Math.max(...values);
  const live = !values.length ? "Kein Live-Wert" : low === high ? `Live ${format(low)}` : `Live ${format(low)} – ${format(high)}`;
  const shown = state.routes.slice(0, 4).map((route) => route.replace(/^Route \d+ · /, ""));
  if (shown.length < state.routes.length) shown.push(`+${state.routes.length - shown.length} weitere Routen`);
  return [
    `Basis ${format(base)}  ·  ${live}`,
    `Spanne ${format(state.min)} – ${format(state.max)}`,
    ...shown,
  ].join("\n");
}
/** Only this SVG layer is painted at frame rate. Native/base controls and their
 * handlers remain React-controlled; the audio code never calls React setters. */
export function ModulationOverlay({id,base,scale,kind,format,baseTitle}:{
  id?:Param;base:number;scale:ControlScale;kind:"knob"|"slider"|"select";format:(v:number)=>string;baseTitle:string;
}){
  const context=useContext(Context),svg=useRef<SVGSVGElement>(null),badge=useRef<HTMLSpanElement>(null);
  const {min,max,log,power}=scale,store=context?.store,patch=context?.patch;
  // The listeners and observers stay while a control moves: they read the
  // current values here, and an edit only repaints.
  const current=useRef({base,format,baseTitle,patch}),repaint=useRef<()=>void>(undefined);
  current.current={base,format,baseTitle,patch};
  useLayoutEffect(()=>{
    const root=svg.current;if(!root||!store||!id)return;
    const host=kind==="knob"?root.parentElement:root.parentElement?.querySelector(kind==="select"?"select":"input");
    if(!host)return;
    const range=root.querySelector<SVGPathElement>(".modulation-range")!,band=root.querySelector<SVGPathElement>(".modulation-live-band")!;
    const dots=[...root.querySelectorAll<SVGElement>(".modulation-point")];
    const set=(node:Element,name:string,v:string)=>{if(node.getAttribute(name)!==v)node.setAttribute(name,v);};
    const position=(v:number)=>parameterPosition(v,{min,max,log,power});
    // Slider strokes keep their width (non-scaling-stroke), and Chrome then
    // measures dashes in screen pixels, ignoring pathLength: a dashed segment
    // lands in the wrong place and repeats on wide sliders. Draw the segment
    // itself there; only the knob arc uses dashes.
    const arc=(node:SVGPathElement,low:number,high:number)=>{
      if(kind!=="knob"){set(node,"d",`M${low*100} 7H${Math.max(low,high)*100}`);return;}
      set(node,"stroke-dasharray",`${Math.max(0,high-low)*100} 100`);set(node,"stroke-dashoffset",String(-low*100));
    };
    let tip: HTMLDivElement | undefined, placing = 0;
    const hide = () => {
      if (!tip) return;
      tip.remove();
      tip = undefined;
      cancelAnimationFrame(placing);
      placing = 0;
      host.title = current.current.baseTitle;
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
    const place = () => {
      if (!tip) return;
      const rect = host.getBoundingClientRect();
      const left = rect.left + (rect.width - tip.offsetWidth) / 2;
      tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, left))}px`;
      const below = rect.bottom + 8;
      tip.style.top = `${below + tip.offsetHeight <= innerHeight - 8 ? below : Math.max(8, rect.top - tip.offsetHeight - 8)}px`;
    };
    const control = () => store.control(id, current.current.base, current.current.patch);
    const describe = (state = control()) => {
      if (!state?.routed || !host.matches(":hover, :focus-visible") ||
          host.parentElement?.querySelector(".knob-entry") || document.querySelector(".parameter-menu")) {
        hide();
        return;
      }
      if (!tip) {
        tip = document.createElement("div");
        tip.className = "modulation-tooltip";
        tip.setAttribute("aria-hidden", "true");
        document.body.append(tip);
        window.addEventListener("scroll", place, true);
        window.addEventListener("resize", place);
      }
      // An edit of the value renders the title again.
      if (host.hasAttribute("title")) host.removeAttribute("title");
      const { base, format } = current.current, content = tooltip(state,base,format);
      if (tip.textContent === content) return;
      const first = !tip.textContent;
      tip.textContent = content;
      // Measuring forces a layout: once per frame is enough while a control moves.
      if (first) place();
      else if (!placing) placing = requestAnimationFrame(() => { placing = 0; place(); });
    };
    const onHover = () => describe();
    const paint=()=>{
      const base=current.current.base,state=control(),active=!!state?.routed&&(state.max-state.min>1e-10||state.points.some(p=>Math.abs(p.value-base)>1e-10));
      root.classList.toggle("is-active",active);
      if(!active||!state){if(badge.current)badge.current.hidden=true;describe(state);return;}
      const low=position(state.min),high=position(state.max);arc(range,low,high);
      const all=state.points,points=displayPoints(all);
      const positions=points.map(p=>position(p.value)),allPositions=all.map(p=>position(p.value));
      band.style.display=positions.length>1?"":"none";
      if(positions.length>1)arc(band,Math.min(...allPositions),Math.max(...allPositions));
      for(let i=0;i<dots.length;i++){
        const dot=dots[i],p=points[i];dot.style.display=p?"":"none";if(!p)continue;
        const value=positions[i];
        if(kind==="knob"){
          const angle=(-135+value*270)*Math.PI/180;
          set(dot,"cx",String(32+29*Math.sin(angle)));set(dot,"cy",String(32-29*Math.cos(angle)));
          set(dot,"r",points.length>1?"1.9":"2.7");
        }else{set(dot,"x1",String(value*100));set(dot,"x2",String(value*100));}
        set(dot,"data-sampled",String(p.sampled));set(dot,"stroke",VOICE_COLORS[(p.voice??0)%VOICE_COLORS.length]);
      }
      if(badge.current){badge.current.hidden=state.voices<2&&!state.grains;badge.current.textContent=state.grains?`×${state.grains}G`:`×${state.voices}`;}
      if(tip||host.matches(":hover, :focus-visible"))describe(state);
    };
    host.addEventListener("pointerenter", onHover);
    host.addEventListener("pointerleave", onHover);
    host.addEventListener("focus", onHover);
    host.addEventListener("blur", hide);
    host.addEventListener("contextmenu", hide);
    repaint.current=paint;let unsubscribe=store.subscribe(paint);
    const unobserve=observeOverlay(root,visible=>{
      unsubscribe();unsubscribe=visible?store.subscribe(paint):()=>{};
      if(visible)paint();else hide();
    });
    return () => {
      repaint.current=undefined;
      unobserve(); unsubscribe(); hide();
      host.removeEventListener("pointerenter", onHover);
      host.removeEventListener("pointerleave", onHover);
      host.removeEventListener("focus", onHover);
      host.removeEventListener("blur", hide);
      host.removeEventListener("contextmenu", hide);
    };
  },[store,id,min,max,log,power,kind]);
  useLayoutEffect(()=>{repaint.current?.();},[store,id,min,max,log,power,kind,patch,base,baseTitle]);
  if(!id||!context)return null;
  return <>
    <svg ref={svg} className={`modulation-overlay ${kind==="knob"?"knob-ring knob-modulation":kind==="select"?"slider-modulation select-modulation":"slider-modulation"}`} viewBox={kind==="knob"?"0 0 64 64":"0 0 100 14"} preserveAspectRatio={kind==="knob"?"xMidYMid meet":"none"} aria-hidden="true">
      <path d={kind==="knob"?ARC:"M0 7H100"} className="modulation-range" pathLength="100"/>
      <path d={kind==="knob"?ARC:"M0 7H100"} className="modulation-live-band" pathLength="100"/>
      {Array.from({length:POINTS},(_,i)=>kind==="knob"?<circle key={i} className="modulation-point" r="2.2" style={{display:"none"}}/>:<line key={i} className="modulation-point" y1="3" y2="11" style={{display:"none"}}/>)}
    </svg>
    <span ref={badge} className={`modulation-poly-count ${kind}-poly-count`} hidden aria-hidden="true"/>
  </>;
}
export function useEffectiveFxValues(values:Record<string,number>,slot:FxSlot,mode:string){
  const context=useContext(Context);
  const reading=useSyncExternalStore(context?.store.subscribe??noSubscribe,context?.store.getFx??noFx,noFx)?.values;
  const live=Number.isFinite(reading?.[`fx.${slot}.sampleRate`]);
  const actualMode=live?(FX_SLOT_MODES[slot][Math.round(reading?.[`fx.${slot}.mode`]??-1)]??mode):mode;
  const result=context?{...values,...fxValues(context.patch,actualMode)}:{...values};
  if(live&&reading){
    for(const [key,base]of Object.entries(result)){
      const id=`fx.${slot}.${actualMode}.${key}`,meta=DYNAMIC_META[id as keyof typeof DYNAMIC_META];
      result[key]=reading[id]??reading[meta?.canonical??id]??base;
    }
    for(const key of ["phase","age","gate","bypass","tempo","sampleRate","previousMode","transition"])
      result[`__${key}`]=reading[`fx.${slot}.${key}`]??result[`__${key}`]??0;
  }
  return {mode:actualMode,values:result,live};
}
