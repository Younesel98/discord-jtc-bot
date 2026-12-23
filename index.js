import { Client, GatewayIntentBits, Collection, REST, Routes, Events, MessageFlags } from 'discord.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { requireBotConfig } from './src/utils/botConfig.js';
import { forgetDeletedRoom, recoverRooms } from './src/voice/cleanup.js';
import { openDatabase } from './src/utils/database.js';
import { handleVoiceInteraction, handleVoiceMessage } from './src/voice/handlers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const { token, dataDir, mysql } = requireBotConfig();

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ]
});

client.commands = new Collection();
client.database = await openDatabase({ dataDir, mysql });
console.log('[JTC] Storage in use', client.database.filePath || client.database.name);

// 1. Load Slash Commands (/ commands)
const commands = [];
const commandsPath = path.join(__dirname, 'src/commands');
if (fs.existsSync(commandsPath)) {
    const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js'));
    for (const file of commandFiles) {
        const commandModule = await import(`./src/commands/${file}`);
        const command = commandModule.default;
        if (command?.data) {
            client.commands.set(command.data.name, command);
            commands.push(command.data.toJSON());
        }
    }
}

// 2. Load Events from src/events
const eventsPath = path.join(__dirname, 'src/events');
if (fs.existsSync(eventsPath)) {
    const eventFiles = fs.readdirSync(eventsPath).filter(file => file.endsWith('.js'));
    for (const file of eventFiles) {
        const eventModule = await import(`./src/events/${file}`);
        const event = eventModule.default;
        if (event?.name) {
            if (event.once) {
                client.once(event.name, (...args) => event.execute(...args, client));
            } else {
                client.on(event.name, (...args) => event.execute(...args, client));
            }
        }
    }
}

// Panel actions use persistent custom IDs, so existing controls survive restarts.
client.on(Events.InteractionCreate, async interaction => {
    try {
        if (interaction.customId?.startsWith('vc:')) {
            await handleVoiceInteraction(interaction);
        } else if (interaction.customId?.startsWith('help:')) {
            await client.commands.get('help').handleButton(interaction);
        } else if (interaction.isChatInputCommand()) {
            const command = client.commands.get(interaction.commandName);
            if (command) await command.execute(interaction, client);
        }
    } catch (error) {
        console.error('Interaction failed:', error);
        const response = { content: 'I could not complete this action.', flags: MessageFlags.Ephemeral };
        const reply = interaction.replied || interaction.deferred
            ? interaction.followUp(response)
            : interaction.reply(response);
        await reply.catch(err => console.error('Interaction reply failed:', err));
    }
});

client.on(Events.MessageCreate, message => {
    handleVoiceMessage(message).catch(error => console.error('Voice command reply failed:', error));
});

client.on(Events.ChannelDelete, forgetDeletedRoom);
client.on(Events.GuildAvailable, guild => {
    if (client.isReady()) void recoverRooms(guild);
});

// Client Ready Event & Command Registration
client.once(Events.ClientReady, async () => {
    console.log(`Logged in as ${client.user.tag} and fully operational!`);

    // Set Bot Presence Status
    client.user.setPresence({
        status: 'idle',
        activities: []
    });

    // Report the same settings used by the voice event and setup command.
    for (const [guildId, guild] of client.guilds.cache) {
        void recoverRooms(guild);
        let config;
        try {
            config = await client.database.getGuildConfig(guildId);
        } catch (error) {
            console.error('Could not read the bot database:', error);
            continue;
        }
        if (config?.enabled && config.triggerChannels?.length) {
            console.log(`[JTC] Server "${guild.name}" loaded triggers from ${client.database.name}`, config.triggerChannels);
        } else {
            console.warn(`[JTC] No lobby set for "${guild.name}". Use /setjointocreate set.`);
        }
    }

    // --- COMMAND REGISTRATION ---
    const rest = new REST({ version: '10' }).setToken(token);
    try {
        await rest.put(
            Routes.applicationCommands(client.user.id),
            { body: commands }
        );
        console.log('✅ Global commands updated.');
    } catch (error) {
        console.error('Failed to register commands:', error);
    }
});

try {
    await client.login(token);
} catch (error) {
    await client.database.close();
    if (error.code !== 'TokenInvalid') throw error;
    console.error('Discord rejected the configured token. Check that TOKEN contains the current bot token from the Discord Developer Portal.');
    process.exitCode = 1;
}
