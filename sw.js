// Guarda a página para uso sem internet depois da primeira visita.
// Rede primeiro (professor e alunos pegam sempre a versão publicada); cache se a rede falhar ou demorar.
"use strict";
var PREFIX = "texto-por-som-"; // o domínio github.io é dividido com outros projetos: só mexer nos nossos caches
var CACHE = PREFIX + "v3";
var ASSETS = ["./", "./index.html", "./live-decoder.js", "./slow-mode.js", "./vendor/ggwave.js"];
var TIMEOUT_MS = 3000;

self.addEventListener("install", function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){ 
    // "reload" e "no-cache" ignoram o cache HTTP do GitHub Pages (10 min), para não misturar versões
    return c.addAll(ASSETS.map(function(u){ return new Request(u, {cache:"reload"}); })); })
    .then(function(){ return self.skipWaiting(); }));
});

self.addEventListener("activate", function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){ return k.indexOf(PREFIX) === 0 && k !== CACHE; })
      .map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});

self.addEventListener("fetch", function(e){
  if(e.request.method !== "GET" || new URL(e.request.url).origin !== self.location.origin) return;
  var network = fetch(e.request, {cache:"no-cache"}).then(function(res){
    if(!res.ok) return res;
    var copy = res.clone();
    return caches.open(CACHE).then(function(c){ return c.put(e.request, copy); })
      .catch(function(){}).then(function(){ return res; });
  });
  var cached = function(){
    return caches.open(CACHE).then(function(c){ return c.match(e.request, {ignoreSearch:true}); });
  };
  var slow = new Promise(function(resolve){ setTimeout(resolve, TIMEOUT_MS); })
    .then(cached).then(function(r){ return r || network; });
  e.respondWith(Promise.race([network, slow]).catch(function(){
    return cached().then(function(r){ return r || Response.error(); });
  }));
  e.waitUntil(network.catch(function(){}));
});
