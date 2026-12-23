import { ChannelType } from 'discord.js';

export const openingRooms = new Set();
const recovering = new Set();
const retries = new Map();

function occupied(guild, id) {
    // A voice state can arrive before its GuildMember is cached.
    return guild.voiceStates.cache.some(state => state.channelId === id);
}

export async function removeIfEmpty(client, channel, { justCreated = false } = {}) {
    const { guild, id } = channel;
    if (!guild.available || !guild.voiceStates?.cache || channel.type !== ChannelType.GuildVoice || occupied(guild, id)) return;
    const lobby = justCreated ? null : await client.database.getGuildConfig(guild.id);
    if (lobby?.triggerChannels?.includes(id) || !guild.available || occupied(guild, id)) return;
    try {
        await channel.delete();
    } catch (error) {
        if (error.code !== 10003) throw error;
    }
    await client.database.removeRoom(guild.id, id);
}

// Retry a failed sweep twice. Never interpret missing permissions or a cache miss as deletion.
export function retryCleanup(guild, attempt = 0) {
    if (attempt >= 2 || retries.has(guild.id)) return;
    const timer = setTimeout(() => {
        retries.delete(guild.id);
        if (guild.client.isReady()) void recoverRooms(guild, attempt + 1);
    }, 30_000 * (attempt + 1));
    retries.set(guild.id, timer.unref());
}

export async function recoverRooms(guild, attempt = 0) {
    if (!guild.available || !guild.voiceStates?.cache || recovering.has(guild.id)) return;
    const { client } = guild;
    recovering.add(guild.id);
    try {
        const ids = await client.database.listRoomIds(guild.id);
        for (const id of ids) {
            if (!guild.available || !client.isReady()) return;
            if (openingRooms.has(id) || occupied(guild, id)) continue;
            try {
                const room = await client.database.getRoom(guild.id, id);
                if (!room?.ownerId) continue;
                const channel = guild.channels.cache.get(id) ?? await guild.channels.fetch(id, { force: true });
                if (channel?.guild.id === guild.id && client.isReady()) await removeIfEmpty(client, channel);
            } catch (error) {
                if (error.code === 10003) {
                    await client.database.removeRoom(guild.id, id);
                } else {
                    console.error('Could not reconcile voice room', id, error.code);
                    retryCleanup(guild, attempt);
                }
            }
        }
    } catch (error) {
        console.error('Could not load temporary rooms', guild.id, error.code);
        retryCleanup(guild, attempt);
    } finally {
        recovering.delete(guild.id);
    }
}

export async function forgetDeletedRoom(channel) {
    if (channel.type !== ChannelType.GuildVoice) return;
    const { guild, id } = channel;
    const db = guild.client.database;
    try {
        if (await db.getRoom(guild.id, id)) await db.removeRoom(guild.id, id);
    } catch (error) {
        console.error('Could not unregister deleted room', id, error.code);
        retryCleanup(guild);
    }
}
