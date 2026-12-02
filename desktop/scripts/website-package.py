"""Build a reviewable website update from trainer source and the deployed Docker build files."""
import argparse
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
import hashlib
import json
import re

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("deployed", type=Path, help="directory containing the deployed Docker build files")
parser.add_argument("--dev", action="store_true", help="package the standalone morse-dev.kubbur.digital website")
parser.add_argument("--version", help="published Dev version of the matching Mac workflow")
args = parser.parse_args()
if args.version and (not args.dev or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+-dev\.[1-9][0-9]*", args.version)):
    parser.error("--version requires --dev and a version such as 1.1.6-dev.36")
root = Path(__file__).resolve().parents[1]
deployed = args.deployed
version = json.loads((root / "package.json").read_text())["version"]
variant = "dev-web" if args.dev else "web"
if args.version:
    version, variant = args.version, "web"
output = root / "dist" / f"Morse-{version}-{variant}.zip"
files = {"Dockerfile": deployed / "Dockerfile"}
for name in ("package.json", "package-lock.json", ".env.example", "ACCOUNTS.md"):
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
with ZipFile(output.with_suffix(".partial"), "w", compression=ZIP_DEFLATED) as bundle:
    for name, path in sorted(files.items()):
        if name == "Dockerfile":
            docker = path.read_text().replace("COPY --chown=root:root package.json server.mjs ./",
                "COPY --chown=root:root package.json package-lock.json server.mjs ./\nRUN npm ci --omit=dev --ignore-scripts")
            if "npm ci --omit=dev" not in docker:
                raise ValueError("Missing web dependency installation in Dockerfile")
            if args.dev:
                docker += "\nENV MORSE_PUBLIC_ORIGIN=https://morse-dev.kubbur.digital\n"
            bundle.writestr("Morse-web/Dockerfile", docker)
        elif args.version and name in {"package.json", "package-lock.json"}:
            data = json.loads(path.read_text())
            data["version"] = version
            if name == "package-lock.json":
                data["packages"][""]["version"] = version
            bundle.writestr("Morse-web/" + name, json.dumps(data, indent=2) + "\n")
        else:
            bundle.write(path, "Morse-web/" + name)
output.with_suffix(".partial").replace(output)
print(output.name)
