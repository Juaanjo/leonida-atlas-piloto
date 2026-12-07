import {createEngine,generateCode,normalizeCode} from './progress-sync-engine.mjs';

export async function initProgressSync({config, card, readGuest, showVisits, isKnown}) {
 const $=id=>document.getElementById(id);
 const storage=localStorage, pointer='leonida-atlas-sync-active-pilot';
 if(!config || (!config.createClient && (!config.url||!config.publicKey))) return null;
 const status=msg=>$('atlasSyncStatus').textContent=msg;
 let getCaptchaToken=config.getCaptchaToken;
 if(!getCaptchaToken && config.turnstileSiteKey){
  const mount=document.createElement('div');
  mount.hidden=true;
  mount.setAttribute('aria-label','Verificación de seguridad');
  $('atlasSyncJoin').append(mount);
  const {makeCaptcha}=await import('./progress-sync-turnstile.mjs');
  getCaptchaToken=makeCaptcha({sitekey:config.turnstileSiteKey,mount,notify:status});
 }
 const setButtons=(active,session=null)=>{
  $('atlasSyncGoogle').hidden=config.googleEnabled===false;
  $('atlasSyncJoin').hidden=active;
  $('atlasSyncManage').hidden=!active;
  $('atlasSyncLink').hidden=config.googleEnabled===false || !active || session?.user?.identities?.some(i=>i.provider==='google');
 };
 const withBusy=fn=>async(...args)=>{
  if($('atlasSyncForm').getAttribute('aria-busy')==='true') return;
  $('atlasSyncForm').setAttribute('aria-busy','true');
  try {await fn(...args);} catch(err){
   const msg=String(err?.message||err);
   status(msg.includes('ATLAS_SIGNIN_VERIFICATION') ? 'No se completó la verificación. Comprueba tu conexión y vuelve a intentarlo.'
    : msg.includes('ATLAS_CODE_INVALID') ? 'Ese código no es válido. Revísalo y vuelve a probar.'
    : msg.includes('ATLAS_OTHER_PROFILE') ? 'Esta sesión ya tiene otro progreso. Desconéctala antes de recuperar un código.'
    : msg.includes('ATLAS_OTHER_TAB') ? 'La sincronización está abierta en otra pestaña de este navegador.'
    : msg.includes('ATLAS_CODE_EXISTS') ? 'Ya hay un código. Pulsa «Cambiar mi código» para generar otro.'
    : msg.includes('identity_already_exists') ? 'Esa cuenta de Google ya está vinculada a otro progreso. Tus visitas no han cambiado.'
    : 'No se pudo completar. Tus visitas guardadas no han cambiado.');
  } finally {$('atlasSyncForm').removeAttribute('aria-busy');}
 };
 let client,engine,release,uid,profile,authConfig, poll;
 const site=new URL(location.href);
 const oauthIntent=site.searchParams.get('atlas_sync');
 const oauthError=site.searchParams.get('error_code') || new URLSearchParams(location.hash.slice(1)).get('error_code');
 const returnTo=(intent)=>{const u=new URL(config.siteUrl||location.pathname,location.origin);u.searchParams.set('atlas_sync',intent);return u.href;};
 const call=async(name,args)=>{
  const {data,error}=await client.rpc(name,args);
  if(error) throw error;
  return data;
 };
 async function getSession(){
  const {data,error}=await client.auth.getSession();
  if(error) throw error;
  return data.session;
 }
 async function ensureSession(){
  const existing=await getSession();
  if(existing) return existing;
  const proof=getCaptchaToken ? await getCaptchaToken() : null;
  if(config.requireCaptcha && !proof) throw new Error('ATLAS_SIGNIN_VERIFICATION');
  const {data,error}=await client.auth.signInAnonymously(proof?{options:{captchaToken:proof}}:undefined);
  if(error||!data.session) throw error || new Error('ATLAS_AUTH_REQUIRED');
  return data.session;
 }
 async function lock(){
  if(!navigator.locks) throw new Error('ATLAS_LOCK_UNSUPPORTED');
  if(release) return;
  await new Promise((ok,failure)=>{
   navigator.locks.request('leonida-atlas-sync-pilot',{ifAvailable:true},lock=>{
    if(!lock){failure(new Error('ATLAS_OTHER_TAB'));return;}
    return new Promise(res=>{release=res;ok();});
   }).catch(failure);
  });
 }
 function deactivate(){
  engine?.stop();engine=null;profile=null;uid=null;
  clearInterval(poll);
  release?.();release=null;
  setButtons(false);showVisits(new Set(readGuest()));
 }
 async function activate(session, wanted, shouldAsk){
  if(engine && uid===session.user.id && profile===wanted){await engine.pulse();return;}
  if(engine) deactivate();
  await lock();
  try{
   const seed=shouldAsk && !storage.getItem('leonida-atlas-sync-pilot:'+wanted) ? [...readGuest()].filter(isKnown) : [];
   const include=seed.length>0 && window.confirm('¿Añadir las '+seed.length+' visitas de este navegador a tu progreso online? Los puntos desmarcados en la nube no se vuelven a marcar.');
   const next=createEngine({profile:wanted,storage,rpc:call,known:isKnown,seed:include?seed:[],
    onStatus:status,onUpdate:set=>{if(engine===next)showVisits(set);}});
   const initial=next.initialize();
   storage.setItem(pointer,JSON.stringify({uid:session.user.id,profile:wanted}));
   engine=next;uid=session.user.id;profile=wanted;
   setButtons(true,session);
   showVisits(initial);
   poll=setInterval(()=>{if(!document.hidden&&navigator.onLine) engine?.pulse();},60000);
   await engine.pulse();
  } catch(err){if(!engine){release?.();release=null;}throw err;}
 }
 function showCode(code) {
  $('atlasSyncSecret').value=code;
  $('atlasSyncCodeBox').hidden=false;
 }
 function clearCode() {
  $('atlasSyncSecret').value='';
  $('atlasSyncEnterCode').value='';
  $('atlasSyncCodeBox').hidden=true;
 }
 async function generate(rotate){
  const code=generateCode();
  await call('la_sync_set_code',{p_code:normalizeCode(code),p_rotate:rotate});
  showCode(code);
  status('Código creado. Guárdalo en privado: quien lo tenga podrá abrir este progreso.');
 }
 async function google(link){
  const options={redirectTo:returnTo(link?'link':'google')};
  if(link) {const {error}=await client.auth.linkIdentity({provider:'google',options});if(error)throw error;}
  else {const {error}=await client.auth.signInWithOAuth({provider:'google',options});if(error)throw error;}
 }
 try{
  authConfig={auth:{flowType:'pkce',detectSessionInUrl:true,storageKey:'leonida-atlas-sync-auth-pilot'}};
  client=config.createClient ? await config.createClient(authConfig)
   : (await import('./vendor/supabase.mjs')).createClient(config.url,config.publicKey,authConfig);
 } catch {return null;}
 if(!navigator.locks){card.hidden=false;status('Este navegador no admite la sincronización. Puedes seguir exportando tus visitas.');$('atlasSyncJoin').hidden=true;return null;}
 card.hidden=false;
 setButtons(false);
 $('atlasSyncNewCode').onclick=withBusy(async()=>{
  const session=await ensureSession();
  const wanted=await call('la_sync_profile',{p_create:true});
  await activate(session,wanted,true);
  await generate(false);
 });
 $('atlasSyncGoogle').onclick=withBusy(()=>google(false));
 $('atlasSyncLink').onclick=withBusy(()=>google(true));
 $('atlasSyncRotate').onclick=withBusy(async()=>{
  if(!confirm('¿Generar otro código? El código anterior dejará de servir. Los dispositivos ya vinculados seguirán conectados.'))return;
  clearCode();await generate(true);
 });
 $('atlasSyncRefresh').onclick=withBusy(async()=>{await engine?.pulse();});
 $('atlasSyncHideCode').onclick=clearCode;
 $('atlasSyncCopyCode').onclick=withBusy(async()=>{
  await navigator.clipboard.writeText($('atlasSyncSecret').value);status('Código copiado.');
 });
 $('atlasSyncRecover').onclick=withBusy(async()=>{
  const code=normalizeCode($('atlasSyncEnterCode').value);
  const session=await ensureSession();
  const wanted=await call('la_sync_recover',{p_code:code});
  clearCode();await activate(session,wanted,true);
 });
 $('atlasSyncDisconnect').onclick=withBusy(async()=>{
  if(!await engine?.pulse() && !confirm('No se pudo sincronizar. ¿Desconectar igualmente? Los cambios pendientes se conservan en este navegador para retomarlos al volver al mismo progreso.'))return;
  const {error}=await client.auth.signOut({scope:'local'});
  if(error) throw error;
  storage.removeItem(pointer);clearCode();deactivate();status('Desconectado. Se muestran las visitas locales.');
 });
 const catchup=()=>{if(!document.hidden&&navigator.onLine) engine?.pulse();};
 window.addEventListener('online',catchup);
 document.addEventListener('visibilitychange',catchup);
 client.auth.onAuthStateChange?.((_event,s)=>{
  if(uid&&s?.user?.id!==uid) queueMicrotask(()=>{deactivate();clearCode();});
 });
 const resume=withBusy(async()=>{
  const session=await getSession();
  if(oauthIntent||oauthError){
   // Remove provider callback parameters from the visible URL. No recovery code ever appears here.
   const clean=new URL(location.href);
   for(const k of ['atlas_sync','code','error','error_code','error_description']) clean.searchParams.delete(k);
   if(oauthError && !clean.hash.startsWith('#mapa')&&!clean.hash.startsWith('#guia')&&!clean.hash.startsWith('#lugar')) clean.hash='#progreso';
   if(!clean.hash) clean.hash='#progreso';
   const previous=location.href;
   const reRoute=location.hash!==clean.hash;
   history.replaceState(history.state,'',clean);
   if(reRoute) window.dispatchEvent(new HashChangeEvent('hashchange',{oldURL:previous,newURL:clean.href}));
  }
  let saved;try {saved=JSON.parse(storage.getItem(pointer)||'null');}catch{}
  if(oauthError){status('Google no se vinculó. Tus visitas guardadas no han cambiado.');}
  if(!session) return;
  if(oauthIntent==='google'&&!oauthError){
   const p=await call('la_sync_profile',{p_create:true});
   await activate(session,p,true);
  } else if(saved?.uid===session.user.id && saved?.profile) {
   await activate(session,saved.profile,false);
   if(oauthError)status('Google no se vinculó. Tus visitas guardadas no han cambiado.');
  }
 });
 // Start async without blocking map, guides, or the normal export flow.
 setTimeout(resume,0);
 return {active:()=>!!engine,save:next=>engine?.queueFrom(next) ?? false};
}
