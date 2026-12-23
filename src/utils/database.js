import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openMysqlStore } from './mysqlStore.js';

const projectDir = fileURLToPath(new URL('../../', import.meta.url));

function readFile(filePath) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

// Keep the existing file layout and atomic rename for local installations.
function openFileStore(filePath) {
    const collections = new Map([['lobby', 'guilds'], ['verification', 'verification']]);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    if (!fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, JSON.stringify({ guilds: {}, temporaryChannels: {} }), { flag: 'wx' });
    }

    return {
        name: 'database.json',
        filePath,
        async close() {},
        async listRoomIds(guildId) {
            return Object.keys(readFile(filePath).temporaryChannels?.[guildId] ?? {});
        },
        async get(guildId, key) {
            const db = readFile(filePath);
            const collection = collections.get(key);
            const value = collection ? db[collection]?.[guildId] : db.temporaryChannels?.[guildId]?.[key];
            return value ?? null;
        },
        async change(guildId, key, update) {
            const db = readFile(filePath);
            const collection = collections.get(key);
            db.temporaryChannels ??= {};
            const records = collection ? (db[collection] ??= {}) : (db.temporaryChannels[guildId] ??= {});
            const id = collection ? guildId : key;
            const next = update(records[id] ?? null);
            if (next === null) delete records[id];
            else records[id] = next;

            const tempPath = filePath + '.tmp';
            fs.writeFileSync(tempPath, JSON.stringify(db, null, 2));
            fs.renameSync(tempPath, filePath);
        }
    };
}

export async function openDatabase({ dataDir, mysql } = {}) {
    const dir = path.resolve(projectDir, dataDir || (fs.existsSync('/data') ? '/data' : '.'));
    const filePath = path.join(dir, 'database.json');
    const store = mysql
        ? await openMysqlStore(mysql, () => fs.existsSync(filePath) ? readFile(filePath) : null)
        : openFileStore(filePath);

    return {
        name: store.name,
        filePath: store.filePath,
        close: store.close,
        getGuildConfig: guildId => store.get(guildId, 'lobby'),
        setGuildConfig: (guildId, config) => store.change(guildId, 'lobby', saved => ({ ...saved, ...config })),
        removeGuildConfig: guildId => store.change(guildId, 'lobby', () => null),
        getVerification: guildId => store.get(guildId, 'verification'),
        setVerification: (guildId, config) => store.change(guildId, 'verification', () => config),
        removeVerification: guildId => store.change(guildId, 'verification', () => null),
        listRoomIds: async guildId => (await store.listRoomIds(guildId)).filter(id => /^\d{17,20}$/.test(id)),
        getRoom: (guildId, channelId) => store.get(guildId, channelId),
        registerRoom: (guildId, channelId, ownerId) => store.change(guildId, channelId, () => ({
            ownerId, coOwners: [], blacklist: [], antiAbuse: false, createdAt: Date.now()
        })),
        removeRoom: (guildId, channelId) => store.change(guildId, channelId, () => null),
        updateRoom: (guildId, channelId, ownerId, settings) => store.change(guildId, channelId, room => {
            if (!room || room.ownerId !== ownerId) {
                throw new Error('Room was deleted or its owner changed');
            }
            return { ...room, ...settings };
        })
    };
}
