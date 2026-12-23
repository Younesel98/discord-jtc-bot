import { OverwriteType, PermissionOverwrites } from 'discord.js';

const ownerGrants = {
    ViewChannel: true, Connect: true, ManageChannels: true,
    MuteMembers: true, DeafenMembers: true, MoveMembers: true
};

function permissionValue(overwrite, flag) {
    if (overwrite?.deny.has(flag, false)) return false;
    if (overwrite?.allow.has(flag, false)) return true;
    return null;
}

function categoryValue(channel, id, flag) {
    return permissionValue(channel.parent?.permissionOverwrites.cache.get(id), flag);
}

// Work on a copy. Discord caches immutable bitfields, including for uncached members.
export function setPermissions(overwrites, id, changes, type = OverwriteType.Member) {
    const { allow, deny } = PermissionOverwrites.resolveOverwriteOptions(changes, overwrites.get(id));
    if (!allow.bitfield && !deny.bitfield) {
        overwrites.delete(id);
    } else {
        overwrites.set(id, { id, type, allow, deny });
    }
}

export function initialPermissions(parent, ownerId, blacklist = []) {
    const overwrites = new Map(parent?.permissionOverwrites.cache);
    setPermissions(overwrites, ownerId, ownerGrants);
    for (const id of blacklist) {
        if (id !== ownerId) setPermissions(overwrites, id, { Connect: false });
    }
    return overwrites;
}

// Remove the temporary co-owner grants before editing. A permit, rejection,
// blacklist entry or transfer should operate on the original member rules.
export function editablePermissions(channel, room) {
    const overwrites = new Map(channel.permissionOverwrites.cache);
    for (const [id, flags] of Object.entries(room.coOwnerGrants ?? {})) {
        for (const flag of flags) {
            if (permissionValue(overwrites.get(id), flag) === true) {
                setPermissions(overwrites, id, { [flag]: null });
            }
        }
    }
    return overwrites;
}

// Only fill unset flags. Explicit denies and independent permits survive
// demotion, unlock, unhide and switching ownership.
export function grantCoOwnerAccess(overwrites, room) {
    const grants = {};
    for (const id of room.coOwners) {
        if (room.blacklist.includes(id) || id === room.ownerId) continue;
        for (const flag of ['Connect', 'ViewChannel']) {
            if (!room.restrictions?.[flag] || permissionValue(overwrites.get(id), flag) !== null) continue;
            setPermissions(overwrites, id, { [flag]: true });
            (grants[id] ??= []).push(flag);
        }
    }
    return grants;
}

// Unsynced rooms can have different overwrites from their current category.
function ordinaryGrant(channel, rule, flag) {
    if (rule.type !== OverwriteType.Role || rule.id === channel.guild.id || !rule.allow.has(flag, false)) return false;
    const role = channel.guild.roles.cache.get(rule.id);
    return !role?.permissions.has('ManageChannels') && role?.tags?.botId !== channel.guild.client.user.id;
}

export function restricted(channel, flag) {
    const rules = channel.permissionOverwrites.cache;
    return permissionValue(rules.get(channel.guild.id), flag) === false &&
        !rules.some(rule => ordinaryGrant(channel, rule, flag));
}

export function changeAccess(channel, room, flag, restrict) {
    const { guild } = channel;
    const overwrites = editablePermissions(channel, room);
    const restrictions = { ...room.restrictions };
    const everyone = guild.roles.everyone.id;
    const affected = restrictions[flag] ?? { roles: [] };
    if (restrict && !restrictions[flag]) {
        affected.everyone = permissionValue(overwrites.get(everyone), flag);
    }
    // Older saved locks had no snapshot of the original @everyone overwrite.
    const hasSnapshot = Object.hasOwn(affected, 'everyone');
    const original = hasSnapshot ? affected.everyone : categoryValue(channel, everyone, flag);
    const value = restrict ? false : original;
    setPermissions(overwrites, everyone, { [flag]: value }, OverwriteType.Role);

    if (restrict) {
        for (const rule of channel.permissionOverwrites.cache.values()) {
            if (!ordinaryGrant(channel, rule, flag)) continue;
            setPermissions(overwrites, rule.id, { [flag]: null }, OverwriteType.Role);
            if (!affected.roles.includes(rule.id)) affected.roles.push(rule.id);
        }
        // Keep the bot able to receive commands and undo the change.
        const me = guild.members.me;
        const permissions = me && channel.permissionsFor(me);
        if (permissions?.has(flag) && !permissions.has('Administrator') &&
            permissionValue(overwrites.get(me.id), flag) === null) {
            setPermissions(overwrites, me.id, { [flag]: true });
            affected.botId = me.id;
        }
        restrictions[flag] = affected;
    } else {
        for (const id of affected.roles) {
            if (!guild.roles.cache.has(id) || permissionValue(overwrites.get(id), flag) !== null) continue;
            const previous = hasSnapshot ? true : categoryValue(channel, id, flag);
            setPermissions(overwrites, id, { [flag]: previous }, OverwriteType.Role);
        }
        if (affected.botId && permissionValue(overwrites.get(affected.botId), flag) === true) {
            setPermissions(overwrites, affected.botId, { [flag]: hasSnapshot ? null : categoryValue(channel, affected.botId, flag) });
        }
        delete restrictions[flag];
    }
    return { overwrites, settings: { restrictions } };
}

export function changeOwner(channel, room, nextId) {
    const overwrites = editablePermissions(channel, room);
    const previousId = room.ownerId;
    const restore = {};
    for (const flag of Object.keys(ownerGrants)) {
        restore[flag] = categoryValue(channel, previousId, flag);
    }
    setPermissions(overwrites, previousId, restore);
    setPermissions(overwrites, nextId, ownerGrants);
    return overwrites;
}

// Record the original Connect setting only once. Clearing a ban must leave
// unrelated overwrites (including category restrictions) intact.
export function changeBlacklist(channel, room, action, targetId) {
    const overwrites = editablePermissions(channel, room);
    const blacklist = new Set(room.blacklist);
    const previous = { ...room.blacklistConnect };
    if (action === 'add') {
        if (!blacklist.has(targetId)) {
            previous[targetId] = permissionValue(overwrites.get(targetId), 'Connect');
        }
        blacklist.add(targetId);
        setPermissions(overwrites, targetId, { Connect: false });
    } else {
        const ids = action === 'clear' ? [...blacklist] : [targetId];
        for (const id of ids) {
            if (!blacklist.delete(id)) continue;
            // Legacy records have no saved Connect setting.
            const connect = Object.hasOwn(previous, id) ? previous[id] : categoryValue(channel, id, 'Connect');
            setPermissions(overwrites, id, { Connect: connect });
            delete previous[id];
        }
    }
    return {
        overwrites,
        settings: { blacklist: [...blacklist], blacklistConnect: previous }
    };
}

export function roomLocked(channel, room) {
    const everyoneId = channel.guild.roles.everyone.id;
    return restricted(channel, 'Connect') && (Boolean(room.restrictions?.Connect) || categoryValue(channel, everyoneId, 'Connect') !== false);
}
