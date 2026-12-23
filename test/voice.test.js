import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, Guild, MessageFlags, PermissionFlagsBits as Flags } from 'discord.js';
import { openDatabase } from '../src/utils/database.js';
import voice from '../src/events/voiceStateUpdate.js';
import { handleVoiceInteraction, handleVoiceMessage } from '../src/voice/handlers.js';

const directory = mkdtempSync(join(tmpdir(), 'jtc-tests-'));
after(() => rmSync(directory, { recursive: true, force: true }));

const db = await openDatabase({ dataDir: directory });

const server = '100000000000000001';
const category = '100000000000000002';
const trigger = '100000000000000003';
const roomId = '100000000000000004';
const role = '100000000000000005';
const bot = '100000000000000006';
const ids = ['200000000000000001', '200000000000000002', '200000000000000003'];
const categoryRules = [
    { id: server, type: 0, allow: '0', deny: String(Flags.Connect | Flags.ViewChannel) },
    { id: role, type: 0, allow: String(Flags.Connect | Flags.ViewChannel), deny: '0' },
    { id: ids[0], type: 1, allow: '0', deny: String(Flags.SendMessages | Flags.MoveMembers) }
];

// Real Discord.js guild, channel, member, voice state, overwrite and message
// serialization. Replace network I/O and simulate the corresponding gateway events.
async function fixture(t) {
    const client = new Client({ intents: [] });
    client.database = db;
    t.after(() => client.destroy());
    const guild = new Guild(client, {
        id: server, name: 'Test guild',
        roles: [{ id: server, name: '@everyone', permissions: '0' }, { id: role, name: 'Verified', permissions: '0' }],
        channels: [
            { id: category, type: 4, name: 'Rooms', permission_overwrites: categoryRules },
            { id: trigger, type: 2, name: 'Join', parent_id: category }
        ],
        members: [...ids, bot].map((id, i) => ({
            user: { id, username: 'member' + i, discriminator: '0', bot: id === bot },
            roles: [role], joined_at: new Date().toISOString()
        })),
        voice_states: ids.map(user_id => ({ user_id, channel_id: trigger }))
    });
    client.guilds.cache.set(server, guild);
    client.user = guild.members.cache.get(bot).user;
    const [owner, guest, third] = [...guild.members.cache.values()];
    const messages = [];
    const getRoom = () => db.getRoom(server, roomId);
    let data;
    const requests = [];
    client.rest.request = async ({ fullRoute, method, body }) => {
        requests.push({ fullRoute, method, body });
        if (method === 'POST' && fullRoute === `/guilds/${server}/channels`) {
            data = { ...body, id: roomId, guild_id: server };
            return data;
        }
        if (method === 'POST' && fullRoute === `/channels/${roomId}/messages`) {
            messages.push(body);
            return { id: '30000000000000000' + messages.length, channel_id: roomId, ...JSON.parse(JSON.stringify(body)) };
        }
        if (method === 'PATCH' && fullRoute === `/channels/${roomId}`) {
            data = { ...data, ...JSON.parse(JSON.stringify(body)) };
            return data;
        }
        if (method === 'PUT' && fullRoute.endsWith('/voice-status')) return;
        if (method === 'DELETE' && fullRoute === `/channels/${roomId}`) return;
        throw new Error(`Unexpected REST request ${method} ${fullRoute}`);
    };
    guild.members.edit = async (id, { channel }) => {
        if (channel) assert.equal((await getRoom()).ownerId, id);
        guild.voiceStates.cache.get(id).channelId = channel?.id ?? null;
    };
    await db.setGuildConfig(server, { enabled: true, triggerChannels: [trigger] });
    await voice.execute({ channel: null }, owner.voice, client);
    const channel = guild.channels.cache.get(roomId);
    assert.equal(owner.voice.channelId, roomId);
    assert.equal(messages.length, 1);
    guest.voice.channelId = third.voice.channelId = roomId;
    const overwrite = id => channel.permissionOverwrites.cache.get(id);
    return { owner, guest, third, guild, channel, overwrite, client, messages, requests, getRoom };
}

function text(member, content) {
    return handleVoiceMessage({ member, guild: member.guild, author: member.user, content, reply: payload => payload });
}

async function interact(member, action, kind = 'button', input = '', channelId = roomId) {
    const response = {};
    await handleVoiceInteraction({
        guild: member.guild, member, channelId, customId: `vc:${roomId}:${action}`,
        isButton: () => kind === 'button',
        isModalSubmit: () => kind === 'modal',
        isUserSelectMenu: () => kind === 'picker',
        fields: { getTextInputValue: () => input }, values: [input],
        showModal: modal => { response.modal = modal.toJSON(); },
        reply: payload => Object.assign(response, JSON.parse(JSON.stringify(payload))),
        deferReply: payload => Object.assign(response, payload),
        deferUpdate: () => { response.updated = true; },
        update: payload => Object.assign(response, payload),
        editReply: payload => Object.assign(response, JSON.parse(JSON.stringify(payload)))
    });
    return response;
}

test('join posts a usable five-row panel, .v commands remain available and can repost it', async t => {
    const { owner, guest, messages } = await fixture(t);
    const rows = messages[0].components;
    assert.equal(rows.length, 5);
    assert.ok(rows.every(row => row.components.length <= 5));
    const controls = rows.flatMap(row => row.components.map(button => button.custom_id));
    assert.equal(new Set(controls).size, 17);
    assert.ok(controls.every(id => id.startsWith(`vc:${roomId}:`)));
    assert.match((await text(guest, '.v help')).embeds[0].toJSON().title, /Voice commands/);
    assert.match((await text(guest, '.v owner')).content, new RegExp(owner.id));
    assert.ok((await text(guest, '.v stats')).embeds[0].toJSON().fields.length);
    await text(guest, '.v panel');
    assert.equal(messages.length, 1);
    assert.match((await text(owner, '.v panel')).content, /Posted/);
    assert.deepEqual(messages[1].components, rows);
});

test('claim persists, restores former owner permissions and serializes competing claims', async t => {
    const { owner, guest, third, getRoom, overwrite } = await fixture(t);
    assert.match((await interact(guest, 'claim')).content, /still in/);
    owner.voice.channelId = null;
    const [first, second] = await Promise.all([text(guest, '.v claim'), interact(third, 'claim')]);
    assert.match(first.content, /claimed/);
    assert.match(second.content, /still in/);
    assert.equal((await getRoom()).ownerId, guest.id);
    assert.ok(overwrite(guest.id).allow.has(['ManageChannels', 'ViewChannel']));
    assert.equal(overwrite(owner.id).allow.bitfield, 0n);
    assert.ok(overwrite(owner.id).deny.has(['SendMessages', 'MoveMembers']));
    assert.match((await text(guest, '.v lock')).content, /locked/);
    owner.voice.channelId = roomId;
    assert.match((await interact(owner, 'unlock')).content, /Only the owner/);
    assert.ok((await getRoom()).restrictions.Connect);
});

test('lock and hide work with category role grants and preserve bot access', async t => {
    const { owner, guest, third, channel, guild, overwrite } = await fixture(t);
    const can = (who, flag) => channel.permissionsFor(who).has(flag);
    assert.ok(can(guest, 'Connect'));
    await text(owner, '.v permit ' + third.id);
    await interact(owner, 'lock');
    assert.equal(can(guest, 'Connect'), false);
    await text(owner, '.v lock');
    await interact(owner, 'hide');
    assert.equal(can(guest, 'ViewChannel'), false);
    for (const member of [owner, third, guild.members.me]) {
        assert.ok(can(member, ['Connect', 'ViewChannel']));
    }
    await text(owner, '.v unlock');
    assert.ok(can(guest, 'Connect'));
    assert.equal(can(guest, 'ViewChannel'), false);
    await interact(owner, 'unhide');
    assert.ok(can(guest, 'ViewChannel'));
    assert.ok(overwrite(server).deny.has(['Connect', 'ViewChannel']));
    assert.ok(overwrite(role).allow.has(['Connect', 'ViewChannel']));
    assert.equal(overwrite(bot), undefined);
});

test('ownership transfer and co-owner management use the same permissions for buttons and text', async t => {
    const { owner, guest, channel, getRoom, overwrite } = await fixture(t);
    const menu = await interact(owner, 'cowner');
    assert.equal(menu.flags, MessageFlags.Ephemeral);
    assert.equal(menu.components[0].components.length, 4);
    const picker = await interact(owner, 'cowner-add');
    assert.equal(picker.components[0].components[0].custom_id, `vc:${roomId}:cowner-add`);
    await interact(owner, 'cowner-add', 'picker', guest.id);
    assert.match((await text(owner, '.v cowner list')).content, new RegExp(guest.id));
    assert.match((await text(guest, '.v reject <@' + owner.id + '>')).content, /cannot reject/);
    assert.equal(owner.voice.channelId, channel.id);
    assert.match((await interact(guest, 'transfer')).content, /Only the room owner/);
    assert.match((await text(guest, '.v cowner clear')).content, /Only the room owner/);
    await interact(guest, 'hide');
    assert.ok(overwrite(server).deny.has('ViewChannel'));
    const transfer = await interact(owner, 'transfer', 'picker', guest.id);
    assert.ok(transfer.updated);
    assert.deepEqual(transfer.components, []);
    assert.equal((await getRoom()).ownerId, guest.id);
    assert.deepEqual((await getRoom()).coOwners, []);
    assert.ok(overwrite(guest.id).allow.has('MoveMembers'));
    assert.ok(overwrite(owner.id).deny.has('MoveMembers'));
    assert.match((await text(guest, '.v transfer <@!' + owner.id + '>')).content, /Ownership transferred/);
    assert.equal((await getRoom()).ownerId, owner.id);
    assert.equal(overwrite(guest.id), undefined);
});

test('reset restores category defaults, keeps the owner and blacklist and requires panel confirmation', async t => {
    const { owner, guest, third, getRoom, overwrite, channel } = await fixture(t);
    await text(owner, '.v permit ' + guest.id);
    await text(owner, '.v bl add ' + third.id);
    await text(owner, '.v lock');
    assert.ok(overwrite(guest.id).allow.has('Connect'));
    assert.ok(overwrite(third.id).deny.has('Connect'));
    const confirm = await interact(owner, 'reset');
    assert.equal(confirm.components[0].components[0].custom_id, `vc:${roomId}:confirm-reset`);
    assert.ok((await getRoom()).restrictions.Connect);
    await interact(owner, 'cancel');
    assert.ok(overwrite(guest.id).allow.has('Connect'));
    await interact(owner, 'confirm-reset');
    assert.equal(overwrite(guest.id), undefined);
    assert.ok(overwrite(third.id).deny.has('Connect'));
    assert.deepEqual((await getRoom()).restrictions, {});
    for (const action of ['unlock', 'unhide', 'reset']) {
        await text(owner, '.v ' + action);
        assert.ok(overwrite(server).deny.has(['Connect', 'ViewChannel']));
        assert.ok(overwrite(role).allow.has(['Connect', 'ViewChannel']));
        assert.ok(overwrite(owner.id).allow.has(['Connect', 'ManageChannels', 'MoveMembers', 'ViewChannel']));
        assert.ok(overwrite(owner.id).deny.has('SendMessages'));
        assert.ok(!overwrite(owner.id).deny.has('MoveMembers'));
        assert.ok(channel.parent.permissionOverwrites.cache.get(owner.id).deny.has('MoveMembers'));
    }
    await text(owner, '.v bl clear');
    assert.equal(overwrite(third.id), undefined);
});

test('blacklist clear and remove restore Connect, preserve other permissions and handle uncached users', async t => {
    const { owner, guest, third, guild, getRoom, overwrite } = await fixture(t);
    await interact(owner, 'permit', 'picker', guest.id);
    await interact(owner, 'bl-add', 'picker', guest.id);
    assert.equal(guest.voice.channelId, null);
    assert.ok(overwrite(guest.id).deny.has('Connect'));
    assert.ok(overwrite(guest.id).allow.has('ViewChannel'));
    assert.match((await text(owner, '.v permit ' + guest.id)).content, /blacklist first/);
    await text(owner, '.v bl add <@' + guest.id + '>');
    await text(owner, '.v bl add ' + third.id);
    guild.members.cache.delete(third.id);
    guild.client.users.cache.delete(third.id);
    await text(owner, '.v bl clear');
    assert.deepEqual((await getRoom()).blacklist, []);
    assert.ok(overwrite(guest.id).allow.has(['Connect', 'ViewChannel']));
    assert.equal(overwrite(third.id), undefined);
    await text(owner, '.v bl add ' + guest.id);
    await interact(owner, 'bl-remove', 'picker', guest.id);
    assert.ok(overwrite(guest.id).allow.has(['Connect', 'ViewChannel']));
});

test('reject, permit and list controls work across buttons and text commands', async t => {
    const { owner, guest, third, getRoom, overwrite } = await fixture(t);
    const rejection = await interact(owner, 'reject');
    assert.equal(rejection.components[0].components[0].custom_id, `vc:${roomId}:reject`);
    await interact(owner, 'reject', 'picker', guest.id);
    assert.equal(guest.voice.channelId, null);
    assert.ok(overwrite(guest.id).deny.has('Connect'));
    await text(owner, '.v permit <@' + guest.id + '>');
    assert.ok(overwrite(guest.id).allow.has('Connect'));

    for (const [command, field] of [['bl', 'blacklist'], ['cowner', 'coOwners']]) {
        const menu = await interact(owner, command);
        assert.deepEqual(menu.components[0].components.map(b => b.custom_id),
            ['add', 'remove', 'list', 'clear'].map(sub => `vc:${roomId}:${command}-${sub}`));
        await text(owner, `.v ${command} add ${third.id}`);
        assert.match((await interact(owner, command + '-list')).content, new RegExp(third.id));
        const prompt = await interact(owner, command + '-clear');
        assert.deepEqual((await getRoom())[field], [third.id]);
        const confirm = prompt.components[0].components[0].custom_id.split(':').at(-1);
        await interact(owner, confirm);
        assert.deepEqual((await getRoom())[field], []);
    }
});

test('mute/deafen updates are ignored, actual restricted joins are checked and permits honored', async t => {
    const { client, owner, guest, third, messages, requests } = await fixture(t);
    await interact(owner, 'antiabuse');
    const fromLobby = { channelId: trigger };
    await voice.execute(fromLobby, guest.voice, client);
    assert.equal(guest.voice.channelId, roomId, 'category-only restrictions must allow verified joins');
    await text(owner, '.v lock');
    await voice.execute({ channel: guest.voice.channel, channelId: roomId, selfMute: false }, guest.voice, client);
    assert.equal(guest.voice.channelId, roomId);
    await voice.execute(fromLobby, guest.voice, client);
    assert.equal(guest.voice.channelId, null);
    assert.match(messages.at(-1).content, /Anti-abuse/);
    await text(owner, '.v permitall');
    await voice.execute(fromLobby, third.voice, client);
    assert.equal(third.voice.channelId, roomId);
    guest.voice.channelId = trigger;
    const count = requests.length;
    await voice.execute({ channelId: trigger, selfDeaf: false }, guest.voice, client);
    assert.equal(requests.length, count, 'no duplicate room created for a same-channel update');
});

test('modals, user menus and direct buttons recheck membership, room and authorization', async t => {
    const { owner, guest, third, channel, requests, overwrite } = await fixture(t);
    assert.match((await interact(guest, 'name')).content, /Only the owner/);
    const info = await interact(guest, 'info');
    assert.equal(info.flags, MessageFlags.Ephemeral);
    assert.equal(info.embeds[0].fields.length, 8);
    await text(owner, '.v cowner add ' + guest.id);
    const name = await interact(guest, 'name');
    assert.equal(name.modal.custom_id, `vc:${roomId}:name`);
    await text(owner, '.v cowner remove ' + guest.id);
    const stale = await interact(guest, 'name', 'modal', 'Oops');
    assert.match(stale.content, /Only the owner/);
    assert.notEqual(channel.name, 'Oops');
    await interact(owner, 'permit');
    owner.voice.channelId = trigger;
    assert.match((await interact(owner, 'permit', 'picker', third.id)).content, /Join this voice room/);
    assert.equal(overwrite(third.id), undefined);
    assert.match((await interact(owner, 'lock', 'button', '', trigger)).content, /own voice room/);
    owner.voice.channelId = roomId;
    await interact(owner, 'name', 'modal', '  Game room  ');
    assert.equal(channel.name, 'Game room');
    assert.match((await text(owner, '.v limit 3abc')).content, /whole number/);
    assert.ok((await interact(owner, 'limit')).modal);
    await interact(owner, 'limit', 'modal', '22');
    assert.equal(channel.userLimit, 22);
    await text(owner, '.V limit 0');
    assert.equal(channel.userLimit, 0);
    assert.ok((await interact(owner, 'status')).modal);
    await interact(owner, 'status', 'modal', 'Play now');
    assert.equal(requests.at(-1).body.status, 'Play now');
    const reply = await text(owner, '.v status @everyone');
    assert.deepEqual(reply.allowedMentions.parse, []);
});

test('failed Discord updates do not persist a new owner or remove blacklist entries', async t => {
    const { owner, guest, third, channel, getRoom } = await fixture(t);
    await text(owner, '.v bl add ' + third.id);
    t.mock.method(console, 'error', () => {});
    t.mock.method(channel.permissionOverwrites, 'set', async () => { throw new Error('Denied'); });
    assert.match((await text(owner, '.v transfer ' + guest.id)).content, /could not finish/);
    assert.equal((await getRoom()).ownerId, owner.id);
    assert.match((await interact(owner, 'confirm-bl-clear')).content, /could not finish/);
    assert.deepEqual((await getRoom()).blacklist, [third.id]);
});

test('failed database writes roll back Discord ownership changes', async t => {
    const { owner, guest, getRoom, overwrite } = await fixture(t);
    const tempPath = db.filePath + '.tmp';
    mkdirSync(tempPath);
    t.after(() => rmdirSync(tempPath));
    t.mock.method(console, 'error', () => {});
    owner.voice.channelId = null;
    assert.match((await interact(guest, 'claim')).content, /could not finish/);
    assert.equal((await getRoom()).ownerId, owner.id);
    assert.ok(overwrite(owner.id).allow.has('ManageChannels'));
    assert.equal(overwrite(guest.id), undefined);
});

test('empty rooms still clean up after setup reset, retaining registration if deletion fails', async t => {
    const { guild, client, channel, owner, guest, third, getRoom } = await fixture(t);
    await db.removeGuildConfig(guild.id);
    owner.voice.channelId = guest.voice.channelId = third.voice.channelId = null;
    t.mock.method(console, 'error', () => {});
    const deletion = t.mock.method(channel, 'delete', async () => { throw new Error('Denied'); });
    const leave = () => voice.execute({ channel, channelId: roomId }, third.voice, client);
    await leave();
    assert.ok(await getRoom());
    deletion.mock.restore();
    await leave();
    assert.equal(await getRoom(), null);
});

test('co-owners keep panel access on hide and lock, including late additions and demotions', async t => {
    const { owner, guest, third, channel, overwrite, getRoom } = await fixture(t);
    const canAccess = member => channel.permissionsFor(member).has(['ViewChannel', 'Connect']);
    await text(owner, '.v cowner add ' + guest.id);
    await interact(guest, 'hide');
    await text(guest, '.v lock');
    assert.ok(canAccess(guest));
    assert.equal(canAccess(third), false);
    assert.equal(overwrite(guest.id).allow.has('ManageChannels'), false);
    await interact(owner, 'cowner-add', 'picker', third.id);
    assert.ok(canAccess(third));
    await text(owner, '.v cowner remove ' + guest.id);
    assert.equal(canAccess(guest), false);
    assert.equal(overwrite(guest.id), undefined);
    await text(owner, '.v cowner clear');
    assert.equal(canAccess(third), false);
    assert.deepEqual((await getRoom()).coOwnerGrants, {});
});

test('co-owner access is temporary and independent of permits, blacklist and reset', async t => {
    const { owner, guest, third, channel, overwrite, getRoom } = await fixture(t);
    await text(owner, '.v permit ' + guest.id);
    for (const member of [guest, third]) await text(owner, '.v cowner add ' + member.id);
    await text(owner, '.v lock');
    await text(owner, '.v hide');
    await text(owner, '.v bl add ' + third.id);
    assert.ok(overwrite(third.id).deny.has('Connect'));
    assert.equal(channel.permissionsFor(third).has('ViewChannel'), false);
    await text(owner, '.v bl clear');
    assert.ok(channel.permissionsFor(third).has(['ViewChannel', 'Connect']));
    await text(owner, '.v unlock');
    assert.equal(overwrite(third.id).allow.has('Connect'), false);
    assert.ok(overwrite(third.id).allow.has('ViewChannel'));
    await text(owner, '.v unhide');
    assert.equal(overwrite(third.id), undefined);
    await text(owner, '.v lock');
    await text(owner, '.v permit ' + third.id);
    await text(owner, '.v cowner clear');
    for (const member of [guest, third]) assert.ok(overwrite(member.id).allow.has(['Connect', 'ViewChannel']));
    await text(owner, '.v reset');
    assert.equal(overwrite(guest.id), undefined);
    assert.deepEqual((await getRoom()).coOwnerGrants, {});
});

test('a promoted co-owner keeps owner permissions when restrictions are released', async t => {
    const { owner, guest, overwrite, getRoom } = await fixture(t);
    await text(owner, '.v cowner add ' + guest.id);
    await interact(owner, 'lock');
    await interact(owner, 'hide');
    await interact(owner, 'transfer', 'picker', guest.id);
    await interact(guest, 'unlock');
    await interact(guest, 'unhide');
    assert.equal((await getRoom()).ownerId, guest.id);
    assert.ok(overwrite(guest.id).allow.has(['Connect', 'ViewChannel', 'ManageChannels']));
});

test('anti-abuse respects channel managers and admins in locked or full rooms', async t => {
    const { owner, guest, channel, guild, client } = await fixture(t);
    const staffRole = guild.roles.cache.get(role);
    staffRole.permissions = staffRole.permissions.add(Flags.ManageChannels);
    await text(owner, '.v antiabuse');
    await text(owner, '.v lock');
    assert.ok(channel.permissionsFor(guest).has(['ManageChannels', 'Connect']));
    await voice.execute({ channelId: trigger }, guest.voice, client);
    assert.equal(guest.voice.channelId, roomId);
    await text(owner, '.v limit 1');
    await voice.execute({ channelId: trigger }, guest.voice, client);
    assert.equal(guest.voice.channelId, roomId);
    staffRole.permissions = staffRole.permissions.remove(Flags.ManageChannels).add(Flags.Administrator);
    await voice.execute({ channelId: trigger }, guest.voice, client);
    assert.equal(guest.voice.channelId, roomId);
    staffRole.permissions = staffRole.permissions.remove(Flags.Administrator);
    await voice.execute({ channelId: trigger }, guest.voice, client);
    assert.equal(guest.voice.channelId, null, 'ordinary users are still blocked');
});

test('help tabs explain all voice commands and match the in-room guide', async t => {
    const { default: help } = await import('../src/commands/help.js');
    const { guest } = await fixture(t);
    const guide = (await text(guest, '.v help')).embeds[0].toJSON();
    const fields = [];
    for (const topic of ['rooms', 'access', 'ownership']) {
        const page = await help.handleButton({ customId: 'help:' + topic, update: payload => payload });
        fields.push(...page.embeds[0].toJSON().fields);
    }
    assert.deepEqual(fields, guide.fields);
    const lines = fields.flatMap(field => field.value.split('\n'));
    const commands = [
        'help', 'info', 'stats', 'owner', 'claim', 'panel', 'name', 'status', 'limit', 'reset',
        'lock', 'unlock', 'hide', 'unhide', 'permit', 'permitall', 'reject', 'antiabuse', 'transfer',
        'bl add', 'bl remove', 'bl list', 'bl clear', 'cowner add', 'cowner remove', 'cowner list', 'cowner clear'
    ];
    for (const cmd of commands) {
        const pattern = new RegExp('`\\.v ' + cmd + '(?: [^`]+)?` .+');
        assert.ok(lines.some(line => pattern.test(line)), cmd);
    }
});

test('Administrator permission never bypasses room ownership for text or panel controls', async t => {
    const { owner, guest, third, guild, getRoom, messages } = await fixture(t);
    const staff = guild.roles.cache.get(role);
    staff.permissions = staff.permissions.add(Flags.Administrator);
    assert.ok(guest.permissions.has(Flags.Administrator));
    const before = await getRoom();
    assert.match((await text(guest, '.v panel')).content, /Only the owner/);
    assert.equal(messages.length, 1);
    assert.match((await interact(guest, 'lock')).content, /Only the owner/);
    assert.match((await text(guest, '.v cowner add ' + third.id)).content, /Only the room owner/);
    assert.match((await interact(guest, 'transfer', 'picker', third.id)).content, /Only the room owner/);
    assert.match((await interact(guest, 'claim')).content, /still in/);
    assert.deepEqual(await getRoom(), before);

    await text(owner, '.v cowner add ' + guest.id);
    assert.match((await text(guest, '.v lock')).content, /locked/);
    assert.match((await interact(guest, 'transfer')).content, /Only the room owner/);
    assert.match((await text(guest, '.v cowner clear')).content, /Only the room owner/);
    await text(owner, '.v cowner remove ' + guest.id);
    assert.match((await interact(guest, 'unlock')).content, /Only the owner/);
    assert.equal((await getRoom()).ownerId, owner.id);
    assert.ok((await getRoom()).restrictions.Connect);
});

test('lock and hide suspend stale category grants and restore the exact room permissions', async t => {
    const { owner, guest, third, channel, overwrite } = await fixture(t);
    channel.parent.permissionOverwrites.cache.delete(role);
    await text(owner, '.v permit ' + third.id);
    assert.ok(channel.permissionsFor(guest).has('Connect'));
    assert.match((await text(owner, '.v lock')).content, /locked/);
    assert.equal(channel.permissionsFor(guest).has('Connect'), false);
    await interact(owner, 'hide');
    assert.equal(channel.permissionsFor(guest).has('ViewChannel'), false);
    assert.ok(channel.permissionsFor(third).has(['Connect', 'ViewChannel']));
    await interact(owner, 'unhide');
    assert.ok(channel.permissionsFor(guest).has('ViewChannel'));
    assert.equal(channel.permissionsFor(guest).has('Connect'), false);
    await text(owner, '.v unlock');
    assert.ok(overwrite(role).allow.has(['Connect', 'ViewChannel']));
    assert.ok(channel.permissionsFor(guest).has('Connect'));
});

test('a quick reconnect shares room creation while another member can still create a room', async t => {
    const { guest, third, guild, client } = await fixture(t);
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const created = [], moved = [], panels = [];
    guild.channels.create = async () => {
        const id = '40000000000000000' + (created.length + 1);
        created.push(id);
        if (created.length === 1) {
            started.resolve();
            await release.promise;
        }
        return { id, guild, type: 2, send: async () => panels.push(id) };
    };
    guild.members.edit = async (id, { channel }) => {
        moved.push(id);
        guild.voiceStates.cache.get(id).channelId = channel.id;
    };
    const enter = member => {
        member.voice.channelId = trigger;
        return voice.execute({ channelId: null }, member.voice, client);
    };
    const first = enter(guest);
    await started.promise;
    guest.voice.channelId = null;
    await voice.execute({ channel: guild.channels.cache.get(trigger) }, guest.voice, client);
    const again = enter(guest);
    await enter(third);
    release.resolve();
    await Promise.all([first, again]);
    assert.equal(created.length, 2);
    assert.deepEqual(moved, [third.id, guest.id]);
    assert.deepEqual(panels, [created[1], created[0]]);
    assert.equal(guest.voice.channelId, created[0]);
    for (const id of created) await db.removeRoom(server, id);
});

test('obsolete or failed moves discard the empty room and release the join guard', async t => {
    const { guest, guild, client } = await fixture(t);
    const id = '400000000000000003';
    let attempts = 0, deleted = 0, sent = 0;
    t.mock.method(console, 'error', () => {});
    guild.channels.create = async () => {
        if (++attempts === 1) guest.voice.channelId = roomId;
        return { id, guild, type: 2, delete: async () => deleted++, send: async () => sent++ };
    };
    guild.members.edit = async () => {
        if (attempts === 2) throw new Error('Move failed');
        guest.voice.channelId = id;
    };
    for (let i = 1; i <= 3; i++) {
        guest.voice.channelId = trigger;
        await voice.execute({ channelId: null }, guest.voice, client);
        if (i === 1) assert.equal(guest.voice.channelId, roomId);
        if (i <= 2) assert.equal(await db.getRoom(server, id), null);
    }
    assert.equal(deleted, 2);
    assert.equal(sent, 1);
    assert.equal(guest.voice.channelId, id);
    await db.removeRoom(server, id);
});

test('a role grant left open by Discord prevents a lock confirmation and a positive Info status', async t => {
    const { owner, channel } = await fixture(t);
    t.mock.method(channel.permissionOverwrites, 'set', async () => channel);
    const reply = await interact(owner, 'lock');
    assert.equal(reply.flags, MessageFlags.Ephemeral);
    assert.match(reply.content, /still have access/);
    const info = await interact(owner, 'info');
    assert.equal(info.embeds[0].fields.find(field => field.name === 'Locked').value, 'No');
});

test('menus acknowledge privately before querying access and slow forms recheck on submission', async t => {
    const { owner, guest, guild, channel } = await fixture(t);
    const original = db.getRoom.bind(db);
    let acknowledged = false;
    const replies = [];
    const button = action => handleVoiceInteraction({
        guild, member: owner, channelId: roomId, customId: `vc:${roomId}:${action}`,
        isButton: () => true,
        deferReply: async ({ flags }) => { acknowledged = flags === MessageFlags.Ephemeral; },
        editReply: async payload => replies.push(payload)
    });
    const lookup = t.mock.method(db, 'getRoom', async (...args) => {
        assert.ok(acknowledged);
        return original(...args);
    });
    for (const action of ['cowner', 'permit', 'reset']) {
        acknowledged = false;
        await button(action);
        assert.ok(replies.at(-1).components.length);
    }
    const gate = Promise.withResolvers();
    lookup.mock.mockImplementationOnce(async () => gate.promise);
    acknowledged = false;
    const start = performance.now();
    const request = button('name');
    await new Promise(resolve => setTimeout(resolve, 1200));
    assert.ok(acknowledged);
    assert.ok(performance.now() - start < 3000);
    gate.resolve(await original(server, roomId));
    await request;
    lookup.mock.restore();
    assert.equal(replies.at(-1).components[0].toJSON().components[0].custom_id, `vc:${roomId}:open-name`);
    assert.ok((await interact(owner, 'open-name')).modal);
    await text(owner, '.v transfer ' + guest.id);
    assert.match((await interact(owner, 'name', 'modal', 'Stale')).content, /Only the owner/);
    assert.notEqual(channel.name, 'Stale');
});
