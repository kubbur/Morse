# Morse Stable website and leaderboard recovery

This ZIP is the website build for the Mac release with the same version. The production origin is `https://morse.kubbur.digital`. Dev has its own credentials and database at `https://morse-dev.kubbur.digital`.

## Check every existing entry before deploying

Run the standalone audit from this ZIP or checkout against the current Stable container. It works before installing the update. Set `MORSE_STABLE_CONTAINER` to the container verified behind the Stable hostname. The audit checks the configured origin and reads the existing SQLite database in a read-only transaction.

```sh
docker exec -i "${MORSE_STABLE_CONTAINER:?Select the running Stable container}" node --input-type=module - stable < lib/station-audit.mjs
```

The report contains counts and a UTC timestamp. `connected` counts entries already associated with their device group. `withRecordedLink` counts entries whose recorded publisher device or approved pairing identifies a single group. `needsReview` counts entries with conflicting ownership and at least one candidate. `withoutMatchingDeviceGroup` includes public-only stations and stations without a surviving, named device group. A device that never synced is outside the database's inventory.

`withoutNamedGroupByOwner` distinguishes an original publishing credential, an existing owner under another callsign, an owner with a recovery method, and a missing or inactive owner. A registered credential alone cannot establish which installations still hold it. Append a single callsign after `stable` to check its owner category and device count.

## Update the existing installation

Verify the ZIP against the adjacent SHA-256 file. Record the running image ID, the existing Compose project and service, mount, loopback port and exact public origin. Take the normal SQLite snapshot outside the application volume. The image includes `/app/scripts/backup.mjs`. Keep the previous image and snapshot available.

Build from the extracted `Morse-web` directory. Use the existing production service, volume, proxy addresses and access controls. Recreate only the Morse application service. The included `compose.preview.yaml` is for an isolated installation and requires an explicitly selected loopback port and canonical origin. Use a fresh volume for an isolated test.

At startup on Stable or Dev, Morse checks every public and hidden leaderboard entry. Only a single surviving recorded publishing link or approved pairing to an abandoned owner can authorize an automatic transfer. A browser with both logins can recover its station on return when full sharing is enabled. Other users can open **Saved progress → Recover leaderboard entry**. Someone with the original recovery code enters it directly there.

Check the live HTTPS `/healthz` for the release version and `/api/v2/capabilities` for `stationRecovery` and `callsignPractice`. Check an existing paired test learner in the Mac and web clients. Complete a round, verify the XP increase once on both, then reopen both clients. Repeat the audit and compare the counts. A normal update uses the existing SQLite volume and port.

## Resolve a verified ownership conflict

Inside the selected container, the following commands only inspect data. The first lists all callsigns needing operator review. The second shows candidate groups, their paired device counts, current visibility and a recovery reference. Substitute the user's callsign.

```sh
node /app/lib/reconnect-station-cli.mjs --all
node /app/lib/reconnect-station-cli.mjs CALLSIGN
```

Verify the callsign holder through an existing contact and match the reference displayed on the intended paired device. A callsign, XP total or device count alone cannot establish ownership. Confirm the intended change with the user and take the normal backup before applying it. This command transfers the specified public station to that group.

```sh
node /app/lib/reconnect-station-cli.mjs CALLSIGN --apply RECOVERY_REFERENCE
```

Rerun the single-callsign inspection. Expect the selected group to show `already connected` and the same visibility. A stale reference requires a fresh inspection. Both private saves retain their own progress, devices and recovery codes. The public station retains its score, equipment, QSLs and history. A verified owner's normal full-sharing choice may then raise the public XP balance. A hidden station requires a new sharing choice before it appears publicly.

## Rollback

To roll back the application, restore the previous image in the existing Compose file and update just that service. Recheck HTTPS health and private sync. An image rollback preserves the current database and the ownership decisions already made. For an incorrect ownership decision, recheck the intended group and use the same verified single-callsign repair. Validate any database restoration in separate storage before scheduling a production switch so that newer practice can be accounted for.
