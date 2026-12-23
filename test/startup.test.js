import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, Events, REST, Routes } from 'discord.js';

test('startup preserves the database and only registers global commands', async t => {
    const directory = mkdtempSync(join(tmpdir(), 'jtc-startup-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    process.env.BOT_STORAGE = 'json';
    process.env.BOT_DATA_DIR = join(directory, 'data');
    process.env.TOKEN = 'offline-test-only';

    const { openDatabase } = await import('../src/utils/database.js');
    const db = await openDatabase({ dataDir: process.env.BOT_DATA_DIR });
    const path = join(directory, 'data', 'database.json');
    assert.equal(db.filePath, path);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { guilds: {}, temporaryChannels: {} });
    const guildId = '200000000000000001';
    await db.setGuildConfig(guildId, { enabled: true, triggerChannels: ['300000000000000001'] });
    const before = readFileSync(path, 'utf8');
    await db.close();

    let client;
    const requests = [];
    t.mock.method(Client.prototype, 'login', async function () { client = this; });
    t.mock.method(REST.prototype, 'request', async ({ fullRoute, method, body }) => {
        requests.push({ fullRoute, method, body });
    });
    await import('../index.js');
    t.after(() => client.destroy());
    assert.equal((await client.database.getGuildConfig(guildId)).enabled, true);
    const appId = '100000000000000001';
    client.user = { id: appId, tag: 'test', setPresence() {} };
    client.guilds.cache.set(guildId, { id: guildId, name: 'Test' });
    const fetchGuilds = t.mock.method(client.guilds, 'fetch', async () => client.guilds.cache);
    await client.listeners(Events.ClientReady)[0]();

    assert.equal(fetchGuilds.mock.callCount(), 0);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, 'PUT');
    assert.equal(requests[0].fullRoute, Routes.applicationCommands(appId));
    assert.deepEqual(requests[0].body.map(cmd => cmd.name).sort(),
        ['help', 'mssg', 'setjointocreate', 'setverification', 'verify', 'verifygirl']);
    const setup = requests[0].body.find(cmd => cmd.name === 'setjointocreate');
    assert.deepEqual(setup.options.map(option => option.name).sort(), ['reset', 'set', 'status']);
    assert.equal(readFileSync(path, 'utf8'), before);
});
