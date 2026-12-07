import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {createRequire} from 'node:module';
import {Exchange} from '../website/lib/exchange.mjs';
import {Accounts,accountConfig} from '../website/lib/accounts.mjs';
import {newProfile} from '../website/public/js/progress.mjs';
import {syncProfile} from '../website/public/js/sync-data.mjs';

const webRequire=createRequire(new URL('../website/package.json',import.meta.url));
const origin='https://practice.example';
const env={ENABLE_ACCOUNT_SIGNIN:'true',PRIVACY_CONTACT:'operator@example.test',PRIVACY_NOTICE_URL:origin+'/privacy',BACKUP_RETENTION_DAYS:'14',
  GOOGLE_CLIENT_ID:'test-client',GOOGLE_CLIENT_SECRET:'test-secret',GOOGLE_CALLBACK_URL:origin+'/api/v2/account/callback'};
test('self-hosted accounts are off by default and need an exact origin and a declared retention policy',()=>{
  assert.equal(accountConfig({},origin),null);
  assert.throws(()=>accountConfig({...env,GOOGLE_CALLBACK_URL:'https://other.example/'},origin));
  assert.throws(()=>accountConfig({...env,PASSKEY_RP_ID:'other.example'},origin));
  assert.throws(()=>accountConfig({...env,BACKUP_RETENTION_DAYS:undefined},origin));
  assert.throws(()=>accountConfig({...env,BACKUP_RETENTION_DAYS:''},origin));
  assert.equal(accountConfig(env,origin).days,14);
});
test('verified Google identity links local progress, restores it on a new device and is erased with the save',async t=>{
  const jose=await import(webRequire.resolve('jose'));
  const {privateKey,publicKey}=await jose.generateKeyPair('RS256');
  const googleKeys=jose.createLocalJWKSet({keys:[{...await jose.exportJWK(publicKey),alg:'RS256',kid:'test'}]});
  const exchange=new Exchange(':memory:');t.after(()=>exchange.close());
  let nonce,challenge,wrongNonce=false;
  const tokenFetch=async (url,{body})=>{
    assert.equal(url,'https://oauth2.googleapis.com/token');
    assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),challenge);
    const id_token=await new jose.SignJWT({nonce:wrongNonce?'expired':nonce})
      .setProtectedHeader({alg:'RS256',kid:'test'}).setIssuedAt().setExpirationTime('2m').setSubject('provider-123')
      .setIssuer('https://accounts.google.com').setAudience(env.GOOGLE_CLIENT_ID).sign(privateKey);
    return Response.json({id_token});
  };
  const accounts=new Accounts(exchange.private,accountConfig(env,origin),{tokenFetch,googleKeys});
  function client(scope) {
    const req={headers:{}},res={setHeader(key,value){if(key==='Set-Cookie')req.headers.cookie=value.split(';')[0];},writeHead(){},end(){}};
    const call=(action,body={},token)=>accounts.request(action,req,res,scope,token,body);
    async function authorize(details={}){
      const start=new URL((await call('google',details)).url);nonce=start.searchParams.get('nonce');challenge=start.searchParams.get('code_challenge');
      assert.equal(start.searchParams.get('scope'),'openid');
      req.url='/api/v2/account/callback?code=testing&state='+start.searchParams.get('state');
      await accounts.callback(req,res);
    }
    return {call,authorize};
  }
  const p=newProfile(), foundation=syncProfile(p); p.stats.xp=7460; p.callsign='TF3KBR';
  const a=client('local-one');await a.authorize({callsign:' tf3kbr ',share:true});
  const result=await a.call('google-finish',{profile:syncProfile(p),foundation});const token=result.setToken;
  assert.ok(token);assert.equal(result.profile.stats.xp,7460);
  const listing={callsign:'TF3KBR',generation:1};
  exchange.scores.request('visibility','first',token,{...listing,revision:0,visible:true,xp:7460,marks:{}});
  await assert.rejects(a.call('google-finish',{profile:p,foundation}),/Start sign-in/);
  const b=client('local-two');wrongNonce=true;await assert.rejects(b.authorize(),/identity/);wrongNonce=false;await b.authorize();
  const other=newProfile();const restored=await b.call('google-finish',{profile:syncProfile(other),foundation:syncProfile(other)});
  assert.equal(restored.profile.stats.xp,7460);assert.equal(restored.profile.callsign,'TF3KBR');
  assert.equal(restored.devices.length,2);
  assert.equal(restored.share,null);
  const fresh={...listing,generation:0};
  assert.equal(exchange.scores.request('resume','second',restored.setToken,fresh).visible,true);
  assert.throws(()=>exchange.scores.request('resume','unlinked',null,fresh),/Sign in/);
  assert.throws(()=>exchange.scores.request('resume','second',restored.setToken,{...fresh,callsign:'OTHER'}),/Sign in/);
  assert.equal(exchange.scores.request('resume','first',token,fresh).generation,1);
  await assert.rejects(b.call('export'),/Unknown account operation/);
  assert.equal(accounts.info(token).callsign,'TF3KBR');
  assert.equal(result.share,true);
  const mac=client('mac-learner'), handoff=await mac.call('desktop-start',{method:'google'});
  const browser=client('mac-'+handoff.id);
  const {code}=await browser.call('desktop-options',{id:handoff.id});assert.equal(code,handoff.code);
  await browser.authorize({desktop:handoff.id});
  assert.deepEqual(await browser.call('google-finish'),{authorized:true});
  const auth={id:handoff.id,secret:handoff.secret};
  assert.equal((await mac.call('desktop-poll',auth)).ready,true);
  const linked=await mac.call('desktop-finish',{...auth,profile:syncProfile(other),foundation:syncProfile(other)});
  assert.equal(linked.profile.callsign,'TF3KBR');assert.equal(linked.profile.stats.xp,7460);
  assert.equal(linked.devices.length,3);
  assert.equal(exchange.scores.request('resume','mac',linked.setToken,fresh).visible,true);
  exchange.scores.request('visibility','first',token,{...listing,generation:2,revision:1,visible:false});
  assert.equal(exchange.scores.request('resume','mac',linked.setToken,fresh).visible,false);
  assert.deepEqual(exchange.scores.request('leaderboard',null,null,{}).entries,[]);
  await assert.rejects(mac.call('desktop-poll',auth),/expired/);
  exchange.private.erase(token,null,{requirePrivate:true});
  assert.equal(exchange.private.get('SELECT count(*) AS n FROM account_google').n,0);
  assert.equal(accounts.info(restored.setToken).connected,false);
  assert.equal(exchange.private.get('SELECT count(*) AS n FROM account_callsigns').n,0);
});

test('a discoverable ES256 passkey registers, verifies a fresh challenge, and restores the same save',async t=>{
  const {encodeCBOR}=webRequire('@levischuck/tiny-cbor');
  const exchange=new Exchange(':memory:');t.after(()=>exchange.close());
  const accounts=new Accounts(exchange.private,accountConfig(env,origin));
  const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const jwk=publicKey.export({format:'jwk'});
  const cose=new Map([[1,2],[3,-7],[-1,1],[-2,Buffer.from(jwk.x,'base64url')],[-3,Buffer.from(jwk.y,'base64url')]]);
  const hash=value=>createHash('sha256').update(value).digest();
  const rpHash=hash(new URL(origin).hostname), id=randomBytes(24);
  const req={headers:{}},res={setHeader(_key,value){req.headers.cookie=value.split(';')[0];}};
  const start=(scope,action)=>accounts.request(action,req,res,scope,null,action==='register'?{callsign:'tf3cw'}:{});
  const {options:enroll}=await start('browser-one','register');
  assert.equal(enroll.authenticatorSelection.residentKey,'required');
  const clientData=(type,challenge)=>Buffer.from(JSON.stringify({type,challenge,origin,crossOrigin:false}));
  const reg=Buffer.concat([rpHash,Buffer.from([69,0,0,0,0]),Buffer.alloc(16),Buffer.from([0,id.length]),id,encodeCBOR(cose)]);
  const response={id:id.toString('base64url'),rawId:id.toString('base64url'),type:'public-key',clientExtensionResults:{},
    response:{clientDataJSON:clientData('webauthn.create',enroll.challenge).toString('base64url'),
      attestationObject:Buffer.from(encodeCBOR(new Map([['fmt','none'],['authData',reg],['attStmt',new Map()]]))).toString('base64url')}};
  const p=newProfile(),foundation=syncProfile(p);p.stats.xp=7250;p.callsign='TF3CW';
  const linked=await accounts.request('register-finish',req,res,'browser-one',null,{profile:syncProfile(p),foundation,response});
  assert.equal(linked.profile.stats.xp,7250);
  const {options:login}=await start('browser-two','authenticate');
  const data=clientData('webauthn.get',login.challenge);
  const auth=Buffer.concat([rpHash,Buffer.from([5,0,0,0,1])]);
  const assertion={...response,response:{clientDataJSON:data.toString('base64url'),authenticatorData:auth.toString('base64url'),
    signature:sign('sha256',Buffer.concat([auth,hash(data)]),privateKey).toString('base64url'),userHandle:enroll.user.id}};
  const fresh=syncProfile(newProfile());
  const recovered=await accounts.request('authenticate-finish',req,res,'browser-two',null,{profile:fresh,foundation:fresh,response:assertion});
  assert.equal(recovered.profile.callsign,'TF3CW');assert.equal(recovered.profile.stats.xp,7250);
  assert.equal(accounts.info(recovered.setToken).passkeyCount,1);
  assert.equal(exchange.private.get('SELECT counter FROM account_keys').counter,1);
  await assert.rejects(start('browser-three','register'),/already|registered/);
  assert.equal(accounts.info(recovered.setToken).callsign,'TF3CW');
  exchange.private.erase(recovered.setToken,null,{requirePrivate:true});
  assert.equal(exchange.private.get('SELECT count(*) AS n FROM account_keys').n,0);
});

test('badge rates count registered saves once, including private and sold badges, independently per site',t=>{
  let now=1000;
  const site=()=>{
    const exchange=new Exchange(':memory:',{now:()=>now});
    t.after(()=>exchange.close());
    new Accounts(exchange.private,accountConfig(env,origin));
    return exchange;
  };
  const dev=site(), stable=site();
  const board=exchange=>exchange.scores.request('leaderboard',null,null,{});
  const save=(exchange,id,earned)=>{
    const p=newProfile();
    if (earned) {p.stats.badges=['first'];p.shack={sold:['send-group']};}
    exchange.private.run('INSERT INTO saves VALUES(?,?,?,?,?)',id,id,1,JSON.stringify(syncProfile(p)),now);
  };
  for (const id of ['a','b','c','guest']) save(dev,id,id==='a' || id==='guest');
  for (const id of ['a','b']) dev.private.run('INSERT INTO account_google VALUES(?,?)',id,id);
  for (const [id,owner] of [['one','a'],['two','a'],['three','c']])
    dev.private.run('INSERT INTO account_keys VALUES(?,?,?,?,?)',id,owner,Buffer.from([1]),1,id);
  const result=board(dev);
  assert.deepEqual(result.entries,[]);
  assert.equal(result.badgeRates.first,33.3);
  assert.equal(result.badgeRates['send-group'],33.3);
  assert.equal(result.badgeRates['send-hundred'],0);
  assert.ok(Object.values(result.badgeRates).every(v=>typeof v==='number'));
  assert.equal(board(stable).badgeRates,undefined);
  dev.private.run('DELETE FROM account_google WHERE subject=?','b');
  now+=61000;
  assert.equal(board(dev).badgeRates.first,50);
});
