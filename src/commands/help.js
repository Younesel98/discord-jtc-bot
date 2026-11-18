import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';

export default {
    data: new SlashCommandBuilder()
        .setName('help')
        .setDescription('Displays a list of all available bot commands and their descriptions.'),

    async execute(interaction) {
        // Build an elegant embed showing all commands
        const helpEmbed = new EmbedBuilder()
            .setColor(0x57f287) // Success green color
            .setTitle('🤖 Bot Commands & Help Menu')
            .setDescription('Here is a complete list of commands available on this server and what they do:')
            .addFields(
                { 
                    name: '🛡️ `/verify`', 
                    value: 'Verifies a user by tag or ID, grants the verified role, removes the unverified role, sends a welcome DM, and logs the action.', 
                    inline: false 
                },
                { 
                    name: '🌸 `/verifygirl`', 
                    value: 'Verifies a female user or adds the girl role (even if already verified), handles roles dynamically, sends a welcome DM, and logs the action.', 
                    inline: false 
                },
                { 
                    name: '❓ `/help`', 
                    value: 'Displays this interactive help menu with all available bot commands.', 
                    inline: false 
                }
            )
            .setFooter({ 
                text: `Requested by ${interaction.user.tag}`, 
                iconURL: interaction.user.displayAvatarURL({ dynamic: true }) 
            })
            .setTimestamp();

        // Send the response ephemerally so only the user typing it can see it (or remove { ephemeral: true } if you want it public)
        await interaction.reply({ embeds: [helpEmbed], ephemeral: true });
    }
};