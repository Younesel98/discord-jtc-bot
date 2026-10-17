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
            const parentCategory = newState.channel.parent;

            const channelName = config.channelNameTemplate
                ? config.channelNameTemplate.replace('{username}', member.user.username)
                : `${member.user.username}'s VC`;

            try {
                // 1. Start with parent category permissions
                let permissionOverwrites = [];

                if (parentCategory) {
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

                // 2. Add owner-specific permissions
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

                // 4. Send Styled Welcome / Command Guide Embed
                const welcomeEmbed = new EmbedBuilder()
                    .setColor('#2B2D31')
                    .setAuthor({ 
                        name: `${member.user.username} - Voice Control Panel`, 
                        iconURL: member.user.displayAvatarURL({ dynamic: true }) 
                    })
                    .setTitle('🎙️ **Temporary Room Interface**')
                    .setDescription(`Welcome <@${member.id}>! Your temporary channel is ready.\nUse the prefix \`.v\` followed by any command below in this chat to manage your room.`)
                    .addFields(
                        { 
                            name: '🔒 **Access Control**', 
                            value: '• `.v lock` — Lock the room\n• `.v unlock` — Unlock the room\n• `.v hide` — Hide the channel\n• `.v unhide` — Make channel visible', 
                            inline: false 
                        },
                        { 
                            name: '⚙️ **Room Settings**', 
                            value: '• `.v limit <0-99>` — Set user limit\n• `.v name <text>` — Change channel name\n• `.v status <text>` — Set voice status\n• `.v reset` — Reset permissions', 
                            inline: false 
                        },
                        { 
                            name: '👑 **Ownership & Management**', 
                            value: '• `.v cowner add/remove @user` — Manage co-owners\n• `.v bl add/remove @user` — Manage blacklist\n• `.v claim` — Claim empty owner spot\n• `.v transfer @user` — Transfer ownership', 
                            inline: false 
                        },
                        { 
                            name: '📊 **Information**', 
                            value: '• `.v info` — Display room stats & settings', 
                            inline: false 
                        }
                    )
                    .setFooter({ 
                        text: '✨ Channel automatically cleans up when everyone leaves.', 
                        iconURL: guild.iconURL({ dynamic: true }) 
                    })
                    .setTimestamp();

                await createdChannel.send({
                    content: `👋 Hey <@${member.id}>, welcome to your private room!`,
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
