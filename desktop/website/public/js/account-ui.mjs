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
export async function mountAccounts({station,profile,foundation,accept,skip}) {
  if (globalThis.morseMac) return;
  const boxes=[byId('intro-account'),byId('saved-account')];
  let options, busy=false;
  const exchange=(action,body={})=>station().exchange('account/'+action,body);
  const snapshot=()=>({profile:profile(),foundation:foundation()});
  function draw(message='') {
    boxes.forEach((box,index)=>{
      box.replaceChildren(); box.hidden=false;
      box.append(field('h3','Optional account'));
      const notice=field('p','Morse uses your Google account ID or passkey ID and public key to link your private practice save. Google receives the sign-in request if you choose Google. The site operator and its hosting provider process it to provide the account you request under GDPR Article 6(1)(b). It stays until account deletion. ');
      notice.append('The host’s backup retention is '+options.backupDays+' days. Download your account data here or erase your account and progress with Delete all data. Privacy contact: '+options.contact+' · ');
      const link=field('a','Privacy notice');link.href=options.notice;link.target='_blank';link.rel='noopener noreferrer';notice.append(link);box.append(notice);
      const actions=field('div','');actions.className='pair-actions';
      const add=(label,method)=>{
        const btn=field('button',label);btn.type='button';btn.className='button secondary';btn.disabled=busy;
        btn.onclick=()=>void run(method); actions.append(btn);
      };
      if (options.google) add(options.linkedGoogle?'Google account linked':'Continue with Google','google');
      if (options.passkeys && globalThis.PublicKeyCredential) {add('Sign in with a passkey','authenticate');add(options.passkeyCount?'Add another passkey':'Create a passkey','register');}
      if (index===1 && (options.linkedGoogle || options.passkeyCount)) add('Download account data','export');
      if (index===0) add('Continue without signing in','guest');
      box.append(actions);const status=field('p',message);status.setAttribute('role','status');box.append(status);
    });
  }
  async function run(method) {
    if(busy) return;
    if(method==='guest') {skip();return;}
    const device=station(); busy=true; draw();
    try {
      if (device.meta()) {await device.flush(); if (!device.status.synced) throw Error('Finish syncing your current progress before linking an account.');}
      if (method==='export') {
        const data=await exchange('export');
        const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
        const link=document.createElement('a');link.href=url;link.download='Morse-account-'+new Date().toISOString().slice(0,10)+'.json';link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);busy=false;draw('Account data downloaded.');return;
      }
      if (method==='google') {
        const {url}=await exchange('google'); location.assign(url);return;
      }
      let response;
      if (method!=='google-finish') {
        const {options:raw}=await exchange(method,{label:'Morse operator'});
        const publicKey=browserOptions(raw);
        const credential=method==='register' ? await navigator.credentials.create({publicKey}) : await navigator.credentials.get({publicKey});
        if (!credential) throw Error('Passkey request cancelled.');
        response=responseJSON(credential);
      }
      const result=await exchange(method==='google-finish'?method:method+'-finish',{...snapshot(),response});
      if (station()!==device) throw Error('The active learner changed.');
      await accept(device,result); options=await exchange('options'); busy=false;draw('Account linked to your private progress.');
    } catch(e) {busy=false;draw(e.name==='NotAllowedError'?'Passkey request cancelled.':e.message || 'Sign-in could not finish.');}
  }
  try {
    const capabilities=await fetch('/api/v2/capabilities',{cache:'no-store'}).then(r=>r.json()); if (!capabilities.accounts) return;
    options=await exchange('options');draw();
    if (['#account','#account-error'].includes(location.hash)) {
      const finish=location.hash==='#account'; history.replaceState(null,'','#practice');
      if (!byId('progress-dialog').open) byId('open-progress').click();
      if (finish) await run('google-finish'); else draw('Sign-in was cancelled or expired. You can try again.');
    }
  } catch { /* Offline practice and the local profile stay available. */ }
}
