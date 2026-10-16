// Simple in-memory/JSON storage helper for Join-to-Create
const memoryDb = new Map();

// 1. Get Join-to-Create Configuration
export async function getJoinToCreateConfig(client, guildId) {
    return memoryDb.get(`guild:${guildId}:jtc_config`) || null;
}

// 2. Set/Save Join-to-Create Configuration
export async function setJoinToCreateConfig(client, guildId, config) {
    memoryDb.set(`guild:${guildId}:jtc_config`, config);
    return true;
}

// 3. Remove/Reset Join-to-Create Configuration
export async function removeJoinToCreateConfig(client, guildId) {
    memoryDb.delete(`guild:${guildId}:jtc_config`);
    return true;
}

// 4. Register Temporary Voice Channels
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

// 5. Update Temporary Voice Channel Settings
export async function updateTemporaryChannelSettings(client, guildId, channelId, ownerId, settings) {
    const data = memoryDb.get(`guild:${guildId}:jtc_rooms`) || {};
    if (data[channelId]) {
        data[channelId] = { ...data[channelId], ...settings };
        memoryDb.set(`guild:${guildId}:jtc_rooms`, data);
    }
    // Save globally per user so settings persist across room creations
    const userKey = `guild:${guildId}:user_settings:${ownerId}`;
    const userSettings = memoryDb.get(userKey) || { blacklist: [], coOwners: [] };
    if (settings.blacklist) userSettings.blacklist = settings.blacklist;
    if (settings.coOwners) userSettings.coOwners = settings.coOwners;
    memoryDb.set(userKey, userSettings);
    return true;
}

// 6. Unregister Temporary Channel
export async function unregisterTemporaryChannel(client, guildId, channelId) {
    const data = memoryDb.get(`guild:${guildId}:jtc_rooms`) || {};
    if (data[channelId]) {
        delete data[channelId];
        memoryDb.set(`guild:${guildId}:jtc_rooms`, data);
        return true;
    }
    return false;
}

// 7. Get Temporary Channel Info
export async function getTemporaryChannelInfo(client, guildId, channelId) {
    const data = memoryDb.get(`guild:${guildId}:jtc_rooms`) || {};
    return data[channelId] || null;
}
