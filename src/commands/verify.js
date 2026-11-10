import { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } from 'discord.js';

export default {
    data: new SlashCommandBuilder()
        .setName('verify')
        .setDescription('Verifies a user by ID or mention, swaps roles, sends a DM, and logs the action.')
        .addStringOption(option => 
            option.setName('user')
                .setDescription('Tag the user or paste their ID')
                .setRequired(true)
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),

    async execute(interaction) {
        const input = interaction.options.getString('user');
        
        const userId = input.replace(/\D/g, '');
        const targetMember = await interaction.guild.members.fetch(userId).catch(() => null);
        
        const VERIFIED_ROLE_ID = '771838689416314880';
        const UNVERIFIED_ROLE_ID = '1384479870309896202';
        const LOG_CHANNEL_ID = '772513872274915328';

        if (!targetMember) {
            return interaction.reply({ content: `❌ Could not find a member with input: \`${input}\``, ephemeral: true });
        }

        if (targetMember.roles.cache.has(VERIFIED_ROLE_ID)) {
            return interaction.reply({ content: `⚠️ ${targetMember.user} is already verified with <@&${VERIFIED_ROLE_ID}>!`, ephemeral: true });
        }

        if (targetMember.permissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: `❌ You cannot verify an administrator!`, ephemeral: true });
        }

        try {
            await targetMember.roles.add(VERIFIED_ROLE_ID);
            await targetMember.roles.remove(UNVERIFIED_ROLE_ID).catch(() => {});
        } catch (error) {
            console.error('Failed to update roles:', error);
            return interaction.reply({ content: `❌ Failed to update roles. Check role hierarchy and permissions.`, ephemeral: true });
        }

        // Clean response with role tagging
        await interaction.reply({ 
            content: `✨ **Verification Complete**\nGranted <@&${VERIFIED_ROLE_ID}> to ${targetMember.user} and removed <@&${UNVERIFIED_ROLE_ID}>.`, 
            ephemeral: true 
        });

        const dmEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('✨ Verification Successful!')
            .setDescription(`You have been successfully verified in **${interaction.guild.name}**.`)
            .addFields(
                { name: 'Verified By', value: `${interaction.user.tag}`, inline: true },
                { name: 'Server', value: `${interaction.guild.name}`, inline: true }
            )
            .setThumbnail(interaction.guild.iconURL({ dynamic: true }))
            .setFooter({ text: 'Welcome to the community!' })
            .setTimestamp();

        await targetMember.send({ embeds: [dmEmbed] }).catch(() => {
            interaction.followUp({ content: `⚠️ Warning: Could not send DM to ${targetMember.user} (DMs disabled).`, ephemeral: true });
        });

        const logChannel = interaction.guild.channels.cache.get(LOG_CHANNEL_ID);
        if (logChannel) {
            const logEmbed = new EmbedBuilder()
                .setTitle('🛡️ Member Verification Log')
                .setColor(0x57f287)
                .addFields(
                    { name: 'Verified User', value: `${targetMember.user} (\`${targetMember.user.id}\`)`, inline: true },
                    { name: 'Admin', value: `${interaction.user} (\`${interaction.user.id}\`)`, inline: true },
                    { name: 'Role Added', value: `<@&${VERIFIED_ROLE_ID}>`, inline: true }
                )
                .setTimestamp();

            await logChannel.send({ embeds: [logEmbed] });
        }
    }
};s