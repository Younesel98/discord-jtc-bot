// Simple in-memory/JSON storage helper for Join-to-Create
const memoryDb = new Map();

export async function getJoinToCreateConfig(client, guildId) {
    return memoryDb.get(`guild:${guildId}:jtc_config`) || {
        enabled: true, // Enabled by default for testing
        triggerChannels: [], // Add your trigger channel IDs here or via setup
        categoryId: null,
        channelNameTemplate: "{username}'s Room"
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
