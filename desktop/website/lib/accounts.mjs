import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { SyncError } from './sync-store.mjs';
import { sanitizeCallsign } from '../public/js/progress.mjs';
import { devOrigin } from '../public/js/service-origin.mjs';
import { pairedProgress } from '../public/js/initial-merge.mjs';
import { syncProfile } from '../public/js/sync-data.mjs';

const nonce = () => randomBytes(32).toString('base64url');
const fail = (status,message) => {throw new SyncError(status,message);};
const one = (req,name) => {
  const values=(req.headers.cookie || '').split(';').map(v=>v.trim()).filter(v=>v.startsWith(name+'='));
  return values.length===1 ? values[0].slice(name.length+1) : '';
};
export function accountConfig(env,origin) {
  const devDefault=origin===devOrigin && !env.ENABLE_ACCOUNT_SIGNIN;
  if (!devDefault && env.ENABLE_ACCOUNT_SIGNIN!=='true') return null;
  const url=new URL(origin), rp=env.PASSKEY_RP_ID || url.hostname;
  if (!rp || rp!==url.hostname || (env.PASSKEY_ORIGIN || origin)!==origin) throw Error('Passkey origin and RP ID must match the canonical site.');
  const client=env.GOOGLE_CLIENT_ID || '', secret=env.GOOGLE_CLIENT_SECRET || '', callback=origin+'/api/v2/account/callback';
  if (!!client!==!!secret || (client && env.GOOGLE_CALLBACK_URL!==callback)) throw Error('Complete the Google client credentials and canonical callback URL.');
  const contact=env.PRIVACY_CONTACT, notice=env.PRIVACY_NOTICE_URL, days=Number(env.BACKUP_RETENTION_DAYS);
  // A clean Dev install can offer passkeys before the optional host notice
  // is supplied. Never invent a contact or advertise a backup policy.
  if (devDefault && !contact && !notice && !env.BACKUP_RETENTION_DAYS)
    return {origin,rp,client,secret,callback};
  if (!contact || !notice || new URL(notice).protocol!=='https:' || !Number.isInteger(days) || days<0 || days>3650 || !String(env.BACKUP_RETENTION_DAYS ?? '').trim())
    throw Error('Set a privacy contact, HTTPS privacy notice and backup retention in days.');
  return {origin,rp,client,secret,callback,contact,notice,days};
}
export class Accounts {
  constructor(store,config,{tokenFetch=fetch,googleKeys}={}) {
    this.tokenFetch=tokenFetch; this.googleKeys=googleKeys;
    this.store=store; this.config=config; this.flows=new Map(); this.desktops=new Map();
    store.db.exec(`CREATE TABLE IF NOT EXISTS account_google(subject TEXT PRIMARY KEY,save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS account_keys(id TEXT PRIMARY KEY,save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE, public_key BLOB NOT NULL,counter INTEGER NOT NULL,handle TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS account_keys_save ON account_keys(save_id);`);
  }
  info(token) {
    const {contact,notice,days,client}=this.config, owner=this.store.device(token)?.save_id;
    return {enabled:true,connected:!!owner,callsign:this.store.accountCall(owner) || '',google:!!client,passkeys:true,contact,notice,backupDays:days,
      linkedGoogle:!!owner && !!this.store.get('SELECT 1 FROM account_google WHERE save_id=?',owner),
      passkeyCount:owner ? this.store.get('SELECT count(*) AS n FROM account_keys WHERE save_id=?',owner).n : 0};
  }
  cookie(res,value) {
    res.setHeader('Set-Cookie','morse_account_flow='+value+'; HttpOnly; SameSite=Lax; Path=/api/v2/account/; Max-Age='+(value?300:0)+(this.config.origin.startsWith('https:')?'; Secure':''));
  }
  registration(owner,body,method) {
    const known=this.store.accountCall(owner);
    const call=sanitizeCallsign(body.callsign);
    if (body.callsign && !call) fail(400,'Use 2 to 16 letters, numbers or a slash.');
    if (known && call && known!==call) fail(409,'Use the callsign for this account.');
    if (method==='register') {
      if (!known && !call) fail(400,'Enter your callsign to create a passkey.');
      this.available(known || call,owner);
    }
    return {callsign:known || call,share:body.share===true};
  }
  available(call,owner) {
    const claim=this.store.get('SELECT save_id FROM account_callsigns WHERE call=?',call);
    const station=this.store.get('SELECT owner FROM stations WHERE call=?',call);
    if ((claim && claim.save_id!==owner) || (station && (!owner || station.owner!==owner)))
      fail(409,'That callsign is registered. Sign in with the original Google account or passkey.');
  }
  desktop(action,scope,token,body) {
    const now=this.store.now(), current=this.store.device(token);
    for (const [id,d] of this.desktops) if (d.until<=now) this.desktops.delete(id);
    if (action==='desktop-start') {
      if (!['register','authenticate','google'].includes(body.method) || (body.method==='google' && !this.config.client))
        fail(400,'Choose an available sign-in method.');
      if (this.desktops.size>=200) fail(429,'Please retry sign-in shortly.');
      const registration=this.registration(current?.save_id,body,body.method);
      const id=nonce(), secret=nonce(), code=String(randomBytes(4).readUInt32BE()%1000000).padStart(6,'0');
      this.desktops.set(id,{id,secret,code,scope,method:body.method,device:current?.id,owner:current?.save_id,
        ...registration,until:now+300000});
      return {id,secret,code};
    }
    const d=this.desktops.get(body.id);
    if (!d || d.until<=now) fail(403,'Sign-in expired. Start again in Morse.');
    if (action==='desktop-options' && scope==='mac-'+d.id)
      return {method:d.method,callsign:d.callsign,code:d.code};
    if (scope!==d.scope || d.secret!==body.secret || current?.id!==d.device || current?.save_id!==d.owner)
      fail(403,'Start sign-in again on this Mac.');
    if (action==='desktop-poll') return {ready:!!d.identity};
    if (action!=='desktop-finish' || !d.identity) fail(403,'Finish sign-in in your browser.');
    this.desktops.delete(d.id);
    return this.finish(token,body,d.identity,d);
  }
  complete(flow,token,body,identity) {
    if (!flow.desktop) return this.finish(token,body,identity,flow);
    const d=this.desktops.get(flow.desktop);
    if (!d || d.until<=this.store.now() || d.identity) fail(403,'Start sign-in again in Morse.');
    d.identity=identity;
    return {authorized:true};
  }
  start(req,res,scope,token,kind,body) {
    const now=this.store.now();
    for (const [id,flow] of this.flows) if (flow.until<=now) this.flows.delete(id);
    this.flows.delete(one(req,'morse_account_flow'));
    if (this.flows.size>=400) fail(429,'Please retry sign-in shortly.');
    const id=nonce(), flow={id,kind,scope,device:this.store.device(token)?.id || null,until:now+300000};
    if (body.desktop) {
      const d=this.desktops.get(body.desktop);
      if (!d || d.until<=now || d.identity || scope!=='mac-'+d.id || d.method!==kind)
        fail(403,'Start sign-in again in Morse.');
      flow.desktop=d.id; flow.callsign=d.callsign; flow.until=d.until;
    } else Object.assign(flow,this.registration(this.store.device(token)?.save_id,body,kind));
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
    res.writeHead(303,{Location:origin+(flow.desktop?'/mac-signin.html#verified='+flow.desktop:'/#account'),'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});res.end();
  }
  async request(action,req,res,scope,token,body) {
    if (action==='options') return this.info(token);
    if (action.startsWith('desktop-')) return this.desktop(action,scope,token,body);
    const {origin,rp,client,callback}=this.config, store=this.store;
    if (action==='google') {
      if (!client) fail(404,'Google sign-in is disabled.');
      const f=this.start(req,res,scope,token,'google',body);
      f.state=nonce();f.nonce=nonce();f.verifier=nonce();
      const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search=new URLSearchParams({client_id:client,redirect_uri:callback,response_type:'code',scope:'openid',state:f.state,nonce:f.nonce,
        code_challenge_method:'S256',code_challenge:createHash('sha256').update(f.verifier).digest('base64url')});
      return {url:url.href};
    }
    if (action==='google-finish') {
      const flow=this.take(req,'verified-google',scope,token);
      return this.complete(flow,token,body,{subject:flow.subject});
    }
    const auth=await import('@simplewebauthn/server');
    if (action==='register' || action==='authenticate') {
      const f=this.start(req,res,scope,token,action,body);
      const owner=f.desktop ? this.desktops.get(f.desktop).owner : store.device(token)?.save_id;
      const known=owner ? store.all('SELECT id,handle FROM account_keys WHERE save_id=?',owner) : [];
      f.handle=known[0]?.handle || nonce();
      const common={rpID:rp,timeout:240000};
      const options=action==='register' ? await auth.generateRegistrationOptions({...common,rpName:'Morse',userName:f.callsign,
        userID:Buffer.from(f.handle,'base64url'),userDisplayName:f.callsign,attestationType:'none',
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
      return this.complete(f,token,body,{key:registrationInfo.credential,handle:f.handle});
    }
    const key=store.get('SELECT * FROM account_keys WHERE id=?',response?.id || '');
    if (!key || response.response?.userHandle!==key.handle) fail(403,'Passkey unavailable.');
    const result=await auth.verifyAuthenticationResponse({...common,credential:{id:key.id,publicKey:new Uint8Array(key.public_key),counter:key.counter}});
    if (!result.verified) fail(403,'Passkey verification failed.');
    return this.complete(f,token,body,{verifiedKey:key,nextCounter:result.authenticationInfo.newCounter});
  }
  finish(token,body,identity,flow) {
    const store=this.store;
    return store.transaction(()=>{
      const current=store.device(token);
      const remote=identity.subject ? store.get('SELECT save_id FROM account_google WHERE subject=?',identity.subject)?.save_id :
        identity.verifiedKey && store.get('SELECT save_id FROM account_keys WHERE id=?',identity.verifiedKey.id)?.save_id;
      if (identity.verifiedKey && !remote) fail(403,'This passkey was removed.');
      if (current && remote && current.save_id!==remote) fail(409,'Pair these two private saves before linking this account.');
      if (!body.profile || !body.foundation) fail(400,'Local progress is missing.');
      const profile=syncProfile(body.profile), foundation=syncProfile(body.foundation);
      const owner=remote || current?.save_id;
      const known=store.accountCall(owner);
      const callsign=known || flow.callsign;
      if (!callsign) fail(400,'Enter a callsign to register a new account.');
      if (known && flow.callsign && known!==flow.callsign) fail(409,'The signed-in account uses a different callsign.');
      this.available(callsign,owner);
      profile.callsign=callsign;
      let device=current, issued;
      const label=flow.secret?'Mac':'Browser';
      if (!device && remote) {
        if (store.get('SELECT count(*) AS n FROM devices WHERE save_id=?',remote).n>=8) fail(409,'Disconnect an old device using Saved progress first.');
        // Returning after a lost cookie is not a new independent source of XP.
        // Overlap lifetime counters, union lesson and award IDs, and retain
        // the existing save, device list, revision history and account keys.
        const saved=JSON.parse(store.get('SELECT profile FROM saves WHERE id=?',remote).profile);
        const merged=pairedProgress(saved,profile,saved,profile).profile;
        if (merged.shack) for (const key of ['copied','sent'])
          merged.shack[key]=Math.max(saved.shack?.[key] || 0,profile.shack?.[key] || 0);
        merged.callsign=callsign;
        if (JSON.stringify(merged)!==JSON.stringify(saved))
          store.run('UPDATE saves SET profile=?,revision=revision+1,updated=? WHERE id=?',JSON.stringify(merged),store.now(),remote);
        issued=nonce();
        store.run('INSERT INTO devices VALUES(?,?,?,?,0,?)',randomUUID(),remote,createHash('sha256').update(issued).digest('hex'),label,store.now());
        device=store.device(issued);
      } else if (!device) {
        store.initialFoundation=foundation;
        let joined;
        try {joined=store.ensure(null,profile,label);} finally {store.initialFoundation=null;}
        issued=joined.token;device=joined.device;
      }
      if (!known) store.run('INSERT INTO account_callsigns VALUES(?,?)',callsign,device.save_id);
      const saved=JSON.parse(store.save(device).profile);
      if (saved.callsign!==callsign) {
        saved.callsign=callsign;
        store.run('UPDATE saves SET profile=?,revision=revision+1,updated=? WHERE id=?',JSON.stringify(saved),store.now(),device.save_id);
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
      return {...store.snapshot(device),accountCall:callsign,share:known ? null : flow.share,...(issued ? {setToken:issued} : {})};
    });
  }
}
