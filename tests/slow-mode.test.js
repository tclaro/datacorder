// node tests/slow-mode.test.js — modo ultra-lento: ida e volta com ruído, eco e relógios diferentes.
"use strict";
const assert = require("assert");
const { SlowMode } = require("../slow-mode.js"), { LiveDecoder } = require("../live-decoder.js");
const log = console.log; console.log = console.warn = () => {};
let seed = 7;
const rnd = () => (seed = (seed*1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const gauss = () => Math.sqrt(-2*Math.log(rnd()+1e-12))*Math.cos(2*Math.PI*rnd());
const enc = s => [...new TextEncoder().encode(s)], dec = b => new TextDecoder().decode(new Uint8Array(b));
const join = (...a) => { const o = new Float32Array(a.reduce((s,x)=>s+x.length,0)); let k=0; a.forEach(x=>{o.set(x,k);k+=x.length;}); return o; };
const pad = n => new Float32Array(n);
function room(x, sr, snrDb, echo){
  const y = Float32Array.from(x);
  if(echo) for(const [ms,g] of [[17,.4],[41,.3],[90,.15]]){ const d=Math.round(ms*sr/1000); for(let i=d;i<y.length;i++) y[i]+=g*x[i-d]; }
  const s = .3/Math.SQRT2*Math.pow(10,-snrDb/20); for(let i=0;i<y.length;i++) y[i]+=s*gauss(); return y;
}
function run(x, sr){
  const out=[]; let c;
  const d=new SlowMode.Decoder(sr,{ onStart(){c={bits:[],text:[],when:[]};out.push(c);}, onLength(n){c.n=n;}, onBit(b){c.bits.push(b);c.when.push(d.n/sr);},
    onByte(b,i){ if(i>0&&i<=c.n) c.text.push(b); }, onEnd(s){c.end=s;} });
  for(let i=0;i<x.length;i+=1024) d.push(x.subarray(i,i+1024));
  return out;
}
let ok=0; const test=(name,f)=>{ try{ const r=f(); ok++; log("ok   ",name,r||""); }catch(e){ log("FALHOU",name,e.message.split("\n")[0]); process.exitCode=1; } };
const T="Olá, 1977! 🧀";
const good=(r,t)=>{ assert.strictEqual(r.length,1,"inícios: "+r.length); assert.strictEqual(r[0].end,"ok",r[0].end+" "+dec(r[0].text)); assert.strictEqual(dec(r[0].text),t); };

for(const sr of [48000,44100]) for(const [n,snr,echo] of [["limpo",60,0],["ruído 10 dB acima do sinal",-10,0],["ruído 0 dB + eco forte",0,1]])
  test(`${sr} Hz, ${n}`, ()=>good(run(room(join(pad(12345),SlowMode.encode(enc(T),sr,.3),pad(sr)),sr,snr,echo),sr),T));
test("exatamente 1 byte por segundo", ()=>{ const a=SlowMode.encode(enc("a"),48000,.3).length, b=SlowMode.encode(enc("ab"),48000,.3).length; assert.strictEqual(b-a,48000);
  const w=run(join(pad(4800),SlowMode.encode(enc("abc"),48000,.3),pad(9000)),48000)[0].when; const dt=w.slice(1).map((v,i)=>v-w[i]).filter((v,i)=>i>2); assert(Math.max(...dt)<.17,"maior intervalo "+Math.max(...dt)); return "(um bit a cada ~125 ms)"; });
test("alto-falante que distorce e favorece os agudos", ()=>{ const x=SlowMode.encode(enc(T),48000,.3); let p=0;
  const y=x.map(v=>{ const z=v+.8*v*v; const o=z-.9*p; p=z; return o; }); good(run(room(join(pad(5000),y,pad(9000)),48000,5,1),48000),T); });
for(const ppm of [300,-300]) test(`relógio ${ppm} ppm fora, mensagem de 200 s`, ()=>{ const t="Relógios! ".repeat(18); assert(enc(t).length===198);
  const x=SlowMode.encode(enc(t),16000*(1+ppm/1e6),.3); good(run(room(join(pad(3000),x,pad(16000)),16000,5,1),16000),t); });
test("todos os valores de byte", ()=>{ const b=Array.from({length:255},(_,i)=>i+1), r=run(join(pad(999),SlowMode.encode(b,16000,.3),pad(9000)),16000); assert.strictEqual(r.length,1); assert.deepStrictEqual(r[0].text,b); assert.strictEqual(r[0].end,"ok"); });
test("estrondo no meio é acusado pela conferência", ()=>{ const x=SlowMode.encode(enc(T),48000,.3), f=2*Math.PI*1200/48000; const k=Math.round(48000*4.02); const v=dec(run(x,48000)[0]?.text||[]); for(let i=0;i<40000;i++) x[k+i]+=2*Math.sin(f*i); const r=run(join(x,pad(9000)),48000); assert.strictEqual(r.length,1); assert.strictEqual(r[0].end,"crc"); });
test("interrompida e transmitida de novo", ()=>{ const x=SlowMode.encode(enc(T),48000,.3); const r=run(room(join(pad(5000),x.subarray(0,250000),pad(48000),x,pad(9000)),48000,20,0),48000); assert.deepStrictEqual(r.map(a=>a.end),["lost","ok"]); });
test("60 s de ruído não disparam nada", ()=>{ const x=pad(960000); for(let i=0;i<x.length;i++) x[i]=.2*gauss(); assert.strictEqual(run(x,16000).length,0); });

require("../vendor/ggwave.js")().then(gg=>{
  const P=gg.ProtocolId, p=gg.getDefaultParameters(), i=gg.init(p);
  const fast=[P.GGWAVE_PROTOCOL_AUDIBLE_NORMAL,P.GGWAVE_PROTOCOL_AUDIBLE_FAST,P.GGWAVE_PROTOCOL_ULTRASOUND_FAST].map(m=>new Float32Array(new Int8Array(gg.encode(i,"TS|a1nc4n|1/1|Os modos não podem se confundir",m,30)).buffer));
  test("som dos outros modos não dispara o lento", ()=>assert.strictEqual(run(join(...fast.flatMap(f=>[f,pad(9000)])),48000).length,0));
  test("som do lento não dispara os outros, e o rápido funciona logo depois", ()=>{
    const x=join(SlowMode.encode(enc(T),48000,.3),pad(12000),fast[1],pad(30000)); let n=0, out="";
    const l=new LiveDecoder(48000,{onStart(){n++;},onBytes(){},onEnd(){}}); l.push(x); assert.strictEqual(n,1);
    for(let k=0;k+4096<=x.length;k+=4096){ const r=gg.decode(i,new Int8Array(x.slice(k,k+4096).buffer)); if(r&&r.length) out+=new TextDecoder().decode(r); } assert(out.endsWith("confundir"),"ggwave: "+out); });
  log(process.exitCode?"\nHÁ FALHAS":`\n${ok} testes passaram`);
});
