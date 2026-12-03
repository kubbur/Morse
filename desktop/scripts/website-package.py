"""Build the standalone Morse website and its deployment handoff from this checkout."""
import argparse
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
import hashlib
import json
import re

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("deployed", nargs="?", type=Path, help="optional legacy directory with a deployment Dockerfile")
parser.add_argument("--dev", action="store_true", help="package the standalone morse-dev.kubbur.digital website")
parser.add_argument("--version", help="version of the matching Mac build, for example 1.1.6-dev.41")
args = parser.parse_args()
if args.version and not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-dev\.[1-9][0-9]*)?", args.version):
    parser.error("invalid Mac build version")
if args.dev and args.version and "-dev." not in args.version:
    parser.error("--dev requires a Dev version when --version is supplied")
root = Path(__file__).resolve().parents[1]
version = args.version or json.loads((root / "package.json").read_text())["version"]
dev = args.dev or "-dev." in version
variant = "dev-web" if args.dev and not args.version and "-dev." not in version else "web"
output = root / "dist" / f"Morse-{version}-{variant}.zip"
files = {"Dockerfile": (args.deployed or root / "website") / "Dockerfile"}
for name in ("package.json", "package-lock.json", ".env.example", ".dockerignore", "compose.preview.yaml", "DEPLOY.md"):
    files[name] = root / "website" / name
files["docs/THIRD-PARTY-LICENSES.md"] = root / "website/THIRD-PARTY-LICENSES.md"
files["server.mjs"] = root / "website/server.mjs"
files["scripts/backup.mjs"] = root / "scripts/backup.mjs"
manifest = json.loads((root / "website-manifest.json").read_text())
for name, expected in manifest.items():
    path = root / "website" / name
    if path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
        raise ValueError(f"Website source differs from the reviewed manifest: {name}")
    if name.startswith(("public/", "lib/")):
        files[name] = path
for path in files.values():
    if not path.is_file():
        raise ValueError(f"Missing build input: {path}")
output.parent.mkdir(exist_ok=True)
with ZipFile(output.with_suffix(".partial"), "w") as bundle:
    for name, path in sorted(files.items()):
        content = path.read_bytes()
        if name == "Dockerfile":
            docker = content.decode()
            if args.deployed:
                docker = docker.replace("COPY --chown=root:root package.json server.mjs ./",
                    "COPY --chown=root:root package.json package-lock.json server.mjs ./\nRUN npm ci --omit=dev --ignore-scripts")
            if "npm ci --omit=dev" not in docker:
                raise ValueError("Missing web dependency installation in Dockerfile")
            if dev:
                docker += "\nENV MORSE_PUBLIC_ORIGIN=https://morse-dev.kubbur.digital\n"
            content = docker.encode()
        elif name in {"package.json", "package-lock.json"}:
            data = json.loads(content)
            data["version"] = version
            if name == "package-lock.json":
                data["packages"][""]["version"] = version
            content = (json.dumps(data, indent=2) + "\n").encode()
        elif name == ".env.example":
            content = content.replace(b"MORSE_IMAGE_TAG=\n", f"MORSE_IMAGE_TAG={version}\n".encode())
            if dev:
                content = content.replace(b"MORSE_PUBLIC_ORIGIN=https://morse.kubbur.digital\n",
                                          b"MORSE_PUBLIC_ORIGIN=https://morse-dev.kubbur.digital\n")
        entry = ZipInfo("Morse-web/" + name)  # Fixed date, order and modes across build hosts.
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        bundle.writestr(entry, content, compress_type=ZIP_DEFLATED)
output.with_suffix(".partial").replace(output)
checksum = hashlib.sha256(output.read_bytes()).hexdigest()
output.with_suffix(".zip.sha256").write_text(f"{checksum}  {output.name}\n")
print(output.name)
