// Invoked through stdin inside the extracted web image, on either side of a restart.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile, unlink, writeFile} from 'node:fs/promises';
import {newProfile} from './public/js/progress.mjs';

const [phase, version] = process.argv.slice(2);
const origin = process.env.MORSE_PUBLIC_ORIGIN;
const host = new URL(origin).host;
const headers = {host, 'x-forwarded-host':host, 'x-forwarded-proto':'https',
  'x-forwarded-port':'443', 'x-forwarded-for':process.env.MORSE_EDGE_IP};
const sessionFile = '/data/.web-package-test-session';

function request(path, headers, body) {
  const payload = body && JSON.stringify(body);
  const method = payload ? 'POST' : 'GET';
  if (payload) headers = {...headers, 'content-type':'application/json', 'content-length':Buffer.byteLength(payload), 'x-morse-sync':'2'};
  return new Promise((resolve, reject) => {
    const req = http.request({hostname:'127.0.0.1', port:8000, path, method, headers}, async res => {
      try {
        let text = '';
        for await (const chunk of res) text += chunk;
        resolve({status:res.statusCode, headers:res.headers, text});
      } catch (error) { reject(error); }
    });
    req.on('error', reject);
    req.end(payload);
  });
}

const privateRequest = (action, body, cookie) => request('/api/v2/private/' + action,
  {...headers, origin, ...(cookie && {cookie})}, {scope:'web-package-smoke', body});
const health = await request('/healthz', {});
assert.equal(health.status, 200);
assert.equal(JSON.parse(health.text).version, version);
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
assert.deepEqual([pkg.version, lock.version, lock.packages[''].version], [version, version, version]);

if (phase === 'create') {
  const page = await request('/', headers);
  assert.equal(page.status, 200);
  assert.match(page.text, /<title>Morse code trainer<\/title>/);
  assert.equal((await request('/js/app.mjs', headers)).status, 200);
  assert.equal((await request('/api/v2/capabilities', headers)).status, 200);
  assert.equal((await request('/', {...headers, 'x-forwarded-for':'192.0.2.99'})).status, 403);
  for (const originHeaders of [headers, {...headers, origin:'https://wrong.example'}]) {
    assert.equal((await request('/api/v2/private/status', originHeaders, {scope:'web-package-smoke', body:{}})).status, 403);
  }
  const profile = newProfile('Build check');
  profile.stats.xp = 31;
  const saved = await privateRequest('start', {profile, label:'Build check', invite:false, profileVersion:2});
  assert.equal(saved.status, 200);
  assert.equal(JSON.parse(saved.text).connected, true);
  const [cookie] = saved.headers['set-cookie'];
  assert.match(cookie, /; Secure/);
  assert.match(cookie, /; HttpOnly/);
  await writeFile(sessionFile, cookie.split(';')[0], {mode:0o600, flag:'wx'});
} else {
  assert.equal(phase, 'read');
  const cookie = await readFile(sessionFile, 'utf8');
  const saved = await privateRequest('status', {profileVersion:2}, cookie);
  assert.equal(saved.status, 200);
  assert.equal(JSON.parse(saved.text).profile.stats.xp, 31);
  const erased = await privateRequest('erase', {requirePrivate:true}, cookie);
  assert.equal(erased.status, 200);
  assert.equal(JSON.parse(erased.text).erased, true);
  assert.equal(JSON.parse((await privateRequest('status', {}, cookie)).text).connected, false);
  await unlink(sessionFile);
}
console.log('Website ' + version + ' passed the ' + phase + ' check.');
