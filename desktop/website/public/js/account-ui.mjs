import { sanitizeCallsign } from './progress.mjs';
const byId=id=>document.getElementById(id);
const field=(tag,text)=>{const node=document.createElement(tag);node.textContent=text;return node;};
const decode=value=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const encode=value=>btoa(Array.from(new Uint8Array(value),c=>String.fromCharCode(c)).join('')).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function browserOptions(raw) {
  const options={...raw,challenge:decode(raw.challenge)};
  if (raw.user) options.user={...raw.user,id:decode(raw.user.id)};
  for (const key of ['excludeCredentials','allowCredentials']) if (raw[key]) options[key]=raw[key].map(c=>({...c,id:decode(c.id)}));
  return options;
}
function responseJSON(credential) {
  if (credential.toJSON) return credential.toJSON();
  const r=credential.response, response={clientDataJSON:encode(r.clientDataJSON)};
  for(const key of ['attestationObject','authenticatorData','signature','userHandle']) if (r[key]) response[key]=encode(r[key]);
  if (r.getTransports) response.transports=r.getTransports();
  return {id:credential.id,rawId:encode(credential.rawId),type:credential.type,response,clientExtensionResults:credential.getClientExtensionResults()};
}
export async function browserSignIn(exchange,method,details,snapshot) {
  if (method==='google') {
    const {url}=await exchange('google',details);
    location.assign(url);
    return;
  }
  if (method==='google-finish') return exchange(method,snapshot());
  const {options}=await exchange(method,details);
  const publicKey=browserOptions(options);
  const credential=method==='register' ? await navigator.credentials.create({publicKey}) : await navigator.credentials.get({publicKey});
  if (!credential) throw Error('Passkey request cancelled.');
  return exchange(method+'-finish',{...snapshot(),response:responseJSON(credential)});
}

export function mountAccounts({station,profile,foundation,accept,ready}) {
  const mac=globalThis.morseMac;
  const boxes=[byId('intro-account'),byId('saved-account')];
  let options, busy=false, loading, lastCheck=0, generation=0;
  const exchange=(action,body={})=>station().exchange('account/'+action,body);
  const snapshot=()=>({profile:profile(),foundation:foundation()});
  function draw(message='') {
    const registered=!!options.callsign;
    byId('join-leaderboard').hidden=true;
    byId('save-callsign').hidden=true;
    byId('learner-callsign').readOnly=registered;
    byId('skip-callsign').textContent='Practise on this device for now';
    byId('intro-callsign-help').textContent='Enter your callsign and choose how to save your progress. Already registered? Sign in with the same method.';
    byId('skip-briefing').hidden=true;
    boxes.forEach((box,index)=>{
      box.replaceChildren(); box.hidden=false;
      if (index) {
        box.append(field('h3',registered?'Signed in as '+options.callsign:'Save progress across devices'));
        const methods=[options.linkedGoogle?'Google':'',options.passkeyCount ? options.passkeyCount+' passkey'+(options.passkeyCount===1?'':'s'):''].filter(Boolean);
        box.append(field('p',registered?methods.join(' · '):'Enter your callsign above to register, or sign in to recover your progress.'));
      }
      const actions=field('div',''); actions.className='account-actions';
      const add=(label,method,style='secondary')=>{
        const btn=field('button',label);btn.type='button';btn.className='button '+style;btn.disabled=busy;
        btn.onclick=()=>void run(method,index); actions.append(btn);
      };
      if (options.google && !options.linkedGoogle) add(registered?'Link Google':'Continue with Google','google','primary');
      if (options.passkeys && (mac || globalThis.PublicKeyCredential)) {
        add(options.passkeyCount?'Add another passkey':'Create a passkey','register',actions.childElementCount?'secondary':'primary');
        if (!registered) add('Sign in with a passkey','authenticate');
      }
      if (!actions.childElementCount) actions.append(field('p','Use a browser with passkey support to sign in.'));
      box.append(actions);
      const status=field('p',message);status.setAttribute('role','status');status.className='account-status';box.append(status);
      const privacy=field('details','');
      privacy.append(field('summary','How sign-in works'));
      privacy.append(field('p','Morse stores your callsign and progress with your Google account ID or your passkey’s public details. Your leaderboard choice applies across signed-in devices. Delete all data removes the online save and its sign-in methods.'));
      if (options.contact) {
        privacy.append(field('p','Privacy contact: '+options.contact+' · Backup retention: '+options.backupDays+' days.'));
        const link=field('a','Privacy notice'); link.href=options.notice;link.target='_blank';link.rel='noopener noreferrer';privacy.append(link);
      }
      box.append(privacy);
    });
  }
  async function macSignIn(method,details,attempt) {
    const {id,secret,code}=await exchange('desktop-start',{...details,method});
    draw('Continue in your browser. Check that the number is '+code+'.');
    if (!await mac.openAccount(id)) throw Error('Could not open the sign-in page.');
    while (attempt===generation) {
      await new Promise(resolve=>setTimeout(resolve,2000));
      if (attempt!==generation) return;
      const {ready}=await exchange('desktop-poll',{id,secret});
      if (ready && attempt===generation) return exchange('desktop-finish',{id,secret,...snapshot()});
    }
  }
  async function run(method,index) {
    if(busy) return;
    const input=byId(index?'learner-callsign':'intro-callsign');
    const callsign=options.callsign || sanitizeCallsign(input.value);
    if (method!=='google-finish' && !callsign && (input.value.trim() || method==='register')) {
      draw('Enter a callsign of 2–16 letters, numbers or /.');input.focus();return;
    }
    const details={callsign,share:byId(index?'list-on-leaderboard':'intro-share').checked};
    const device=station(), attempt=++generation;
    busy=true;draw('Signing in…');
    try {
      if (options.connected && device.meta()) {
        await device.flush();
        if (!device.status.synced) throw Error('Finish syncing your current progress before linking an account.');
      }
      const result=mac ? await macSignIn(method,details,attempt) : await browserSignIn(exchange,method,details,snapshot);
      if (!result) return;
      if (station()!==device) throw Error('The active learner changed.');
      await accept(device,result);
      options=await exchange('options'); busy=false;draw('Your progress is linked.');
    } catch(e) {
      if (generation!==attempt) return;
      busy=false;draw(e.name==='NotAllowedError'?'Passkey request cancelled.':e.message || 'Sign-in could not finish.');
    }
  }
  async function check() {
    const device=station();
    const info=await exchange('options');
    if (busy || station()!==device || !info.enabled) return;
    // An existing HttpOnly cookie or Mac credential is authoritative even
    // when the local sync journal was lost during an update.
    if (info.connected && !device.meta()) {
      await device.exclusive(async()=>{
        if (!device.meta()) {
          const current=await device.request('status');
          if (current.connected) device.apply(device.receive(current,null));
        }
      });
    }
    const first=!options || !!options.callsign!==!!info.callsign;
    options=info;lastCheck=Date.now();draw();
    const callback=!mac && ['#account','#account-error'].includes(location.hash);
    ready(info,first,callback);
    if (callback) {
      const finish=location.hash==='#account';history.replaceState(null,'','#practice');
      if (!byId('callsign-intro-dialog').open && !byId('progress-dialog').open) byId('open-progress').click();
      if (finish) await run('google-finish',1); else draw('Sign-in was cancelled or expired. Try again.');
    }
  }
  return {
    refresh(force=false) {
      if (busy || !force && Date.now()-lastCheck<30000) return;
      return loading ||= check().finally(()=>{loading=null;});
    },
    cancel() { if (mac && busy) {generation++;busy=false;draw();} }
  };
}
