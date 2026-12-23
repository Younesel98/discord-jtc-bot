import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChannelType, Collection, MessageFlags } from 'discord.js';
import { createConnection } from 'mysql2/promise';
import { forgetDeletedRoom, openingRooms, recoverRooms } from '../src/voice/cleanup.js';
import setup from '../src/commands/setjointocreate.js';
import { readBotConfig } from '../src/utils/botConfig.js';
import { openDatabase } from '../src/utils/database.js';

const guildId = '100000000000000001';
const otherGuild = '100000000000000002';
const lobby = { id: '100000000000000003', parentId: '100000000000000004', type: ChannelType.GuildVoice };
const owner = '200000000000000001';
const room = '300000000000000001';

function directory(t) {
    const dir = mkdtempSync(join(tmpdir(), 'jtc-storage-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function command(database, sub, accessible = true) {
    const cache = new Map(accessible ? [[lobby.id, lobby]] : []);
    return setup.execute({
        guild: { id: guildId, channels: { cache } },
        options: { getSubcommand: () => sub, getChannel: () => lobby },
        deferReply: payload => assert.equal(payload.flags, MessageFlags.Ephemeral),
        editReply: message => {
            assert.doesNotMatch(message, /storage|mysql|database\.json/i);
            return message;
        }
    }, { database });
}

test('setup reports private status, detects missing lobbies and preserves rooms on reset', async t => {
    const dataDir = directory(t);
    const db = await openDatabase({ dataDir });
    assert.match(await command(db, 'status'), /No lobby configured/);
    assert.match(await command(db, 'set'), new RegExp(lobby.id));
    assert.match(await command(db, 'set'), /already configured/);
    await db.registerRoom(guildId, room, owner);
    await db.close();

    const reboot = await openDatabase({ dataDir });
    assert.equal(await command(reboot, 'status'), `Lobby **<#${lobby.id}>**`);
    assert.match(await command(reboot, 'status', false), /Check my access/);
    assert.match(await command(reboot, 'reset'), /Removed/);
    assert.equal(await reboot.getGuildConfig(guildId), null);
    assert.equal((await reboot.getRoom(guildId, room)).ownerId, owner);
    await reboot.registerRoom(guildId, lobby.id, owner);
    assert.match(await command(reboot, 'set'), /permanent voice channel/);
    await reboot.close();
});

test('an unavailable MySQL server never creates an empty local database', async t => {
    const dataDir = directory(t);
    const mysql = { socketPath: join(dataDir, 'missing.sock'), password: 'private-value' };
    await assert.rejects(openDatabase({ dataDir, mysql }), error => {
        assert.match(error.message, /MySQL startup failed/);
        assert.doesNotMatch(error.stack, /private-value/);
        return true;
    });
    assert.equal(existsSync(join(dataDir, 'database.json')), false);
});

const testUrl = process.env.JTC_TEST_MYSQL_URL;
test('MySQL 8 imports once and preserves lobbies and rooms across clean deployments', { skip: !testUrl }, async t => {
    const dataDir = directory(t);
    const { mysql } = readBotConfig({
        MYSQL_URL: testUrl,
        MYSQL_SERVER_PUBLIC_KEY: process.env.JTC_TEST_MYSQL_SERVER_PUBLIC_KEY
    }, join(dataDir, '.env'));
    assert.ok(['localhost', '127.0.0.1'].includes(mysql.host) && mysql.database.startsWith('jtc_test'));
    const connection = await createConnection(mysql);
    t.after(() => connection.end());
    const [tables] = await connection.query('SHOW TABLES');
    assert.equal(tables.length, 0, 'Use a fresh, empty local test database');

    const path = join(dataDir, 'database.json');
    writeFileSync(path, '{');
    await assert.rejects(openDatabase({ dataDir, mysql }), /invalid database.json/);
    const saved = { enabled: true, triggerChannels: [lobby.id] };
    const verification = { verified: '400000000000000001', logChannel: '400000000000000002' };
    const original = JSON.stringify({
        guilds: { [guildId]: saved },
        verification: { [guildId]: verification },
        temporaryChannels: { [guildId]: { [room]: { ownerId: owner, blacklist: [], antiAbuse: false } } }
    });
    writeFileSync(path, original);
    const first = await openDatabase({ dataDir, mysql });
    assert.deepEqual(await first.getGuildConfig(guildId), saved);
    assert.equal(await first.getGuildConfig(otherGuild), null);
    assert.equal((await first.getRoom(guildId, room)).ownerId, owner);
    await command(first, 'reset');
    await first.removeRoom(guildId, room);
    await first.close();

    const second = await openDatabase({ dataDir, mysql });
    assert.equal(await second.getGuildConfig(guildId), null);
    assert.deepEqual(await second.getVerification(guildId), verification);
    assert.equal(await second.getVerification(otherGuild), null);
    const otherSettings = { verified: '500000000000000001', logChannel: '500000000000000002' };
    await second.setVerification(otherGuild, otherSettings);
    await second.removeVerification(guildId);
    assert.equal(await second.getRoom(guildId, room), null);
    assert.match(await command(second, 'set'), new RegExp(lobby.id));
    await second.setGuildConfig(otherGuild, { enabled: false });
    await second.registerRoom(guildId, room, owner);
    await Promise.all([
        second.updateRoom(guildId, room, owner, { coOwners: [otherGuild] }),
        second.updateRoom(guildId, room, owner, { antiAbuse: true })
    ]);
    await second.updateRoom(guildId, room, owner, { ownerId: otherGuild });
    await assert.rejects(second.updateRoom(guildId, room, owner, { antiAbuse: false }), /owner changed/);
    await second.close();
    assert.equal(readFileSync(path, 'utf8'), original);

    const freshDir = directory(t);
    const third = await openDatabase({ dataDir: freshDir, mysql });
    assert.equal(third.name, 'MySQL');
    assert.equal(await command(third, 'status'), `Lobby **<#${lobby.id}>**`);
    assert.deepEqual(await third.getGuildConfig(otherGuild), { enabled: false });
    assert.equal(await third.getVerification(guildId), null);
    assert.deepEqual(await third.getVerification(otherGuild), otherSettings);
    assert.deepEqual(await third.listRoomIds(guildId), [room]);
    assert.deepEqual(await third.listRoomIds(otherGuild), []);
    const restored = await third.getRoom(guildId, room);
    assert.equal(restored.ownerId, otherGuild);
    assert.deepEqual(restored.coOwners, [otherGuild]);
    assert.equal(restored.antiAbuse, true);
    assert.equal(existsSync(join(freshDir, 'database.json')), false);
    await recoverRooms({
        id: guildId, available: true, client: { database: third, isReady: () => true },
        voiceStates: { cache: new Collection() },
        channels: { cache: new Collection(), fetch: async () => { throw Object.assign(new Error(), { code: 10003 }); } }
    });
    assert.equal(await third.getRoom(guildId, room), null);
    assert.equal(await command(third, 'status'), `Lobby **<#${lobby.id}>**`);
    // Include an active room in the subsequent dump and restore check.
    await third.registerRoom(guildId, room, owner);
    await third.close();
});

test('recovery only deletes empty registered voice rooms and confirmed stale records', async t => {
    const db = await openDatabase({ dataDir: directory(t) });
    const [busy, missing, forbidden, unrelated, opening, text] = Array.from({ length: 6 }, (_, i) => '60000000000000000' + i);
    await db.setGuildConfig(guildId, { enabled: true, triggerChannels: [lobby.id] });
    for (const id of [busy, missing, forbidden, room, lobby.id, opening, text]) {
        await db.registerRoom(guildId, id, owner);
    }
    const deleted = [];
    const channels = new Collection();
    const guild = {
        id: guildId, available: true, client: { database: db, isReady: () => true },
        channels: { cache: channels, fetch: async id => {
            throw Object.assign(new Error(), { code: id === missing ? 10003 : 50001 });
        } }
    };
    for (const id of [busy, room, lobby.id, unrelated, opening, text]) {
        channels.set(id, { guild, id, type: id === text ? ChannelType.GuildText : ChannelType.GuildVoice,
            delete: async () => deleted.push(id) });
    }
    await recoverRooms(guild);
    guild.available = false;
    guild.voiceStates = { cache: new Collection([[owner, { channelId: busy }]]) };
    await recoverRooms(guild);
    assert.deepEqual(deleted, []);
    guild.available = true;
    openingRooms.add(opening);
    t.after(() => openingRooms.delete(opening));
    const errors = t.mock.method(console, 'error', () => {});
    await recoverRooms(guild, 2);
    assert.deepEqual(deleted, [room]);
    assert.equal(errors.mock.callCount(), 1);
    assert.equal(await db.getRoom(guildId, missing), null);
    assert.equal(await db.getRoom(guildId, room), null);
    for (const id of [busy, forbidden, lobby.id, opening, text]) {
        assert.equal((await db.getRoom(guildId, id)).ownerId, owner);
    }
    await forgetDeletedRoom(channels.get(busy));
    assert.equal(await db.getRoom(guildId, busy), null);
    await db.close();
});

test('a member arriving during recovery prevents deletion of their room', async t => {
    const db = await openDatabase({ dataDir: directory(t) });
    await db.registerRoom(guildId, room, owner);
    const guild = {
        id: guildId, available: true, client: { database: db, isReady: () => true },
        voiceStates: { cache: new Collection() }, channels: { cache: new Collection() }
    };
    let deleted = false;
    guild.channels.cache.set(room, { guild, id: room, type: ChannelType.GuildVoice, delete: async () => { deleted = true; } });
    t.mock.method(db, 'getGuildConfig', async () => {
        guild.voiceStates.cache.set(owner, { channelId: room });
        return null;
    });
    await recoverRooms(guild);
    assert.equal(guild.voiceStates.cache.size, 1);
    assert.equal(deleted, false);
    assert.ok(await db.getRoom(guildId, room));
    await db.close();
});

test('startup retries temporary failures with bounded backoff and stops on permanent failures', async t => {
    const { retryStartup } = await import('../src/utils/mysqlStore.js');
    const logs = [];
    t.mock.method(console, 'warn', message => logs.push(message));
    const waits = [];
    const wait = async ms => waits.push(ms);
    const fail = code => { throw Object.assign(new Error('private-credential'), { code }); };
    let attempts = 0;
    const ready = await retryStartup(async () => ++attempts < 3 ? fail('ECONNREFUSED') : true, wait);
    assert.equal(ready, true);
    assert.deepEqual(waits, [1000, 2000]);
    waits.length = 0;
    await assert.rejects(retryStartup(() => fail('ETIMEDOUT'), wait), { code: 'ETIMEDOUT' });
    assert.deepEqual(waits, [1000, 2000, 4000]);
    waits.length = 0;
    for (const code of ['ER_ACCESS_DENIED_ERROR', 'HANDSHAKE_SSL_ERROR', 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED']) {
        await assert.rejects(retryStartup(() => fail(code), wait), { code });
    }
    assert.deepEqual(waits, []);
    assert.doesNotMatch(logs.join(' '), /private-credential/);
});
