import { 
    getJoinToCreateConfig, 
    getTemporaryChannelInfo, 
    registerTemporaryChannel, 
    unregisterTemporaryChannel 
} from '../utils/database.js';
import { PermissionsBitField, EmbedBuilder } from 'discord.js';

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
                    // Copy all role/user permission overwrites directly from the category safely
                    permissionOverwrites = parentCategory.permissionOverwrites.cache.map(overwrite => ({
                        id: overwrite.id,
                        type: overwrite.type,
                        allow: overwrite.allow,
                        deny: overwrite.deny
                    }));
                } else {
                    permissionOverwrites.push({
                        id: guild.roles.everyone.id,
                        allow: [PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak]
                    });
                }

                // 2. Add owner specific management permissions on top of category rules
                const ownerIndex = permissionOverwrites.findIndex(o => o.id === member.id);
                const ownerFlags = [
                    PermissionsBitField.Flags.Connect,
                    PermissionsBitField.Flags.ManageChannels,
                    PermissionsBitField.Flags.MuteMembers,
                    PermissionsBitField.Flags.DeafenMembers,
                    PermissionsBitField.Flags.MoveMembers,
                    PermissionsBitField.Flags.ViewChannel
                ];

                if (ownerIndex !== -1) {
                    const existingAllow = new PermissionsBitField(permissionOverwrites[ownerIndex].allow);
                    existingAllow.add(ownerFlags);
                    permissionOverwrites[ownerIndex].allow = existingAllow;
                } else {
                    permissionOverwrites.push({
                        id: member.id,
                        allow: ownerFlags
                    });
                }

                // 3. Create the temporary voice channel inheriting category restrictions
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

                // 4. Send Welcome / Command Guide Message in the Voice Channel Chat
                const welcomeEmbed = new EmbedBuilder()
                    .setColor('#5865F2')
                    .setAuthor({ name: `${member.user.username}'s Control Panel`, iconURL: member.user.displayAvatarURL({ dynamic: true }) })
                    .setTitle('🎛️ Temporary Voice Channel Controls')
                    .setDescription(`Welcome to your temporary room! Use the **.v** commands below in this chat to manage your channel:`)
                    .addFields(
                        { name: '🔒 Lock / Unlock', value: '`.v lock` / `.v unlock`', inline: true },
                        { name: '👁️ Hide / Unhide', value: '`.v hide` / `.v unhide`', inline: true },
                        { name: '👥 User Limit', value: '`.v limit <number>`', inline: true },
                        { name: '💬 Channel Status', value: '`.v status <text>`', inline: true },
                        { name: '✏️ Rename Room', value: '`.v name <new name>`', inline: true },
                        { name: '👑 Claim Room', value: '`.v claim`', inline: true },
                        { name: '⭐ Co-Owners', value: '`.v cowner add @user`', inline: true },
                        { name: '🚫 Blacklist', value: '`.v bl add @user`', inline: true }
                    )
                    .setFooter({ text: 'This channel will automatically delete when everyone leaves.' })
                    .setTimestamp();

                await createdChannel.send({
                    content: `<@${member.id}>`,
                    embeds: [welcomeEmbed]
                });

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
