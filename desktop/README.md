# Morse for Mac

Morse includes the listening and sending trainer and a native paddle engine. Download the Apple Silicon or Intel app for macOS 13 or later. [Downloads and setup](https://github.com/kubbur/Morse/releases/latest) · [Release notes](RELEASE.md) · [Browser trainer](https://morse.kubbur.digital/)

In **Settings → Input → Audio output**, choose Automatic, Mac speakers or a Bluetooth device for all Morse sound. With the paddle converter connected, Automatic follows the native sidetone and keeps practice audio off the 3.5 mm jack. A selected Bluetooth device can reconnect without changing your choice. Other apps keep using the macOS output.

## Run and build

Use Node.js 24. Run these commands from `desktop/` in the repository or `Morse/` in the source ZIP. Mac builds require the Xcode command-line tools.

```sh
npm ci
npm start
```

`npm start` and installed Dev builds use `https://morse-dev.kubbur.digital`. Installed Stable builds use `https://morse.kubbur.digital`. The installed build determines the host for rankings, private sync, pairing links and live CW. The update channel in Settings selects the next build from GitHub. For loopback testing, run `npm run staging` and `npm start -- --staging` in separate terminals. Development launches disable physical hardware. Packaged practice stays available offline.

The web server takes its proxy and edge addresses from `MORSE_TRUSTED_PROXY_IP` and `MORSE_EDGE_IP`. Configure a previous HTTPS origin through `MORSE_LEGACY_ORIGINS` when moving browser saves. If multiple origins are listed, select the source with `MORSE_MOVE_FROM_ORIGIN`.

Each combined Mac build also produces a `Morse-web` Actions artifact. Hand the inner `Morse-<version>-web.zip` to the website operator. It includes the complete website, Dockerfile, preview Compose file and deployment instructions. The adjacent `.sha256` verifies the download. To reproduce it from a clean checkout, run `python3 scripts/website-package.py --version VERSION` using the matching Mac version. The Dev image defaults to `https://morse-dev.kubbur.digital`. A private preview supplies its own exact HTTPS origin and isolated SQLite volume. See [the deployment handoff](website/DEPLOY.md).

The first Mac Dev build using this hostname starts with a fresh local profile in `Morse Development/morse-dev.kubbur.digital`. Earlier Dev builds keep their saves in the parent directory. To restore existing Dev progress, use a pairing link or recovery code from the Dev service.

With account sign-in enabled, verified devices follow the account’s leaderboard preference. Stable and Dev use separate data and OAuth clients. [Account setup](website/ACCOUNTS.md)

```sh
npm ci --prefix website --omit=dev
npm test
npm run test:native
npm run package:mac
npm run test:smoke
npm run source
npm run verify:release
```

Mac packaging builds both architectures under `dist/`. The smoke test launches the packaged app with a disposable profile, completes a lesson, checks that file transfer controls are absent and reopens the same saved learner. The native suite exercises the keyer and simulated adapter and audio input. Physical paddle response, Bluetooth latency and permission prompts require testing on a Mac with the relevant devices.

The app keeps its packaged trainer at the existing local origin, `http://127.0.0.1:37473`, in the `persist:morse` partition. Electron serves the bundled files directly. The native helper talks to the app over private pipes. The release uses the existing Morse application data directory. Development builds use a separate Morse Development profile. Automatic updates are an opt-in preference on each Mac.

The combined repository uses `.github/workflows/build-mac.yml` at its root. The standalone source ZIP includes its own build workflow. To refresh the bundled trainer, use `node scripts/snapshot.mjs /path/to/morse-website` and review the result.

## Signing

The default macOS build signs ad hoc. For a Developer ID build, configure a Developer ID Application identity and a notarization keychain profile on the build Mac. Set `MORSE_SIGN_IDENTITY` to the identity and `MORSE_NOTARY_PROFILE` to the keychain profile, then run `npm run package:mac`. The build reports the signing result in `dist/darwin-build.json`.

## Data and updates

Practice assets and course data are bundled. The renderer uses a sandbox and context isolation. Local progress and pending requests share a SQLite transaction. Mac account sign-in opens the canonical website in the system browser. The encrypted device login stays in the same channel-specific database across updates. Paddle settings and calibration stay on the Mac.

Morse checks GitHub for the matching product and architecture. The first build that uses Sparkle must be installed manually over 1.1.0. For subsequent updates, Sparkle checks the archive’s Ed25519 signature against the public key embedded in the installed app. An unconfigured development build offers **Download update**. Closing the last window leaves Morse running.

Choose **Settings → Updates → Channel** beside the installed version. **Morse.app** follows Stable releases from `main`. **Morse Dev.app** follows signed prereleases from `dev`. Selecting the other channel offers its ZIP for your Mac. Both apps can run together and each updates its own installation. To move from an older Dev build named Morse.app, install Morse Dev.app from the ZIP once. It opens the existing Dev practice profile.

Every build on `dev` uses the same numbered `-dev.N` version for Mac, Debian, Windows and web. Once the run passes, run `node scripts/publish-dev.mjs RUN_ID` from `desktop/` on the publishing Mac. It downloads the tested packages from that run, verifies their checksums and versions, signs both Mac appcasts and the Windows and Debian update statements with the existing Keychain key, and publishes the GitHub prerelease at the tested commit. The Dev updater discovers published, signed builds. Operators can download the web ZIP from Actions as soon as the website job passes.

Stable builds embed the release public key in `assets/sparkle-public-key.txt`. The development and test builds can use `MORSE_UPDATE_PUBLIC_KEY_FILE` for a separate key. The optional `MORSE_SPARKLE_ARCHIVE` selects an offline copy of the pinned SDK.

The publisher’s Mac holds the private Ed25519 key in the login Keychain under the Sparkle service and account `digital.kubbur.morse`. Keep an encrypted recovery copy under the publisher’s control. After verifying the final arm64 and x64 ZIPs in `dist/`, run the following from `desktop/` on that Mac.

```sh
xcrun swiftc -O scripts/sparkle-key.swift -o build/MorseReleaseKey
node scripts/appcast.mjs --keychain
```

The helper returns the public key or a signature. The appcast tool verifies both Mac signatures and checks the public key, version, bundle identifier and feed URL inside each Mac ZIP. For a cross-platform Stable release, put the tested Windows ZIP and Debian package of that same version in `dist/` before signing. The tool also signs each desktop package’s filename, length and SHA-256 digest. Attach both XML feeds, the exact packages and their matching `.zip.sig` and `.deb.sig` files to the same Stable GitHub release. The integration test `node tests/sparkle-upgrade.mjs` installs a signed update and checks the restored progress in an isolated macOS fixture.

## Website cutover

The existing site can return rankings to this Mac build. Private linking and score uploads activate when the same origin serves `GET /api/v2/capabilities` with protocol 2. Once available, open **Saved progress → Enable private sync → Pair another device** in the browser that has the desired progress. Paste the link in **Saved progress** on the Mac, join, compare the codes and approve in the browser. The browser can then generate a recovery code. Work lost before the server receives it cannot be recovered from the server.

Before switching the running site:

1. Build a separately tagged container with the existing deployment Dockerfile, replacing `server.mjs`, `lib/` and `public/` with this candidate. Keep the existing reverse proxy, hostname and original container image. The current deployment mounts its database at `/data/sync.sqlite`.
2. Identify the live database and its backup destination. Pause writes for the final copy. With Node 24, run `node scripts/backup.mjs snapshot DATABASE BACKUP_PARENT` and `node scripts/backup.mjs restore SNAPSHOT_DIRECTORY NEW_DIRECTORY`. Both steps validate SQLite and the restore verifies its checksum. Retain the original volume. Give the candidate its own writable volume containing the restored `trainer.sqlite` and set its `MORSE_SYNC_PATH` accordingly.
3. Check the restored profile and leaderboard counts and historical XP locally. In an isolated copy, pair a browser and Mac, earn distinct results on both, retry one submission, and recover into an empty profile. Once approved, switch traffic and check public rankings and the capabilities response. Previously open browser tabs need to reload. They keep unsent progress locally.
4. For rollback, stop new writes and snapshot the candidate volume. Switch traffic back to the original image and original volume. Keep both snapshots. Work accepted only by the candidate needs reconciliation before resuming writes on the old service. Keep public rankings disabled during rollback until the serving version filters hidden callsigns and honours the latest visibility choices.

A live backup still needs a host-specific schedule, retention and a restore from an off-host copy. The included restore tests use disposable databases.

Electron and Chromium license notices are inside the app. The trainer’s notices are in `website/THIRD-PARTY-LICENSES.md`.


## Debian and Windows builds

The main workflow adds two x64 jobs on standard GitHub runners for public repositories. Both jobs skip private repositories. Download the tested packages and SHA-256 files from Actions within seven days. Dev and Stable have separate app names and save directories.

Install the first updater-enabled build manually. In **Settings → Updates**, enable updates on quit or choose **Install and restart** for an available version. Morse checks GitHub on startup and every six hours. With automatic updates enabled, it downloads and verifies the new package during practice and waits for a successful save on exit. Selecting the other channel offers a separate download. Isolated test and staging sessions never fetch updates.

- **Debian amd64** — Install the `.deb` using your package manager. The build checks the installed package on Debian 13 in an offline container with a virtual display. The container test alone uses Chromium’s `--no-sandbox` flag because Docker limits user namespaces. The installed desktop launcher uses Chromium’s normal sandbox. Use a desktop keyring for signed-in saves.
- **Windows x64** — Extract the entire portable ZIP into its own writable folder. Run `Morse Dev.exe` or `Morse.exe` from that folder. Windows may warn about the unsigned executable. The update helper checks the ZIP again after Morse exits and refuses to replace mixed or incomplete folders. If this happens, extract a fresh ZIP into a separate folder. The saved profile stays outside the app folder.
- **Debian updates** — Approve the system prompt when quitting. The installed helper verifies a private copy of the signed package, checks its identity and version and asks APT to upgrade it. Cancelling returns to Morse. Without a graphical authentication agent, use the GitHub download and your package manager.

Both use keyboard paddles by default. Straight key, on-screen paddles, VBand and MIDI are selectable. The wired audio converter, typing into other apps, background key capture and Sparkle updater require macOS.

For a local build, install dependencies with `npm ci` in `desktop/`, then run `npm run package:debian` on a Debian-based x64 system with `dpkg-deb` or `npm run package:windows` on Windows x64 with Python 3 and the .NET Framework 4.x compiler. Output goes to `dist/`. Use `npm run test:smoke` to exercise the packaged desktop application with an isolated profile.
