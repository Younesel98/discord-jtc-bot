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
            }

            // 1.5. ANTI-ABUSE CHECK (When someone joins a temporary channel)
            if (newState.channelId && (!oldState.channelId || oldState.channelId !== newState.channelId)) {
                const tempInfo = await getTemporaryChannelInfo(client, guildId, newState.channelId);
                
                // If anti-abuse is enabled for this room and the joiner is NOT the owner
                if (tempInfo && tempInfo.antiAbuse && member.id !== tempInfo.ownerId) {
                    const channel = newState.channel;
                    const everyoneOverwrite = channel.permissionOverwrites.cache.get(guildId);
                    
                    const isLocked = everyoneOverwrite?.deny.has(PermissionFlagsBits.Connect) || everyoneOverwrite?.connect === false;
                    const isFull = channel.userLimit > 0 && channel.members.size > channel.userLimit;

                    // If they bypassed a lock or a full channel using role power / admin override
                    if (isLocked || isFull) {
                        try {
                            await member.voice.disconnect();
                            await channel.send(`⚠️ **Anti-Abuse Triggered:** ${member} tried to join using role/admin power while the room was **${isLocked ? 'locked' : 'full'}** and was automatically disconnected!`);
                        } catch (err) {
                            console.error('Failed to execute anti-abuse disconnect:', err);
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
