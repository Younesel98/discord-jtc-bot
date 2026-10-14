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
            }

          // 2. USER LEFT A CHANNEL (Cleanup empty rooms)
            if (oldState.channelId && !newState.channelId) {
                const tempInfo = await getTemporaryChannelInfo(client, guildId, oldState.channelId);
                if (tempInfo) {
                    // FORCE FETCH: Get the fresh channel from Discord API to avoid stale cache after commands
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
