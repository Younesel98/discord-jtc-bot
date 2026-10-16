import { ChannelType, PermissionFlagsBits, EmbedBuilder } from 'discord.js';
import { 
    getJoinToCreateConfig, 
    registerTemporaryChannel, 
    unregisterTemporaryChannel, 
    getTemporaryChannelInfo 
} from '../utils/database.js';

export default {
    name: 'voiceStateUpdate',
    async execute(oldState, newState, client) {
        const guildId = newState.guild.id || oldState.guild.id;
        const member = newState.member || oldState.member;

        if (member?.user.bot) return;

        try {
            const config = await getJoinToCreateConfig(client, guildId);
            if (!config.enabled) return;

            // ==========================================
            // 1. CLEANUP EMPTY ROOMS (Triggers whenever user LEAVES or MOVES from a VC)
            // ==========================================
            if (oldState.channelId && oldState.channelId !== newState.channelId) {
                const tempInfo = await getTemporaryChannelInfo(client, guildId, oldState.channelId);
                
                if (tempInfo) {
                    const oldChannel = await oldState.guild.channels.fetch(oldState.channelId).catch(() => null);

                    if (oldChannel && oldChannel.isVoiceBased() && oldChannel.members.size === 0) {
                        await unregisterTemporaryChannel(client, guildId, oldChannel.id);
                        await oldChannel.delete('Empty temporary channel').catch(() => null);
                    }
                }
            }

            // ==========================================
            // 2. USER JOINED A TRIGGER CHANNEL
            // ==========================================
            if (newState.channelId && config.triggerChannels?.includes(newState.channelId)) {
                const triggerChannel = newState.channel;
                
                const channelName = config.channelNameTemplate
                    .replace('{username}', member.user.username)
                    .replace('{displayName}', member.displayName);

                const tempChannel = await newState.guild.channels.create({
                    name: channelName,
                    type: ChannelType.GuildVoice,
                    parent: config.categoryId || triggerChannel.parentId,
                    permissionOverwrites: [
                        {
                            id: member.id,
                            allow: [
                                PermissionFlagsBits.Connect,
                                PermissionFlagsBits.ManageChannels,
                                PermissionFlagsBits.MuteMembers,
                                PermissionFlagsBits.DeafenMembers,
                                PermissionFlagsBits.MoveMembers
                            ]
                        },
                        {
                            id: newState.guild.id,
                            allow: [PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]
                        }
                    ]
                });

                await member.voice.setChannel(tempChannel);
                await registerTemporaryChannel(client, guildId, tempChannel.id, member.id, triggerChannel.id);

                // Send welcome embed
                try {
                    const welcomeEmbed = new EmbedBuilder()
                        .setColor('#5865F2')
                        .setAuthor({ 
                            name: 'Voice Channel Controls', 
                            iconURL: member.user.displayAvatarURL({ dynamic: true }) 
                        })
                        .setTitle('✨ Temporary Room Created')
                        .setDescription(
                            `Welcome <@${member.id}>! You are the **owner** of this voice channel.\n` +
                            `Use the prefix \`.v\` to control and manage your room.`
                        )
                        .addFields(
                            {
                                name: '🔒 **Access Control**',
                                value: 
                                    '` .v lock ` ➔ Lock the voice channel\n' +
                                    '` .v unlock ` ➔ Unlock the voice channel\n' +
                                    '` .v hide ` ➔ Hide channel from list\n' +
                                    '` .v unhide ` ➔ Make channel visible\n' +
                                    '` .v limit <#>` ➔ Set member slot limit',
                                inline: false
                            },
                            {
                                name: '👥 **User Management**',
                                value: 
                                    '` .v permit @user ` ➔ Grant join access\n' +
                                    '` .v permitall ` ➔ Permit all current members\n' +
                                    '` .v kick @user ` ➔ Kick user out of channel\n' +
                                    '` .v bl add/remove/clear ` ➔ Manage room blacklist',
                                inline: false
                            },
                            {
                                name: '👑 **Ownership & Administration**',
                                value: 
                                    '` .v claim ` ➔ Claim room if owner leaves\n' +
                                    '` .v transfer @user ` ➔ Transfer room ownership\n' +
                                    '` .v cowner add/remove ` ➔ Manage co-owners\n' +
                                    '` .v owner ` ➔ Display current owner',
                                inline: false
                            },
                            {
                                name: '⚙️ **Settings & Security**',
                                value: 
                                    '` .v name <text>` ➔ Rename your channel\n' +
                                    '` .v status <text>` ➔ Set voice channel status\n' +
                                    '` .v info / stats ` ➔ View channel details & stats\n' +
                                    '` .v antiabuse ` ➔ Toggle bypass disconnect protection\n' +
                                    '` .v reset ` ➔ Reset channel permissions to default',
                                inline: false
                            }
                        )
                        .setFooter({ text: '💡 Blacklist & Co-Owners persist automatically across your new rooms!' })
                        .setTimestamp();

                    await tempChannel.send({
                        content: `👋 Hey <@${member.id}>, your room is ready!`,
                        embeds: [welcomeEmbed]
                    });
                } catch (msgError) {
                    console.error('Failed to send welcome message in temp channel:', msgError);
                }
            }

            // ==========================================
            // 3. ANTI-ABUSE CHECK
            // ==========================================
            if (newState.channelId && (!oldState.channelId || oldState.channelId !== newState.channelId)) {
                const tempInfo = await getTemporaryChannelInfo(client, guildId, newState.channelId);
                
                if (tempInfo && tempInfo.antiAbuse && member.id !== tempInfo.ownerId) {
                    const channel = newState.channel;
                    const everyoneRole = newState.guild.roles.everyone;
                    const everyonePermissions = channel.permissionsFor(everyoneRole);
                    
                    const isLocked = !everyonePermissions?.has(PermissionFlagsBits.Connect);
                    const isFull = channel.userLimit > 0 && channel.members.size > channel.userLimit;

                    if (isLocked || isFull) {
                        try {
                            await member.voice.disconnect();
                            await channel.permissionOverwrites.edit(member.id, { Connect: false });
                            await channel.send(
                                `⚠️ **Anti-Abuse Action:** ${member} attempted to join while the room was **${isLocked ? 'locked' : 'full'}** using elevated permissions and was disconnected.`
                            );
                        } catch (err) {
                            console.error('Failed to disconnect bypass user:', err);
                        }
                    }
                }
            }

        } catch (error) {
            console.error('Error in Join-to-Create voice handler:', error);
        }
    }
};
