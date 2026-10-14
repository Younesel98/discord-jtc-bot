// Simple in-memory/JSON storage helper for Join-to-Create
const memoryDb = new Map();

export async function getJoinToCreateConfig(client, guildId) {
    return memoryDb.get(`guild:${guildId}:jtc_config`) || {
        enabled: true, // Enabled by default for testing
        triggerChannels: ['1559599810061926460'], // Replace with your actual copied ID
        categoryId: ['1344260014889504798'],
        channelNameTemplate: "{username}'s Vc"
    };
}

export async function registerTemporaryChannel(client, guildId, channelId, ownerId, triggerChannelId) {
    const data = memoryDb.get(`guild:${guildId}:jtc_rooms`) || {};
    data[channelId] = {
        ownerId,
        triggerChannelId,
        antiAbuse: false,
        createdAt: Date.now()
    };
    memoryDb.set(`guild:${guildId}:jtc_rooms`, data);
    return true;
}

export async function unregisterTemporaryChannel(client, guildId, channelId) {
    const data = memoryDb.get(`guild:${guildId}:jtc_rooms`) || {};
    if (data[channelId]) {
        delete data[channelId];
        memoryDb.set(`guild:${guildId}:jtc_rooms`, data);
        return true;
    }
    return false;
}

export async function getTemporaryChannelInfo(client, guildId, channelId) {
    const data = memoryDb.get(`guild:${guildId}:jtc_rooms`) || {};
    return data[channelId] || null;
}
