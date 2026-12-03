# Optional web accounts

Local practice, leaderboard sharing, recovery codes and device pairing work with accounts disabled. A site operator can copy `.env.example` into their deployment environment and pass it to the web container. Each installation uses its own origin, credentials and SQLite store.

Set `ENABLE_ACCOUNT_SIGNIN=true` to offer discoverable passkeys, including Apple Passwords. Set `PASSKEY_ORIGIN` to the exact canonical HTTPS origin and `PASSKEY_RP_ID` to its hostname. Google is optional. Register a Web application with `GOOGLE_CLIENT_ID`, server-side `GOOGLE_CLIENT_SECRET` and `GOOGLE_CALLBACK_URL` set to the canonical origin followed by `/api/v2/account/callback`. Use separate OAuth clients for stable and dev.

## Data and retention

The private SQLite store associates the save with Google's subject identifier, or a passkey credential ID, public key, user handle and signature counter. Morse requests the OpenID scope. The provider handles Google credentials. The platform authenticator holds the passkey private key. The sign-in challenge and OAuth verifier expire after five minutes. The public leaderboard uses the learner's existing, separate sharing choice.

The host is the data controller. Set a monitored `PRIVACY_CONTACT`, a public HTTPS `PRIVACY_NOTICE_URL` and the actual `BACKUP_RETENTION_DAYS`. Describe the operational purpose and applicable legal basis for account service, hosting and backup recipients, the public fields under voluntary leaderboard sharing, retention, access, correction, erasure and the right to complain. Review international transfers and processor agreements for the host and providers used. [GDPR, Articles 5, 6, 13 and 15–20](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng).

Saved progress exports the practice record. A linked device can use Download account data to export sign-in identifiers, passkey metadata and private progress as JSON. Delete all data removes linked sign-in records with the online save. Disconnecting a device removes its access. The backup retention setting discloses the host's policy. Configure the snapshot rotation in the backup system itself, restrict access to snapshots, and reconcile erasures before serving a restored database. Record how long the host retains web logs and who can access them in the site notice.

The default build requires no identity-provider credentials. Install the locked web dependencies with `npm ci --omit=dev` before starting an account-enabled web server.

The Dev website consolidates old saves that already shared a callsign. Every registered device in those saves keeps its login and can sync the combined progress. Existing passkeys, linked Google identities and recovery codes follow the combined save. Generating a new recovery code replaces all previous codes. The migration runs once on the server. Players can be offline during the upgrade.

A returning learner can confirm a callsign once per private save. Guests remember their choice in that browser. A new device can request access by callsign and a linked device approves the displayed six digits. Pairing and recovery are also available in Saved progress.
