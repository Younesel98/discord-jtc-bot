import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, Guild, GuildMember, MessageFlags, PermissionsBitField, PermissionFlagsBits as Flags } from 'discord.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/utils/database.js';
import setup from '../src/commands/setverification.js';
import verify from '../src/commands/verify.js';
import verifyGirl from '../src/commands/verifygirl.js';

const config = {
    verified: '100000000000000002', unverified: '100000000000000003',
    girl: '100000000000000004', logChannel: '100000000000000005'
};
const { verified, unverified, girl } = config;
const owner = '200000000000000003';
const bot = '200000000000000002';
const botRole = '100000000000000008';
const other = '100000000000000009';
const server = '100000000000000001';
const user = { id: '200000000000000001', username: 'member', discriminator: '0' };

function fixture(t, initialRoles, result = 'success', id = server, settings = config) {
    const client = new Client({ intents: [] });
    t.after(() => client.destroy());
    client.database = { getVerification: async guildId => guildId === id ? settings : null };
    const { verified, unverified, girl, logChannel } = settings;
    const permissions = Flags.ManageRoles | Flags.ViewChannel | Flags.SendMessages | Flags.EmbedLinks;
    const guild = new Guild(client, {
        id, name: 'Test', owner_id: owner,
        channels: [{ id: logChannel, type: 0, name: 'staff', permission_overwrites: [] }],
        roles: [id, verified, unverified, girl, other, botRole].map((roleId, position) => ({
            id: roleId, name: roleId, position, permissions: roleId === botRole ? String(permissions) : '0'
        })),
        members: [{ user: { id: bot, username: 'bot', bot: true, discriminator: '0' }, roles: [botRole] }]
    });
    client.guilds.cache.set(id, guild);
    client.user = guild.members.cache.get(bot).user;
    const replies = [], edits = [], dms = [], logs = [];
    const raw = { user, roles: initialRoles, joined_at: new Date().toISOString() };
    client.rest.request = async ({ fullRoute, method, body }) => {
        assert.equal(fullRoute, `/guilds/${id}/members/${user.id}`);
        if (method === 'GET') return raw;
        assert.equal(method, 'PATCH');
        edits.push(body.roles);
        if (result === 'denied') throw new Error('Missing permissions');
        raw.roles = result === 'incomplete' ? [...body.roles, unverified] : body.roles;
        return { ...raw };
    };
    t.mock.method(GuildMember.prototype, 'send', async message => dms.push(message));
    guild.channels.cache.get(logChannel).send = async message => logs.push(message);
    const interaction = {
        id: '900000000000000001', guild, user: { id: owner, tag: 'admin' }, memberPermissions: new PermissionsBitField(Flags.ManageRoles),
        options: { getString: () => `<@!${user.id}>` },
        deferReply: async options => assert.equal(options.flags, MessageFlags.Ephemeral),
        editReply: async content => replies.push(content)
    };
    async function configure(sub, values = settings, actor = owner) {
        return setup.execute({
            ...interaction, user: { id: actor },
            options: {
                getSubcommand: () => sub,
                getRole: key => values[key] ? { id: values[key] } : null,
                getChannel: () => ({ id: values.logChannel })
            },
            reply: payload => {
                assert.equal(payload.flags, MessageFlags.Ephemeral);
                return payload.content;
            },
            editReply: message => message
        });
    }
    return { guild, interaction, replies, edits, dms, logs, configure };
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

test('staff cannot use the bot to grant a higher role but can change roles below their own', async t => {
    const { guild, interaction, replies, edits } = fixture(t, [unverified]);
    interaction.user = { id: '200000000000000005', tag: 'staff' };
    interaction.member = { roles: { highest: guild.roles.cache.get(verified) } };
    await verifyGirl.execute(interaction);
    assert.match(replies.pop(), /highest role/);
    assert.equal(edits.length, 0);
    interaction.member.roles.highest = guild.roles.cache.get(other);
    await verifyGirl.execute(interaction);
    assert.deepEqual(edits, [[verified, girl]]);
});

async function localDatabase(t) {
    const dataDir = mkdtempSync(join(tmpdir(), 'jtc-verification-'));
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
    return { dataDir, db: await openDatabase({ dataDir }) };
}

test('two servers keep separate verification roles and logs after restart, independent of lobby resets', async t => {
    const { dataDir, db } = await localDatabase(t);
    const second = {
        verified: '300000000000000002', unverified: '300000000000000003',
        girl: '300000000000000004', logChannel: '300000000000000005'
    };
    const a = fixture(t, [unverified]);
    const b = fixture(t, [second.unverified], 'success', '300000000000000001', second);
    a.guild.client.database = b.guild.client.database = db;
    const lobby = { enabled: true, triggerChannels: [other] };
    await db.setGuildConfig(server, lobby);
    await verify.execute(a.interaction);
    assert.match(a.replies[0], /setverification set/);
    assert.equal(a.edits.length, 0);
    assert.match(await a.configure('set'), /settings saved/);
    assert.match(await b.configure('status'), /not configured/);
    assert.match(await b.configure('set'), /settings saved/);
    await db.removeGuildConfig(server);
    await db.close();

    const reboot = await openDatabase({ dataDir });
    a.guild.client.database = b.guild.client.database = reboot;
    assert.deepEqual(await reboot.getVerification(server), config);
    assert.deepEqual(await reboot.getVerification(b.guild.id), second);
    assert.match(await b.configure('status'), new RegExp(second.logChannel));
    await verify.execute(a.interaction);
    assert.deepEqual(a.edits, [[verified]]);
    assert.equal(a.logs.length, 1);
    assert.equal(b.logs.length, 0);
    await verifyGirl.execute(b.interaction);
    assert.deepEqual(b.edits, [[second.verified, second.girl]]);
    assert.equal(b.logs.length, 1);
    assert.equal(a.logs.length, 1);
    await reboot.setGuildConfig(server, lobby);
    await a.configure('reset');
    assert.equal(await reboot.getVerification(server), null);
    assert.deepEqual(await reboot.getVerification(b.guild.id), second);
    assert.deepEqual(await reboot.getGuildConfig(server), lobby);
    await reboot.close();
});

test('administrators can configure, review and reset verification', async t => {
    const { db } = await localDatabase(t);
    const { guild, configure, interaction } = fixture(t, []);
    guild.client.database = db;
    assert.equal(setup.data.toJSON().default_member_permissions, String(Flags.Administrator));
    interaction.memberPermissions = new PermissionsBitField(Flags.Administrator);
    assert.match(await configure('set', config, user.id), /settings saved/);
    assert.match(await configure('status', config, user.id), new RegExp(config.logChannel));
    const updated = { ...config, girl: null };
    await configure('set', updated, user.id);
    assert.deepEqual(await db.getVerification(server), updated);
    assert.match(await configure('reset', config, user.id), /Verification disabled/);
    assert.equal(await db.getVerification(server), null);
});

test('Manage Roles alone cannot change or inspect verification and invalid choices preserve the previous setup', async t => {
    const { db } = await localDatabase(t);
    const { guild, configure } = fixture(t, []);
    guild.client.database = db;
    await configure('set');
    for (const sub of ['set', 'status', 'reset']) {
        assert.match(await configure(sub, config, user.id), /Only the server owner/);
    }
    assert.match(await configure('set', { ...config, girl: verified }), /different role/);
    for (const id of [server, '300000000000000008']) {
        assert.match(await configure('set', { ...config, verified: id }), /existing member roles/);
    }
    assert.match(await configure('set', { ...config, girl: botRole }), /above/);
    assert.match(await configure('set', { ...config, logChannel: '300000000000000009' }), /log text channel/);
    guild.roles.cache.get(other).permissions = new PermissionsBitField(Flags.Administrator);
    assert.match(await configure('set', { ...config, verified: other }), /administrator roles/);
    assert.deepEqual(await db.getVerification(server), config);
});

test('replacing settings clears omitted roles and keeps ordinary verification available', async t => {
    const { db } = await localDatabase(t);
    const { guild, configure, interaction, edits, replies, logs } = fixture(t, [unverified]);
    guild.client.database = db;
    await configure('set');
    await configure('set', { verified, logChannel: config.logChannel });
    assert.deepEqual(await db.getVerification(server), { ...config, unverified: null, girl: null });
    await verifyGirl.execute(interaction);
    assert.match(replies[0], /set the girl role/);
    assert.equal(edits.length, 0);
    await verify.execute(interaction);
    assert.deepEqual(edits, [[unverified, verified]]);
    assert.equal(logs.length, 1);
});

test('permissions and deleted roles or log channels are checked before editing members', async t => {
    const { guild, interaction, replies, edits, logs, dms } = fixture(t, [unverified]);
    interaction.memberPermissions = new PermissionsBitField();
    await verify.execute(interaction);
    assert.match(replies.pop(), /Manage Roles/);
    interaction.memberPermissions = new PermissionsBitField(Flags.ManageRoles);
    guild.roles.cache.delete(girl);
    await verifyGirl.execute(interaction);
    assert.match(replies.pop(), /existing member roles/);
    guild.channels.cache.get(config.logChannel).permissionsFor = () => new PermissionsBitField(Flags.ViewChannel);
    await verify.execute(interaction);
    assert.match(replies.pop(), /embed links/);
    guild.channels.cache.delete(config.logChannel);
    await verify.execute(interaction);
    assert.match(replies.pop(), /log text channel/);
    assert.equal(edits.length + dms.length + logs.length, 0);
});

test('Administrator permission includes both verification commands', async t => {
    for (const command of [verify, verifyGirl]) {
        const { guild, interaction, replies, logs } = fixture(t, [unverified]);
        interaction.user = { id: '200000000000000005', tag: 'admin' };
        interaction.memberPermissions = new PermissionsBitField(Flags.Administrator);
        interaction.member = { roles: { highest: guild.roles.cache.get(other) } };
        await command.execute(interaction);
        assert.match(replies[0], /Verification complete/);
        assert.equal(logs.length, 1);
    }
});

for (const first of [verify, verifyGirl]) {
    test('overlapping verifications preserve both roles when ' + first.data.name + ' runs first', async t => {
        const { interaction, edits, dms, logs } = fixture(t, [unverified, other]);
        const second = first === verify ? verifyGirl : verify;
        await Promise.all([
            first.execute(interaction),
            second.execute({ ...interaction, id: '900000000000000002' })
        ]);
        assert.deepEqual(edits.at(-1), [other, verified, girl]);
        assert.equal(dms.length, 1);
        assert.equal(edits.length, first === verify ? 2 : 1);
        assert.equal(logs.length, edits.length);
    });
}

test('an unavailable reply and closed DMs do not suppress the verification log', async t => {
    const { interaction, edits, logs } = fixture(t, [unverified]);
    interaction.editReply = async () => { throw new Error('Reply failed'); };
    t.mock.method(GuildMember.prototype, 'send', async () => { throw new Error('DMs closed'); });
    const notices = [];
    interaction.followUp = async response => notices.push(response);
    await verify.execute(interaction);
    assert.equal(edits.length, 1);
    assert.equal(logs.length, 1);
    assert.match(notices[0].content, /welcome DM/);
});

test('a transient staff log failure retries with a stable nonce without repeating roles or DMs', async t => {
    const { interaction, guild, edits, dms } = fixture(t, [unverified]);
    const attempts = [];
    guild.channels.cache.get(config.logChannel).send = async payload => {
        attempts.push(payload);
        if (attempts.length === 1) throw new Error('Timeout');
    };
    await verify.execute(interaction);
    assert.equal(attempts.length, 2);
    assert.ok(attempts.every(item => item.nonce === interaction.id && item.enforceNonce));
    assert.equal(edits.length, 1);
    assert.equal(dms.length, 1);
});
