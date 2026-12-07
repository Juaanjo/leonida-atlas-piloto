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
  const timer=setTimeout(fail,15000);
  script.onerror=fail;
  script.onload=()=>{
   if(!window.turnstile?.ready){fail();return;}
   window.turnstile.ready(()=>{clearTimeout(timer);resolve(window.turnstile);});
  };
  document.head.append(script);
 }).catch(err=>{loading=null;throw err;});
 return loading;
}

export function makeCaptcha({sitekey, mount, notify=()=>{}}){
 let pending;
 return ()=>pending??=(async()=>{
  mount.hidden=false;
  notify('Verificando que eres una persona…');
  try {
   const api=await provider();
   return await new Promise((resolve,reject)=>{
    let id,finished=false;
    const finish=(token)=>{
     if(finished)return;
     finished=true;
     clearTimeout(limit);
     if(id!=null)api.remove(id);
     if(token)resolve(token);else reject(unavailable());
    };
    const limit=setTimeout(()=>finish(),120000);
    try {
     id=api.render(mount,{sitekey,action:'atlas_progress',theme:'auto',language:'es',appearance:'interaction-only',
      'response-field':false,retry:'never',callback:finish,'error-callback':()=>{finish();return true;},
      'timeout-callback':()=>finish(),'expired-callback':()=>finish(),'unsupported-callback':()=>finish()});
     if(finished&&id!=null)api.remove(id);
    } catch {finish();}
   });
  } finally {mount.hidden=true;mount.replaceChildren();}
 })().finally(()=>{pending=null;});
}
