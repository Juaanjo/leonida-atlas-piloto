const plain = object => Object.assign(Object.create(null), object || {});
const valid = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);

export function normalizeCode(code) {
 const cleaned = String(code).replace(/[\s-]/g, '').toLowerCase();
 if (!/^[a-f0-9]{32}$/.test(cleaned)) throw new Error('ATLAS_CODE_INVALID');
 return cleaned;
}
export function generateCode(cryptoProvider = globalThis.crypto) {
 const bytes = cryptoProvider.getRandomValues(new Uint8Array(16));
 return Array.from(bytes, b=>b.toString(16).padStart(2,'0')).join('').match(/.{1,4}/g).join('-');
}

export function createEngine({profile, storage, rpc, known=valid, seed=[], onUpdate=()=>{}, onStatus=()=>{}, onAccessLost=()=>{}}) {
 const key = 'leonida-atlas-sync-pilot:'+profile;
 let saved;
 try { saved=JSON.parse(storage.getItem(key) || 'null'); } catch { saved=null; }
 let remote=plain(saved?.remote), queue=plain(saved?.queue);
 let pendingSeed = Array.isArray(saved?.seed) ? saved.seed :
  saved?.seed === null ? null : [...new Set(seed)].filter(id=>valid(id) && known(id));
 let busy=null, stopped=false, replay=false, timer;
 function persist() {storage.setItem(key,JSON.stringify({remote,queue,seed:pendingSeed}));}
 function snapshot() {
  const view=new Set(Object.keys(remote).filter(id=>known(id)&&remote[id][0]));
  for(const id of pendingSeed || []) if(known(id)&&!Object.hasOwn(remote,id)) view.add(id);
  for(const id in queue) if(known(id)) { if(queue[id].visited) view.add(id); else view.delete(id); }
  return view;
 }
 function queueFrom(next) {
  if(stopped) return false;
  const before=snapshot(), previous=queue;
  queue=plain(queue);
  for(const id of new Set([...before,...next])) {
   if(!valid(id)||!known(id)||before.has(id)===next.has(id)) continue;
   queue[id]={poi:id,visited:next.has(id),base:remote[id]?.[1] ??
     (pendingSeed?.includes(id)?1:0),op:globalThis.crypto.randomUUID()};
  }
  try {persist();} catch(err){queue=previous;onUpdate(snapshot());onStatus('No se pudo guardar en este navegador.');return false;}
  onStatus('Cambios guardados en este dispositivo. Pendientes de sincronizar.');
  clearTimeout(timer);
  timer=setTimeout(()=>{if(!stopped) pulse();},350);
  return true;
 }
 function pulse() {
  if(stopped) return Promise.resolve(false);
  if(busy){replay=true;return busy;}
  busy=(async()=>{
   const batch=plain(queue), seedSent=pendingSeed;
   try {
    const reply=await rpc('la_sync_exchange',{p_profile:profile,p_seed:seedSent||[],
     p_changes:Object.values(batch).map(({poi,visited,base})=>({poi,visited,base}))});
    if(stopped) return false;
    if(reply?.profile!==profile || !reply.visits) throw new Error('ATLAS_BAD_REPLY');
    const nextRemote=plain(reply.visits), nextQueue=plain(queue);
    const conflicts=new Set(reply.conflicts || []);
    for(const id in batch) {
     if(!nextQueue[id]) continue;
     if(nextQueue[id].op===batch[id].op || conflicts.has(id)) delete nextQueue[id];
     else nextQueue[id]={...nextQueue[id],base:nextRemote[id]?.[1] || 0};
    }
    const last=[remote,queue,pendingSeed];
    [remote,queue,pendingSeed]=[nextRemote,nextQueue,null];
    try {persist();} catch(err){[remote,queue,pendingSeed]=last;throw err;}
    onUpdate(snapshot());
    onStatus(conflicts.size
     ? 'Había cambios más recientes en otro dispositivo. Se conservaron esos cambios.'
     : Object.keys(queue).length ? 'Hay cambios pendientes de sincronizar.' : 'Progreso sincronizado.');
    return true;
   } catch(err) {
    const message=String(err?.message||err);
    if(!stopped && /ATLAS_SESSION_REVOKED|ATLAS_PROFILE_MISMATCH/.test(message)) onAccessLost(message);
    else if(!stopped) onStatus('No se pudo sincronizar. Tus cambios siguen guardados en este dispositivo.');
    return false;
   }
  })().finally(()=>{
   busy=null;
   if(replay&&!stopped){replay=false;queueMicrotask(pulse);}
  });
  return busy;
 }
 return {initialize(){persist(); return snapshot();},snapshot,queueFrom,pulse,stop(){stopped=true;clearTimeout(timer);}};
}
