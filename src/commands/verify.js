import { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } from 'discord.js';

export default {
    data: new SlashCommandBuilder()
        .setName('verify')
        .setDescription('Verifies a user, swaps roles, sends a DM, and logs the action.')
        .addUserOption(option => 
            option.setName('target')
                .setDescription('The user to verify (mention or ID)')
                .setRequired(true)
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),

    async execute(interaction) {
        const targetUser = interaction.options.getUser('target');
        const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
        
        const VERIFIED_ROLE_ID = '771838689416314880';
        const UNVERIFIED_ROLE_ID = '1384479870309896202';
        const LOG_CHANNEL_ID = '772513872274915328';

        if (!targetMember) {
            return interaction.reply({ content: '❌ Could not find that user in this server.', ephemeral: true });
        }

        // Check if the user is already verified
        if (targetMember.roles.cache.has(VERIFIED_ROLE_ID)) {
            return interaction.reply({ content: `❌ **${targetUser.tag}** is already verified!`, ephemeral: true });
        }

        // Check if the target user has Administrator permissions
        if (targetMember.permissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: `❌ You cannot verify an administrator!`, ephemeral: true });
        }

        // Role Swap: Add Verified and Remove Unverified
        try {
            await targetMember.roles.add(VERIFIED_ROLE_ID);
            await targetMember.roles.remove(UNVERIFIED_ROLE_ID);
        } catch (error) {
            console.error('Failed to update roles:', error);
            return interaction.reply({ content: '❌ Failed to update roles. Check my permissions/role hierarchy.', ephemeral: true });
        }

        // Acknowledge interaction to admin
        await interaction.reply({ content: `✅ Successfully verified ${targetUser.tag}!`, ephemeral: true });

        // Clean, professional DM Embed
        const dmEmbed = new EmbedBuilder()
            .setColor(0x57f287) // Soft success green
            .setTitle('✨ Verification Successful!')
            .setDescription(`You have been successfully verified in **${interaction.guild.name}**.`)
            .addFields(
                { name: 'Verified By', value: `${interaction.user.tag}`, inline: true },
                { name: 'Server', value: `${interaction.guild.name}`, inline: true }
            )
            .setThumbnail(interaction.guild.iconURL({ dynamic: true }))
            .setFooter({ text: 'Welcome to the community!' })
            .setTimestamp();

        await targetUser.send({ embeds: [dmEmbed] }).catch(() => {
            // User has DMs closed
            interaction.followUp({ content: '⚠️ Warning: Could not send DM to user (DMs disabled).', ephemeral: true });
        });

        // Send log message to Admin Log Channel
        const logChannel = interaction.guild.channels.cache.get(LOG_CHANNEL_ID);
        if (logChannel) {
            const logEmbed = new EmbedBuilder()
                .setTitle('🛡️ Member Verified Log')
                .setColor(0x57f287)
                .addFields(
                    { name: 'Verified User', value: `${targetUser} (\`${targetUser.id}\`)`, inline: true },
                    { name: 'Admin', value: `${interaction.user} (\`${interaction.user.id}\`)`, inline: true }
                )
                .setTimestamp();

            await logChannel.send({ embeds: [logEmbed] });
        }
    }
};