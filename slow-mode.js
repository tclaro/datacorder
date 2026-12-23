// Modo ultra-lento: 1 byte por segundo, um bit de cada vez, para dar para VER e OUVIR a modulação.
// Dois tons, como no padrão Kansas City das fitas cassete dos anos 70: 1200 Hz = 0, 2400 Hz = 1.
//
//   [sinal de início: 16 símbolos de 1/16 s] [tamanho: 1 byte] [texto UTF-8] [CRC-8]
//   Cada bit dura 1/8 s; o mais significativo vai primeiro, na ordem em que se escreve o byte.
(function(root){
  "use strict";

  var F0 = 1200, F1 = 2400;
  var HOP = 1/192;                  // passo de análise, em segundos
  var BIT = 24, SYM = 12;           // duração em passos: bit e símbolo do sinal de início
  // Tem símbolos isolados de 1/16 s, que nunca aparecem nos dados (lá nada dura menos de 1/8 s).
  var START = [1,1,1,1,1,0,0,1,1,0,1,0,1,0,0,1];
  var MAX = 255;                    // bytes de texto
  var RING = 512;
  var MIN_TONE = 0.02;              // fração mínima da energia do som que tem de estar nos dois tons
  var LOST_BITS = 4;

  function crc8(bytes){
    var c = 0;
    bytes.forEach(function(b){ c ^= b; for(var i=0;i<8;i++) c = (c & 0x80 ? (c << 1) ^ 0x07 : c << 1) & 0xff; });
    return c;
  }
  function frame(text){ var f = [text.length].concat(Array.from(text)); return f.concat(crc8(f)); }
  function seconds(n){ return 1 + n + 2; }

  // Som completo da mensagem. A fase é contínua: o tom muda sem estalo.
  function encode(text, sampleRate, amp){
    if(!text.length || text.length > MAX) throw new RangeError("texto de 1 a "+MAX+" bytes");
    var f = frame(text), total = Math.round(seconds(text.length)*sampleRate);
    var out = new Float32Array(total), phase = 0, fade = sampleRate*0.005;
    for(var i=0;i<total;i++){
      var t = i/sampleRate, bit;
      if(t < 1) bit = START[Math.floor(t*16)];
      else { var k = Math.floor((t-1)*8); bit = f[k>>3] >> (7-(k&7)) & 1; }
      out[i] = amp*Math.sin(phase)*Math.min(1, i/fade, (total-1-i)/fade);
      phase = (phase + 2*Math.PI*(bit ? F1 : F0)/sampleRate) % (2*Math.PI);
    }
    return out;
  }

  // cb: onStart(), onLength(n), onBit(bit, passoInicial, byte, posição), onByte(valor, byte), onEnd(estado)
  // byte 0 = tamanho; 1..n = texto; n+1 = CRC. estado: "ok", "crc" (conferência falhou) ou "lost" (som sumiu)
  function SlowDecoder(sampleRate, cb){
    this.sr = sampleRate; this.cb = cb;
    this.n = 0; this.hop = 0; this.hopEnd = Math.round(HOP*sampleRate);
    this.x = new Float64Array(RING*4); this.e = new Float64Array(RING); this.len = new Float64Array(RING);
    this.trace = new Float32Array(RING); // 0 = tom do zero, 1 = tom do um: o sinal demodulado, para desenhar
    this.acc = new Float64Array(5); this.k = 0;
    this.best = null; this.syncAt = 0; this.nextFrom = 0; this.rx = null; this.cal = {zero:-3, one:3};
  }
  SlowDecoder.RING = RING; SlowDecoder.BIT = BIT;

  SlowDecoder.prototype.push = function(s){
    var a = this.acc, w0 = F0/this.sr, w1 = F1/this.sr;
    for(var i=0;i<s.length;i++){
      var v = s[i], p0 = 2*Math.PI*((w0*this.n)%1), p1 = 2*Math.PI*((w1*this.n)%1);
      a[0] += v*Math.cos(p0); a[1] -= v*Math.sin(p0);
      a[2] += v*Math.cos(p1); a[3] -= v*Math.sin(p1); a[4] += v*v;
      this.k++; this.n++;
      if(this.n === this.hopEnd) this._hop();
    }
  };

  SlowDecoder.prototype._hop = function(){
    var j = this.hop % RING;
    for(var c=0;c<4;c++) this.x[j*4+c] = this.acc[c];
    this.e[j] = this.acc[4]; this.len[j] = this.k;
    this.acc.fill(0); this.k = 0; this.hop++;
    this.hopEnd = Math.round((this.hop+1)*HOP*this.sr);
    this._sync();
    if(this.hop >= 4){
      var m = this._measure(this.hop-4, 4), v = m.tone < MIN_TONE ? NaN : (m.d - this.cal.zero)/(this.cal.one - this.cal.zero);
      this.trace[j] = v !== v ? NaN : Math.max(-0.15, Math.min(1.15, v));
    }
    this._read();
  };

  // d = quanto o tom de 1 supera o de 0 (log); tone = fração da energia do som que está nos dois tons
  SlowDecoder.prototype._measure = function(from, count){
    var a=0,b=0,c=0,d=0,e=0,n=0;
    for(var h=from;h<from+count;h++){ var j=(h%RING), q=j*4; a+=this.x[q]; b+=this.x[q+1]; c+=this.x[q+2]; d+=this.x[q+3]; e+=this.e[j]; n+=this.len[j]; }
    var p0=a*a+b*b, p1=c*c+d*d, eps=1e-12;
    return { p0:p0, p1:p1, d:Math.log((p1+eps)/(p0+eps)), tone: e>1e-9 ? 2*(p0+p1)/(n*e) : 0 };
  };

  SlowDecoder.prototype._sync = function(){
    var from = this.hop - START.length*SYM;
    if(from >= this.nextFrom){
      var min1=Infinity, max0=-Infinity, s1=0, s0=0, tone=0, n1=0, ok=true;
      for(var i=0;i<START.length && ok;i++){
        var m = this._measure(from+i*SYM+3, SYM-3); // pula o eco do símbolo anterior
        tone += m.tone/START.length;
        if(START[i]){ min1=Math.min(min1,m.d); s1+=m.d; n1++; } else { max0=Math.max(max0,m.d); s0+=m.d; }
        ok = min1 > max0 + 1;
      }
      if(ok && tone > MIN_TONE){
        var e1 = 0, e0 = 0;
        for(i=0;i<START.length;i++){ var f=this._measure(from+i*SYM, SYM); if(START[i]) e1 += f.p1; else e0 += f.p0; }
        var score = e1 + e0;
        if(!this.best) this.syncAt = this.hop + SYM;
        if(!this.best || score > this.best.score) this.best = { score:score, from:from, w1:e1/n1, w0:e0/(START.length-n1), cal:{one:s1/n1, zero:s0/(START.length-n1)} };
      }
    }
    if(this.best && this.hop >= this.syncAt){
      var b = this.best; this.best = null;
      this.nextFrom = b.from + START.length*SYM;
      // o alto-falante e a sala não tratam os dois tons igual: o limiar vem do próprio sinal de início
      this.cal = b.cal; this.w1 = b.w1; this.w0 = b.w0;
      this.rx = { at:this.nextFrom, bit:0, cur:0, prev:START[START.length-1], bytes:[], length:0, bad:0 };
      this.cb.onStart();
    }
  };

  SlowDecoder.prototype._read = function(){
    while(this.rx && this.rx.at + BIT + 2 <= this.hop){
      var r = this.rx, m = this._measure(r.at+5, BIT-5);
      var bit = m.d > (this.cal.one + this.cal.zero)/2 ? 1 : 0;
      r.bad = m.tone < MIN_TONE/2 ? r.bad+1 : 0;
      if(r.bad >= LOST_BITS){ this._end("lost"); return; }
      // Relógios de aparelhos diferentes se afastam aos poucos: a cada troca de tom, reajusta a fronteira.
      if(bit !== r.prev && r.bit > 0 && !r.bad){
        var best=-1, shift=0;
        [0,-1,1].forEach(function(s){
          var a=this._measure(r.at-SYM+s, SYM), b=this._measure(r.at+s, SYM), 
              v=bit ? a.p0/this.w0 + b.p1/this.w1 : a.p1/this.w1 + b.p0/this.w0;
          if(v > best*(s?1.002:1)){ best=v; shift=s; }
        }, this);
        r.at += shift;
      }
      var index = r.bytes.length, pos = r.bit & 7;
      r.cur = r.cur<<1 | bit; r.prev = bit;
      this.cb.onBit(bit, r.at, index, pos);
      r.at += BIT; r.bit++;
      if(pos < 7) continue;
      r.bytes.push(r.cur); this.cb.onByte(r.cur, index);
      if(index === 0){
        if(!r.cur){ this._end("lost"); return; }
        r.length = r.cur; this.cb.onLength(r.length);
      } else if(index === r.length+1){
        this._end(crc8(r.bytes.slice(0,-1)) === r.cur ? "ok" : "crc"); return;
      }
      r.cur = 0;
    }
  };
  SlowDecoder.prototype._end = function(state){ this.rx = null; this.cb.onEnd(state); };

  root.SlowMode = { encode:encode, frame:frame, seconds:seconds, MAX:MAX, Decoder:SlowDecoder };
})(typeof module === "object" ? module.exports : window);
