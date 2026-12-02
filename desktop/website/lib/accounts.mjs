import { createHash, randomBytes } from 'node:crypto';
import { SyncError } from './sync-store.mjs';
import { syncProfile } from '../public/js/sync-data.mjs';

const nonce = () => randomBytes(32).toString('base64url');
const fail = (status,message) => {throw new SyncError(status,message);};
const one = (req,name) => {
  const values=(req.headers.cookie || '').split(';').map(v=>v.trim()).filter(v=>v.startsWith(name+'='));
  return values.length===1 ? values[0].slice(name.length+1) : '';
};
export function accountConfig(env,origin) {
  if (env.ENABLE_ACCOUNT_SIGNIN!=='true') return null;
  const url=new URL(origin), rp=env.PASSKEY_RP_ID || url.hostname;
  if (!rp || rp!==url.hostname || (env.PASSKEY_ORIGIN || origin)!==origin) throw Error('Passkey origin and RP ID must match the canonical site.');
  const client=env.GOOGLE_CLIENT_ID || '', secret=env.GOOGLE_CLIENT_SECRET || '', callback=origin+'/api/v2/account/callback';
  if (!!client!==!!secret || (client && env.GOOGLE_CALLBACK_URL!==callback)) throw Error('Complete the Google client credentials and canonical callback URL.');
  const contact=env.PRIVACY_CONTACT, notice=env.PRIVACY_NOTICE_URL, days=Number(env.BACKUP_RETENTION_DAYS);
  if (!contact || !notice || new URL(notice).protocol!=='https:' || !Number.isInteger(days) || days<0 || days>3650 || !String(env.BACKUP_RETENTION_DAYS ?? '').trim())
    throw Error('Set a privacy contact, HTTPS privacy notice and backup retention in days.');
  return {origin,rp,client,secret,callback,contact,notice,days};
}
export class Accounts {
  constructor(store,config,{tokenFetch=fetch,googleKeys}={}) {
    this.tokenFetch=tokenFetch; this.googleKeys=googleKeys;
    this.store=store; this.config=config; this.flows=new Map();
    store.db.exec(`CREATE TABLE IF NOT EXISTS account_google(subject TEXT PRIMARY KEY,save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS account_keys(id TEXT PRIMARY KEY,save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE, public_key BLOB NOT NULL,counter INTEGER NOT NULL,handle TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS account_keys_save ON account_keys(save_id);`);
  }
  info(token) {
    const {contact,notice,days,client}=this.config, owner=this.store.device(token)?.save_id;
    return {enabled:true,google:!!client,passkeys:true,contact,notice,backupDays:days,
      linkedGoogle:!!owner && !!this.store.get('SELECT 1 FROM account_google WHERE save_id=?',owner),
      passkeyCount:owner ? this.store.get('SELECT count(*) AS n FROM account_keys WHERE save_id=?',owner).n : 0};
  }
  cookie(res,value) {
    res.setHeader('Set-Cookie','morse_account_flow='+value+'; HttpOnly; SameSite=Lax; Path=/api/v2/account/; Max-Age='+(value?300:0)+(this.config.origin.startsWith('https:')?'; Secure':''));
  }
  start(req,res,scope,token,kind) {
    const now=this.store.now();
    for (const [id,flow] of this.flows) if (flow.until<=now) this.flows.delete(id);
    this.flows.delete(one(req,'morse_account_flow'));
    if (this.flows.size>=400) fail(429,'Please retry sign-in shortly.');
    const id=nonce(), flow={id,kind,scope,device:this.store.device(token)?.id || null,until:now+300000};
    this.flows.set(id,flow);this.cookie(res,id); return flow;
  }
  take(req,kind,scope,token) {
    const id=one(req,'morse_account_flow'), flow=this.flows.get(id);
    if (!flow || flow.until<=this.store.now() || flow.kind!==kind || (scope!==null &&
      (flow.scope!==scope || flow.device!==(this.store.device(token)?.id || null)))) fail(403,'Start sign-in again.');
    this.flows.delete(id);return flow;
  }
  async callback(req,res) {
    const flow=this.take(req,'google',null,null), url=new URL(req.url,this.config.origin);
    if (url.searchParams.get('state')!==flow.state || !url.searchParams.get('code')) fail(403,'Google sign-in was cancelled or expired.');
    const {origin,client,secret,callback}=this.config;
    const response=await this.tokenFetch('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      body:new URLSearchParams({code:url.searchParams.get('code'),client_id:client,client_secret:secret,redirect_uri:callback,grant_type:'authorization_code',code_verifier:flow.verifier})});
    if (!response.ok) fail(403,'Google did not complete sign-in.');
    const {id_token}=await response.json(), {createRemoteJWKSet,jwtVerify}=await import('jose');
    this.googleKeys ||= createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
    const {payload}=await jwtVerify(id_token,this.googleKeys,{issuer:['https://accounts.google.com','accounts.google.com'],audience:client,algorithms:['RS256'],requiredClaims:['exp','iat','sub','nonce']});
    if (payload.nonce!==flow.nonce || !payload.sub || payload.azp && payload.azp!==client) fail(403,'Google identity could not be verified.');
    const id=nonce();
    this.flows.set(id,{...flow,id,kind:'verified-google',subject:payload.sub});
    this.cookie(res,id);
    res.writeHead(303,{Location:origin+'/#account','Cache-Control':'no-store','Referrer-Policy':'no-referrer'});res.end();
  }
  async request(action,req,res,scope,token,body) {
    if (action==='options') return this.info(token);
    if (action==='export') {
      const device=this.store.device(token);
      if (!device) fail(403,'Link this device before downloading account data.');
      return {
        google:this.store.all('SELECT subject FROM account_google WHERE save_id=?',device.save_id),
        passkeys:this.store.all('SELECT id, public_key, handle, counter FROM account_keys WHERE save_id=?',device.save_id)
          .map(({id,public_key,handle,counter})=>({id,publicKey:Buffer.from(public_key).toString('base64url'),handle,counter})),
        progress:this.store.snapshot(device).profile
      };
    }
    const {origin,rp,client,callback}=this.config, store=this.store;
    if (action==='google') {
      if (!client) fail(404,'Google sign-in is disabled.');
      const f=this.start(req,res,scope,token,'google');
      f.state=nonce();f.nonce=nonce();f.verifier=nonce();
      const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search=new URLSearchParams({client_id:client,redirect_uri:callback,response_type:'code',scope:'openid',state:f.state,nonce:f.nonce,
        code_challenge_method:'S256',code_challenge:createHash('sha256').update(f.verifier).digest('base64url')});
      return {url:url.href};
    }
    if (action==='google-finish') {
      const flow=this.take(req,'verified-google',scope,token);
      return this.finish(token,body,{subject:flow.subject});
    }
    const auth=await import('@simplewebauthn/server');
    if (action==='register' || action==='authenticate') {
      const f=this.start(req,res,scope,token,action), owner=store.device(token)?.save_id;
      const known=owner ? store.all('SELECT id,handle FROM account_keys WHERE save_id=?',owner) : [];
      f.handle=known[0]?.handle || nonce();
      const common={rpID:rp,timeout:240000};
      const options=action==='register' ? await auth.generateRegistrationOptions({...common,rpName:'Morse',userName:'Morse '+f.handle.slice(0,8),
        userID:Buffer.from(f.handle,'base64url'),userDisplayName:body.label || 'Morse operator',attestationType:'none',
        excludeCredentials:known.map(k=>({id:k.id})),authenticatorSelection:{residentKey:'required',userVerification:'required'}}) :
        await auth.generateAuthenticationOptions({...common,userVerification:'required'});
      f.challenge=options.challenge;return {options};
    }
    const registering=action==='register-finish';
    if (!registering && action!=='authenticate-finish') fail(404,'Unknown account operation.');
    const f=this.take(req,registering?'register':'authenticate',scope,token);
    const response=body.response;
    const common={response,expectedChallenge:f.challenge,expectedOrigin:origin,expectedRPID:rp,requireUserVerification:true};
    if (registering) {
      const {verified,registrationInfo}=await auth.verifyRegistrationResponse(common);
      if (!verified || !registrationInfo?.credential) fail(403,'Passkey registration failed.');
      return this.finish(token,body,{key:registrationInfo.credential,handle:f.handle});
    }
    const key=store.get('SELECT * FROM account_keys WHERE id=?',response?.id || '');
    if (!key || response.response?.userHandle!==key.handle) fail(403,'Passkey unavailable.');
    const result=await auth.verifyAuthenticationResponse({...common,credential:{id:key.id,publicKey:new Uint8Array(key.public_key),counter:key.counter}});
    if (!result.verified) fail(403,'Passkey verification failed.');
    return this.finish(token,body,{verifiedKey:key,nextCounter:result.authenticationInfo.newCounter});
  }
  finish(token,body,identity) {
    const store=this.store;
    return store.transaction(()=>{
      const current=store.device(token);
      const remote=identity.subject ? store.get('SELECT save_id FROM account_google WHERE subject=?',identity.subject)?.save_id :
        identity.verifiedKey && store.get('SELECT save_id FROM account_keys WHERE id=?',identity.verifiedKey.id)?.save_id;
      if (identity.verifiedKey && !remote) fail(403,'This passkey was removed.');
      if (current && remote && current.save_id!==remote) fail(409,'Pair these two private saves before linking this account.');
      if (!body.profile || !body.foundation) fail(400,'Local progress is missing.');
      const profile=syncProfile(body.profile), foundation=syncProfile(body.foundation);
      let device=current, issued;
      if (!device) {
        if (remote && store.get('SELECT count(*) AS n FROM devices WHERE save_id=?',remote).n>=8) fail(409,'Disconnect an old device using Saved progress first.');
        store.initialFoundation=foundation;
        let joined;
        try {joined=store.ensure(null,profile,'Account device');} finally {store.initialFoundation=null;}
        issued=joined.token;device=joined.device;
        if (remote) {
          const left=store.get('SELECT * FROM saves WHERE id=?',remote), right=store.save(device);
          const merged=store.pairedProfile({...left,profile:JSON.parse(left.profile)},{...right,profile});
          store.run('UPDATE saves SET profile=?,revision=revision+1,updated=? WHERE id=?',JSON.stringify(merged),store.now(),remote);
          store.run('UPDATE devices SET save_id=? WHERE id=?',remote,device.id);
          store.run('DELETE FROM saves WHERE id=?',device.save_id);device=store.device(issued);
        }
      }
      if (identity.subject && !remote) store.run('INSERT INTO account_google VALUES(?,?)',identity.subject,device.save_id);
      if (identity.key) {
        if(store.get('SELECT count(*) AS n FROM account_keys WHERE save_id=?',device.save_id).n>=12) fail(409,'Passkey limit reached.');
        store.run('INSERT INTO account_keys VALUES(?,?,?,?,?)',identity.key.id,device.save_id,Buffer.from(identity.key.publicKey),identity.key.counter,identity.handle);
      }
      if (identity.verifiedKey) {
        const old=identity.verifiedKey;
        const row=store.run('UPDATE account_keys SET counter=? WHERE id=? AND counter=?',identity.nextCounter,old.id,old.counter);
        if (row.changes!==1) fail(409,'Please sign in again.');
      }
      return {...store.snapshot(device),...(issued ? {setToken:issued} : {})};
    });
  }
}
