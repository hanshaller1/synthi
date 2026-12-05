/** Normalized ADSR including curved, interruptible release. */
export function modulationCurve(t:number,curve:number) {const c=Math.max(-100,Math.min(100,curve))*.06;if(Math.abs(c)<.00001)return t;return Math.expm1(c*t)/Math.expm1(c);}
export function modulationEnvelope(a:number,d:number,s:number,r:number,ac:number,dc:number,rc:number,time:number,release:number,curve:typeof modulationCurve=modulationCurve) {
  const held=Math.max(0,Math.min(time,release));let value=held<a&&a>0?curve(held/a,ac):held<a+d?1+(s-1)*curve((held-a)/Math.max(.00001,d),dc):s;
  if(time>release)value*=1-curve(Math.min(1,(time-release)/Math.max(.00001,r)),rc);
  return Math.max(0,Math.min(1,value));
}
/** Level (0 … 1) of the voice amplifier `time` seconds after the note
 * started, released at `release` (Infinity while held): attack, hold at full
 * level, decay to sustain, release. The curves bend the phases like the
 * filter envelope's (negative starts fast, 0 straight): attack and decay in
 * amplitude, the release in decibels, where 0 is the exponential fade to
 * -100 dB the amplifier has always used. A hold up to 1.1 ms is off (the
 * control's lowest setting). Self-contained: the control worklet embeds its
 * source. With hold off and all curves at 0 it is the original envelope. */
export function ampEnvelope(a:number,d:number,s:number,r:number,time:number,release:number,h=0,ac=0,dc=0,rc=0) {
  const bend=(x:number,curve:number)=>{const k=Math.max(-100,Math.min(100,curve))*.06;return Math.abs(k)<.00001?x:Math.expm1(k*x)/Math.expm1(k);};
  const hold=h>.0011?h:0,held=Math.max(0,Math.min(time,release));
  const value=held<a&&a>0?bend(held/a,ac):held<a+hold?1:held<a+hold+d?1+(s-1)*bend((held-a-hold)/Math.max(.00001,d),dc):s;
  if(time<=release)return Math.max(0,value);
  const fraction=Math.min(1,(time-release)/Math.max(.00001,r));
  return fraction>=1?0:Math.max(.00001,value)*Math.pow(.00001/Math.max(.00001,value),bend(fraction,rc));
}
