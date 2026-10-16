import { Client, GatewayIntentBits, Collection, REST, Routes, EmbedBuilder, ActivityType } from 'discord.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getJoinToCreateConfig, getTemporaryChannelInfo, updateTemporaryChannelSettings, registerTemporaryChannel, unregisterTemporaryChannel } from './src/utils/database.js';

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

// 2. Load Events (if any are in src/events)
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

// Helper function to resolve target member by mention OR ID
async function fetchTargetMember(guild, mention, rawId) {
    const targetId = mention?.id || rawId?.replace(/[<@!>]/g, '');
    if (!targetId || !/^\d{17,19}$/.test(targetId)) return null;
    return await guild.members.fetch(targetId).catch(() => null);
}

// 3. Slash Command Interaction Handler
client.on('interactionCreate', async interaction => {
    if (!interaction.isChatInputCommand()) return;

    const command = client.commands.get(interaction.commandName);
    if (!command) return;

    try {
        await command.execute(interaction, client);
    } catch (error) {
        console.error(error);
        if (interaction.replied || interaction.deferred) {
            await interaction.followUp({ content: 'There was an error executing this command!', ephemeral: true });
        } else {
            await interaction.reply({ content: 'There was an error executing this command!', ephemeral: true });
        }
    }
});

// 4. Join-to-Create Voice State Handler (Creates & Cleans up temporary channels)
client.on('voiceStateUpdate', async (oldState, newState) => {
    const guildId = newState.guild.id;
    const config = await getJoinToCreateConfig(client, guildId);

    if (!config || !config.enabled) return;

    const triggerChannelIds = config.triggerChannels || [];

    // User joined a trigger channel
    if (newState.channel && triggerChannelIds.includes(newState.channel.id)) {
        const member = newState.member;
        const guild = newState.guild;
        const parentCategory = newState.channel.parentId;

        // Format channel name: {username}'s VC
        const channelName = config.channelNameTemplate
            ? config.channelNameTemplate.replace('{username}', member.user.username)
            : `${member.user.username}'s VC`;

        try {
            // Create the temporary voice channel
            const createdChannel = await guild.channels.create({
                name: channelName,
                type: 2, // GuildVoice
                parent: parentCategory,
                permissionOverwrites: [
                    {
                        id: guild.roles.everyone.id,
                        allow: ['Connect', 'Speak']
                    },
                    {
                        id: member.id,
                        allow: ['Connect', 'ManageChannels', 'MuteMembers', 'DeafenMembers', 'MoveMembers', 'ViewChannel']
                    }
                ]
            });

            // Move user into their newly created channel
            await member.voice.setChannel(createdChannel);

            // Register room in database
            await registerTemporaryChannel(client, guildId, createdChannel.id, member.id, newState.channel.id);
        } catch (error) {
            console.error('Failed to create Join-to-Create channel:', error);
        }
    }

    // Check if someone left a temporary channel and delete it if empty
    if (oldState.channel) {
        const tempInfo = await getTemporaryChannelInfo(client, guildId, oldState.channel.id);
        if (tempInfo) {
            if (oldState.channel.members.size === 0) {
                await unregisterTemporaryChannel(client, guildId, oldState.channel.id);
                await oldState.channel.delete().catch(() => {});
            }
        }
    }
});

// 5. Text Command Handler (.v commands)
client.on('messageCreate', async message => {
    if (message.author.bot || !message.guild) return;

    const prefix = '.';
    if (!message.content.startsWith(prefix)) return;

    const args = message.content.slice(prefix.length).trim().split(/ +/);
    const command = args.shift().toLowerCase(); // 'v'
    const subCommand = args[0]?.toLowerCase();   // 'limit', 'cowner', etc.
    const actionArg = args[1]?.toLowerCase();     // 'add', 'remove', etc.
    const targetArg = args[2];                    // user mention/ID or value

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

        tempInfo.blacklist = tempInfo.blacklist || [];
        tempInfo.coOwners = tempInfo.coOwners || [];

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

            case 'status': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });
                const newStatus = args.slice(1).join(' ');
                
                if (!newStatus) {
                    return message.reply({ content: '❌ Please provide a status text (Example: `.v status Chilling & Gaming`).' });
                }

                try {
                    await client.rest.put(
                        `/channels/${voiceChannel.id}/voice-status`,
                        { body: { status: newStatus } }
                    );
                    return message.reply({ content: `💬 Voice channel status updated to: **${newStatus}**` });
                } catch (err) {
                    console.error('Failed to set channel status:', err);
                    return message.reply({ content: '❌ Failed to update channel status.' });
                }
            }

            case 'info':
            case 'stats': {
                const everyonePermissions = voiceChannel.permissionsFor(everyoneRole);
                const isLocked = !everyonePermissions?.has('Connect');
                const isHidden = !everyonePermissions?.has('ViewChannel');

                const coOwnersList = tempInfo.coOwners.length > 0 
                    ? tempInfo.coOwners.map(id => `<@${id}>`).join(', ') 
                    : 'None';

                const currentMembers = voiceChannel.members.size;
                const userLimit = voiceChannel.userLimit === 0 ? 'Unlimited' : voiceChannel.userLimit;

                const infoEmbed = new EmbedBuilder()
                    .setColor('#5865F2')
                    .setAuthor({ name: `${voiceChannel.name} Statistics`, iconURL: message.guild.iconURL({ dynamic: true }) })
                    .setTitle('📊 Voice Channel Information')
                    .addFields(
                        { name: '👑 **Owner**', value: `<@${tempInfo.ownerId}>`, inline: true },
                        { name: '⭐ **Co-Owners**', value: coOwnersList, inline: true },
                        { name: '👥 **Capacity**', value: `${currentMembers} / ${userLimit}`, inline: true },
                        { name: '🔒 **Locked**', value: isLocked ? 'Yes 🔒' : 'No 🔓', inline: true },
                        { name: '👁️ **Hidden**', value: isHidden ? 'Yes 👁️‍🗨️' : 'No 👁️', inline: true },
                        { name: '🛡️ **Anti-Abuse**', value: tempInfo.antiAbuse ? 'Enabled 🛡️' : 'Disabled ❌', inline: true },
                        { name: '🚫 **Blacklisted Users**', value: `${tempInfo.blacklist.length} user(s)`, inline: true },
                        { name: '⏰ **Created At**', value: `<t:${Math.floor(tempInfo.createdAt / 1000)}:R>`, inline: true }
                    )
                    .setFooter({ text: `Channel ID: ${voiceChannel.id}` })
                    .setTimestamp();

                return message.reply({ embeds: [infoEmbed] });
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
                return message.reply({ content: `👑 The current owner of this room is **${ownerMember ? `<@${ownerMember.id}>` : 'Unknown'}**.` });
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
                return message.reply({ content: `👑 <@${member.id}>, you have successfully **claimed** ownership of this voice channel!` });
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

                tempInfo.ownerId = targetUser.id;
                return message.reply({ content: `👑 Ownership has been successfully transferred to <@${targetUser.id}>!` });
            }

            case 'reset': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });
                await voiceChannel.permissionOverwrites.set([
                    {
                        id: tempInfo.ownerId,
                        allow: ['Connect', 'ManageChannels', 'MuteMembers', 'DeafenMembers', 'MoveMembers']
                    },
                    {
                        id: everyoneRole.id,
                        allow: ['Connect', 'Speak']
                    }
                ]);
                return message.reply({ content: '🔄 All channel permissions have been **reset** to default.' });
            }

            case 'name': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });
                const newName = args.slice(1).join(' ');
                if (!newName) return message.reply({ content: '❌ Please provide a new name for your channel.' });
                await voiceChannel.setName(newName);
                return message.reply({ content: `✏️ Channel name successfully updated to **${newName}**.` });
            }

            case 'bl': {
                if (!isOwnerOrCoOwner(member.id)) return message.reply({ content: '❌ Only the owner or co-owners can manage this room.' });

                if (actionArg === 'add') {
                    const targetUser = await fetchTargetMember(message.guild, message.mentions.users.first(), targetArg);
                    if (!targetUser) return message.reply({ content: '❌ Please mention a user or provide a valid user ID to blacklist.' });
                    if (targetUser.id === tempInfo.ownerId) return message.reply({ content: '❌ You cannot blacklist the owner.' });
                    
                    if (!tempInfo.blacklist.includes(targetUser.id)) tempInfo.blacklist.push(targetUser.id);
                    await updateTemporaryChannelSettings(client, message.guild.id, voiceChannel.id, tempInfo.ownerId, { blacklist: tempInfo.blacklist });
                    
                    if (targetUser.voice.channel?.id === voiceChannel.id) {
                        await targetUser.voice.disconnect();
                    }
                    await voiceChannel.permissionOverwrites.edit(targetUser, { Connect: false });
                    return message.reply({ content: `🚫 Blacklisted ${targetUser.user.tag} from your channel.` });
                } 
                else if (actionArg === 'remove') {
                    const targetUser = await fetchTargetMember(message.guild, message.mentions.users.first(), targetArg);
                    if (!targetUser) return message.reply({ content: '❌ Please mention a user or provide a valid user ID to remove.' });
                    
                    tempInfo.blacklist = tempInfo.blacklist.filter(id => id !== targetUser.id);
                    await updateTemporaryChannelSettings(client, message.guild.id, voiceChannel.id, tempInfo.ownerId, { blacklist: tempInfo.blacklist });
                    
                    await voiceChannel.permissionOverwrites.edit(targetUser, { Connect: null });
                    return message.reply({ content: `✅ Removed ${targetUser.user.tag} from the blacklist.` });
                } 
                else if (actionArg === 'clear') {
                    tempInfo.blacklist = [];
                    await updateTemporaryChannelSettings(client, message.guild.id, voiceChannel.id, tempInfo.ownerId, { blacklist: tempInfo.blacklist });
                    return message.reply({ content: '🧹 Blacklist has been cleared.' });
                }
                else {
                    return message.reply({ content: '❌ Usage: `.v bl add @User/ID`, `.v bl remove @User/ID`, or `.v bl clear`.' });
                }
            }

            case 'cowner': {
                if (tempInfo.ownerId !== member.id) {
                    return message.reply({ content: '❌ Only the primary room owner can manage co-owners.' });
                }

                if (actionArg === 'add') {
                    const targetUser = await fetchTargetMember(message.guild, message.mentions.users.first(), targetArg);
                    if (!targetUser) return message.reply({ content: '❌ Please mention a user or provide a valid user ID to add as co-owner.' });
                    
                    if (!tempInfo.coOwners.includes(targetUser.id)) tempInfo.coOwners.push(targetUser.id);
                    await updateTemporaryChannelSettings(client, message.guild.id, voiceChannel.id, tempInfo.ownerId, { coOwners: tempInfo.coOwners });
                    
                    return message.reply({ content: `⭐ Added <@${targetUser.id}> as a co-owner.` });
                }
                else if (actionArg === 'remove') {
                    const targetUser = await fetchTargetMember(message.guild, message.mentions.users.first(), targetArg);
                    if (!targetUser) return message.reply({ content: '❌ Please mention a user or provide a valid user ID to remove.' });
                    
                    tempInfo.coOwners = tempInfo.coOwners.filter(id => id !== targetUser.id);
                    await updateTemporaryChannelSettings(client, message.guild.id, voiceChannel.id, tempInfo.ownerId, { coOwners: tempInfo.coOwners });
                    
                    return message.reply({ content: `🗑️ Removed <@${targetUser.id}> from co-owners.` });
                }
                else if (actionArg === 'list') {
                    if (tempInfo.coOwners.length === 0) return message.reply({ content: 'ℹ️ There are no co-owners assigned to this room.' });
                    const listTags = tempInfo.coOwners.map(id => `<@${id}>`).join(', ');
                    return message.reply({ content: `⭐ **Co-owners:** ${listTags}` });
                }
                else if (actionArg === 'clear') {
                    tempInfo.coOwners = [];
                    await updateTemporaryChannelSettings(client, message.guild.id, voiceChannel.id, tempInfo.ownerId, { coOwners: tempInfo.coOwners });
                    return message.reply({ content: '🧹 Co-owners list has been cleared.' });
                }
                else {
                    return message.reply({ content: '❌ Usage: `.v cowner add @User/ID`, `.v cowner remove @User/ID`, `.v cowner list`, or `.v cowner clear`.' });
                }
            }

            default:
                return message.reply({ content: '❌ Unknown subcommand. Check your welcome message for a list of valid commands.' });
        }
    }
});

// Client Ready Event & Command Registration
client.once('clientReady', async () => {
    console.log(`Logged in as ${client.user.tag} and fully operational!`);

    // Set Bot Presence Status
    client.user.setPresence({
        activities: [{ 
            name: '/setjointocreate', 
            type: ActivityType.Watching 
        }],
        status: 'online',
    });

    const rest = new REST({ version: '10' }).setToken(process.env.TOKEN);
    try {
        // 1. Register Global Commands
        await rest.put(
            Routes.applicationCommands(client.user.id),
            { body: commands }
        );
        console.log('✅ Global commands updated.');

        // 2. Clear old Guild Commands from all servers to prevent duplicates
        const guilds = await client.guilds.fetch();
        for (const [guildId] of guilds) {
            await rest.put(
                Routes.applicationGuildCommands(client.user.id, guildId),
                { body: [] }
            ).catch(err => console.error(`Failed to clear guild ${guildId}:`, err.message));
        }
        console.log('🧹 Old guild commands cleared successfully!');

    } catch (error) {
        console.error('Failed to register commands:', error);
    }
});

client.login(process.env.TOKEN);
