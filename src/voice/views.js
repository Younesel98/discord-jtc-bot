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

const voiceTopics = {
    rooms: {
        title: '🎙️ Voice commands · Rooms',
        fields: [
            {
                name: 'Anyone in the room',
                value: [
                    '`.v help` Show all voice commands in chat.',
                    '`.v info` or `.v stats` Check the owner, co-owners, capacity, privacy and anti-abuse settings.'
                ].join('\n')
            },
            {
                name: 'Room owner and co-owners',
                value: [
                    '`.v panel` Repost the control buttons in the room’s chat.',
                    '`.v name Study group` Rename the room using up to 100 characters.',
                    '`.v status Back soon` Set the status shown below the room name.',
                    '`.v limit 5` Set the member limit from 1 to 99. Use `.v limit 0` for unlimited space.',
                    '`.v reset` Restore default permissions and clear custom permits and rejections. Keep the owner, co-owners and blacklist.'
                ].join('\n')
            }
        ]
    },
    access: {
        title: '🔐 Voice commands · Access',
        fields: [
            {
                name: 'Privacy · Room owner and co-owners',
                value: [
                    '`.v lock` Block ordinary joins while keeping explicit permits.',
                    '`.v unlock` Restore previous join permissions.',
                    '`.v hide` Hide the room from ordinary members.',
                    '`.v unhide` Restore previous visibility. The panel calls this **Show**.'
                ].join('\n')
            },
            {
                name: 'Entry · Room owner and co-owners',
                value: [
                    '`.v permit @user` Allow a member to see and join the room.',
                    '`.v permitall` Let current members rejoin. Skips bots and blacklisted members.',
                    '`.v reject @user` Disconnect someone in the room and deny re-entry until permitted or reset.',
                    '`.v antiabuse` Toggle automatic removal of blacklisted members and unpermitted joins to locked or full rooms. Channel managers are exempt.'
                ].join('\n')
            },
            {
                name: 'Blacklist · Room owner and co-owners',
                value: [
                    '`.v bl add @user` Block a member even after a room reset. Disconnect them if present.',
                    '`.v bl remove @user` Restore one member’s previous join permission.',
                    '`.v bl list` Show blocked members.',
                    '`.v bl clear` Clear the blacklist and restore previous join permissions.'
                ].join('\n')
            }
        ]
    },
    ownership: {
        title: '👑 Voice commands · Ownership',
        fields: [
            {
                name: 'Anyone in the room',
                value: [
                    '`.v owner` Find out who owns this room.',
                    '`.v claim` Take ownership after the owner leaves.'
                ].join('\n')
            },
            {
                name: 'Room owner only',
                value: [
                    '`.v transfer @user` Hand ownership to another member in the room. You give up ownership.',
                    '`.v cowner add @user` Share room controls without giving up ownership.',
                    '`.v cowner remove @user` Revoke one member’s co-owner controls.',
                    '`.v cowner list` Show the current co-owners.',
                    '`.v cowner clear` Remove all co-owners.'
                ].join('\n')
            }
        ]
    }
};

export function commandGuide(topic) {
    const page = voiceTopics[topic];
    return new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(page?.title ?? '🎙️ Voice commands')
        .setDescription('Join the lobby to create a room. Open its chat for buttons or type these commands while connected. Replace `@user` with a mention or user ID.')
        .addFields(page?.fields ?? Object.values(voiceTopics).flatMap(section => section.fields))
        .setFooter({ text: 'Text commands take effect immediately. Empty rooms close automatically.' });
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
