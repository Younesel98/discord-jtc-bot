
import fs from 'fs';
import path from 'path';

// Uses Railway's persistent volume (/data) if available, or current folder locally
const DATA_DIR = path.join(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) { fs.mkdirSync(DATA_DIR, { recursive: true }); }
const filePath = path.join(DATA_DIR, 'database.json');

// Ensure directory exists
if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Ensure database file exists
if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify({ guilds: {}, temporaryChannels: {} }, null, 2));
}

// Helper to safely read database
function readDB() {
    try {
        if (!fs.existsSync(filePath)) return { guilds: {}, temporaryChannels: {} };
        const data = fs.readFileSync(filePath, 'utf8');
        return JSON.parse(data);
    } catch (err) {
        console.error('[Database Read Error]:', err.message);
        return { guilds: {}, temporaryChannels: {} };
    }
}

// Helper to safely write database
function writeDB(data) {
    try {
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
    } catch (err) {
        console.error('[Database Write Error]:', err.message);
    }
}

// --- GUILD CONFIGURATIONS ---

export async function getGuildConfig(guildId) {
    const db = readDB();
    return db.guilds?.[guildId] || null;
}

export async function getJoinToCreateConfig(client, guildId) {
    return await getGuildConfig(guildId);
}

export async function setJoinToCreateConfig(client, guildId, config) {
    const db = readDB();
    if (!db.guilds) db.guilds = {};
    
    db.guilds[guildId] = {
        ...db.guilds[guildId],
        ...config
    };
    
    writeDB(db);
    console.log(`[Database] Configuration saved for guild ${guildId} at ${filePath}`);
}

export async function removeJoinToCreateConfig(client, guildId) {
    const db = readDB();
    if (db.guilds?.[guildId]) {
        delete db.guilds[guildId];
        writeDB(db);
        console.log(`[Database] Configuration removed for guild ${guildId}`);
    }
}

// --- TEMPORARY CHANNELS ---

export async function getTemporaryChannelInfo(client, guildId, channelId) {
    const db = readDB();
    const tempChannels = db.temporaryChannels?.[guildId] || {};
    return tempChannels[channelId] || null;
}

export async function addTemporaryChannel(client, guildId, channelId, ownerId, settings = {}) {
    const db = readDB();
    if (!db.temporaryChannels) db.temporaryChannels = {};
    if (!db.temporaryChannels[guildId]) db.temporaryChannels[guildId] = {};

    db.temporaryChannels[guildId][channelId] = {
        ownerId,
        coOwners: settings.coOwners || [],
        blacklist: settings.blacklist || [],
        antiAbuse: settings.antiAbuse || false,
        createdAt: Date.now()
    };

    writeDB(db);
}

export async function registerTemporaryChannel(client, guildId, channelId, ownerId, settings = {}) {
    return await addTemporaryChannel(client, guildId, channelId, ownerId, settings);
}

export async function removeTemporaryChannel(client, guildId, channelId) {
    const db = readDB();
    if (db.temporaryChannels?.[guildId]?.[channelId]) {
        delete db.temporaryChannels[guildId][channelId];
        writeDB(db);
    }
}

// Alias to fix the import error in voiceStateUpdate.js
export async function unregisterTemporaryChannel(client, guildId, channelId) {
    return await removeTemporaryChannel(client, guildId, channelId);
}

export async function updateTemporaryChannelSettings(client, guildId, channelId, ownerId, newSettings) {
    const db = readDB();
    if (db.temporaryChannels?.[guildId]?.[channelId]) {
        db.temporaryChannels[guildId][channelId] = {
            ...db.temporaryChannels[guildId][channelId],
            ...newSettings
        };
        writeDB(db);
    }
}

export { filePath };
