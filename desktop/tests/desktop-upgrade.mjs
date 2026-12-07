// Run only against the disposable package fixtures created by the desktop CI jobs.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createReadStream, openSync, closeSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { root } from '../scripts/stage.mjs';
import { desktopFilename, updateStatement } from '../src/updates.mjs';
import { targetFor } from '../scripts/desktop-packages.mjs';
import { sparklePublicKey } from '../scripts/appcast.mjs';

const {version} = JSON.parse(await readFile(join(root,'package.json')));
const target = targetFor(version,process.platform);
async function hash(path) {
  const sha=createHash('sha256');
  let size=0;
  for await (const chunk of createReadStream(path)) { sha.update(chunk); size+=chunk.length; }
  return {digest:sha.digest('hex'), size};
}

async function windows(work) {
  // The runner extracted this build into a fresh folder. Mark the fixture as an
  // older install, upgrade it with the actual ZIP, then smoke-test it separately.
  const exe=process.env.MORSE_DESKTOP_EXECUTABLE;
  assert.equal(exe,join(process.env.RUNNER_TEMP,'Morse extracted',target.executable));
  const resources=join(dirname(exe),'resources'), manifest=join(resources,'morse-files.txt');
  const helper=join(work,'MorseUpdate.exe'), zip=join(work,'pending.zip');
  await copyFile(join(resources,'MorseUpdate.exe'),helper);
  await copyFile(join(root,'dist',target.file),zip);
  const {digest}=await hash(zip);
  const files=await readFile(manifest,'utf8');
  assert.equal(files.split('\n')[0],version);
  await writeFile(manifest,files.replace(version,'0.0.0'));
  const apply=checksum=>spawnSync(helper,['2147483647',exe,checksum,'test','0.0.0',version],{cwd:work,timeout:90000}).status;
  assert.equal(apply('0'.repeat(64)),1);
  const extra=join(dirname(exe),'unrelated.txt');
  await writeFile(extra,'keep',{flag:'wx'});
  assert.equal(apply(digest),1);
  assert.equal(await readFile(extra,'utf8'),'keep');
  await rm(extra);
  assert.equal(apply(digest),0);
  assert.equal(await readFile(manifest,'utf8'),files);
  console.log('Windows helper rejected tampering and unrelated files, then replaced the portable build.');
}

async function debian(work) {
  // The image has the actual .deb installed. Exercise the root verifier and apt
  // without granting the app, host or a CI job access to a publisher secret.
  assert.equal(process.env.MORSE_DESKTOP_TEST_CONTAINER,'1');
  assert.equal(process.getuid(),0);
  await readFile('/.dockerenv');
  const installed=()=>execFileSync('dpkg-query',['-W','-f=${Version}',target.id],{encoding:'utf8'});
  assert.equal(installed(),target.debVersion);
  const next=version.replace(/\d+$/,v=>String(Number(v)+1));
  const nextTarget=targetFor(next,'linux'), tree=join(work,'tree'), archive=join(work,desktopFilename(next,'linux'));
  execFileSync('dpkg-deb',['-R',join('/tmp',target.file),tree]);
  const control=join(tree,'DEBIAN/control');
  await writeFile(control,(await readFile(control,'utf8')).replace('Version: '+target.debVersion,'Version: '+nextTarget.debVersion));
  execFileSync('dpkg-deb',['--root-owner-group','-Zgzip','-z1','--build',tree,archive]);
  const {privateKey}=generateKeyPairSync('ed25519');
  const script=await readFile('/usr/lib/'+target.id+'/install-update','utf8');
  const helper=join(work,'verify');
  await writeFile(helper,script.replace(/^PUBLIC_KEY = .*$/m,"PUBLIC_KEY = '"+sparklePublicKey(privateKey)+"'"),{mode:0o755});
  const {digest,size}=await hash(archive);
  const signature=sign(null,updateStatement(nextTarget.file,size,digest),privateKey);
  function apply(sig) {
    const fd=openSync(archive,'r');
    try { return spawnSync(helper,[next,sig.toString('base64')],{stdio:[fd,'inherit','inherit'],timeout:120000}).status; }
    finally { closeSync(fd); }
  }
  assert.equal(apply(Buffer.alloc(64)),1);
  assert.equal(installed(),target.debVersion);
  assert.equal(apply(signature),0);
  assert.equal(installed(),nextTarget.debVersion);
  assert.equal(apply(signature),1);
  console.log('Debian rejected a wrong signature, upgraded through apt and refused a replay.');
}

const work=await mkdtemp(join(tmpdir(),'morse-upgrade-'));
try {
  if (process.platform==='win32') await windows(work);
  else await debian(work);
} finally { await rm(work,{recursive:true,force:true}); }
