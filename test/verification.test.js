import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, Guild, GuildMember, MessageFlags } from 'discord.js';
import verify from '../src/commands/verify.js';
import verifyGirl from '../src/commands/verifygirl.js';

const verified = '771838689416314880';
const unverified = '1384479870309896202';
const girl = '771838806390210641';
const other = '100000000000000009';
const server = '100000000000000001';
const user = { id: '200000000000000001', username: 'member', discriminator: '0' };

function fixture(t, initialRoles, result = 'success') {
    const client = new Client({ intents: [] });
    t.after(() => client.destroy());
    client.user = { id: '200000000000000002' };
    const guild = new Guild(client, {
        id: server, name: 'Test', channels: [],
        roles: [server, verified, unverified, girl, other].map(id => ({ id, name: id, permissions: '0' }))
    });
    client.guilds.cache.set(server, guild);
    const replies = [], edits = [], dms = [], logs = [];
    const raw = { user, roles: initialRoles, joined_at: new Date().toISOString() };
    client.rest.request = async ({ fullRoute, method, body }) => {
        assert.equal(fullRoute, `/guilds/${server}/members/${user.id}`);
        if (method === 'GET') return raw;
        assert.equal(method, 'PATCH');
        edits.push(body.roles);
        if (result === 'denied') throw new Error('Missing permissions');
        return { ...raw, roles: result === 'incomplete' ? [...body.roles, unverified] : body.roles };
    };
    t.mock.method(GuildMember.prototype, 'send', async message => dms.push(message));
    guild.channels.cache.set('772513872274915328', { send: async message => logs.push(message) });
    const interaction = {
        guild, user: { id: '200000000000000003', tag: 'admin' },
        options: { getString: () => `<@!${user.id}>` },
        deferReply: async options => assert.equal(options.flags, MessageFlags.Ephemeral),
        editReply: async content => replies.push(content)
    };
    return { interaction, replies, edits, dms, logs };
}

for (const command of [verify, verifyGirl]) {
    const name = command.data.name;
    const required = command === verify ? [verified] : [verified, girl];

    test(name + ' swaps roles once, retains unrelated roles and confirms success', async t => {
        const { interaction, replies, edits, dms, logs } = fixture(t, [unverified, other]);
        await command.execute(interaction);
        assert.deepEqual(edits, [[other, ...required]]);
        assert.match(replies[0], /Verification complete/);
        assert.equal(dms.length, 1);
        assert.equal(logs.length, 1);
    });

    test(name + ' retries a previous partial verification even if the requested roles exist', async t => {
        const { interaction, replies, edits, dms, logs } = fixture(t, [...required, unverified]);
        await command.execute(interaction);
        assert.deepEqual(edits, [required]);
        assert.match(replies[0], /Removed/);
        assert.equal(dms.length, 0);
        assert.equal(logs.length, 1);
    });

    for (const result of ['denied', 'incomplete']) {
        test(name + ' avoids success replies, DMs and logs for ' + result + ' role changes', async t => {
            t.mock.method(console, 'error', () => {});
            const { interaction, replies, edits, dms, logs } = fixture(t, [unverified], result);
            await command.execute(interaction);
            assert.equal(edits.length, 1);
            assert.equal(replies.length, 1);
            assert.match(replies[0], /Verification (failed|incomplete)/);
            assert.equal(dms.length, 0);
            assert.equal(logs.length, 0);
        });
    }
}

test('verifygirl adds the missing role without sending a second welcome DM', async t => {
    const { interaction, edits, logs, dms } = fixture(t, [other, verified]);
    await verifyGirl.execute(interaction);
    assert.deepEqual(edits, [[other, verified, girl]]);
    assert.equal(logs.length, 1);
    assert.equal(dms.length, 0);
});
