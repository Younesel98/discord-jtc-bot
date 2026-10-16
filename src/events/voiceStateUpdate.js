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

        if (!config || !config.enabled) return;

        const triggerChannelIds = config.triggerChannels || [];

        // -------------------------------------------------------------
        // SCENARIO 1: User joined a Trigger Channel -> Create Temporary Room
        // -------------------------------------------------------------
        if (newState.channel && triggerChannelIds.includes(newState.channel.id)) {
            const member = newState.member;
            const guild = newState.guild;
            const parentCategory = newState.channel.parent; // Parent category channel object

            const channelName = config.channelNameTemplate
                ? config.channelNameTemplate.replace('{username}', member.user.username)
                : `${member.user.username}'s VC`;

            try {
                // 1. Start with parent category permissions (if category exists)
                let permissionOverwrites = [];

                if (parentCategory) {
                    // Copy all role/user permission overwrites directly from the category
                    permissionOverwrites = parentCategory.permissionOverwrites.cache.map(overwrite => ({
                        id: overwrite.id,
                        type: overwrite.type,
                        allow: overwrite.allow.bitfield,
                        deny: overwrite.deny.bitfield
                    }));
                } else {
                    // Fallback default if not inside a category
                    permissionOverwrites.push({
                        id: guild.roles.everyone.id,
                        allow: ['Connect', 'Speak']
                    });
                }

                // 2. Add owner specific management permissions on top of category rules
                const existingOwnerOverwrite = permissionOverwrites.find(o => o.id === member.id);
                if (existingOwnerOverwrite) {
                    // Combine existing permissions with owner permissions
                    existingOwnerOverwrite.allow = Array.from(new Set([
                        ...existingOwnerOverwrite.allow,
                        'Connect', 'ManageChannels', 'MuteMembers', 'DeafenMembers', 'MoveMembers', 'ViewChannel'
                    ]));
                } else {
                    permissionOverwrites.push({
                        id: member.id,
                        allow: [
                            'Connect', 
                            'ManageChannels', 
                            'MuteMembers', 
                            'DeafenMembers', 
                            'MoveMembers', 
                            'ViewChannel'
                        ]
                    });
                }

                // 3. Create the temporary voice channel
                const createdChannel = await guild.channels.create({
                    name: channelName,
                    type: 2, // GuildVoice
                    parent: parentCategory?.id,
                    permissionOverwrites: permissionOverwrites
                });

                // Move user to the created channel
                await member.voice.setChannel(createdChannel);

                // Register channel in database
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
                if (oldState.channel.members.size === 0) {
                    await unregisterTemporaryChannel(client, guildId, oldState.channel.id);
                    await oldState.channel.delete().catch(err => {
                        console.error(`Failed to delete temporary channel ${oldState.channel.id}:`, err.message);
                    });
                }
            }
        }
    }
};
