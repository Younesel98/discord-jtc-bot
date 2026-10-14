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
                // Enable anti-abuse by default for new rooms, or leave configurable
                await registerTemporaryChannel(client, guildId, tempChannel.id, member.id, triggerChannel.id);
                        
                // welcome message 
                try {
                    await tempChannel.send({
                        content: `👋 Welcome ${member}! You are the owner of this temporary voice channel.\n\n` +
                                 `**Available Commands:**\n` +
                                 `• \`.v limit [number]\` - Set user slot limit (0 for unlimited)\n` +
                                 `• \`.v lock\` - Lock the room (prevent new joins)\n` +
                                 `• \`.v unlock\` - Unlock the room\n` +
                                 `• \`.v hide\` - Hide the room from channel list\n` +
                                 `• \`.v unhide\` - Make the room visible again\n` +
                                 `• \`.v permit @User\` - Allow a specific user to join\n` +
                                 `• \`.v kick @User\` - Disconnect a user from the room\n` +
                                 `• \`.v antiabuse\` - Toggle anti-abuse protection against bypassers`
                    });
                } catch (msgError) {
                    console.error('Failed to send welcome message in temp channel:', msgError);
                }
               
            }


           // 1.5. ANTI-ABUSE CHECK
            if (newState.channelId && (!oldState.channelId || oldState.channelId !== newState.channelId)) {
                const tempInfo = await getTemporaryChannelInfo(client, guildId, newState.channelId);
                
                // Trigger only if antiAbuse is explicitly true and the joiner is NOT the room owner
                if (tempInfo && tempInfo.antiAbuse === true && member.id !== tempInfo.ownerId) {
                    const channel = newState.channel;
                    
                    // Check if the user had explicit Connect permission calculated by Discord
                    const memberPermissions = channel.permissionsFor(member);
                    const @everyonePermissions = channel.permissionsFor(guildId);
                    
                    // Check if channel is locked for @everyone or user limit is reached
                    const isLocked = !@everyonePermissions?.has(PermissionFlagsBits.Connect);
                    const isFull = channel.userLimit > 0 && channel.members.size > channel.userLimit;

                    if (isLocked || isFull) {
                        try {
                            // Disconnect member
                            await member.voice.disconnect();

                            // Deny future Connect permission for this specific bypasser
                            await channel.permissionOverwrites.edit(member.id, { Connect: false });

                            // Send notice in voice chat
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
