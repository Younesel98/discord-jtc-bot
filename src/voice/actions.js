import {
    changeAccess, changeBlacklist, changeOwner, editablePermissions,
    grantCoOwnerAccess, initialPermissions, restricted, setPermissions
} from './permissions.js';
import { commandGuide, listMembers, roomInfo, voicePanel } from './views.js';

const memberActions = new Set(['permit', 'reject', 'transfer', 'bl-add', 'cowner-add']);
const publicActions = new Set(['info', 'stats', 'owner', 'help', 'claim']);
const pending = new Map();

export async function roomAccess(member, channelId, action) {
    const channel = member?.voice?.channel;
    if (!channel || channel.id !== channelId) {
        return { error: 'Join this voice room before using its controls.' };
    }
    const room = await channel.client.database.getRoom(channel.guild.id, channelId);
    if (member.voice.channelId !== channelId) return { error: 'You have left this room.' };
    if (!room) return { error: 'This is not a registered temporary voice channel.' };
    room.blacklist ??= [];
    room.coOwners ??= [];
    if (room.ownerId !== member.id && !publicActions.has(action)) {
        if (action === 'transfer' || action.startsWith('cowner')) {
            return { error: 'Only the room owner can transfer ownership or manage co-owners.' };
        }
        if (!room.coOwners.includes(member.id) || room.blacklist.includes(member.id)) {
            return { error: 'Only the owner or co-owners can manage this room.' };
        }
    }
    return { channel, room };
}

// Serialize per room so simultaneous claims and list edits see the preceding result.
export async function runAction(member, channelId, action, value = '') {
    const last = pending.get(channelId) ?? Promise.resolve();
    const next = last.catch(() => {}).then(() => execute(member, channelId, action, value));
    pending.set(channelId, next);
    try {
        const result = await next;
        return typeof result === 'string' ? { content: result } : result;
    } finally {
        if (pending.get(channelId) === next) pending.delete(channelId);
    }
}

function parseUser(value) {
    return /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/.exec(value)?.slice(1).find(Boolean);
}

async function disconnectIfPresent(target, channel) {
    if (target.voice.channelId !== channel.id) return '';
    try {
        await target.voice.disconnect();
        return '';
    } catch (error) {
        console.error('Could not disconnect member:', error);
        return ' I could not disconnect them. Check my Move Members permission.';
    }
}

async function execute(member, channelId, action, value) {
    const { error, channel, room } = await roomAccess(member, channelId, action);
    if (error) return error;
    const { guild, client } = channel;
    const save = settings => client.database.updateRoom(guild.id, channel.id, room.ownerId, settings);

    // Submit multi-member changes in a single Discord request. If storage fails,
    // restore the previous permissions instead of confirming a partial update.
    async function applyPermissions(overwrites, settings = {}) {
        const previous = [...channel.permissionOverwrites.cache.values()];
        const coOwnerGrants = grantCoOwnerAccess(overwrites, { ...room, ...settings });
        const updated = await channel.permissionOverwrites.set([...overwrites.values()]);
        try {
            await save({ ...settings, coOwnerGrants });
            return updated;
        } catch (error) {
            await channel.permissionOverwrites.set(previous);
            throw error;
        }
    }

    function saveCoOwners(coOwners) {
        if (room.restrictions?.Connect || room.restrictions?.ViewChannel) {
            return applyPermissions(editablePermissions(channel, room), { coOwners });
        }
        return save({ coOwners });
    }

    const targetId = parseUser(value);
    let target;
    if (memberActions.has(action)) {
        if (!targetId) return 'Mention a member or provide a valid user ID.';
        target = await guild.members.fetch(targetId).catch(() => null);
        if (!target) return 'I could not find that member on this server.';
        if (member.voice.channelId !== channelId) return 'You have left this room.';
    }

    switch (action) {
        case 'help':
            return { embeds: [commandGuide()] };
        case 'panel':
            await channel.send(voicePanel(channel.id));
            return 'Posted a new control panel in the voice room chat.';
        case 'stats':
        case 'info':
            return { embeds: [roomInfo(channel, room)] };
        case 'owner':
            return `👑 This room belongs to <@${room.ownerId}>.`;
        case 'limit': {
            if (!/^\d{1,2}$/.test(value)) return 'Enter a whole number from 0 to 99.';
            const limit = Number(value);
            await channel.setUserLimit(limit);
            return limit ? `Room limit set to **${limit}**.` : 'Room limit removed.';
        }
        case 'name':
            if (!value || value.length > 100) return 'Enter a room name of 1–100 characters.';
            await channel.setName(value);
            return `Room renamed to **${value}**.`;
        case 'status':
            if (!value || value.length > 500) return 'Enter a voice status of 1–500 characters.';
            await client.rest.put(`/channels/${channel.id}/voice-status`, { body: { status: value } });
            return `Voice status set to **${value}**.`;
        case 'lock':
        case 'unlock':
        case 'hide':
        case 'unhide': {
            const access = action === 'lock' || action === 'unlock';
            const flag = access ? 'Connect' : 'ViewChannel';
            const restrict = action === 'lock' || action === 'hide';
            const { overwrites, settings } = changeAccess(channel, room, flag, restrict);
            const updated = await applyPermissions(overwrites, settings);
            if (restrict && !restricted(updated, flag)) {
                return 'Some roles still have access. Check the room permissions and try again.';
            }
            if (access) return restrict ? '🔒 Room locked.' : '🔓 Previous join permissions restored.';
            return restrict ? 'Room hidden from @everyone.' : 'Previous visibility restored.';
        }
        case 'permit':
        case 'permitall': {
            if (target && room.blacklist.includes(target.id)) return 'Remove this member from the blacklist first.';
            const overwrites = editablePermissions(channel, room);
            const users = target ? [target] : channel.members.values();
            for (const user of users) {
                if (target || (!user.user.bot && !room.blacklist.includes(user.id))) {
                    setPermissions(overwrites, user.id, { Connect: true, ViewChannel: true });
                }
            }
            await applyPermissions(overwrites);
            if (target) return `✅ Permitted <@${targetId}> to see and join this room.`;
            return 'Permitted all current members except bots and blacklisted users.';
        }
        case 'reject': {
            if (targetId === room.ownerId) return 'You cannot reject the room owner.';
            if (targetId === member.id) return 'You cannot reject yourself.';
            if (target.voice.channelId !== channel.id) return 'That member must be in this room.';
            const overwrites = editablePermissions(channel, room);
            setPermissions(overwrites, targetId, { Connect: false });
            await applyPermissions(overwrites);
            const warning = await disconnectIfPresent(target, channel);
            return `⛔ Rejected <@${targetId}> from this room.${warning}`;
        }
        case 'antiabuse':
            await save({ antiAbuse: !room.antiAbuse });
            return `🛡️ Anti-abuse protection **${room.antiAbuse ? 'disabled' : 'enabled'}**.`;
        case 'claim':
        case 'transfer': {
            const claiming = action === 'claim';
            const nextOwner = claiming ? member : target;
            if (claiming && channel.members.has(room.ownerId)) return 'The current owner is still in this room.';
            if (nextOwner.id === room.ownerId) return 'You already own this room.';
            if (nextOwner.voice.channelId !== channel.id) return 'The new owner must be in this room.';
            if (nextOwner.user.bot || room.blacklist.includes(nextOwner.id)) {
                return 'Bots and blacklisted members cannot own this room.';
            }
            const coOwners = room.coOwners.filter(id => id !== nextOwner.id && id !== room.ownerId);
            await applyPermissions(changeOwner(channel, room, nextOwner.id), {
                ownerId: nextOwner.id, coOwners
            });
            return claiming ? '👑 You claimed this room.' : `👑 Ownership transferred to <@${nextOwner.id}>.`;
        }
        case 'reset':
            await applyPermissions(initialPermissions(channel.parent, room.ownerId, room.blacklist), {
                blacklistConnect: {}, restrictions: {}
            });
            return 'Restored default permissions. The owner, co-owners and blacklist are unchanged.';
        case 'bl-list':
            return `**Blacklist** · ${listMembers(room.blacklist)}`;
        case 'bl-add':
        case 'bl-remove':
        case 'bl-clear': {
            if (action !== 'bl-clear' && !targetId) return 'Mention a member or provide a valid user ID.';
            if (action === 'bl-add' && targetId === room.ownerId) return 'You cannot blacklist the owner.';
            if (action === 'bl-add' && targetId === member.id) return 'You cannot blacklist yourself.';
            if (action === 'bl-remove' && !room.blacklist.includes(targetId)) return 'That member is not blacklisted.';
            const { overwrites, settings } = changeBlacklist(channel, room, action.slice(3), targetId);
            await applyPermissions(overwrites, settings);
            if (action === 'bl-clear') return 'Blacklist cleared and previous join permissions restored.';
            if (action === 'bl-remove') return `Removed <@${targetId}> from the blacklist.`;
            const warning = await disconnectIfPresent(target, channel);
            return `🚫 Blacklisted <@${targetId}>.${warning}`;
        }
        case 'cowner-list':
            return `**Co-owners** · ${listMembers(room.coOwners)}`;
        case 'cowner-clear':
            await saveCoOwners([]);
            return 'All co-owners removed.';
        case 'cowner-add':
        case 'cowner-remove': {
            if (!targetId) return 'Mention a member or provide a valid user ID.';
            const coOwners = new Set(room.coOwners);
            if (action === 'cowner-add') {
                if (targetId === room.ownerId) return 'You already own this room.';
                if (target.user.bot || room.blacklist.includes(targetId)) {
                    return 'Bots and blacklisted members cannot become co-owners.';
                }
                coOwners.add(targetId);
            } else if (!coOwners.delete(targetId)) {
                return 'That member is not a co-owner.';
            }
            await saveCoOwners([...coOwners]);
            return action === 'cowner-add' ? `⭐ Added <@${targetId}> as co-owner.` : `Removed <@${targetId}> as co-owner.`;
        }
        default:
            return 'Unknown command. Type `.v help` to see the voice commands.';
    }
}
