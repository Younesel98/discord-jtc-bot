# Discord Join-to-Create bot

Join the configured lobby to create a voice room. Open the new room's chat for the control panel. Button replies are private. The bot deletes the room when the last member leaves.

## Room controls

- Use `.v help` for the full command list. All existing `.v` commands still work.
- Use `.v panel` as the owner or a co-owner to post the panel again, including in rooms created before the update.
- Use **Info** or `.v info` to check the owner, capacity and protection settings.
- Use **Claim** or `.v claim` when the owner has left. Only the owner can transfer the room or change co-owners.
- Use **Permit all** to let the current members rejoin after locking the room. It skips bots and blacklisted members.
- **Lock** and **Hide** temporarily suspend ordinary role grants inherited from the category. Explicit member permits and grants to roles with Manage Channels stay in place. **Unlock** and **Show** restore category defaults.
- **Reset** or `.v reset` restores default permissions and removes custom permits and rejections. It retains the owner, co-owners and blacklist. To clear the blacklist separately, use `.v bl clear`.
- The panel asks for confirmation before resetting permissions or clearing a list. Text commands take effect immediately.

## Server setup

1. Enable the Server Members and Message Content intents for the bot in the Discord Developer Portal. The latter lets the bot read `.v` commands.
2. Give the bot permission to view the lobby and category, connect, manage channels and permissions, move, mute and deafen members, send messages, embed links, read message history and set voice channel status.
3. Set `TOKEN` in the environment and run `npm install` and `npm start`. The bot registers its slash commands on startup.
4. Run `/setjointocreate set` with a voice channel. Use `/setjointocreate reset` to disable the lobby. Existing rooms still clean up when empty.

The bot stores server and room settings in `database.json`. Set `BOT_DATA_DIR` to choose a persistent directory. By default it uses `/data` when present or the working directory otherwise.

Run `npm test` for offline tests with a temporary database. No Discord token is needed.
