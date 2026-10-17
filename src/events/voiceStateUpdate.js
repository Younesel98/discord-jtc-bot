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
                // 1. Inherit initial permissions directly from the parent category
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

                // 2. Grant owner-specific management flags on top of category defaults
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

                // 3. Create the temporary voice channel with limit reset to 0 (Unlimited)
                const createdChannel = await guild.channels.create({
                    name: channelName,
                    type: 2, // GuildVoice
                    parent: parentCategory?.id,
                    userLimit: 0, // Always starts with Unlimited slots
                    permissionOverwrites: permissionOverwrites
                });

                // Move user to the created channel
                await member.voice.setChannel(createdChannel);

                // Register channel in database with completely clean default settings
                await registerTemporaryChannel(
                    client, 
                    guildId, 
                    createdChannel.id, 
                    member.id, 
                    newState.channel.id,
                    {
                        antiAbuse: false,
                        blacklist: [],
                        coOwners: []
                    }
                );

                // 4. Send Styled Welcome Embed
                const welcomeEmbed = new EmbedBuilder()
                    .setColor('#2B2D31')
                    .setAuthor({ 
                        name: `${member.user.username} - Voice Control Panel`, 
                        iconURL: member.user.displayAvatarURL({ dynamic: true }) 
                    })
                    .setTitle('🎙️ **Complete Room Control Guide**')
                    .setDescription(`Welcome <@${member.id}>! Your temporary channel is ready.\nUse the prefix \`.v\` with any command below in this chat to control your room.`)
                    .addFields(
                        { 
                            name: '🔒 **Access & Visibility**', 
                            value: '• `.v lock` / `.v unlock` — Lock/Unlock room\n• `.v hide` / `.v unhide` — Hide/Unhide room\n• `.v permit @user` — Allow specific user\n• `.v permitall` — Permit everyone currently inside', 
                            inline: false 
                        },
                        { 
                            name: '⚙️ **Room Customization**', 
                            value: '• `.v limit <0-99>` — Set user slot limit\n• `.v name <text>` — Change room name\n• `.v status <text>` — Set voice status text\n• `.v reset` — Reset permissions to default', 
                            inline: false 
                        },
                        { 
                            name: '🛡️ **Member Moderation**', 
                            value: '• `.v reject @user` — Disconnect/Reject user\n• `.v bl add/remove/clear @user` — Blacklist management\n• `.v antiabuse` — Toggle anti-abuse protection', 
                            inline: false 
                        },
                        { 
                            name: '👑 **Ownership & Sharing**', 
                            value: '• `.v cowner add/remove/list/clear @user` — Manage co-owners\n• `.v claim` — Claim ownership if owner left\n• `.v transfer @user` — Transfer room ownership\n• `.v owner` — Show current room owner', 
                            inline: false 
                        },
                        { 
                            name: '📊 **Information**', 
                            value: '• `.v info` (or `.v stats`) — View full channel statistics', 
                            inline: false 
                        }
                    )
                    .setFooter({ 
                        text: '✨ Channel automatically deletes when empty.', 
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
        // SCENARIO 2: User joined an existing Temporary Room -> Anti-Abuse Check
        // -------------------------------------------------------------
        if (newState.channel && !triggerChannelIds.includes(newState.channel.id)) {
            const tempInfo = await getTemporaryChannelInfo(client, guildId, newState.channel.id);
            
            if (tempInfo && tempInfo.antiAbuse) {
                const member = newState.member;
                
                // Never disconnect the primary owner
                if (tempInfo.ownerId !== member.id) {
                    const isCoOwner = tempInfo.coOwners?.includes(member.id);
                    const isBlacklisted = tempInfo.blacklist?.includes(member.id);
                    
                    const everyoneRole = newState.guild.roles.everyone;
                    const everyoneOverwrite = newState.channel.permissionOverwrites.cache.get(everyoneRole.id);

                    // Check room locked state (@everyone Connect denied)
                    const isLocked = everyoneOverwrite && everyoneOverwrite.deny.has(PermissionsBitField.Flags.Connect);

                    // Check room hidden state (@everyone ViewChannel denied)
                    const isHidden = everyoneOverwrite && everyoneOverwrite.deny.has(PermissionsBitField.Flags.ViewChannel);

                    // Check room limit state (channel is full)
                    const userLimit = newState.channel.userLimit;
                    const currentMembersCount = newState.channel.members.size;
                    const isFull = userLimit > 0 && currentMembersCount > userLimit;

                    // Check if user has explicit permission override
                    const userOverwrite = newState.channel.permissionOverwrites.cache.get(member.id);
                    const hasExplicitPermit = userOverwrite && userOverwrite.allow.has(PermissionsBitField.Flags.Connect);

                    // Disconnect IF: Blacklisted OR (Locked, Hidden, or Full AND user is not co-owner/permitted)
                    if (isBlacklisted || ((isLocked || isHidden || isFull) && !isCoOwner && !hasExplicitPermit)) {
                        const reason = isHidden ? 'hidden' : isLocked ? 'locked' : isFull ? 'full' : 'protected';

                        // Send alert message in the voice channel chat
                        const alertEmbed = new EmbedBuilder()
                            .setColor('#ED4245')
                            .setTitle('🛡️ Anti-Abuse Triggered')
                            .setDescription(`🚫 **${member.user.tag}** (<@${member.id}>) attempted to join your **${reason}** room but was blocked and disconnected.`)
                            .setTimestamp();

                        await newState.channel.send({ embeds: [alertEmbed] }).catch(() => {});

                        // Disconnect user
                        await member.voice.disconnect().catch(() => {});
                    }
                }
            }
        }

        // -------------------------------------------------------------
        // SCENARIO 3: User left a Temporary Room -> Delete if Empty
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
