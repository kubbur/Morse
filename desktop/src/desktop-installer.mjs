import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { desktopFilename, updateStatement } from './updates.mjs';

const hosts = new Set(['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com']);
async function* download(url, size, fetcher, signal) {
  for (let i=0; i<4; i++) {
    const target = new URL(url);
    if (target.protocol !== 'https:' || target.port || target.username || target.password || !hosts.has(target.hostname))
      throw Error('Untrusted download host');
    const response = await fetcher(target.href, {redirect:'manual', credentials:'omit', signal});
    if ([301,302,303,307,308].includes(response.status) && response.headers.has('location')) {
      await response.body?.cancel();
      url = new URL(response.headers.get('location'), target).href;
      continue;
    }
    if (response.status !== 200 || !response.body ||
        (response.headers.has('content-length') && Number(response.headers.get('content-length')) !== size)) {
      await response.body?.cancel();
      throw Error('Invalid download');
    }
    let remaining = size;
    for await (const chunk of response.body) {
      remaining -= chunk.length;
      if (remaining < 0) throw Error('Oversized download');
      yield chunk;
    }
    if (remaining) throw Error('Truncated download');
    return;
  }
  throw Error('Too many redirects');
}

export async function stageUpdate({platform, directory, publicKey, fetcher=fetch}, release, cancel) {
  const {url, size, digest} = release.archive;
  const name = desktopFilename(release.version, platform);
  if (release.manualSwitch || url !== 'https://github.com/kubbur/Morse/releases/download/morse-v'+release.version+'/'+name ||
      !Number.isSafeInteger(size) || size < 1 || size > 512 * 1024 ** 2 || !/^[a-f0-9]{64}$/.test(digest))
    throw Error('Invalid release');
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(15 * 60 * 1000)]);
  const pieces = [];
  for await (const chunk of download(url+'.sig', 64, fetcher, signal)) pieces.push(chunk);
  const signature = Buffer.concat(pieces);
  if (!verify(null, updateStatement(name, size, digest), publicKey, signature))
    throw Error('Invalid update signature');

  await mkdir(directory, {recursive:true, mode:0o700});
  const file = join(directory, platform === 'linux' ? 'pending.deb' : 'pending.zip');
  const partial = join(directory, randomUUID()+'.partial');
  const hash = createHash('sha256');
  try {
    async function* checked() {
      for await (const chunk of download(url, size, fetcher, signal)) {
        hash.update(chunk);
        yield chunk;
      }
    }
    // Await opening and closing the file even if the first chunk fails.
    // Otherwise cleanup can race a pending stream open on abort.
    await writeFile(partial, checked(), {flag:'wx',mode:0o600,signal});
    if (hash.digest('hex') !== digest) throw Error('Corrupt download');
    signal.throwIfAborted();
    await rename(partial, file);
    return {file, digest, version:release.version, signature:signature.toString('base64')};
  } finally { await rm(partial, {force:true}); }
}

// The renderer never supplies an executable, URL, package path or command.
export async function desktopInstaller(profile, platform, channel, version) {
  const directory = join(profile, 'updates');
  const key = (await readFile(new URL('../assets/sparkle-public-key.txt', import.meta.url),'utf8')).trim();
  const publicKey = createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:Buffer.from(key,'base64').toString('base64url')}});
  const linux = platform === 'linux';
  const id = channel === 'dev' ? 'kubbur-morse-dev' : 'kubbur-morse';
  const helper = linux ? '/usr/lib/'+id+'/install-update' : join(process.resourcesPath, 'MorseUpdate.exe');
  if (linux) {
    if (process.execPath !== '/opt/'+id+'/'+id) return null;
    await access('/usr/bin/pkexec', constants.X_OK);
  }
  await access(helper, constants.X_OK);
  return {
    prepare: (release, signal) => stageUpdate({platform, directory, publicKey}, release, signal),
    async apply(pending, restart) {
      if (linux) {
        // Give the privileged verifier an already-open file, never a user-chosen path.
        const input = await open(pending.file, 'r');
        try {
          const child = spawn('/usr/bin/pkexec', ['--disable-internal-agent', helper, pending.version, pending.signature],
            {stdio:[input.fd,'ignore','ignore'], cwd:'/'});
          const [code] = await once(child,'exit');
          if (code !== 0) throw Error('Debian did not install the update');
        } finally { await input.close(); }
        await rm(pending.file,{force:true}).catch(()=>{});
      } else {
        // The updater must run outside the portable directory to release all file locks.
        const copy = join(directory, 'MorseUpdate.exe');
        await copyFile(helper, copy);
        const child = spawn(copy, [String(process.pid), process.execPath, pending.digest, restart ? 'restart' : 'exit', version, pending.version],
          {cwd:directory, detached:true, stdio:'ignore', windowsHide:true});
        await once(child,'spawn');
        child.unref();
      }
    },
  };
}
