import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags, PermissionsBitField, PermissionFlagsBits as Flags } from 'discord.js';
import announce from '../src/commands/mssg.js';

async function post(values, choice = 'send', permissions = Flags.Administrator) {
    const edits = [], sent = [];
    let deferred = false;
    const admin = new PermissionsBitField(Flags.Administrator);
    const channel = {
        id: '100000000000000001', permissionsFor: () => admin,
        send: async message => { assert.ok(deferred); sent.push(message); }
    };
    const interaction = {
        id: '200000000000000001', guildId: 'server', guild: { members: { me: {} } },
        user: { id: 'admin' }, memberPermissions: admin,
        options: {
            getString: key => values[key], getBoolean: key => values[key], getChannel: () => channel
        },
        deferReply: async ({ flags }) => { deferred = flags === MessageFlags.Ephemeral; },
        editReply: async payload => {
            edits.push(JSON.parse(JSON.stringify(payload)));
            return { awaitMessageComponent: async ({ filter }) => {
                assert.equal(sent.length, 0);
                assert.equal(filter({ user: { id: 'other' }, guildId: 'server' }), false);
                if (choice === 'timeout') throw new Error('Time');
                const click = {
                    user: interaction.user, guildId: 'server', customId: 'announce:' + choice,
                    memberPermissions: new PermissionsBitField(permissions), deferUpdate: async () => {}
                };
                assert.ok(filter(click));
                return click;
            } };
        }
    };
    await announce.execute(interaction);
    return { edits, sent };
}

test('literal mass mentions stay silent in plain and embedded announcements', async () => {
    const content = 'Example `@everyone` or @here';
    for (const designed of [true, false]) {
        const { sent } = await post({ content, designed });
        assert.equal(sent.length, 1);
        assert.deepEqual(sent[0].allowedMentions.parse, []);
        assert.equal(designed ? sent[0].embeds[0].toJSON().description : sent[0].content, content);
        if (designed) assert.equal(sent[0].content, undefined);
    }
});

test('only the selected broadcast can ping after an authorized confirmation', async () => {
    const values = { content: 'Quoted @everyone', title: '@here', notify: 'here' };
    const { edits, sent } = await post(values);
    assert.deepEqual(edits[0].allowedMentions.parse, []);
    assert.match(edits[0].content, /<#100000000000000001>/);
    assert.match(edits[0].content, /@here/);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].content.match(/@(everyone|here)/g), ['@here']);
    assert.deepEqual(sent[0].allowedMentions.parse, ['everyone']);
    assert.deepEqual(edits.at(-1).components, []);
    for (const action of ['cancel', 'timeout']) assert.equal((await post(values, action)).sent.length, 0);
    assert.equal((await post(values, 'send', Flags.ManageRoles)).sent.length, 0);
});

test('announcement validation checks the combined length before delivery', async () => {
    for (const [values, expected] of [
        [{ content: 'abc', designed: true, title: 'x'.repeat(257) }, /256/],
        [{ content: 'x'.repeat(4097), designed: true }, /4,096/],
        [{ content: 'x'.repeat(1998), title: 'Title' }, /2,000/],
        [{ content: 'x'.repeat(2000), notify: 'everyone' }, /2,000/]
    ]) {
        const { edits, sent } = await post(values);
        assert.equal(sent.length, 0);
        assert.match(edits[0].content, expected);
    }
});
