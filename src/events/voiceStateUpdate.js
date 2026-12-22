import { ChannelType, PermissionFlagsBits } from 'discord.js';
import {
    getJoinToCreateConfig, getTemporaryChannelInfo,
    registerTemporaryChannel, unregisterTemporaryChannel
} from '../utils/database.js';
import { initialPermissions, roomLocked } from '../voice/permissions.js';
import { voicePanel } from '../voice/views.js';

async function removeIfEmpty(client, channel) {
    if (channel.members.size) return;
    try {
        await channel.delete();
    } catch (error) {
        // Keep the registration if Discord still has the room.
        if (error.code !== 10003) throw error;
    }
    await unregisterTemporaryChannel(client, channel.guild.id, channel.id);
}

async function createRoom(client, trigger, member, config) {
    const { guild, parent } = trigger;
    const template = config.channelNameTemplate || "{username}'s VC";
    const room = await guild.channels.create({
        name: template.replace('{username}', () => member.displayName).slice(0, 100),
        type: ChannelType.GuildVoice,
        parent: parent?.id,
        userLimit: 0,
        permissionOverwrites: [...initialPermissions(parent, member.id).values()]
    });

    try {
        // Register before moving. The move itself generates another voice event.
        await registerTemporaryChannel(client, guild.id, room.id, member.id);
        if (member.voice.channelId !== trigger.id) {
            await removeIfEmpty(client, room);
            return;
        }
        await member.voice.setChannel(room);
    } catch (error) {
        await removeIfEmpty(client, room);
        throw error;
    }

    await room.send({
        content: `Welcome <@${member.id}>! Your room is ready.`,
        allowedMentions: { users: [member.id] },
        ...voicePanel(room.id)
    });
}

async function protectRoom(client, channel, member) {
    const room = await getTemporaryChannelInfo(client, channel.guild.id, channel.id);
    if (!room?.antiAbuse || member.id === room.ownerId) return;
    // Check effective permissions here, including role grants, administrators
    // and the server owner. Room controls must not eject channel moderators.
    if (channel.permissionsFor(member)?.has(PermissionFlagsBits.ManageChannels)) return;

    const permitted = room.coOwners?.includes(member.id) ||
        channel.permissionOverwrites.cache.get(member.id)?.allow.has(PermissionFlagsBits.Connect, false);
    const full = channel.userLimit > 0 && channel.members.size > channel.userLimit;
    const blocked = room.blacklist?.includes(member.id) || (!permitted && (full || roomLocked(channel, room)));
    if (!blocked || member.voice.channelId !== channel.id) return;

    await member.voice.disconnect();
    await channel.send({
        content: `🛡️ Anti-abuse disconnected <@${member.id}> from this room.`,
        allowedMentions: { parse: [] }
    });
}

export default {
    name: 'voiceStateUpdate',
    async execute(oldState, newState, client) {
        const previous = oldState.channel;
        const current = newState.channel;
        // Mute, deafen, camera and stream changes are not joins or departures.
        if ((oldState.channelId ?? previous?.id) === (newState.channelId ?? current?.id)) return;

        const member = newState.member;
        if (previous && !previous.members.size) {
            try {
                const room = await getTemporaryChannelInfo(client, previous.guild.id, previous.id);
                if (room) await removeIfEmpty(client, previous);
            } catch (error) {
                console.error('Could not clean up temporary room:', error);
            }
        }

        if (!current || !member || member.voice.channelId !== current.id) return;
        try {
            const config = await getJoinToCreateConfig(client, current.guild.id);
            if (config?.enabled && config.triggerChannels?.includes(current.id)) {
                if (!member.user.bot) await createRoom(client, current, member, config);
            } else {
                await protectRoom(client, current, member);
            }
        } catch (error) {
            console.error('Voice room join failed:', error);
        }
    }
};
