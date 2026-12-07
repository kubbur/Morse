import { buildNative } from './native.mjs';
import { addSparkle, bundleVersion } from './sparkle.mjs';
import { packager } from '@electron/packager';
import { flipFuses, FuseVersion, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import { sign } from '@electron/osx-sign';
import { notarize } from '@electron/notarize';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { root, stageApp } from './stage.mjs';
import { makeDesktopArchive, targetFor, windowsIcon } from './desktop-packages.mjs';
import { macIdentity } from '../src/updates.mjs';

const platform = process.argv[2] || 'darwin';
const architectures = (process.argv[3] || 'arm64,x64').split(',');
if (platform === 'darwin' ? architectures.some(arch => !['arm64', 'x64'].includes(arch)) :
    !['linux','win32'].includes(platform) || architectures.length !== 1 || architectures[0] !== 'x64') throw new Error('Unsupported build target.');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const identity = macIdentity(pkg.version);
const target = platform === 'darwin' ? null : targetFor(pkg.version,platform);
const out = join(root, 'build/packages');
const dist = join(root, 'dist'); await mkdir(dist, { recursive: true });
const input = await stageApp(join(root, `build/app-${platform}`)), results = [];
const icon = join(root,'assets/icon.icns');
const winIcon = join(root,'build/icon.ico');
if (platform === 'win32') await writeFile(winIcon,windowsIcon(await readFile(icon)));
for (const arch of architectures) {
  const [directory] = await packager({
    dir: input, out, platform, arch, name: identity.name, executableName: platform==='linux' ? target.executable : identity.name,
    ...(platform === 'win32' ? {win32metadata: {CompanyName: 'kubbur.digital'}} : {}),
    appBundleId: identity.id, appCategoryType: 'public.app-category.education',
    appVersion: pkg.version, buildVersion: target?.buildVersion ?? bundleVersion(pkg.version), electronVersion: pkg.devDependencies.electron,
    overwrite: true, prune: false, asar: true, icon: platform==='win32' ? winIcon : platform==='darwin' ? icon : undefined,
    extendInfo: { LSSupportsGameMode: true, NSMicrophoneUsageDescription: 'Read the two paddle contacts through the wired headset adapter.' },
    download: { cacheRoot: process.env.ELECTRON_CACHE || join(root, 'build/downloads') },
  });
  const bundle = platform === 'darwin' ? join(directory, identity.name + '.app') : join(directory, target.executable);
  if (platform === 'darwin') {
    buildNative(join(bundle,'Contents/Helpers/MorseKeyer'),[arch==='x64'?'x86_64':'arm64']);
    // Keep the download to the app and install note. Required runtime notices
    // travel inside the app, including when it is moved to Applications.
    await rename(join(directory, 'LICENSE'), join(bundle, 'Contents/Resources/LICENSE.electron.txt'));
    await rename(join(directory, 'LICENSES.chromium.html'), join(bundle, 'Contents/Resources/LICENSES.chromium.html'));
    await rm(join(directory, 'version'));
  }
  await flipFuses(bundle, {
    version: FuseVersion.V1, resetAdHocDarwinSignature: false,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: platform !== 'linux',
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  });
  let signing = 'not-applicable';
  if (platform === 'darwin') {
    if (process.platform === 'darwin') {
      await addSparkle(bundle,arch);
      const identity = process.env.MORSE_SIGN_IDENTITY || '-';
      await sign({ app: bundle, identity, platform: 'darwin', type: 'distribution',
        identityValidation: identity !== '-', gatekeeperAssess: false,
        optionsForFile: () => ({ entitlements: join(root, 'assets/entitlements.plist'), hardenedRuntime: identity !== '-' }),
      });
      signing = identity === '-' ? 'ad-hoc' : 'developer-id';
      if (process.env.MORSE_NOTARY_PROFILE) {
        if (identity === '-') throw new Error('Notarization requires a Developer ID identity.');
        await notarize({ appPath: bundle, keychainProfile: process.env.MORSE_NOTARY_PROFILE });
        signing = 'developer-id-notarized';
      }
    } else if (process.env.MORSE_RCODESIGN) {
      const entitlements = join(root, 'assets/entitlements.plist');
      const helpers = ['', ' (Renderer)', ' (GPU)', ' (Plugin)'].map(suffix => identity.name + ' Helper' + suffix);
      const scopes = helpers.flatMap(helper => ['--entitlements-xml-file', `Contents/Frameworks/${helper}.app:${entitlements}`]);
      execFileSync(process.env.MORSE_RCODESIGN, ['sign', '--timestamp-url', 'none', '--entitlements-xml-file', entitlements, ...scopes, bundle], { stdio: 'inherit' });
      signing = 'ad-hoc';
    } else throw new Error('Mac bundles need signing. Build on macOS or supply MORSE_RCODESIGN for an ad-hoc test build.');
    const name = `Morse-${pkg.version}-mac-${arch}.zip`, path = join(dist, name);
    execFileSync('python3', [join(root, 'scripts/archive.py'), directory, path, join(root, 'INSTALL.txt')], { stdio: 'inherit' });
    results.push({ architecture: arch, file: name, sha256: createHash('sha256').update(await readFile(path)).digest('hex'), signing, fuses: await getCurrentFuseWire(bundle) });
  } else {
    const path=join(dist,target.file);
    await makeDesktopArchive(directory,target,platform,path);
    const sha256=createHash('sha256').update(await readFile(path)).digest('hex');
    await writeFile(path+'.sha256',sha256+'  '+target.file+'\n');
    results.push({architecture:arch,file:target.file,sha256,signing:platform==='win32'?'unsigned':signing,fuses:await getCurrentFuseWire(bundle)});
  }
}
const report = { name: identity.name, version: pkg.version, electron: pkg.devDependencies.electron, platform, createdAt: new Date().toISOString(), builds: results };
if (process.env.GITHUB_ACTIONS==='true') {
  report.workflowRun=process.env.GITHUB_RUN_ID;
  report.commit=process.env.GITHUB_SHA;
}
await writeFile(join(dist, `${platform}-build.json`), JSON.stringify(report, null, 2) + '\n');
if (platform === 'darwin') await writeFile(join(dist, 'SHA256SUMS.txt'), results.map(r => `${r.sha256}  ${r.file}`).join('\n') + '\n');
console.log(JSON.stringify(report, null, 2));
