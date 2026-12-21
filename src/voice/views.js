import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { roomLocked } from './permissions.js';

const { Primary, Secondary, Success, Danger } = ButtonStyle;

export function buttons(channelId, items) {
    return new ActionRowBuilder().addComponents(items.map(([action, label, emoji, style = Secondary]) =>
        new ButtonBuilder()
            .setCustomId(`vc:${channelId}:${action}`)
            .setLabel(label)
            .setEmoji(emoji)
            .setStyle(style)
    ));
}

export function voicePanel(channelId) {
    const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('🎙️ Voice control panel')
        .setDescription([
            'Join this room to use the controls. Only you see the replies.',
            'The owner and co-owners can manage the room. Only the owner can transfer it or change co-owners.',
            'Anyone here can check **Info**. If the owner leaves, use **Claim** to take over.'
        ].join('\n\n'))
        .setFooter({ text: 'Type .v help for commands  •  Empty rooms are deleted automatically' });

    return {
        embeds: [embed],
        components: [
            buttons(channelId, [
                ['lock', 'Lock', '🔒', Primary], ['unlock', 'Unlock', '🔓'],
                ['hide', 'Hide', '🙈', Primary], ['unhide', 'Show', '👁️']
            ]),
            buttons(channelId, [
                ['name', 'Rename', '✏️'], ['limit', 'Limit', '👥'], ['status', 'Status', '💬']
            ]),
            buttons(channelId, [
                ['permit', 'Permit', '✅', Success], ['permitall', 'Permit all', '👋'],
                ['reject', 'Reject', '⛔', Danger], ['bl', 'Blacklist', '🚫']
            ]),
            buttons(channelId, [
                ['claim', 'Claim', '👑'], ['transfer', 'Transfer', '🔄'], ['cowner', 'Co-owners', '⭐']
            ]),
            buttons(channelId, [
                ['antiabuse', 'Anti-abuse', '🛡️', Primary], ['info', 'Info', '📊', Primary],
                ['reset', 'Reset', '↩️', Danger]
            ])
        ]
    };
}

export function commandGuide() {
    return new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('🎙️ Voice commands')
        .setDescription('Run these while connected to a temporary room. Use a mention or user ID for @user.')
        .addFields(
            { name: 'Access', value: '`.v lock` · `.v unlock` · `.v hide` · `.v unhide`\n`.v permit @user` · `.v permitall` (current members)' },
            { name: 'Settings', value: '`.v name <text>` · `.v status <text>` · `.v limit <0-99>` (0 is unlimited)\n`.v reset` restores default permissions and keeps the blacklist.' },
            { name: 'Moderation', value: '`.v reject @user` · `.v antiabuse`\n`.v bl add @user` · `.v bl remove @user` · `.v bl list` · `.v bl clear`' },
            { name: 'Ownership', value: '`.v owner` · `.v claim` · `.v transfer @user`\n`.v cowner add @user` · `.v cowner remove @user` · `.v cowner list` · `.v cowner clear`' },
            { name: 'Room tools', value: '`.v info` · `.v stats` · `.v panel` · `.v help`' }
        );
}

export function listMembers(ids) {
    const visible = ids.slice(0, 30).map(id => `<@${id}>`).join(', ');
    return ids.length > 30 ? `${visible} and ${ids.length - 30} more` : visible || 'None';
}

export function roomInfo(channel, room) {
    const everyone = channel.permissionsFor(channel.guild.roles.everyone);
    return new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`🎙️ ${channel.name}`)
        .addFields(
            { name: 'Owner', value: `<@${room.ownerId}>`, inline: true },
            { name: 'Co-owners', value: listMembers(room.coOwners), inline: true },
            { name: 'Capacity', value: `${channel.members.size} / ${channel.userLimit || 'Unlimited'}`, inline: true },
            { name: 'Locked', value: roomLocked(channel, room) ? 'Yes' : 'No', inline: true },
            { name: 'Visible to @everyone', value: everyone?.has('ViewChannel') ? 'Yes' : 'No', inline: true },
            { name: 'Anti-abuse', value: room.antiAbuse ? 'Enabled' : 'Disabled', inline: true },
            { name: 'Blacklisted', value: String(room.blacklist.length), inline: true },
            { name: 'Created', value: `<t:${Math.floor(room.createdAt / 1000)}:R>`, inline: true }
        )
        .setFooter({ text: `Channel ID ${channel.id}` });
}
