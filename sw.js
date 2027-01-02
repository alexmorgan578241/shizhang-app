// Public shell only. Private API traffic and update checks bypass Cache Storage.
const prefix='shizhang-app-shell-'
const version='1.2.0'
const cacheName=prefix+version
const base=self.registration.scope
const url=path=>new URL(path,base).href
const index=url('index.html')
const scripts=['app.js','update.js'].map(path=>url(path+'?v='+version))
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(cacheName)
 const html=await fetch(index,{cache:'no-store',redirect:'error'})
 if(!html.ok||!(await html.clone().text()).includes('name="app-version" content="'+version+'"'))throw Error('Version mismatch')
 await cache.addAll(scripts.map(src=>new Request(src,{cache:'reload',redirect:'error'})))
 await cache.put(index,html)
 await self.skipWaiting()
})()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==cacheName)await caches.delete(key)
 await self.clients.claim()
})()))
self.addEventListener('fetch',event=>{
 const r=event.request
 if(r.method!=='GET'||r.headers.has('Authorization'))return
 const page=r.mode==='navigate'&&(r.url===base||r.url===index)
 if(!page&&!scripts.includes(r.url))return
 if(page&&['reload','no-store'].includes(r.cache))return
 event.respondWith(caches.open(cacheName).then(async c=>(await c.match(page?index:r.url))||fetch(r)).catch(()=>fetch(r)))
})
