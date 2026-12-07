// Sign the Mac appcasts and desktop update statements on the publishing Mac.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { root } from './stage.mjs';

const [runId, option, webPath, ...extra] = process.argv.slice(2);
if (process.platform !== 'darwin' || !/^[1-9]\d*$/.test(runId) || extra.length ||
    (option !== undefined && (option !== '--web-zip' || !webPath)))
  throw Error('Usage: node scripts/publish-dev.mjs GITHUB_RUN_ID [--web-zip MATCHING_DEV_ARCHIVE]');
const repo = 'kubbur/Morse', api = 'repos/' + repo;
const gh = (...args) => execFileSync('gh', args, {encoding:'utf8', maxBuffer:8 * 1024 * 1024});
const run = JSON.parse(gh('api', api + '/actions/runs/' + runId));
assert.ok(run.head_repository.full_name === repo && run.head_branch === 'dev' && ['push','workflow_dispatch'].includes(run.event) &&
  run.path === '.github/workflows/build-mac.yml' && run.status === 'completed' && run.conclusion === 'success', 'Expected a successful Dev Mac workflow');
const sha = run.head_sha;
assert.match(sha, /^[a-f0-9]{40}$/);
assert.equal(gh('api', api + '/compare/' + sha + '...dev', '--jq', '.merge_base_commit.sha').trim(), sha, 'Build must be part of dev');
const work = await mkdtemp(join(tmpdir(), 'morse-publish-dev-'));
async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
try {
  let version;
  const files = [];
  for (const arch of ['arm64','x64']) {
    const dir = join(work, arch);
    gh('run','download',runId,'--repo',repo,'--name','Morse-mac-' + arch,'--dir',dir);
    const report = JSON.parse(await readFile(join(dir,'darwin-build.json'),'utf8'));
    assert.match(report.version, /^\d+\.\d+\.\d+-dev\.[1-9]\d*$/);
    if (report.workflowRun) {
      assert.equal(report.workflowRun,runId);
      assert.equal(report.commit,sha);
    } else assert.equal(report.version.split('-dev.')[1], String(run.run_number));
    version ??= report.version;
    assert.equal(report.version, version);
    const name = 'Morse-' + version + '-mac-' + arch + '.zip';
    const build = report.builds.find(row => row.architecture === arch);
    assert.equal(build?.file, name);
    const file = join(work,name);
    await rename(join(dir,name),file);
    assert.equal(await digest(file),build.sha256);
    files.push(file, join(work,'appcast-mac-' + arch + '.xml'));
    if (arch==='arm64') {
      const source=join(dir,'Morse-'+version+'-source.zip');
      const sums=await readFile(join(dir,'SHA256SUMS.txt'),'utf8');
      assert.ok(sums.split('\n').includes((await digest(source))+'  '+basename(source)),'Incorrect source checksum');
      files.push(source);
    }
  }
  const webName = 'Morse-' + version + '-web.zip';
  const {artifacts} = JSON.parse(gh('api', api + '/actions/runs/' + runId + '/artifacts?per_page=100'));
  let web;
  if (artifacts.some(artifact => artifact.name === 'Morse-web')) {
    const dir = join(work, 'website');
    gh('run','download',runId,'--repo',repo,'--name','Morse-web','--dir',dir);
    web = join(dir, webName);
    const hash = await digest(web);
    assert.equal(await readFile(web + '.sha256','utf8'), hash + '  ' + webName + '\n', 'Incorrect website checksum');
    if (webPath) assert.equal(await digest(resolve(webPath)), hash, 'Local website differs from this Actions run');
  } else {
    assert.ok(webPath, 'This older run has no website artifact. Supply its matching ZIP using --web-zip.');
    web = resolve(webPath);
  }
  assert.equal(basename(web), webName, 'Website archive must match the tested build');
  const manifest = JSON.parse(execFileSync('unzip',['-p',web,'Morse-web/package.json'],{encoding:'utf8'}));
  assert.equal(manifest.version,version);
  assert.match(execFileSync('unzip',['-p',web,'Morse-web/Dockerfile'],{encoding:'utf8'}),/^ENV MORSE_PUBLIC_ORIGIN=https:\/\/morse-dev\.kubbur\.digital$/m);
  files.push(web);
  // Runs predating the desktop matrix still have publishable Mac and web builds.
  const desktops = [
    ['debian','linux','debian-amd64.deb'],
    ['windows','win32','windows-x64.zip'],
  ];
  const crossPlatform = desktops.some(([target])=>artifacts.some(a=>a.name==='Morse-'+target+'-x64'));
  if (crossPlatform) for (const [target,platform,suffix] of desktops) {
    const artifact='Morse-'+target+'-x64';
    assert.ok(artifacts.some(a=>a.name===artifact && !a.expired),'Missing tested '+target+' artifact');
    const dir=join(work,target);
    gh('run','download',runId,'--repo',repo,'--name',artifact,'--dir',dir);
    const report=JSON.parse(await readFile(join(dir,platform+'-build.json'),'utf8'));
    assert.equal(report.version,version);
    assert.equal(report.platform,platform);
    assert.equal(report.commit,sha);
    assert.equal(report.workflowRun,runId);
    const name='Morse-'+version+'-'+suffix;
    const build=report.builds.find(row=>row.architecture==='x64');
    assert.equal(build?.file,name);
    assert.equal(await digest(join(dir,name)),build.sha256);
    const path=join(work,name);
    await rename(join(dir,name),path);
    files.push(path, path+'.sig');
  }
  const buildDir = join(root,'build');
  await mkdir(buildDir,{recursive:true});
  // Sign using the publishing Mac. CI only receives a public key.
  const helper = join(buildDir,'MorseReleaseKey');
  try { await access(helper,constants.X_OK); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    execFileSync('xcrun',['swiftc','-O',join(root,'scripts/sparkle-key.swift'),'-o',helper]);
  }
  execFileSync(process.execPath,[join(root,'scripts/appcast.mjs'),'--keychain','--dev-version',version,work],{stdio:'inherit'});

  const checksums=join(work,'SHA256SUMS.txt');
  const lines=await Promise.all(files.map(async file=>await digest(file)+'  '+basename(file)));
  await writeFile(checksums,lines.join('\n')+'\n');
  files.push(checksums);
  const tag = 'morse-v' + version;
  const tagRef = spawnSync('gh',['api',api + '/git/ref/tags/' + tag,'--jq','.object.sha'],{encoding:'utf8'});
  if (!tagRef.status) assert.equal(tagRef.stdout.trim(),sha,'Existing Dev tag points to another commit');
  else if (!tagRef.stderr?.includes('404')) throw Error(tagRef.stderr || 'Could not verify Dev tag');
  const fields = 'databaseId,isDraft,isPrerelease,targetCommitish';
  const view = ['release','view',tag,'--repo',repo,'--json',fields];
  const existing = spawnSync('gh',view,{encoding:'utf8'});
  if (existing.status) {
    if (!/release not found|HTTP 404/i.test(existing.stderr)) throw Error(existing.stderr || 'Could not inspect Dev release');
    const notes = JSON.parse(await readFile(join(root,'assets/release-notes.json'),'utf8'));
    const highlights = notes[version] || notes[version.replace(/-dev\.\d+$/, '-dev')] || '';
    gh('release','create',tag,'--repo',repo,'--draft','--prerelease','--latest=false','--target',sha,'--title','Morse ' + version,
      '--notes',(highlights ? highlights+'\n\n' : '')+(crossPlatform ? 'Install the Debian amd64 .deb or extract the Windows x64 ZIP into its own folder and run Morse Dev.exe. Windows may warn about the unsigned executable. For builds with Settings → Updates, turn on automatic updates there. Debian asks for administrator approval.\n\n' : '')+'Install Morse Dev.app alongside Morse.app. If your previous Dev build was named Morse.app, download the ZIP once to keep using your Dev profile.\n\nDev build from ' + sha + '. Built and tested on Apple Silicon and Intel. https://github.com/' + repo + '/actions/runs/' + runId);
  }
  const release = JSON.parse(gh(...view));
  assert.ok(release.isPrerelease && release.targetCommitish === sha, 'Release must be a Dev prerelease for this commit');
  const assets = () => JSON.parse(gh('api',api + '/releases/' + release.databaseId + '/assets?per_page=100'));
  const before = assets(), hashes = new Map();
  for (const file of files) {
    const name = basename(file), hash = 'sha256:' + await digest(file);
    hashes.set(name,hash);
    const match = before.find(asset => asset.name === name);
    if (match) assert.equal(match.digest,hash,'Existing asset differs: ' + name);
    else {
      assert.ok(release.isDraft, 'A published build cannot be amended');
      gh('release','upload',tag,file,'--repo',repo);
    }
  }
  const uploaded = assets();
  for (const [name,hash] of hashes) assert.equal(uploaded.find(asset => asset.name === name)?.digest,hash,name);
  if (release.isDraft) gh('release','edit',tag,'--repo',repo,'--draft=false','--prerelease','--latest=false');
  const result = JSON.parse(gh(...view));
  assert.ok(!result.isDraft && result.isPrerelease);
  console.log('https://github.com/' + repo + '/releases/tag/' + tag);
} finally {
  await rm(work, {recursive:true, force:true});
}
