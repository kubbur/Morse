#!/usr/bin/python3 -I
"""Root-owned Debian update helper. Never open a caller-supplied pathname."""
import base64
import hashlib
from pathlib import Path
import re
import subprocess
import sys
import tempfile

PACKAGE = '@PACKAGE@'
PUBLIC_KEY = '@PUBLIC_KEY@'
LIMIT = 512 * 1024 * 1024


def run(*args):
    return subprocess.check_output(args, cwd='/', env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LC_ALL': 'C'},
                                   stdin=subprocess.DEVNULL).decode().strip()


def install(version, signature, stream, directory):
    if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+(?:-dev\.[1-9][0-9]*)?', version) or \
            ('-dev.' in version) != PACKAGE.endswith('-dev') or len(signature) != 64:
        raise ValueError('Invalid update request')
    archive = directory / 'update.deb'
    sha = hashlib.sha256()
    with archive.open('xb') as output:
        while chunk := stream.read(1024 * 1024):
            if output.tell() + len(chunk) > LIMIT:
                raise ValueError('Update is too large')
            sha.update(chunk)
            output.write(chunk)
        size = output.tell()
    # Authenticate the private copy before even parsing its package metadata.
    name = f'Morse-{version}-debian-amd64.deb'
    statement = directory / 'statement'
    statement.write_bytes(f'Morse desktop update v1\n{name}\n{size}\n{sha.hexdigest()}\n'.encode())
    key = directory / 'public.der'
    key.write_bytes(bytes.fromhex('302a300506032b6570032100') + base64.b64decode(PUBLIC_KEY, validate=True))
    sig = directory / 'signature'
    sig.write_bytes(signature)
    run('/usr/bin/openssl', 'pkeyutl', '-verify', '-pubin', '-inkey', key, '-keyform', 'DER',
        '-rawin', '-in', statement, '-sigfile', sig)
    target = version.replace('-dev.', '~dev.')
    for field, expected in [('Package', PACKAGE), ('Version', target), ('Architecture', 'amd64')]:
        if run('/usr/bin/dpkg-deb', '--field', archive, field) != expected:
            raise ValueError('Wrong package')
    installed = run('/usr/bin/dpkg-query', '-W', '-f=${Version}', PACKAGE)
    run('/usr/bin/dpkg', '--compare-versions', target, 'gt', installed)
    # APT acquires even a local .deb through its download phase. Disable
    # repository sources instead so it can resolve only this verified file
    # and already installed dependencies.
    sources = directory / 'empty.list'
    sources.touch(exist_ok=False)
    run('/usr/bin/apt-get', '-o', f'Dir::Etc::sourcelist={sources}', '-o', 'Dir::Etc::sourceparts=-',
        '--no-remove', '--no-install-recommends', '--only-upgrade', '-y', 'install', archive)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(1)
    with tempfile.TemporaryDirectory(prefix='morse-update-', dir='/var/tmp') as work:
        install(sys.argv[1], base64.b64decode(sys.argv[2], validate=True), sys.stdin.buffer, Path(work))
