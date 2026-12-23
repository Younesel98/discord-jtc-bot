import { ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits as Permissions } from 'discord.js';

// Resolve every ID in the current guild. Roles, channel access and hierarchy
// can change after setup, so run the same checks before editing a member.
export function checkVerification(guild, config) {
    const roles = [config.verified, config.unverified, config.girl].filter(Boolean);
    if (new Set(roles).size !== roles.length) {
        return { error: 'Choose a different role for each verification setting.' };
    }
    const bot = guild.members.me;
    if (!bot?.permissions.has(Permissions.ManageRoles)) {
        return { error: 'I need Manage Roles to verify members.' };
    }
    for (const id of roles) {
        const role = guild.roles.cache.get(id);
        if (!role || id === guild.id || role.managed || role.permissions.has(Permissions.Administrator)) {
            return { error: 'Choose existing member roles. I cannot use @everyone, managed roles or administrator roles.' };
        }
        if (!role.editable) return { error: `Move my bot role above <@&${id}> in the server role list.` };
    }
    const logChannel = guild.channels.cache.get(config.logChannel);
    const needed = [Permissions.ViewChannel, Permissions.SendMessages, Permissions.EmbedLinks];
    if (logChannel?.type !== ChannelType.GuildText || !logChannel.permissionsFor(bot)?.has(needed)) {
        return { error: 'Choose a log text channel where I can view the channel, send messages and embed links.' };
    }
    return { logChannel };
}

export async function verifyMember(interaction, { addGirlRole = false } = {}) {
    const { guild, user } = interaction;
    const input = interaction.options.getString('user').trim();
    const id = input.match(/^<@!?(\d{17,20})>$/)?.[1] ?? input;
    if (!guild || !/^\d{17,20}$/.test(id)) {
        return interaction.reply({ content: 'Mention a member or enter their Discord ID in this server.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!interaction.memberPermissions?.has(Permissions.ManageRoles)) {
        return interaction.editReply('You need Manage Roles to verify members.');
    }
    const config = await guild.client.database.getVerification(guild.id);
    if (!config?.verified) {
        return interaction.editReply('Ask the server owner or an administrator to configure verification with `/setverification set`.');
    }
    const { verified, unverified, girl } = config;
    if (addGirlRole && !girl) {
        return interaction.editReply('Ask the server owner or an administrator to set the girl role with `/setverification set`.');
    }
    const active = addGirlRole ? config : { ...config, girl: null };
    const { logChannel, error } = checkVerification(guild, active);
    if (error) return interaction.editReply(`${error} Ask the server owner or an administrator to check \`/setverification status\`.`);

    const member = await guild.members.fetch({ user: id, force: true }).catch(() => null);
    if (!member) return interaction.editReply('I could not find this member on the server.');
    if (member.permissions.has(Permissions.Administrator)) {
        return interaction.editReply('You cannot verify an administrator.');
    }

    const required = addGirlRole ? [verified, girl] : [verified];
    const current = member.roles.cache;
    const added = required.filter(role => !current.has(role));
    const removeUnverified = unverified && current.has(unverified);
    if (!added.length && !removeUnverified) {
        return interaction.editReply(`${member.user} already has the requested verification roles.`);
    }

    // The bot may outrank the moderator. Never use that to bypass Discord's role hierarchy.
    if (user.id !== guild.ownerId) {
        const highest = interaction.member.roles.highest;
        const changed = removeUnverified ? [...added, unverified] : added;
        if (changed.some(role => highest.comparePositionTo(role) <= 0)) {
            return interaction.editReply('Your highest role must be above the roles you change.');
        }
    }

    // Swap the verification roles in one Discord edit. Keep unrelated roles,
    // excluding @everyone, which Discord adds to every member automatically.
    const roles = [...current.keys()].filter(role => role !== guild.id && role !== unverified);
    try {
        const updated = await member.roles.set([...roles, ...added], `Verification by ${user.id}`);
        const confirmed = updated.roles.cache;
        if (confirmed.has(unverified) || required.some(role => !confirmed.has(role))) {
            return interaction.editReply('Verification incomplete. Check the member’s roles and retry.');
        }
    } catch (error) {
        console.error('Verification role update failed:', error.message);
        return interaction.editReply('Verification failed. Check my Manage Roles permission and role hierarchy, then retry.');
    }

    const changes = added.map(role => `Added <@&${role}>`);
    if (removeUnverified) changes.push(`Removed <@&${unverified}>`);
    const summary = changes.join('\n');
    await interaction.editReply(`✨ **Verification complete** for ${member.user}\n${summary}`);

    const color = addGirlRole ? 0xff73fa : 0x57f287;
    const warn = content => interaction.followUp({ content, flags: MessageFlags.Ephemeral });
    if (added.includes(verified)) {
        const welcome = new EmbedBuilder()
            .setColor(color)
            .setTitle('✨ Verification successful!')
            .setDescription(`You have been verified in **${guild.name}** by ${user.tag}.`)
            .setThumbnail(guild.iconURL())
            .setFooter({ text: 'Welcome to the community!' })
            .setTimestamp();
        await member.send({ embeds: [welcome] }).catch(() => warn('I could not send the welcome DM.'));
    }

    const log = new EmbedBuilder()
        .setColor(color)
        .setTitle(addGirlRole ? '🛡️ Member Verification (Girl) Log' : '🛡️ Member Verification Log')
        .addFields(
            { name: 'Verified user', value: `${member.user} (${member.id})`, inline: true },
            { name: 'Admin', value: `${user} (${user.id})`, inline: true },
            { name: 'Role changes', value: summary }
        )
        .setTimestamp();
    await logChannel.send({ embeds: [log] }).catch(() => warn('I could not post the verification log.'));
}
