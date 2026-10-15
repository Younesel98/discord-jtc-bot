import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { 
    getJoinToCreateConfig, 
    registerTemporaryChannel, 
    unregisterTemporaryChannel, 
    getTemporaryChannelInfo 
} from '../utils/database.js';

export default {
    name: 'voiceStateUpdate',
    async execute(oldState, newState, client) {
        const guildId = newState.guild.id;
        const member = newState.member;

        if (member?.user.bot) return;

        try {
            const config = await getJoinToCreateConfig(client, guildId);
            if (!config.enabled) return;

            // 1. USER JOINED A TRIGGER CHANNEL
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

               // Send updated welcome message and command list
                try {
                    await tempChannel.send({
                        content: `👋 Welcome ${member}! You are the owner of this temporary voice channel.\n\n` +
                                 `**Management Commands:**\n` +
                                 `• \`.v limit [number]\` - Set room limit (0 for unlimited)\n` +
                                 `• \`.v lock\` / \`.v unlock\` - Lock or unlock the room\n` +
                                 `• \`.v hide\` / \`.v unhide\` - Hide or unhide the room\n` +
                                 `• \`.v name [new name]\` - Change room name\n` +
                                 `• \`.v permit @User\` / \`.v permitall\` - Give join access\n` +
                                 `• \`.v kick @User\` - Disconnect a member\n` +
                                 `• \`.v claim\` - Claim room if old owner left\n` +
                                 `• \`.v transfer @User\` - Transfer ownership\n` +
                                 `• \`.v owner\` - View current owner\n` +
                                 `• \`.v reset\` - Reset channel permissions\n` +
                                 `• \`.v bl [add/remove/clear] @User\` - Manage blacklist\n` +
                                 `• \`.v cowner [add/remove/list/clear] @User\` - Manage co-owners\n` +
                                 `• \`.v antiabuse\` - Toggle anti-abuse protection`
                    });
                } catch (msgError) {
                    console.error('Failed to send welcome message in temp channel:', msgError);
                }
                
                
                catch (msgError) {
                    console.error('Failed to send welcome message in temp channel:', msgError);
                }
            }

            // 1.5. ANTI-ABUSE CHECK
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

            // 2. USER LEFT A CHANNEL (Cleanup empty rooms)
            if (oldState.channelId && !newState.channelId) {
                const tempInfo = await getTemporaryChannelInfo(client, guildId, oldState.channelId);
                if (tempInfo) {
                    const channel = await oldState.guild.channels.fetch(oldState.channelId).catch(() => null);

                    if (channel && channel.isVoiceBased() && channel.members.size === 0) {
                        await unregisterTemporaryChannel(client, guildId, channel.id);
                        await channel.delete('Empty temporary channel');
                    }
                }
            }

        } catch (error) {
            console.error('Error in Join-to-Create voice handler:', error);
        }
    }
};
