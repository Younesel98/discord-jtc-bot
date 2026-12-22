import { EmbedBuilder, MessageFlags, PermissionFlagsBits } from 'discord.js';

const VERIFIED = '771838689416314880';
const UNVERIFIED = '1384479870309896202';
const GIRL = '771838806390210641';
const LOG_CHANNEL = '772513872274915328';

export async function verifyMember(interaction, { addGirlRole = false } = {}) {
    const { guild, user } = interaction;
    const input = interaction.options.getString('user').trim();
    const id = input.match(/^<@!?(\d{17,20})>$/)?.[1] ?? input;
    if (!guild || !/^\d{17,20}$/.test(id)) {
        return interaction.reply({ content: 'Mention a member or enter their Discord ID in this server.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const member = await guild.members.fetch({ user: id, force: true }).catch(() => null);
    if (!member) return interaction.editReply('I could not find this member on the server.');
    if (member.permissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.editReply('You cannot verify an administrator.');
    }

    const required = addGirlRole ? [VERIFIED, GIRL] : [VERIFIED];
    const current = member.roles.cache;
    const added = required.filter(role => !current.has(role));
    const removeUnverified = current.has(UNVERIFIED);
    if (!added.length && !removeUnverified) {
        return interaction.editReply(`${member.user} already has the requested verification roles.`);
    }

    // Swap the verification roles in one Discord edit. Keep unrelated roles,
    // excluding @everyone, which Discord adds to every member automatically.
    const roles = [...current.keys()].filter(role => role !== guild.id && role !== UNVERIFIED);
    try {
        const updated = await member.roles.set([...roles, ...added], `Verification by ${user.id}`);
        const confirmed = updated.roles.cache;
        if (confirmed.has(UNVERIFIED) || required.some(role => !confirmed.has(role))) {
            return interaction.editReply('Verification incomplete. Check the member’s roles and retry.');
        }
    } catch (error) {
        console.error('Verification role update failed:', error.message);
        return interaction.editReply('Verification failed. Check my Manage Roles permission and role hierarchy, then retry.');
    }

    const changes = added.map(role => `Added <@&${role}>`);
    if (removeUnverified) changes.push(`Removed <@&${UNVERIFIED}>`);
    const summary = changes.join('\n');
    await interaction.editReply(`✨ **Verification complete** for ${member.user}\n${summary}`);

    const color = addGirlRole ? 0xff73fa : 0x57f287;
    const warn = content => interaction.followUp({ content, flags: MessageFlags.Ephemeral });
    if (added.includes(VERIFIED)) {
        const welcome = new EmbedBuilder()
            .setColor(color)
            .setTitle('✨ Verification successful!')
            .setDescription(`You have been verified in **${guild.name}** by ${user.tag}.`)
            .setThumbnail(guild.iconURL())
            .setFooter({ text: 'Welcome to the community!' })
            .setTimestamp();
        await member.send({ embeds: [welcome] }).catch(() => warn('I could not send the welcome DM.'));
    }

    const logChannel = guild.channels.cache.get(LOG_CHANNEL);
    if (logChannel) {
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
}
