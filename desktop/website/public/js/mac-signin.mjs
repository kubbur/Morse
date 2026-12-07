import { browserSignIn } from './account-ui.mjs';

const [mode,id]=location.hash.slice(1).split('=');
history.replaceState(null,'',location.pathname);
const $=id=>document.getElementById(id);
async function exchange(action,body={}) {
  const res=await fetch('/api/v2/account/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Morse-Sync':'2'},
    redirect:'error',cache:'no-store',credentials:'same-origin',body:JSON.stringify({scope:'mac-'+id,body})});
  const data=await res.json();
  if (!res.ok) throw Error(data.error || 'Start sign-in again on your computer.');
  return data;
}
async function authorize(method) {
  $('continue').disabled=true;
  try {
    const result=await browserSignIn(exchange,method,{desktop:id},()=>({}));
    if (!result?.authorized) return;
    $('continue').hidden=true; $('code').textContent='';
    $('explain').textContent='Sign-in confirmed. Return to the Morse app to finish.';
    $('message').textContent='You can close this tab.';
  } catch (error) {
    $('message').textContent=error.name==='NotAllowedError'?'Passkey request cancelled.':error.message;
    $('continue').disabled=false;
  }
}
try {
  if (!['request','verified'].includes(mode) || !/^[a-zA-Z0-9_-]{43}$/.test(id)) throw Error('Start sign-in from the Morse app.');
  const {method,callsign,code}=await exchange('desktop-options',{id});
  $('explain').textContent='Continue only if you started sign-in'+(callsign?' for '+callsign:'')+' and this number matches the one in Morse on your computer.';
  $('code').textContent=code;
  $('continue').textContent=({google:'Continue with Google',register:'Create a passkey',authenticate:'Sign in with a passkey'})[method];
  $('continue').onclick=()=>void authorize(method);
  if (mode==='verified') await authorize('google-finish');
  else $('continue').hidden=false;
} catch(error) { $('explain').textContent=error.message; }
