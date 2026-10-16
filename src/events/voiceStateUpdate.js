import { 
    getJoinToCreateConfig, 
    getTemporaryChannelInfo, 
    registerTemporaryChannel, 
    unregisterTemporaryChannel 
} from '../utils/database.js';

export default {
    name: 'voiceStateUpdate',
    async execute(oldState, newState, client) {
        const guildId = newState.guild.id;
        const config = await getJoinToCreateConfig(client, guildId);

        // 1. Check if the Join-to-Create system is configured and enabled for this server
        if (!config || !config.enabled) return;

        const triggerChannelIds = config.triggerChannels || [];

        // -------------------------------------------------------------
        // SCENARIO 1: User joined a Trigger Channel -> Create Temporary Room
        // -------------------------------------------------------------
        if (newState.channel && triggerChannelIds.includes(newState.channel.id)) {
            const member = newState.member;
            const guild = newState.guild;
            const parentCategory = newState.channel.parentId;

            // Format default channel name: {username}'s VC
            const channelName = config.channelNameTemplate
                ? config.channelNameTemplate.replace('{username}', member.user.username)
                : `${member.user.username}'s VC`;

            try {
                // Create the temporary voice channel
                const createdChannel = await guild.channels.create({
                    name: channelName,
                    type: 2, // 2 = GuildVoice
                    parent: parentCategory,
                    permissionOverwrites: [
                        {
                            id: guild.roles.everyone.id,
                            allow: ['Connect', 'Speak']
                        },
                        {
                            id: member.id,
                            allow: [
                                'Connect', 
                                'ManageChannels', 
                                'MuteMembers', 
                                'DeafenMembers', 
                                'MoveMembers', 
                                'ViewChannel'
                            ]
                        }
                    ]
                });

                // Move the user into their new temporary voice room
                await member.voice.setChannel(createdChannel);

                // Save room information in database.json
                await registerTemporaryChannel(
                    client, 
                    guildId, 
                    createdChannel.id, 
                    member.id, 
                    newState.channel.id
                );

            } catch (error) {
                console.error('Failed to create Join-to-Create channel:', error);
            }
        }

        // -------------------------------------------------------------
        // SCENARIO 2: User left a Temporary Room -> Delete if Empty
        // -------------------------------------------------------------
        if (oldState.channel) {
            const tempInfo = await getTemporaryChannelInfo(client, guildId, oldState.channel.id);
            
            if (tempInfo) {
                // Check if there are no members remaining in the room
                if (oldState.channel.members.size === 0) {
                    // Unregister from database.json
                    await unregisterTemporaryChannel(client, guildId, oldState.channel.id);

                    // Delete the channel from the Discord server
                    await oldState.channel.delete().catch(err => {
                        console.error(`Failed to delete temporary channel ${oldState.channel.id}:`, err.message);
                    });
                }
            }
        }
    }
};
