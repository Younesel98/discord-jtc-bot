import { Client, GatewayIntentBits, Collection } from 'discord.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getTemporaryChannelInfo } from './src/utils/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

// 1. Event Loader (Restores Join-to-Create functionality)
const eventsPath = path.join(__dirname, 'src/events');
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

// 2. Text Command Handler (.v limit)
client.on('messageCreate', async message => {
    if (message.author.bot || !message.guild) return;

    const prefix = '.';
    if (!message.content.startsWith(prefix)) return;

    const args = message.content.slice(prefix.length).trim().split(/ +/);
    const command = args.shift().toLowerCase(); // 'v'
    const subCommand = args[0]?.toLowerCase();   // 'limit'
    const value = args[1];                       // number of slots

    if (command === 'v' && subCommand === 'limit') {
        const member = message.member;
        const voiceChannel = member.voice.channel;

        if (!voiceChannel) {
            return message.reply({ content: '❌ You must be in a voice channel!' });
        }

        const tempInfo = await getTemporaryChannelInfo(client, message.guild.id, voiceChannel.id);

        if (!tempInfo) {
            return message.reply({ content: '❌ This is not a registered temporary voice channel.' });
        }

        if (tempInfo.ownerId !== member.id) {
            return message.reply({ content: '❌ Only the owner of this room can change its limit.' });
        }

        const limit = parseInt(value, 10);
        if (isNaN(limit) || limit < 0 || limit > 99) {
            return message.reply({ content: '❌ Please provide a valid limit between 0 and 99 (Example: `.v limit 5` or `.v limit 0` for unlimited).' });
        }

        try {
            await voiceChannel.setUserLimit(limit);
            return message.reply({ 
                content: `✅ Voice channel limit updated to **${limit === 0 ? 'Unlimited' : limit}** slots.` 
            });
        } catch (error) {
            console.error('Failed to set channel limit:', error);
            return message.reply({ content: '❌ Failed to update the channel limit.' });
        }
    }
});

client.once('ready', () => {
    console.log(`Logged in as ${client.user.tag} and fully operational!`);
});

client.login(process.env.TOKEN);
