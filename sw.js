'use strict';

const PREFIX = 'navis-pocket-pages:'+new URL(self.registration.scope).pathname+':';
const CACHE = PREFIX+'review-2';
const FILES = ['./','./manifest.webmanifest','./pocket-extras.js','./review-engine.js','./qr-reader.js','./supabase.js','./review-pocket.js?v=2','./assets/icon-192.png','./assets/icon-512.png'];
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES.map(url=>new Request(new URL(url,self.registration.scope),{cache:'reload'})))).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(PREFIX)&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  const {request}=event, url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==location.origin||url.pathname.startsWith('/api/'))return;
  if(request.mode==='navigate'){
    event.respondWith(caches.match('./',{cacheName:CACHE}).then(cached=>{
      const request=fetch(event.request).catch(()=>cached);
      return Promise.race([request,new Promise(resolve=>setTimeout(()=>resolve(cached||request),1200))]);
    }));
    return;
  }
  const allowed=FILES.some(file=>new URL(file,self.registration.scope).pathname===url.pathname);
  if(allowed)event.respondWith(caches.match(request,{cacheName:CACHE}).then(cached=>cached||fetch(request)));
});