# Morse Dev website handoff

The ZIP contains the Morse trainer, its same-origin API, SQLite storage, Docker build, and an optional Compose definition for a private preview. Its version is in `package.json` and the running website reports it at `/healthz`. Shipping the ZIP does not register a route or change access on the VM.

## Identify the destination

From the Mac, use the existing `codex-dev` SSH profile. On the VM, work as `codex`. Start with the current platform records and read-only checks.

```sh
date -u
cat /home/codex/projects/AGENTS.md /home/codex/projects/codex-preview/README.txt /home/codex/projects/codex-preview/sharing-v1/OPERATIONS.txt
docker context show
docker compose version
docker compose ls
docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}'
ss -lnt
/home/codex/.local/bin/previewctl list
/home/codex/.local/bin/previewctl check
```

For an ordinary update to **the existing Morse Dev website**, identify its container by Compose labels and its configured public origin. Inspect its actual image, working directory, port binding and volume using `docker inspect` with selected fields. Preserve its established `morse-dev.kubbur.digital` origin, Compose configuration, database and route identity. Keep its host-specific settings outside the ZIP. Never point Dev at the Stable Morse database. If the request is for a private preview and the existing Dev site is public, use a separate private project.

For a **new private preview**, the proposed slug and Compose project are `morse-trainer-dev`, with service `app` and project directory `/home/codex/projects/morse-trainer-dev`. Its target URL is `https://morse-trainer-dev.preview.kubbur.digital`. Verify the slug, directory, Compose name and volume are available. Select a free port after checking both registered routes and listeners. An existing private Morse preview should retain its registered port. The port forwards only from `127.0.0.1` to container port `8000`.

## Upgrade old saves on the existing Dev site

On the canonical `https://morse-dev.kubbur.digital` origin, the server consolidates private saves that shared a callsign before **2026-12-03 03:44 UTC**. It uses dated server records and reads the latest progress from the live Dev database. It takes a checked SQLite rollback snapshot before changing a group. All groups in a pass commit together. The completion record survives container replacement.

If available, stage a verified historical **Dev** SQLite snapshot from before that time in the app volume before upgrading. The backup taken before the TF3KBR repair is a candidate. This identifies older saves whose surviving database rows only show a later update, and old listings held by a publisher alone. The snapshot supplies membership only. Keep the regular current backup as part of the upgrade.

From the existing Dev Compose project, use its verified `dc` command and set `old_snapshot` to the protected directory containing the historical `trainer.sqlite` and `sha256`. For an older raw SQLite backup, the packaged `scripts/backup.mjs snapshot` command can first make a verified snapshot from that historical database. Stage once on the existing Dev data volume. The command refuses to replace a previously staged directory.

```sh
tar -C "$old_snapshot" -cf - trainer.sqlite sha256 | dc exec -T app sh -ec 'umask 077; dst=/data/legacy-callsigns-v1; test ! -e "$dst"; tmp=$(mktemp -d /data/legacy-roster.XXXXXXXX); tar --no-same-owner --no-same-permissions -xf - -C "$tmp"; test -s "$tmp/trainer.sqlite"; test -s "$tmp/sha256"; mv -T "$tmp" "$dst"'
```

After updating only the Dev app, read the audit in its running container.

```sh
dc exec -T app node -e 'const db=new (require("node:sqlite").DatabaseSync)("/data/sync.sqlite",{readOnly:true});console.log(new Date().toISOString(),db.prepare("SELECT version,groups_merged,saves_absorbed,devices_preserved,rollback_dir FROM legacy_callsign_migration ORDER BY completed").all());db.close()'
```

Expect a `legacy-callsigns-v1` row. The counts give the number of duplicate callsigns merged, redundant save rows absorbed and all live registered devices retained. A `-dated` row or a startup log with `"state":"pending"` means dated matches have been processed and the historical snapshot is still needed to finish. Stage the snapshot and restart only the Dev app in that case. A subsequent start with a completed migration skips it. A fresh private preview on another hostname skips the migration entirely.

For a database rollback, use the **earliest** pre-merge `rollback_dir` shown above, or the normal pre-update backup. Restore beside the live database. For example, set `rollback_dir` to the exact container path from the audit, then run `dc exec -T app node /app/scripts/backup.mjs restore "$rollback_dir" /data/restore-before-legacy-merge`. It verifies the checksum and creates a new directory. Keep the live database and its WAL together while validating the restored copy and reconciling subsequent writes or erasures. To activate the rollback, stop only the Dev app and point its previous image at the restored copy using `MORSE_SYNC_PATH=/data/restore-before-legacy-merge/trainer.sqlite` in the service environment. Recheck Dev health, device access and the expected earlier group counts before allowing writes. Keep staged and rollback copies under the site's normal protected backup retention.

## Install or update the private Compose project

Verify the downloaded ZIP using `sha256sum --check Morse-<version>-web.zip.sha256` from the download directory with the actual filename. Extract into a new version directory. Keep the previous extracted version, deployment configuration and image tag for rollback. For a new preview, the layout is `/home/codex/projects/morse-trainer-dev/releases/<version>/Morse-web/` and a private project-level `.env` with mode 600.

For the first install, use the archive’s `.env.example` as a template. Set the chosen `MORSE_HOST_PORT`, the exact preview HTTPS `MORSE_PUBLIC_ORIGIN`, and the version from `package.json`. Default accounts are off. Optional accounts require the host-specific settings in `ACCOUNTS.md`. The app authenticates private sync with device credentials and keeps the leaderboard opt-in.

With the shell in the extracted `Morse-web` directory, these commands select only this preview. Substitute the verified project name throughout if the proposed one is occupied.

```sh
slug=morse-trainer-dev
project="/home/codex/projects/$slug"
export MORSE_ENV_FILE="$project/.env"
export MORSE_IMAGE_TAG="$(python3 -c 'import json; print(json.load(open("package.json"))["version"])')"
dc() { docker compose -p "$slug" --env-file "$MORSE_ENV_FILE" -f "$PWD/compose.preview.yaml" "$@"; }
dc config --quiet
dc build app
dc up -d --no-deps --no-build --wait app
date -u
dc port app 8000
dc exec -T app node -e "fetch('http://127.0.0.1:8000/healthz').then(r=>r.json()).then(console.log)"
```

Expect the selected loopback binding and the archive version. The project’s `sync-data` volume is mounted at `/data` and the application opens `/data/sync.sqlite`. For the proposed project the Docker volume name is `morse-trainer-dev_sync-data`. Verify the actual mount with `docker inspect --format '{{range .Mounts}}{{.Name}} {{.Destination}}{{println}}{{end}}' "$(dc ps -q app)"`. Before updating an existing instance, take its normal SQLite backup and record its current image and version. The packaged image includes `/app/scripts/backup.mjs` for SQLite snapshots. Keep backups outside the app volume using your established backup procedure.

For an existing private route, use its verified exact proxy addresses. On a new route, empty proxy settings deny application traffic while allowing the internal health check. After verifying container health and the binding, derive the candidate port from Compose and register the new route once.

```sh
binding=$(dc port app 8000)
case "$binding" in 127.0.0.1:*) host_port=${binding##*:} ;; *) echo 'Unexpected interface'; exit 1 ;; esac
/home/codex/.local/bin/previewctl publish "$slug" "$host_port"
```

Make a request through the real gateway with an authorized client certificate. The server logs the rejected TCP peer once when its proxy setting is empty. Use `dc logs --since 5m app` to measure it. Confirm the actual HTTPS edge address from the installed gateway records. Set `MORSE_TRUSTED_PROXY_IP` and `MORSE_EDGE_IP` to those two exact addresses, then apply the new environment with `dc up -d --no-deps --no-build --wait app`. The gateway must overwrite forwarding headers with the canonical host, HTTPS, 443 and the measured edge IP. Registering at a different port changes project identity. Ordinary updates retain the existing route.

## Accept the deployment

- Use a browser with an existing authorized client certificate. Open the exact HTTPS URL, check RX, TX and The Shack, and compare `/healthz` with the ZIP version. In a clean learner profile, enable private sync, make one change, verify it is read back after reopening, then erase only that disposable online save and verify it has gone.
- In that authorized browser, use a same-origin read of `/api/v2/capabilities` and confirm protocol 2. Check that an unsafe POST to `/api/v2/private/status` with missing or incorrect Origin is rejected (403). Use the existing certificate-capable test client for those header checks. Compare with a valid same-origin POST. Confirm supplied forwarding headers are overwritten or rejected at ingress. Requests to the loopback upstream from an untrusted peer must be rejected even with plausible forwarding headers.
- From a client without a certificate, request the site and `https://preview-admin.kubbur.digital`; expect 403 for both. With the authorized certificate, check the panel lists the new route as private. Never enable public sharing to run acceptance.
- From a separate host on the network, confirm the Dev VM’s application port is unreachable directly. Compare the other project routes and container health with the initial inventory.
- The Shack uses a streaming NDJSON POST at `/api/v2/shack/feed`. With two disposable authorized sessions, tune to the same channel, key a short exchange and check delivery and reconnect. Record the behavior of an established stream and a new connection during any **separately authorized** access-expiry or revocation exercise. An access check on a new request cannot withdraw cached practice content or already received audio. Leave sharing private.

## Roll back or stop

For an update of this Compose project, recover the exact previous release directory and image tag recorded before the change. From the prior extracted `Morse-web` directory, set `MORSE_IMAGE_TAG` from its `package.json` using the command above. Check that image is still present with `docker image inspect "morse-web:$MORSE_IMAGE_TAG" --format '{{.Id}}'`. Run `dc up -d --no-deps --no-build --wait app` and confirm the earlier version at `/healthz` and a disposable save readback. If a data migration requires restoration, preserve the current database and validate the pre-update snapshot in separate storage before switching.

To stop only this service, run `dc stop app`. To withdraw this preview, run `/home/codex/.local/bin/previewctl remove "$slug"` after confirming the route identity. Withdrawal invalidates its sharing approval. Both operations retain the named volume. Record the final URL, actual loopback port, project and volume, version, image ID, sharing state and all executed or pending HTTPS tests.
