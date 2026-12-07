import { execFileSync } from 'node:child_process';
import { chmod, copyFile, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { root } from './stage.mjs';

export function targetFor(version, platform) {
  if (!/^\d+\.\d+\.\d+(?:-dev\.[1-9]\d*)?$/.test(version)) throw Error('Invalid desktop version');
  const dev = version.includes('-dev.');
  const name = dev ? 'Morse Dev' : 'Morse';
  const id = dev ? 'kubbur-morse-dev' : 'kubbur-morse';
  const debVersion = version.replace('-dev.', '~dev.');
  if (platform === 'linux') return {
    name, id, debVersion, executable:id, file:`Morse-${version}-debian-amd64.deb`,
  };
  if (platform === 'win32') return {
    name, executable:name+'.exe', file:`Morse-${version}-windows-x64.zip`,
    buildVersion:dev ? version.replace('-dev.', '.') : version+'.0',
  };
  throw Error('Unsupported desktop platform');
}

// Reuse the original PNGs embedded in the Mac icon without a conversion tool.
export function windowsIcon(icns) {
  const pictures = [];
  if (icns.toString('ascii',0,4)!=='icns' || icns.readUInt32BE(4)!==icns.length) throw Error('Invalid ICNS file');
  for (let pos=8; pos<icns.length;) {
    const size=icns.readUInt32BE(pos+4);
    if (size<8 || pos+size>icns.length) throw Error('Invalid ICNS entry');
    const data=icns.subarray(pos+8,pos+size);
    if (data.length>=24 && data.readUInt32BE(0)===0x89504e47) {
      const width=data.readUInt32BE(16);
      if (width<=256 && width===data.readUInt32BE(20)) pictures.push({width,data});
    }
    pos+=size;
  }
  if (!pictures.some(p=>p.width===256)) throw Error('Missing 256px app icon');
  const header=Buffer.alloc(6+16*pictures.length);
  header.writeUInt16LE(1,2);
  header.writeUInt16LE(pictures.length,4);
  let offset=header.length;
  for (const [i,{width,data}] of pictures.entries()) {
    const p=6+16*i;
    header[p]=header[p+1]=width%256;
    header.writeUInt16LE(1,p+4);
    header.writeUInt16LE(32,p+6);
    header.writeUInt32LE(data.length,p+8);
    header.writeUInt32LE(offset,p+12);
    offset+=data.length;
  }
  return Buffer.concat([header,...pictures.map(p=>p.data)]);
}

export async function debianLayout(base, directory, target) {
  const { id, name, executable, debVersion }=target;
  const share=join(base,'usr/share');
  const icons=join(share,'icons/hicolor/1024x1024/apps');
  const apps=join(share,'applications');
  for (const dir of [join(base,'DEBIAN'),icons,apps]) await mkdir(dir,{recursive:true});
  await cp(directory,join(base,'opt',id),{recursive:true});
  await chmod(join(base,'opt',id,executable),0o755);
  await copyFile(join(root,'assets/icon.png'),join(icons,id+'.png'));
  await writeFile(join(apps,id+'.desktop'),`[Desktop Entry]
Type=Application
Name=${name}
Comment=Practice sending and receiving Morse code
Exec=/opt/${id}/${executable}
Icon=${id}
Terminal=false
Categories=Education;HamRadio;
StartupWMClass=${name}
`);
  await writeFile(join(base,'DEBIAN/control'),`Package: ${id}
Version: ${debVersion}
Architecture: amd64
Maintainer: kubbur <816497+kubbur@users.noreply.github.com>
Section: hamradio
Priority: optional
Depends: libc6 (>= 2.36), libgtk-3-0 | libgtk-3-0t64, libnotify4, libnss3, libxss1, libxtst6, libasound2 | libasound2t64, libatk-bridge2.0-0 | libatk-bridge2.0-0t64, libgbm1, libxkbcommon0, libx11-xcb1, libdrm2, libxdamage1, libxrandr2, libsecret-1-0, libcurl4 | libcurl4t64
Recommends: gnome-keyring | kwalletmanager
Homepage: https://github.com/kubbur/Morse
Description: ${name} desktop trainer
 Practice receiving and sending Morse code with local progress.
`);
}

export async function makeDesktopArchive(directory, target, platform, destination) {
  if (platform==='win32') {
    execFileSync('python',[join(root,'scripts/archive.py'),directory,destination],{stdio:'inherit'});
    return;
  }
  const base=await mkdtemp(join(root,'build/deb-'));
  try {
    await debianLayout(base,directory,target);
    execFileSync('dpkg-deb',['--root-owner-group','-Zxz','-z4','--build',base,destination],{stdio:'inherit'});
  } finally { await rm(base,{recursive:true,force:true}); }
}
