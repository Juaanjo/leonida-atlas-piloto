const API='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const unavailable=()=>new Error('ATLAS_SIGNIN_VERIFICATION');
let loading;
function provider(){
 if(window.turnstile?.render)return Promise.resolve(window.turnstile);
 if(loading)return loading;
 loading=new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  script.src=API; script.async=true;
  const fail=()=>{clearTimeout(timer);script.remove();reject(unavailable());};
  const timer=setTimeout(fail,10000);
  script.onerror=fail;
  script.onload=()=>{
   if(!window.turnstile?.render){fail();return;}
   clearTimeout(timer);resolve(window.turnstile);
  };
  document.head.append(script);
 }).catch(err=>{loading=null;throw err;});
 return loading;
}

export function makeCaptcha({sitekey, mount, notify=()=>{},waitMs=35000}){
 let pending;
 return ()=>pending??=(async()=>{
  mount.parentElement?.prepend(mount);
  mount.hidden=false;
  notify('Cargando la comprobación de seguridad…');
  try {
   const api=await provider();
   notify('Completa la verificación si aparece una casilla.');
   return await new Promise((resolve,reject)=>{
    let id,finished=false;
    const finish=(token)=>{
     if(finished)return;
     finished=true;
     clearTimeout(limit);
     if(id!=null)try{api.remove(id);}catch{}
     if(typeof token==='string'&&token){notify('Verificación completada. Conectando el progreso…');resolve(token);}
     else reject(unavailable());
    };
    const limit=setTimeout(()=>finish(),waitMs);
    try {
     id=api.render(mount,{sitekey,action:'atlas_progress',theme:'auto',language:'es',appearance:'always',size:mount.clientWidth<300?'compact':'flexible',
      'response-field':false,retry:'never',callback:finish,'error-callback':()=>{finish();return true;},
      'timeout-callback':()=>finish(),'expired-callback':()=>finish(),'unsupported-callback':()=>finish()});
     if(finished&&id!=null)try{api.remove(id);}catch{}
     if(!finished)mount.scrollIntoView?.({block:'nearest'});
    } catch {finish();}
   });
  } finally {mount.hidden=true;mount.replaceChildren();}
 })().finally(()=>{pending=null;});
}
