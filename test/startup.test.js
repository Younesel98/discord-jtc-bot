import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApplicationCommandOptionType, Client, Events, MessageFlags, REST, Routes } from 'discord.js';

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
        if (method === 'GET') return [];
    });
    await import('../index.js');
    t.after(() => client.destroy());
    assert.equal((await client.database.getGuildConfig(guildId)).enabled, true);
    assert.equal(client.listenerCount(Events.ChannelDelete), 1);
    assert.equal(client.listenerCount(Events.GuildAvailable), 1);
    const appId = '100000000000000001';
    client.user = { id: appId, tag: 'test', setPresence() {} };
    client.guilds.cache.set(guildId, { id: guildId, name: 'Test' });
    const fetchGuilds = t.mock.method(client.guilds, 'fetch', async () => client.guilds.cache);
    await client.listeners(Events.ClientReady)[0]();

    assert.equal(fetchGuilds.mock.callCount(), 0);
    assert.equal(requests.length, 2);
    const check = requests.shift();
    assert.equal(check.method, 'GET');
    assert.equal(check.fullRoute, Routes.applicationCommands(appId));
    assert.equal(requests[0].method, 'PUT');
    assert.equal(requests[0].fullRoute, Routes.applicationCommands(appId));
    assert.deepEqual(requests[0].body.map(cmd => cmd.name).sort(),
        ['diagnose', 'help', 'mssg', 'setjointocreate', 'setverification', 'verify', 'verifygirl']);
    const setup = requests[0].body.find(cmd => cmd.name === 'setjointocreate');
    assert.deepEqual(setup.options.map(option => option.name).sort(), ['reset', 'set', 'status']);
    await t.test('private help covers every registered command and routes topic buttons', async () => {
        const dispatch = client.listeners(Events.InteractionCreate)[0];
        let message;
        const capture = payload => { message = JSON.parse(JSON.stringify(payload)); };
        await dispatch({ isChatInputCommand: () => true, commandName: 'help', reply: capture });
        assert.equal(message.flags, MessageFlags.Ephemeral);
        const first = message.embeds[0];
        const text = [first.description, ...first.fields.map(field => field.value)].join('\n');
        assert.match(text, /notify.*confirm/);
        for (const command of requests[0].body) {
            const subs = command.options.filter(option => option.type === ApplicationCommandOptionType.Subcommand);
            const names = subs.length ? subs.map(sub => command.name + ' ' + sub.name) : [command.name];
            for (const name of names) assert.ok(text.includes('`/' + name + '`'), name);
        }

        const buttons = message.components[0].components;
        assert.equal(buttons.length, 4);
        for (const button of [...buttons.slice(1), buttons[0]]) {
            await dispatch({ customId: button.custom_id, update: capture });
            const selected = message.components[0].components.filter(item => item.disabled);
            assert.deepEqual(selected.map(item => item.custom_id), [button.custom_id]);
            assert.doesNotMatch(JSON.stringify(message.embeds), /storage|mysql|database\.json/i);
        }
        assert.deepEqual(message.embeds[0], first);
    });
    assert.equal(readFileSync(path, 'utf8'), before);
});

test('command sync ignores Discord defaults, detects edited options and supports explicit deployment', async () => {
    const { loadCommands, publishCommands } = await import('../src/utils/commands.js');
    const commands = await loadCommands();
    const published = JSON.parse(JSON.stringify(commands.map(command => command.data.toJSON()))).reverse();
    for (const command of published) {
        command.id = '123456789000000000';
        command.version = '123456789000000001';
        command.contexts ??= [2, 0, 1];
        command.default_member_permissions ??= null;
        command.nsfw = false;
        for (const option of command.options ?? []) {
            if (!option.required) delete option.required;
            if (!option.options?.length) delete option.options;
        }
    }
    const writes = [];
    const rest = { get: async () => published, put: async (_, { body }) => writes.push(body) };
    assert.equal(await publishCommands(rest, '123', commands), false);
    assert.equal(writes.length, 0);
    assert.equal(await publishCommands(rest, '123', commands, { force: true }), true);
    published.find(item => item.name === 'mssg').options[1].max_length = 2000;
    assert.equal(await publishCommands(rest, '123', commands), true);
    assert.equal(writes.length, 2);
    rest.get = async () => { throw new Error('Discord offline'); };
    await assert.rejects(publishCommands(rest, '123', commands), /offline/);
    assert.equal(writes.length, 2);
});
