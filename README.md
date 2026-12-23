# Discord Join-to-Create bot

Join the configured lobby to create a voice room. Open the new room's chat for the control panel. Button replies are private. The bot deletes the room when the last member leaves. On startup and when a server becomes available again, it checks registered rooms, closes empty ones and removes records for confirmed deletions. It skips occupied rooms and the configured lobby.

Server owners and members with Discord’s **Administrator** permission can use all slash commands. Only the room owner and co-owners can manage a temporary room through the bot, even when a server administrator is present.

## Room controls

- Use `/help` to browse the private guide. **Slash** covers server commands and setup. **Rooms**, **Access** and **Ownership** explain the voice controls and who can use them.
- Use `.v help` while connected to a temporary room to post the full voice command guide in chat.
- Use `.v panel` as the owner or a co-owner to post the panel again, including in rooms created before the update.
- Use **Info** or `.v info` to check the owner, capacity and protection settings.
- Use **Claim** or `.v claim` when the owner has left. Only the owner can transfer the room or change co-owners.
- Use **Permit all** to let the current members rejoin after locking the room. It skips bots and blacklisted members.
- **Lock** and **Hide** temporarily suspend ordinary role grants on the room, even if the category has since changed. Explicit member permits and grants to roles with Manage Channels stay in place. **Unlock** and **Show** restore the previous room grants.
- Co-owners retain access to locked and hidden rooms, including when added after the room was restricted. Explicit member denies and blacklists still apply. Removing a co-owner removes their temporary access and keeps any separate permit.
- **Anti-abuse** checks members as they enter. Members with effective Manage Channels permission, including administrators, are exempt from automatic disconnection.
- **Reset** or `.v reset` restores default permissions and removes custom permits and rejections. It retains the owner, co-owners and blacklist. To clear the blacklist separately, use `.v bl clear`.
- The panel asks for confirmation before resetting permissions or clearing a list. Text commands take effect immediately.

## Announcements

Administrators can use `/mssg` to send a plain message or turn on `designed` for an embed. Typed mentions stay silent. To notify people, choose `@here` or `@everyone` in `notify`, check the destination and draft in the private preview, then confirm within 60 seconds. Cancelling or ignoring the preview sends nothing.

## Server setup

1. Enable the Server Members and Message Content intents for the bot in the Discord Developer Portal. The latter lets the bot read `.v` commands.
2. Give the bot permission to view the lobby and category, connect, manage channels and permissions, move, mute and deafen members, send messages, embed links, read message history and set voice channel status.
3. Set `TOKEN` in the hosting panel or use the private file described below. Run `npm ci` and `npm start`. The bot checks its global commands on startup and publishes updates only when the definitions change. It leaves server-specific commands alone. Use `npm run deploy` with `CLIENT_ID` to force a global refresh.
4. Check `/setjointocreate status`. If there is no saved lobby, run `/setjointocreate set` with a voice channel. Use `/setjointocreate reset` to disable the lobby. Existing rooms still clean up when empty.
5. Run `/diagnose` as the server owner or an administrator. The private report checks lobby access, permissions for new rooms and their panels, the verification role order and staff log access. Join a temporary room first to check its permissions too. The command reads settings and permissions without sending test messages or changing roles.

Menus acknowledge clicks before checking permissions. If a form takes more than one second to authorize, use the private button that appears to open it. The bot checks access again before applying the change.

## Verification setup

The server owner or a member with **Administrator** permission can run `/setverification set` in Discord, including on servers that previously used fixed role IDs. Choose the roles and channel using the Discord pickers.

| Option | Purpose |
| --- | --- |
| `verified` | Required role to grant with both verification commands |
| `logs` | Required staff text channel for verification logs |
| `unverified` | Optional role to remove on verification |
| `girl` | Optional extra role that enables `/verifygirl` |

Give the bot **Manage Roles** and put its role above the selected roles. Choose distinct roles without Administrator permission. In the staff channel, allow **View Channel**, **Send Messages** and **Embed Links**. Restrict channel visibility to the staff who should see the logs.

- Owners and administrators can use `/setverification status` to privately review the selections and any permission problems.
- Run `/setverification set` again to replace the settings. Include all roles you want to keep. Omitting an optional role clears that selection.
- Server owners and administrators can use `/setverification reset` to disable verification. Existing member roles and voice settings stay unchanged.

Staff with **Manage Roles** can use `/verify` and `/verifygirl` with a mention or member ID. Their highest role must be above the roles they change. The bot checks the role change before announcing success. It sends a welcome DM only when it adds the verified role. Each log identifies the staff member, verified member and role changes. The bot retries a transient staff log failure once, even if the private reply or welcome DM fails.

Run one bot process per token. The bot coordinates simultaneous verification requests and lobby joins per member and server within that process.

## FadeHost setup for redeploys

Keep the bot settings in a separate **MySQL 8** database so replacing the bot folder leaves the lobby, owners, co-owners and room settings intact.

1. Create a database such as `discord-jtc`. The free 512 MB plan is sufficient for a typical server. Keep **Public access** off and use the private connection details for a bot on the same private network.
2. Back up the live `database.json` and your private `.env` before updating. To import the existing settings, make sure the file is available at the bot's usual data location on its **first MySQL startup**. If the host already removed it, you can set the lobby once in Discord after connecting.
3. Keep your existing `TOKEN`. Add `BOT_STORAGE=mysql` and either `MYSQL_URL` with the private `mysql://` URL or all the connection fields below. Use persistent bot environment variables, or a private `.env` beside `index.js` if that file survives redeploys. Keep all database credentials together in one place.
4. Deploy the latest code and install the dependencies with `npm ci`. Start the bot with `npm start`. Check for `[JTC] Storage in use MySQL` in the startup log.
5. Run `/setjointocreate status` in Discord to check the lobby. If needed, run `/setjointocreate set` and select the lobby. After redeploying, check that the same lobby appears.

| Bot setting | Private database detail |
| --- | --- |
| `MYSQL_HOST` | Private hostname without a protocol or port |
| `MYSQL_PORT` | Private port, defaults to `3306` |
| `MYSQL_DATABASE` | Database name shown with the connection details |
| `MYSQL_USER` | Database username |
| `MYSQL_PASSWORD` | Database password. Quote it in `.env` if it contains a `#` or spaces. |

The bot also accepts `DATABASE_URL` for a MySQL connection string. Use the individual fields for URLs with extra options. For TLS, set `MYSQL_SSL=true` and use the hostname on the server certificate. Set `MYSQL_SSL_CA` to the provider's CA certificate if required. If you see `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`, use verified TLS or set `MYSQL_SERVER_PUBLIC_KEY` to the server's public key obtained from the provider. Both PEM settings accept escaped newlines.

The first startup creates `jtc_records` if needed and imports existing local data in one transaction. Later starts ignore the old file, so a deliberate reset stays reset. Temporary MySQL connection failures get three retries after 1, 2 and 4 seconds. Invalid credentials and certificate errors stop startup immediately. Keep `BOT_STORAGE=mysql` set so missing credentials also stop startup.

### Database permissions and backups

Once setup has succeeded, the bot only needs **SELECT, INSERT, UPDATE and DELETE** on `jtc_records`. If FadeHost supports separate accounts, create a dedicated bot account restricted to that table on the private network. Only the setup account needs CREATE on a new database. Change the bot credentials after confirming the table exists. Restart and check `/diagnose` and `/setjointocreate status` before retiring the old credentials.

Keep private backups outside the bot folder. Use provider snapshots if available. To test a logical backup from a trusted machine on the private network, use the MySQL 8 client tools with your provider's verified connection settings. Replace the uppercase placeholders, use a fresh empty restore database and enter passwords at the prompts.

```bash
umask 077
mysqldump --host=PRIVATE_HOST --user=BACKUP_USER --password --single-transaction \
  --no-tablespaces --set-gtid-purged=OFF --skip-add-drop-table --skip-triggers \
  BOT_DATABASE jtc_records > jtc-backup.sql
mysql --host=RESTORE_HOST --user=RESTORE_USER --password EMPTY_RESTORE_DATABASE < jtc-backup.sql
```

Check the exit status of each command. Compare the restored rows and settings against the backup in isolation before relying on it. Keep the import marker with the records. Never start a second bot with the live token to test a restore.

## Local storage

Without MySQL settings, the bot creates `database.json` in `/data` when that folder exists, otherwise beside `index.js`. Set `BOT_DATA_DIR` to choose a different directory for local storage or the one-time MySQL import. Relative paths start at the bot folder. Changing this setting does not move files. For local storage, the directory must survive redeploys.

Git ignores `database.json` and its temporary copy. Before updating from an old version that tracked the database, stop the bot and back up the live file outside the checkout. Git may remove the tracked copy during the update.

## Private settings

Set `TOKEN` in the hosting panel or copy `.env.example` to `.env` beside `index.js` if you do not already have one. Use the raw token from the Discord Developer Portal's **Bot** page. Keep tokens, passwords, private URLs and `.env` out of Git and shared downloads.

The bot checks `TOKEN`, `BOT_TOKEN` and `DISCORD_TOKEN` in that order. Nonempty panel values take priority over the file. Only the separate `npm run deploy` script needs `CLIENT_ID`.

## Tests

Run `npm run test:mysql` with Docker and Bash for the full suite. It creates a disposable local MySQL 8.4 instance, runs the tests, restores a dump into a second database, compares every row and exercises the bot with a restricted runtime user. It removes the test container on exit.

Run `npm test` for offline tests using a temporary directory. No Discord token is needed. To also test MySQL, set `JTC_TEST_MYSQL_URL` to a fresh, empty local MySQL 8 database whose name starts with `jtc_test`. Set `JTC_TEST_MYSQL_SERVER_PUBLIC_KEY` if required. The test leaves its tables in that disposable database.
