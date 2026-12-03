# Morse accounts

At first use, enter a callsign and create a passkey or continue with Google. A returning learner signs in using an existing method. A callsign identifies the station and does not unlock it. Saved progress lets a linked device add another sign-in method. Local practice remains available while offline. Leaderboard sharing applies to the account. Returning browsers and Macs follow its last confirmed choice. The welcome checkbox sets the initial preference only when registering. File import and export are unavailable.

On Mac the system browser displays the same number as the app. Continue only when it matches. The browser verifies the provider for that request. Only the initiating app can finish sign-in with its separate one-time secret. Requests expire after five minutes. The app stores its device credential using the operating system’s encrypted storage.

## Host settings

The exact Dev origin https://morse-dev.kubbur.digital enables passkeys when ENABLE_ACCOUNT_SIGNIN is unset or blank. An explicit false disables accounts. Other origins require ENABLE_ACCOUNT_SIGNIN=true. An explicit true requires PRIVACY_CONTACT, PRIVACY_NOTICE_URL (HTTPS) and BACKUP_RETENTION_DAYS. Set the actual contact and retention policy when supplying these fields. Backup retention is descriptive and must be configured separately in the backup system. PASSKEY_ORIGIN and PASSKEY_RP_ID default to the origin and its hostname. If provided they must match exactly.

Google uses a Web application OAuth client per environment. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_CALLBACK_URL on the server, or leave all three empty for passkeys only. Register the exact callback URL, using https://morse.kubbur.digital/api/v2/account/callback for Stable and https://morse-dev.kubbur.digital/api/v2/account/callback for Dev. The client secret stays in the protected host environment. Install locked dependencies with npm ci --omit=dev.

## Session continuity

The SQLite database holds progress, account callsigns, Google subject identifiers, passkey public data and device registrations. A passkey’s private key stays with the authenticator. Install updates on the same origin with the same persistent SQLite volume and Compose project. The browser renews its existing HttpOnly cookie when it checks the account. A valid login also recovers the local sync journal if it is missing. Mac updates must preserve the channel-specific application data directory and access to the same Keychain.

Only a completed sync can be recovered from the server. A deleted database, revoked login, changed website origin, lost device or cleared browser profile may require signing in again or restoring a consistent backup. A wiped database cannot restore old accounts. A device with local progress can register on an empty database. Use a second sign-in method or store a recovery code separately. Delete all data removes linked sign-in records and the online save. Reconcile erasures before serving a restored database.

Keep the privacy notice current for account storage, Google sign-in, public sharing, recipients, retention and user requests. Protect and rotate backups independently of the application. Use the checks in DEPLOY.md before promoting a release.


## December 3 reset compatibility

The two Kubbur sites use generation 20261203. Preserve this value across ordinary releases. The browser uses the existing generation-specific progress key, device journal and learner selector. Mac saves stay in their channel-specific SQLite database. New learners get a matching ID. Older Mac learners can keep practising locally or explicitly choose Start fresh on this Mac. This action removes one local learner and does not make a server deletion request.

When updating Stable, retain its existing Compose project, persistent volume, origin and protected host settings. Do not run another database reset. The optional preview Compose name is for preview deployments only. Check that /api/v2/capabilities reports onlineReset 20261203 and accounts true on the configured site before verifying sign-in.
