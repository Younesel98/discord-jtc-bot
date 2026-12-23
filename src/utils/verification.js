import { setTimeout as delay } from 'node:timers/promises';
import { ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits as Permissions } from 'discord.js';

// Resolve every ID in the current guild. Roles, channel access and hierarchy
// can change after setup, so run the same checks before editing a member.
export function checkRoles(guild, config) {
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
    return {};
}

export function checkLogChannel(guild, config) {
    const bot = guild.members.me;
    const logChannel = guild.channels.cache.get(config.logChannel);
    const needed = [Permissions.ViewChannel, Permissions.SendMessages, Permissions.EmbedLinks];
    if (!bot || logChannel?.type !== ChannelType.GuildText || !logChannel.permissionsFor(bot)?.has(needed)) {
        return { error: 'Choose a log text channel where I can view the channel, send messages and embed links.' };
    }
    return { logChannel };
}

export function checkVerification(guild, config) {
    const roles = checkRoles(guild, config);
    return roles.error ? roles : checkLogChannel(guild, config);
}

const pending = new Map();

async function sendLog(channel, embed, interactionId) {
    // A lost HTTP response can follow a successful post. Reuse the same
    // Discord nonce on the retry so the staff channel gets a single message.
    const payload = { embeds: [embed], nonce: interactionId, enforceNonce: true };
    try {
        return await channel.send(payload);
    } catch (error) {
        if (error.status >= 400 && error.status < 500 && error.status !== 429) throw error;
        await delay(500);
        return channel.send(payload);
    }
}

export async function verifyMember(interaction, { addGirlRole = false } = {}) {
    const { guild } = interaction;
    const input = interaction.options.getString('user').trim();
    const id = input.match(/^<@!?(\d{17,20})>$/)?.[1] ?? input;
    if (!guild || !/^\d{17,20}$/.test(id)) {
        return interaction.reply({ content: 'Mention a member or enter their Discord ID in this server.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!interaction.memberPermissions?.has(Permissions.ManageRoles)) {
        return interaction.editReply('You need Manage Roles to verify members.');
    }
    // Both commands edit the same role list. Read fresh member data only
    // after the preceding change to this particular member has finished.
    const key = `${guild.id}:${id}`;
    const previous = pending.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(() => applyVerification(interaction, id, addGirlRole));
    pending.set(key, next);
    try {
        return await next;
    } finally {
        if (pending.get(key) === next) pending.delete(key);
    }
}

async function applyVerification(interaction, id, addGirlRole) {
    const { guild, user } = interaction;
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

    const color = addGirlRole ? 0xff73fa : 0x57f287;
    let welcome;
    if (added.includes(verified)) {
        welcome = new EmbedBuilder()
            .setColor(color)
            .setTitle('✨ Verification successful!')
            .setDescription(`You have been verified in **${guild.name}** by ${user.tag}.`)
            .setThumbnail(guild.iconURL())
            .setFooter({ text: 'Welcome to the community!' })
            .setTimestamp();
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
    // These deliveries are independent. A failed reply or blocked DM must
    // never suppress the audit log or imply that the role update failed.
    const [logged, replied, welcomed] = await Promise.allSettled([
        sendLog(logChannel, log, interaction.id),
        interaction.editReply(`✨ **Verification complete** for ${member.user}\n${summary}`),
        welcome && member.send({ embeds: [welcome] })
    ]);
    const warnings = [];
    if (logged.status === 'rejected') {
        console.error('Verification log delivery failed', guild.id, member.id, logged.reason?.code);
        warnings.push('I could not post the verification log.');
    }
    if (replied.status === 'rejected') warnings.push(`Verification completed for ${member.user}.`);
    if (welcomed.status === 'rejected') warnings.push('I could not send the welcome DM.');
    if (warnings.length) {
        await interaction.followUp({ content: warnings.join('\n'), flags: MessageFlags.Ephemeral })
            .catch(() => console.error('Could not deliver verification notice', interaction.id));
    }
}
