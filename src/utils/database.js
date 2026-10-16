import path from 'path';
import fs from 'fs';

// Automatically points to Railway's persistent volume if deployed, or locally if testing
const DATA_DIR = fs.existsSync('/data') ? '/data' : './';
const filePath = path.join(DATA_DIR, 'database.json');
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = path.join(__dirname, '../../database.json');

// Helper to read database safely
function readDatabase() {
    try {
        if (!fs.existsSync(dbPath)) {
            const initialData = { guilds: {}, temporaryChannels: {} };
            fs.writeFileSync(dbPath, JSON.stringify(initialData, null, 2));
            return initialData;
        }
        const data = fs.readFileSync(dbPath, 'utf8');
        const parsed = JSON.parse(data);
        if (!parsed.guilds) parsed.guilds = {};
        if (!parsed.temporaryChannels) parsed.temporaryChannels = {};
        return parsed;
    } catch (err) {
        console.error('Error reading database, resetting:', err);
        return { guilds: {}, temporaryChannels: {} };
    }
}

// Helper to write database safely
function writeDatabase(data) {
    try {
        fs.writeFileSync(dbPath, JSON.stringify(data, null, 2));
    } catch (err) {
        console.error('Error writing database:', err);
    }
}

export async function getJoinToCreateConfig(client, guildId) {
    const db = readDatabase();
    if (!db.guilds[guildId]) {
        db.guilds[guildId] = { enabled: false, triggerChannels: [], channelNameTemplate: "{username}'s VC" };
        writeDatabase(db);
    }
    return db.guilds[guildId];
}

export async function setJoinToCreateConfig(client, guildId, settings) {
    const db = readDatabase();
    db.guilds[guildId] = {
        enabled: settings.enabled ?? true,
        triggerChannels: settings.triggerChannels || [],
        channelNameTemplate: settings.channelNameTemplate || "{username}'s VC"
    };
    writeDatabase(db);
}

export async function updateJoinToCreateConfig(client, guildId, settings) {
    const db = readDatabase();
    if (!db.guilds[guildId]) {
        db.guilds[guildId] = { enabled: false, triggerChannels: [], channelNameTemplate: "{username}'s VC" };
    }
    db.guilds[guildId] = { ...db.guilds[guildId], ...settings };
    writeDatabase(db);
}

export async function removeJoinToCreateConfig(client, guildId) {
    const db = readDatabase();
    if (db.guilds[guildId]) {
        delete db.guilds[guildId];
        writeDatabase(db);
    }
}

export async function getTemporaryChannelInfo(client, guildId, channelId) {
    const db = readDatabase();
    return db.temporaryChannels?.[channelId] || null;
}

export async function registerTemporaryChannel(client, guildId, channelId, ownerId, triggerId) {
    const db = readDatabase();
    db.temporaryChannels[channelId] = {
        guildId,
        ownerId,
        triggerId,
        coOwners: [],
        blacklist: [],
        antiAbuse: false,
        createdAt: Date.now()
    };
    writeDatabase(db);
}

export async function unregisterTemporaryChannel(client, guildId, channelId) {
    const db = readDatabase();
    if (db.temporaryChannels[channelId]) {
        delete db.temporaryChannels[channelId];
        writeDatabase(db);
    }
}

export async function updateTemporaryChannelSettings(client, guildId, channelId, ownerId, settings) {
    const db = readDatabase();
    if (db.temporaryChannels[channelId]) {
        db.temporaryChannels[channelId] = { ...db.temporaryChannels[channelId], ...settings };
        writeDatabase(db);
    }
}
