import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType, MessageFlags, PermissionFlagsBits as Flags, PermissionsBitField } from 'discord.js';
import diagnose from '../src/commands/diagnose.js';

function fixture() {
    const all = new PermissionsBitField(PermissionsBitField.All);
    const none = new PermissionsBitField();
    const lobby = { type: ChannelType.GuildVoice, permissionsFor: () => all, parent: { id: 'category', permissionsFor: () => all } };
    const room = { id: 'room', permissionsFor: () => none };
    const role = { editable: true, permissions: none };
    const log = { id: 'logs', type: ChannelType.GuildText, permissionsFor: () => all };
    const db = {
        getGuildConfig: async () => ({ enabled: true, triggerChannels: ['lobby'] }),
        getVerification: async () => ({ verified: 'verified', logChannel: 'logs' }),
        getRoom: async () => ({ ownerId: 'owner' })
    };
    const guild = {
        id: 'guild', ownerId: 'owner', client: { database: db }, members: { me: { permissions: all } },
        channels: { cache: new Map([['lobby', lobby], ['logs', log]]) },
        roles: { cache: new Map([['verified', role]]) }
    };
    const interaction = {
        guild, user: { id: 'admin' }, memberPermissions: all, member: { voice: { channel: room } },
        deferReply: async ({ flags }) => assert.equal(flags, MessageFlags.Ephemeral),
        reply: async payload => payload, editReply: async payload => payload
    };
    return { interaction, db, guild, role, lobby };
}

test('diagnostics enforce administrator access and check lobby, panel, role hierarchy and logs independently', async () => {
    const { interaction, guild, role, lobby } = fixture();
    assert.equal(diagnose.data.toJSON().default_member_permissions, String(Flags.Administrator));
    const result = await diagnose.execute(interaction);
    assert.deepEqual(result.allowedMentions.parse, []);
    const report = result.embeds[0].toJSON();
    assert.match(report.fields[2].value, /Send Messages/);
    assert.match(report.fields[3].value, /can manage/);
    assert.match(report.fields[4].value, /<#logs>/);
    assert.doesNotMatch(JSON.stringify(report), /storage|mysql|database|token/i);
    lobby.permissionsFor = () => new PermissionsBitField();
    role.editable = false;
    guild.channels.cache.delete('logs');
    const broken = JSON.stringify(await diagnose.execute(interaction));
    assert.match(broken, /Move Members/);
    assert.match(broken, /above/);
    assert.match(broken, /log text channel/);
    interaction.memberPermissions = new PermissionsBitField(Flags.ManageRoles);
    const rejected = await diagnose.execute(interaction);
    assert.equal(rejected.flags, MessageFlags.Ephemeral);
    assert.match(rejected.content, /administrator/);
    interaction.user.id = guild.ownerId;
    assert.ok((await diagnose.execute(interaction)).embeds);
});

test('diagnostics suggest missing setup and keep failure details private', async t => {
    const { interaction, db } = fixture();
    db.getGuildConfig = db.getVerification = async () => null;
    const report = JSON.stringify(await diagnose.execute(interaction));
    assert.match(report, /setjointocreate set/);
    assert.match(report, /setverification set/);
    db.getVerification = async () => { throw new Error('mysql private-value'); };
    t.mock.method(console, 'error', () => {});
    const failure = await diagnose.execute(interaction);
    assert.match(failure, /Try again/);
    assert.doesNotMatch(failure, /mysql|private-value/i);
});
