import { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } from 'discord.js';

export default {
    data: new SlashCommandBuilder()
        .setName('verifygirl')
        .setDescription('Verifies a female user or adds the girl role, sends a DM, and logs the action.')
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
        const GIRL_ROLE_ID = 'Y771838806390210641'; 
        const LOG_CHANNEL_ID = '772513872274915328';

        if (!targetMember) {
            return interaction.reply({ content: `❌ Could not find a member with input: \`${input}\``, ephemeral: true });
        }

        if (targetMember.permissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: `❌ You cannot verify an administrator!`, ephemeral: true });
        }

        const isAlreadyVerified = targetMember.roles.cache.has(VERIFIED_ROLE_ID);
        const hasGirlRole = targetMember.roles.cache.has(GIRL_ROLE_ID);

        if (isAlreadyVerified && hasGirlRole) {
            return interaction.reply({ 
                content: `⚠️ ${targetMember.user} already has both <@&${VERIFIED_ROLE_ID}> and <@&${GIRL_ROLE_ID}>!`, 
                ephemeral: true 
            });
        }

        try {
            if (isAlreadyVerified) {
                await targetMember.roles.add(GIRL_ROLE_ID);
                await targetMember.roles.remove(UNVERIFIED_ROLE_ID).catch(() => {});
                
                await interaction.reply({ 
                    content: `✨ Added <@&${GIRL_ROLE_ID}> to ${targetMember.user} (User was already verified with <@&${VERIFIED_ROLE_ID}>).`, 
                    ephemeral: true 
                });
            } else {
                await targetMember.roles.add([VERIFIED_ROLE_ID, GIRL_ROLE_ID]);
                await targetMember.roles.remove(UNVERIFIED_ROLE_ID).catch(() => {});
                
                await interaction.reply({ 
                    content: `✨ **Verification Complete**\nGranted <@&${VERIFIED_ROLE_ID}> and <@&${GIRL_ROLE_ID}> to ${targetMember.user}.`, 
                    ephemeral: true 
                });

                const dmEmbed = new EmbedBuilder()
                    .setColor(0xff73fa)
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
            }
        } catch (error) {
            console.error('Failed to update roles:', error);
            return interaction.reply({ content: `❌ Failed to update roles. Check role hierarchy and permissions.`, ephemeral: true });
        }

        const logChannel = interaction.guild.channels.cache.get(LOG_CHANNEL_ID);
        if (logChannel) {
            const logEmbed = new EmbedBuilder()
                .setTitle('🛡️ Member Verification (Girl) Log')
                .setColor(0xff73fa)
                .addFields(
                    { name: 'Verified User', value: `${targetMember.user} (\`${targetMember.user.id}\`)`, inline: true },
                    { name: 'Admin', value: `${interaction.user} (\`${interaction.user.id}\`)`, inline: true },
                    { name: 'Roles Added', value: isAlreadyVerified ? `<@&${GIRL_ROLE_ID}>` : `<@&${VERIFIED_ROLE_ID}>, <@&${GIRL_ROLE_ID}>`, inline: true }
                )
                .setTimestamp();

            await logChannel.send({ embeds: [logEmbed] });
        }
    }
};