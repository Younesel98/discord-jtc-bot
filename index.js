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

// 1. Event Loader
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

// Helper function to resolve target member by mention OR ID
async function fetchTargetMember(guild, mention, rawId) {
    const targetId = mention?.id || rawId?.replace(/[<@!>]/g, '');
    if (!targetId || !/^\d{17,19}$/.test(targetId)) return null;
    return await guild.members.fetch(targetId).catch(() => null);
}

// 2. Text Command Handler (.v commands)
client.on('messageCreate', async message => {
    if (message.author.bot || !message.guild) return;

    const prefix = '.';
    if (!message.content.startsWith(prefix)) return;

    const args = message.content.slice(prefix.length).trim().split(/ +/);
    const command = args.shift().toLowerCase(); // 'v'
    const subCommand = args[0]?.toLowerCase();   // 'limit', 'cowner', etc.
    const actionArg = args[1]?.toLowerCase();    // 'add', 'remove', etc. or limit number
    const targetArg = args[2];                   // user mention/ID or value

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

        // Initialize collections if absent
        tempInfo.blacklist = tempInfo.blacklist || [];
        tempInfo.coOwners = tempInfo.coOwners || [];

        // Helper to check if caller is owner or co-owner
        const isOwnerOrCoOwner = (userId) => {
            return tempInfo.ownerId === userId || tempInfo.coOwners.includes(userId);
        };

        const everyoneRole = message.guild.roles.everyone;

        switch (subCommand) {
            case 'limit': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });
                const limit = parseInt(actionArg, 10);
                if (isNaN(limit) || limit < 0 || limit > 99) {
                    return message.reply({ content: '❌ Please provide a valid limit between 0 and 99.' });
                }
                await voiceChannel.setUserLimit(limit);
                return message.reply({ content: `✅ Voice channel limit updated to **${limit === 0 ? 'Unlimited' : limit}** slots.` });
            }

            case 'lock': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });
                await voiceChannel.permissionOverwrites.edit(everyoneRole, { Connect: false });
                return message.reply({ content: '🔒 Voice channel has been **locked**.' });
            }

            case 'unlock': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });
                await voiceChannel.permissionOverwrites.edit(everyoneRole, { Connect: true });
                return message.reply({ content: '🔓 Voice channel has been **unlocked**.' });
            }

            case 'hide': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });
                await voiceChannel.permissionOverwrites.edit(everyoneRole, { ViewChannel: false });
                return message.reply({ content: '👁️‍🗨️ Voice channel has been **hidden**.' });
            }

            case 'unhide': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });
                await voiceChannel.permissionOverwrites.edit(everyoneRole, { ViewChannel: null });
                return message.reply({ content: '👁️ Voice channel is now **visible**.' });
            }

            case 'permit': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });
                
                const targetUser = await fetchTargetMember(message.guild, message.mentions.users.first(), actionArg);
                if (!targetUser) return message.reply({ content: '❌ Please mention a user or provide a valid user ID.' });

                await voiceChannel.permissionOverwrites.edit(targetUser, { Connect: true, ViewChannel: true });
                return message.reply({ content: `✅ Permitted ${targetUser} to join and view this channel.` });
            }

            case 'permitall': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });
                for (const [, mem] of voiceChannel.members) {
                    if (!mem.user.bot) {
                        await voiceChannel.permissionOverwrites.edit(mem.id, { Connect: true, ViewChannel: true });
                    }
                }
                return message.reply({ content: '✅ Permitted all current members in your voice channel.' });
            }

            case 'kick': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });
                
                const targetUser = await fetchTargetMember(message.guild, message.mentions.users.first(), actionArg);
                if (!targetUser) return message.reply({ content: '❌ Please mention a user or provide a valid user ID.' });
                if (!targetUser.voice.channel || targetUser.voice.channel.id !== voiceChannel.id) {
                    return message.reply({ content: '❌ That user is not currently in your voice channel.' });
                }
                if (targetUser.id === member.id) return message.reply({ content: '❌ You cannot kick yourself.' });

                await targetUser.voice.disconnect();
                await voiceChannel.permissionOverwrites.edit(targetUser, { Connect: false });
                return message.reply({ content: `👢 Kicked ${targetUser.user.tag} from your channel.` });
            }

            case 'antiabuse': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });
                tempInfo.antiAbuse = !tempInfo.antiAbuse;
                return message.reply({ content: `🛡️ Anti-Abuse protection is now **${tempInfo.antiAbuse ? 'ENABLED' : 'DISABLED'}**.` });
            }

            case 'owner': {
                const ownerMember = await message.guild.members.fetch(tempInfo.ownerId).catch(() => null);
                return message.reply({ content: `👑 The current owner of this room is **${ownerMember ? ownerMember.user.tag : 'Unknown'}**.` });
            }

            case 'claim': {
                const currentOwnerInVc = voiceChannel.members.has(tempInfo.ownerId);
                if (currentOwnerInVc) {
                    return message.reply({ content: '❌ You cannot claim this room because the current owner is still inside!' });
                }
                tempInfo.ownerId = member.id;
                await voiceChannel.permissionOverwrites.edit(member.id, {
                    Connect: true,
                    ManageChannels: true,
                    MuteMembers: true,
                    DeafenMembers: true,
                    MoveMembers: true
                });
                return message.reply({ content: `👑 ${member}, you have successfully **claimed** ownership of this voice channel!` });
            }

            case 'transfer': {
                if (tempInfo.ownerId !== member.id) {
                    return message.reply({ content: '❌ Only the primary room owner can transfer ownership.' });
                }
                
                const targetUser = await fetchTargetMember(message.guild, message.mentions.users.first(), actionArg);
                if (!targetUser) return message.reply({ content: '❌ Please mention a user or provide a valid user ID.' });
                if (!targetUser.voice.channel || targetUser.voice.channel.id !== voiceChannel.id) {
                    return message.reply({ content: '❌ That user must be in your voice channel.' });
                }

                tempInfo.ownerId = targetUser.
