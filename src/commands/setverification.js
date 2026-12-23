import { ChannelType, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { checkVerification } from '../utils/verification.js';

function summary(config) {
    const role = id => id ? `<@&${id}>` : 'Not set';
    return [
        `**Verified** ${role(config.verified)}`,
        `**Unverified** ${role(config.unverified)}`,
        `**Girl** ${role(config.girl)}`,
        `**Verification logs** <#${config.logChannel}>`
    ].join('\n');
}

export default {
    data: new SlashCommandBuilder()
        .setName('setverification')
        .setDescription('Configure verification for this server (owner or administrator)')
        .setContexts(InteractionContextType.Guild)
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(sub => sub.setName('set')
            .setDescription('Replace verification settings. Omitted optional roles will be cleared.')
            .addRoleOption(option => option.setName('verified').setRequired(true)
                .setDescription('Role to give verified members'))
            .addChannelOption(option => option.setName('logs').setRequired(true)
                .addChannelTypes(ChannelType.GuildText)
                .setDescription('Staff text channel for verification logs'))
            .addRoleOption(option => option.setName('unverified')
                .setDescription('Role to remove on verification'))
            .addRoleOption(option => option.setName('girl')
                .setDescription('Extra role to give with /verifygirl')))
        .addSubcommand(sub => sub.setName('status').setDescription('Check this server’s roles and log channel'))
        .addSubcommand(sub => sub.setName('reset').setDescription('Disable verification without changing member roles (server owner only)')),

    async execute(interaction) {
        const { guild, user, options } = interaction;
        if (!guild || (guild.ownerId !== user.id && !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator))) {
            return interaction.reply({ content: 'Only the server owner or an administrator can configure verification.', flags: MessageFlags.Ephemeral });
        }
        const sub = options.getSubcommand();
        if (sub === 'reset' && guild.ownerId !== user.id) {
            return interaction.reply({ content: 'Only the server owner can reset verification.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const db = guild.client.database;
        if (sub === 'reset') {
            await db.removeVerification(guild.id);
            return interaction.editReply('Verification disabled for this server. Existing member roles are unchanged.');
        }
        if (sub === 'status') {
            const saved = await db.getVerification(guild.id);
            if (!saved) return interaction.editReply('Verification is not configured. Use `/setverification set`.');
            const { error } = checkVerification(guild, saved);
            return interaction.editReply([summary(saved), error].filter(Boolean).join('\n'));
        }
        const config = {
            verified: options.getRole('verified', true).id,
            logChannel: options.getChannel('logs', true).id,
            unverified: options.getRole('unverified')?.id ?? null,
            girl: options.getRole('girl')?.id ?? null
        };
        const { error } = checkVerification(guild, config);
        if (error) return interaction.editReply(error);
        await db.setVerification(guild.id, config);
        return interaction.editReply(`**Verification settings saved**\n${summary(config)}`);
    }
};
