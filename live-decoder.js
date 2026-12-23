// Lê os tons da ggwave enquanto eles tocam e entrega os bytes na hora, sem esperar o fim do pacote.
// É só uma prévia: não corrige erros. Quem confirma o pacote (Reed-Solomon) continua sendo a ggwave.
//
// Formato do sinal (ggwave 0.4.0, tamanho variável):
//   [marcador 16 quadros][tamanho: 1 byte + 2 de correção][texto][correção][marcador 16 quadros]
//   1 quadro = 1024/48000 s. Cada símbolo dura 6 (rápido) ou 9 (robusto) quadros e leva 3 bytes:
//   6 tons ao mesmo tempo, um para cada 4 bits, escolhidos entre 16 frequências vizinhas.
(function(root){
  "use strict";

  var HZ = 48000/1024;              // distância entre tons
  var TONES = 96;                   // 6 grupos de 16
  var BANDS = [40, 320];            // primeiro tom: audível e ultrassom
  var MODES = [{band:0, frames:6}, {band:0, frames:9}, {band:1, frames:6}];
  var HOPS = 4;                     // passos de análise por quadro
  var RING = 256;                   // passos guardados (~1,4 s)
  var SYNC_WAIT = 40;               // passos esperados após o 1º encaixe, para comparar alinhamentos e modos
  var LOST_PURITY = 0.4, LOST_SYMBOLS = 3;
  var MAGIC = [0x54, 0x53, 0x7C];   // "TS|", início de todo pacote nosso: serve para sincronizar

  function eccLength(n){ return n < 4 ? 2 : Math.max(4, 2*Math.floor(n/5)); }
  function gf2(x){ return ((x << 1) ^ (x & 0x80 ? 0x11d : 0)) & 0xff; }
  // correção Reed-Solomon do byte de tamanho: gerador x² + 3x + 2
  function validLength(b){ return b[0] > 3 && b[0] <= 140 && b[1] === (gf2(b[0]) ^ b[0]) && b[2] === gf2(b[0]); }

  // cb: onStart({length, total, frames, band, age}), onBytes(bytes, posição), onEnd(completo)
  // age = quantas amostras atrás começou o marcador inicial do pacote
  // posição 0..2 = tamanho; 3..3+length-1 = texto; o resto = correção
  function LiveDecoder(sampleRate, cb){
    this.sr = sampleRate; this.cb = cb;
    this.hopLen = sampleRate/HZ/HOPS;  // em amostras, pode ser fracionário
    this.n = 0; this.hop = 0; this.hopEnd = Math.round(this.hopLen);
    this.re = []; this.im = [];
    for(var i=0;i<RING;i++){ this.re.push(new Float64Array(TONES*BANDS.length)); this.im.push(new Float64Array(TONES*BANDS.length)); }
    this.buf = new Float32Array(Math.ceil(this.hopLen)+1); this.k = 0;
    this.best = null; this.syncAt = 0; this.pkt = null; this.nextFrom = 0;
  }

  LiveDecoder.prototype.push = function(samples){
    for(var i=0;i<samples.length;i++){
      this.buf[this.k++] = samples[i]; this.n++;
      if(this.n === this.hopEnd) this._hop();
    }
  };

  // Correlaciona o passo com cada tom, com fase absoluta: assim, somar passos equivale a uma janela maior.
  LiveDecoder.prototype._hop = function(){
    var re = this.re[this.hop % RING], im = this.im[this.hop % RING];
    var len = this.k, n0 = this.n - len, buf = this.buf;
    for(var b=0;b<BANDS.length;b++) for(var t=0;t<TONES;t++){
      var cyc = (BANDS[b]+t)*HZ/this.sr, a = 2*Math.PI*((cyc*n0) % 1), w = 2*Math.PI*cyc;
      var c = Math.cos(a), s = Math.sin(a), dc = Math.cos(w), ds = Math.sin(w), x = 0, y = 0;
      for(var i=0;i<len;i++){
        x += buf[i]*c; y -= buf[i]*s;
        var c2 = c*dc - s*ds; s = s*dc + c*ds; c = c2;
      }
      re[b*TONES+t] = x; im[b*TONES+t] = y;
    }
    this.k = 0; this.hop++;
    this.hopEnd = Math.round((this.hop+1)*this.hopLen);
    this._sync(); this._read();
  };

  LiveDecoder.prototype._power = function(band, tone, from, count){
    var x = 0, y = 0, j = band*TONES+tone;
    for(var h=from;h<from+count;h++){ x += this.re[h % RING][j]; y += this.im[h % RING][j]; }
    return x*x + y*y;
  };

  // Lê um símbolo que começa no passo `from`. Descarta o começo (eco do símbolo anterior) e usa quadros
  // inteiros, para um tom não vazar no vizinho.
  LiveDecoder.prototype._symbol = function(mode, from, expect){
    var nib = [], purity = 0;
    for(var g=0;g<6;g++){
      var top = -1, at = 0, sum = 0;
      for(var t=0;t<16;t++){
        var p = this._power(mode.band, g*16+t, from+HOPS-1, HOPS*(mode.frames-1));
        sum += p; if(p > top){ top = p; at = t; }
      }
      if(expect && at !== (g%2 ? expect[g>>1]>>4 : expect[g>>1]&15)) return null;
      nib.push(at); purity += sum > 0 ? top/sum/6 : 0;
    }
    return { nib:nib, purity:purity, bytes:[nib[0]|nib[1]<<4, nib[2]|nib[3]<<4, nib[4]|nib[5]<<4] };
  };

  // Procura "tamanho válido + TS|" terminando agora. Entre os encaixes possíveis fica o de maior energia
  // por duração, que é o alinhamento (e o modo) verdadeiro.
  LiveDecoder.prototype._sync = function(){
    for(var m=0;m<MODES.length;m++){
      var mode = MODES[m], sym = mode.frames*HOPS, from = this.hop - 2*sym;
      if(from < this.nextFrom) continue;
      var b = this._symbol(mode, from+sym, MAGIC); if(!b) continue;
      var a = this._symbol(mode, from); if(!validLength(a.bytes)) continue;
      var score = 0;
      for(var g=0;g<6;g++) score += (this._power(mode.band, g*16+a.nib[g], from, sym) +
                                     this._power(mode.band, g*16+b.nib[g], from+sym, sym))/sym;
      if(!this.best) this.syncAt = this.hop + SYNC_WAIT;
      if(!this.best || score > this.best.score) this.best = {score:score, mode:mode, from:from, length:a.bytes[0]};
    }
    if(this.best && this.hop >= this.syncAt){
      var s = this.best; this.best = null;
      this.nextFrom = s.from + 2*s.mode.frames*HOPS; // os encaixes vizinhos são deste mesmo pacote
      if(this.pkt) this.cb.onEnd(false);
      this.pkt = { mode:s.mode, from:s.from, sym:0, pos:0, bad:0, total:3+s.length+eccLength(s.length) };
      this.cb.onStart({length:s.length, total:this.pkt.total, frames:s.mode.frames, band:s.mode.band,
        age:this.n - Math.round((s.from - 16*HOPS)*this.hopLen)});
    }
  };

  LiveDecoder.prototype._read = function(){
    while(this.pkt){
      var p = this.pkt, size = p.mode.frames*HOPS, from = p.from + p.sym*size;
      if(from + size > this.hop) return;
      var r = this._symbol(p.mode, from);
      p.bad = r.purity < LOST_PURITY ? p.bad+1 : 0;
      if(p.bad >= LOST_SYMBOLS){ this.pkt = null; this.cb.onEnd(false); return; }
      var bytes = r.bytes.slice(0, p.total - p.pos);
      this.cb.onBytes(bytes, p.pos);
      p.sym++; p.pos += bytes.length;
      if(p.pos >= p.total){ this.pkt = null; this.cb.onEnd(true); }
    }
  };

  root.LiveDecoder = LiveDecoder;
})(typeof module === "object" ? module.exports : window);
