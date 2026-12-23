// node tests/live-decoder.test.js — gera áudio com a ggwave real e confere a leitura ao vivo.
"use strict";
const assert = require("assert");
const { LiveDecoder } = require("../live-decoder.js");
const log = console.log; console.log = console.warn = () => {};   // a ggwave fala demais

let seed = 1;
const rnd = () => (seed = (seed*1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const gauss = () => Math.sqrt(-2*Math.log(rnd()+1e-12))*Math.cos(2*Math.PI*rnd());
const enc = s => [...new TextEncoder().encode(s)];

require("../vendor/ggwave.js")().then(gg => {
  const P = gg.ProtocolId;
  const modes = { robusto:P.GGWAVE_PROTOCOL_AUDIBLE_NORMAL, rapido:P.GGWAVE_PROTOCOL_AUDIBLE_FAST, ultrassom:P.GGWAVE_PROTOCOL_ULTRASOUND_FAST };
  function wave(text, mode, sr){
    const p = gg.getDefaultParameters(); p.sampleRate = 48000; p.sampleRateOut = p.sampleRateInp = sr;
    const i = gg.init(p), w = gg.encode(i, text, modes[mode], 30); gg.free(i);
    return new Float32Array(new Int8Array(w).buffer);
  }
  const silence = n => new Float32Array(n);
  const join = (...a) => { const o = new Float32Array(a.reduce((s,x)=>s+x.length,0)); let k=0; a.forEach(x=>{o.set(x,k);k+=x.length;}); return o; };
  function room(x, sr, snrDb, echo){
    const y = Float32Array.from(x);
    if(echo) for(const [ms,g] of [[23,.35],[61,.2],[110,.1]]){ const d=Math.round(ms*sr/1000); for(let i=d;i<y.length;i++) y[i]+=g*x[i-d]; }
    let e=0,n=0; for(const v of x) if(v){ e+=v*v; n++; }
    const s = Math.sqrt(e/n)*Math.pow(10,-snrDb/20);
    for(let i=0;i<y.length;i++) y[i]+=s*gauss();
    return y;
  }
  function run(x, sr){
    const out=[]; let cur;
    const d = new LiveDecoder(sr, { onStart:i=>{cur={info:i,bytes:[],when:[]};out.push(cur);},
      onBytes:(b,pos)=>{assert.strictEqual(pos,cur.bytes.length);cur.bytes.push(...b);cur.when.push(d.n/sr);}, onEnd:ok=>{cur.end=ok;} });
    for(let i=0;i<x.length;i+=1024) d.push(x.subarray(i,i+1024));
    return out;
  }
  const errors = (r,t) => enc(t).filter((b,i)=>r.bytes[3+i]!==b).length;
  const text = "TS|a1nc4n|1/2|Ação, coração e pão de queijo 🧀. 0123456789 abcdefghij KLMNOPQRST";
  let ok=0; const test=(name,f)=>{ try{ const d=f(); ok++; log("ok   ",name,d||""); }catch(e){ log("FALHOU",name,e.message); process.exitCode=1; } };

  for(const mode in modes) for(const sr of [48000,44100]) for(const [cond,snr,echo] of [["limpo",60,false],["ruído 0 dB",0,false],["ruído 5 dB + eco",5,true]])
    test(`${mode} ${sr} Hz, ${cond}`, ()=>{
      const x = room(join(silence(7777),wave(text,mode,sr),silence(9000)),sr,snr,echo), r = run(x,sr);
      assert.strictEqual(r.length,1,"pacotes: "+r.length);
      assert.strictEqual(r[0].info.length,enc(text).length); assert.strictEqual(r[0].info.frames,mode==="robusto"?9:6);
      assert.strictEqual(r[0].end,true);
      const e=errors(r[0],text); assert(e<=(echo?3:0),"bytes errados: "+e); return e?`(${e} byte(s) errado(s) na prévia)`:"";
    });
  // Placas de som diferentes: quem envia a 44,1 kHz tem de ser entendido por quem escuta a 48 kHz, e vice-versa.
  function resample(x, a, b){ // sinc janelado, faz o papel do ar entre os dois aparelhos
    const y=new Float32Array(Math.floor(x.length*b/a)), W=16, fc=Math.min(1,b/a);
    for(let i=0;i<y.length;i++){ const c=i*a/b, k0=Math.floor(c); let s=0;
      for(let k=k0-W+1;k<=k0+W;k++){ if(k<0||k>=x.length) continue; const d=c-k, z=Math.PI*d*fc; s+=x[k]*fc*(z?Math.sin(z)/z:1)*(.5+.5*Math.cos(Math.PI*d/W)); } y[i]=s; }
    return y;
  }
  function ggDecode(x, sr){
    const p=gg.getDefaultParameters(); p.sampleRate=48000; p.sampleRateInp=p.sampleRateOut=sr;
    const i=gg.init(p); let out="";
    for(let k=0;k+4096<=x.length;k+=4096){ const r=gg.decode(i,new Int8Array(x.slice(k,k+4096).buffer)); if(r&&r.length) out+=new TextDecoder().decode(r); }
    gg.free(i); return out;
  }
  for(const mode in modes) for(const [a,b] of [[44100,48000],[48000,44100],[44100,44100]])
    test(`${mode}: envia a ${a}, recebe a ${b}`, ()=>{
      const s=join(silence(5000),wave(text,mode,a),silence(30000)), x=room(a===b?s:resample(s,a,b),b,15,false);
      assert.strictEqual(ggDecode(x,b),text,"ggwave não confirmou"); const r=run(x,b);
      assert.strictEqual(r.length,1); assert.strictEqual(errors(r[0],text),0); });
  test("bytes chegam ao longo do pacote, não no fim", ()=>{
    const w=wave(text,"rapido",48000), r=run(join(silence(4800),w,silence(48000)),48000)[0], fim=w.length/48000+.1;
    assert(r.when[0]<1.0,"primeiro em "+r.when[0]); assert(r.when[10]<fim*.5);
    return `(1º em ${r.when[0].toFixed(2)} s, pacote de ${(w.length/48000).toFixed(2)} s)`; });
  test("ggwave zerada confirma o pacote ouvindo desde \"age\"", ()=>{ for(const sr of [48000,44100]) for(const m in modes){
    const x=room(join(silence(23456),wave(text,m,sr),silence(30000)),sr,10,true); let a;
    const d=new LiveDecoder(sr,{onStart:i=>{a=d.n-i.age;},onBytes(){},onEnd(){}}); d.push(x);
    assert(Math.abs(a-23456)<sr*.03,m+": marcador em "+a); assert.strictEqual(ggDecode(x.slice(Math.round(a-sr*.05)),sr),text); } });
  test("carrossel: pacotes em sequência", ()=>{
    const t=[1,2,3].map(i=>`TS|a1nc4n|${i}/3|parte número ${i} do texto`), g=silence(7200);
    const r=run(room(join(g,...t.flatMap(s=>[wave(s,"rapido",48000),g])),48000,10,true),48000);
    assert.strictEqual(r.length,3); t.forEach((s,i)=>assert(errors(r[i],s)<=1)); });
  test("transmissão interrompida é percebida, e a seguinte é lida", ()=>{
    const w=wave(text,"rapido",48000), r=run(room(join(silence(5000),w.subarray(0,w.length>>1),silence(48000),w,silence(9000)),48000,10,false),48000);
    assert.deepStrictEqual(r.map(x=>x.end),[false,true]); assert.strictEqual(errors(r[1],text),0); });
  test("20 s de ruído puro não disparam nada", ()=>{ const x=silence(960000); for(let i=0;i<x.length;i++) x[i]=.2*gauss(); assert.strictEqual(run(x,48000).length,0); });
  test("pacote de outro programa é ignorado", ()=>assert.strictEqual(run(join(wave("ola mundo qualquer","rapido",48000),silence(9000)),48000).length,0));
  test("custo de CPU", ()=>{ const x=silence(480000), t=process.hrtime.bigint(); run(x,48000); const ms=Number(process.hrtime.bigint()-t)/1e6; assert(ms<3000); return `(${(ms/100).toFixed(1)}% do tempo real)`; });
  log(process.exitCode?"\nHÁ FALHAS":`\n${ok} testes passaram`);
});
