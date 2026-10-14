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

// 2. Text Command Handler (.v commands)
client.on('messageCreate', async message => {
    if (message.author.bot || !message.guild) return;

    const prefix = '.';
    if (!message.content.startsWith(prefix)) return;

    const args = message.content.slice(prefix.length).trim().split(/ +/);
    const command = args.shift().toLowerCase(); // 'v'
    const subCommand = args[0]?.toLowerCase();   // 'limit', 'lock', etc.
    const targetArg = args[1];                   // number, user mention, etc.

    if (command === 'v') {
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
            return message.reply({ content: '❌ Only the owner of this room can manage it.' });
        }

        const everyoneRole = message.guild.roles.everyone;

        switch (subCommand) {
                case 'antiabuse': {
                // Read state and invert it
                const currentState = !!tempInfo.antiAbuse;
                tempInfo.antiAbuse = !currentState;

                // Save back to client cache/map
                if (client.temporaryChannels) {
                    client.temporaryChannels.set(voiceChannel.id, tempInfo);
                }

                return message.reply({ 
                    content: `🛡️ Anti-Abuse protection is now **${tempInfo.antiAbuse ? 'ENABLED' : 'DISABLED'}** for this room.` 
                });
            }
            }
            case 'limit': {
                const limit = parseInt(targetArg, 10);
                if (isNaN(limit) || limit < 0 || limit > 99) {
                    return message.reply({ content: '❌ Please provide a valid limit between 0 and 99 (Example: `.v limit 5`).' });
                }
                await voiceChannel.setUserLimit(limit);
                return message.reply({ content: `✅ Voice channel limit updated to **${limit === 0 ? 'Unlimited' : limit}** slots.` });
            }

            case 'lock': {
                await voiceChannel.permissionOverwrites.edit(everyoneRole, { Connect: false });
                return message.reply({ content: '🔒 Voice channel has been **locked**.' });
            }

            case 'unlock': {
                await voiceChannel.permissionOverwrites.edit(everyoneRole, { Connect: true });
                return message.reply({ content: '🔓 Voice channel has been **unlocked**.' });
            }

            case 'hide': {
                await voiceChannel.permissionOverwrites.edit(everyoneRole, { ViewChannel: false });
                return message.reply({ content: '👁️‍🗨️ Voice channel has been **hidden**.' });
            }

            case 'unhide': {
                await voiceChannel.permissionOverwrites.edit(everyoneRole, { ViewChannel: null });
                return message.reply({ content: '👁️ Voice channel is now **visible**.' });
            }

            case 'permit': {
                const targetUser = message.mentions.members.first();
                if (!targetUser) {
                    return message.reply({ content: '❌ Please mention a user to permit (Example: `.v permit @User`).' });
                }
                await voiceChannel.permissionOverwrites.edit(targetUser, { Connect: true, ViewChannel: true });
                return message.reply({ content: `✅ Permitted ${targetUser} to join and view this channel.` });
            }

            case 'kick': {
                const targetUser = message.mentions.members.first();
                if (!targetUser) {
                    return message.reply({ content: '❌ Please mention a user to kick (Example: `.v kick @User`).' });
                }
                if (!targetUser.voice.channel || targetUser.voice.channel.id !== voiceChannel.id) {
                    return message.reply({ content: '❌ That user is not currently in your voice channel.' });
                }
                if (targetUser.id === member.id) {
                    return message.reply({ content: '❌ You cannot kick yourself.' });
                }

                // Disconnect user by moving them out or resetting connection temporary
                await targetUser.voice.disconnect();
                // Also block them from reconnecting until permitted/unlocked
                await voiceChannel.permissionOverwrites.edit(targetUser, { Connect: false });
                return message.reply({ content: `👢 Kicked ${targetUser.user.tag} from your channel.` });
            }

            default:
                return message.reply({ content: '❌ Unknown subcommand. Available commands: `limit`, `lock`, `unlock`, `hide`, `unhide`, `permit`, `kick`.' });
        }
    }
});

client.once('ready', () => {
    console.log(`Logged in as ${client.user.tag} and fully operational!`);
});

client.login(process.env.TOKEN);
