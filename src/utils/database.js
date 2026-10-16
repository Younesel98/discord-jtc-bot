// Simple in-memory/JSON storage helper for Join-to-Create
const memoryDb = new Map();

export async function getJoinToCreateConfig(client, guildId) {
    return memoryDb.get(`guild:${guildId}:jtc_config`) || {
        enabled: true, // Enabled by default for testing
        triggerChannels: ['1559599810061926460'], // Default fallback if unconfigured
        categoryId: null,
        channelNameTemplate: "{username}'s Vc"
    };
}

export async function setJoinToCreateConfig(client, guildId, config) {
    memoryDb.set(`guild:${guildId}:jtc_config`, config);
    return true;
}

export async function registerTemporaryChannel(client, guildId, channelId, ownerId, triggerChannelId) {
    const data = memoryDb.get(`guild:${guildId}:jtc_rooms`) || {};
    const userSettings = memoryDb.get(`guild:${guildId}:user_settings:${ownerId}`) || {
        blacklist: [],
        coOwners: []
    };

    data[channelId] = {
        ownerId,
        triggerChannelId,
        antiAbuse: false,
        blacklist: userSettings.blacklist,
        coOwners: userSettings.coOwners,
        createdAt: Date.now()
    };
    memoryDb.set(`guild:${guildId}:jtc_rooms`, data);
    return true;
}

export async function updateTemporaryChannelSettings(client, guildId, channelId, ownerId, settings) {
    const data = memoryDb.get(`guild:${guildId}:jtc_rooms`) || {};
    if (data[channelId]) {
        data[channelId] = { ...data[channelId], ...settings };
        memoryDb.set(`guild:${guildId}:jtc_rooms`, data);
    }
    // Also save globally per user so it persists across new room creations
    const userKey = `guild:${guildId}:user_settings:${ownerId}`;
    const userSettings = memoryDb.get(userKey) || { blacklist: [], coOwners: [] };
    if (settings.blacklist) userSettings.blacklist = settings.blacklist;
    if (settings.coOwners) userSettings.coOwners = settings.coOwners;
    memoryDb.set(userKey, userSettings);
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
