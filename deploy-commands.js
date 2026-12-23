import { REST } from 'discord.js';
import { requireBotConfig } from './src/utils/botConfig.js';
import { loadCommands, publishCommands } from './src/utils/commands.js';

const { token, clientId } = requireBotConfig();
if (!clientId) {
    console.error('Set CLIENT_ID to the Discord application ID before running npm run deploy.');
    process.exit(1);
}

try {
    const commands = await loadCommands();
    const rest = new REST({ version: '10' }).setToken(token);
    await publishCommands(rest, clientId, commands, { force: true });
    console.log(`Published ${commands.size} global commands.`);
} catch (error) {
    console.error('Command deployment failed', error.code ?? error.name);
    process.exitCode = 1;
}
