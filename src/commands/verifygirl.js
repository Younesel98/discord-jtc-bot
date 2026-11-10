import { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } from 'discord.js';

export default {
    data: new SlashCommandBuilder()
        .setName('verifygirl')
        .setDescription('Verifies a female user by ID or mention, grants roles, sends a DM, and logs.')
        .addStringOption(option => 
            option.setName('user')
                .setDescription('Tag the user or paste their ID')
                .setRequired(true)
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),

    async execute(interaction) {
        const input = interaction.options.getString('user');
        
        // Extracts numbers whether you tag or paste an ID
        const userId = input.replace(/\D/g, '');
        const targetMember = await interaction.guild.members.fetch(userId).catch(() => null);
        
        const VERIFIED_ROLE_ID = '771838689416314880';
        const UNVERIFIED_ROLE_ID = '1384479870309896202';
        const GIRL_ROLE_ID = '771838806390210641'; 
        const LOG_CHANNEL_ID = '772513872274915328';

        if (!targetMember) {
            return interaction.reply({ content: `❌ Could not find a user with input: \`${input}\``, ephemeral: true });
        }

        // Check if the user is already verified
        if (targetMember.roles.cache.has(VERIFIED_ROLE_ID)) {
            return interaction.reply({ content: `❌ **${targetMember.user.tag}** is already verified!`, ephemeral: true });
        }

        // Check if the target user has Administrator permissions
        if (targetMember.permissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: `❌ You cannot verify an administrator!`, ephemeral: true });
        }

        // Role Swap & Addition: Add Verified + Girl, Remove Unverified
        try {
            await targetMember.roles.add([VERIFIED_ROLE_ID, GIRL_ROLE_ID]);
            await targetMember.roles.remove(UNVERIFIED_ROLE_ID);
        } catch (error) {
            console.error('Failed to update roles:', error);
            return interaction.reply({ content: `❌ Failed to update roles. Check my permissions and role hierarchy.`, ephemeral: true });
        }

        // Acknowledge interaction to admin
        await interaction.reply({ content: `✅ Successfully verified ${targetMember.user.tag} and assigned the Girl role!`, ephemeral: true });

        // Clean, professional DM Embed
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
            interaction.followUp({ content: `⚠️ Warning: Could not send DM to user (DMs disabled).`, ephemeral: true });
        });

        // Send log message to Admin Log Channel
        const logChannel = interaction.guild.channels.cache.get(LOG_CHANNEL_ID);
        if (logChannel) {
            const logEmbed = new EmbedBuilder()
                .setTitle('🛡️ Member Verified (Girl) Log')
                .setColor(0xff73fa)
                .addFields(
                    { name: 'Verified User', value: `${targetMember.user} (\`${targetMember.user.id}\`)`, inline: true },
                    { name: 'Admin', value: `${interaction.user} (\`${interaction.user.id}\`)`, inline: true },
                    { name: 'Role Added', value: `<@&${GIRL_ROLE_ID}>`, inline: true }
                )
                .setTimestamp();

            await logChannel.send({ embeds: [logEmbed] });
        }
    }
};