import {
    ChannelType, EmbedBuilder, InteractionContextType, MessageFlags, PermissionFlagsBits as Flags, SlashCommandBuilder
} from 'discord.js';
import { checkLogChannel, checkRoles } from '../utils/verification.js';

const roomPermissions = [
    'ViewChannel', 'Connect', 'ManageChannels', 'ManageRoles', 'MoveMembers', 'MuteMembers',
    'DeafenMembers', 'SendMessages', 'EmbedLinks', 'ReadMessageHistory', 'SetVoiceChannelStatus'
];

function checkAccess(permissions, required, location) {
    const missing = required.filter(name => !permissions?.has(Flags[name]));
    if (!missing.length) return `✅ Access looks good in ${location}.`;
    const labels = missing.map(name => name.replace(/([a-z])([A-Z])/g, '$1 $2'));
    return `⚠️ In ${location}, grant me **${labels.join(', ')}**.`;
}

async function diagnose(guild, current) {
    const db = guild.client.database;
    const bot = guild.members.me;
    const [settings, verification, room] = await Promise.all([
        db.getGuildConfig(guild.id), db.getVerification(guild.id),
        current && db.getRoom(guild.id, current.id)
    ]);
    const guide = new EmbedBuilder().setTitle('Server checks').setColor(0x5865f2);
    const add = (name, value) => guide.addFields({ name, value });
    const id = settings?.enabled && settings.triggerChannels?.[0];
    const lobby = id && guild.channels.cache.get(id);
    if (!id) {
        add('Voice lobby', 'Use `/setjointocreate set` to select a permanent voice channel.');
    } else if (lobby?.type !== ChannelType.GuildVoice) {
        add('Voice lobby', '⚠️ Check my access to the lobby. If it was deleted, use `/setjointocreate reset` and then `/setjointocreate set`.');
    } else {
        add('Voice lobby', checkAccess(lobby.permissionsFor(bot), ['ViewChannel', 'Connect', 'MoveMembers'], `<#${id}>`));
        const parent = lobby.parent;
        add('New rooms and panel', parent || !lobby.parentId
            ? checkAccess(parent ? parent.permissionsFor(bot) : bot.permissions, roomPermissions,
                parent ? `the category <#${parent.id}>` : 'the server role settings')
            : '⚠️ Give me access to the lobby category.');
    }
    if (room?.ownerId) {
        add('Current room and panel', checkAccess(current.permissionsFor(bot), roomPermissions, `<#${current.id}>`));
    } else {
        add('Current room and panel', 'Join a temporary room and run this check again to inspect its permissions.');
    }
    if (!verification?.verified) {
        add('Verification', 'Use `/setverification set` to choose roles and a staff log channel.');
    } else {
        const roles = checkRoles(guild, verification);
        const logs = checkLogChannel(guild, verification);
        add('Verification roles', roles.error ? `⚠️ ${roles.error} Check ` + '`/setverification set`.' : '✅ I can manage the selected roles.');
        add('Staff logs', logs.error ? `⚠️ ${logs.error} Check ` + '`/setverification set`.' : `✅ I can post logs in <#${logs.logChannel.id}>.`);
    }
    return guide;
}

export default {
    data: new SlashCommandBuilder().setName('diagnose')
        .setDescription('Privately check voice room permissions, verification roles and staff logs.')
        .setContexts(InteractionContextType.Guild)
        .setDefaultMemberPermissions(Flags.Administrator),

    async execute(interaction) {
        const { guild, member, memberPermissions, user } = interaction;
        if (!guild || (guild.ownerId !== user.id && !memberPermissions?.has(Flags.Administrator))) {
            return interaction.reply({ content: 'Only the server owner or an administrator can run this check.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        let guide;
        try {
            guide = await diagnose(guild, member.voice?.channel);
        } catch (error) {
            console.error('Server check failed', guild.id, error.code);
            return interaction.editReply('I could not finish the server checks. Try again shortly.');
        }
        return interaction.editReply({ embeds: [guide], allowedMentions: { parse: [] } });
    }
};
