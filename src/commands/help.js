import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default {
    data: new SlashCommandBuilder()
        .setName('help')
        .setDescription('Displays a list of all available bot commands and their descriptions.'),

    async execute(interaction) {
        const commandFiles = fs.readdirSync(__dirname).filter(file => file.endsWith('.js'));
        const fields = [];

        // Automatically load all slash commands from src/commands/
        for (const file of commandFiles) {
            const filePath = path.join(__dirname, file);
            const command = await import(`file://${filePath}`);
            
            if (command.default?.data) {
                // Skip raw setjointocreate/jointocreate if they are already in the folder so they don't duplicate
                if (['setjointocreate', 'jointocreate'].includes(command.default.data.name)) continue;

                fields.push({
                    name: `🔹 \`/${command.default.data.name}\``,
                    value: command.default.data.description || 'No description provided.',
                    inline: false
                });
            }
        }

        // Add the Join-to-Create subcommands explicitly
        fields.push(
            {
                name: '🔊 `/setjointocreate set`',
                value: 'Sets up the Join-to-Create voice channel system.',
                inline: false
            },
            {
                name: '🔇 `/jointocreate reset`',
                value: 'Resets and removes the Join-to-Create voice channel configuration.',
                inline: false
            }
        );

        const helpEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('🤖 Bot Commands & Help Menu')
            .setDescription('Here is a complete list of all commands and what they do:')
            .addFields(fields)
            .setFooter({ 
                text: `Requested by ${interaction.user.tag}`, 
                iconURL: interaction.user.displayAvatarURL({ dynamic: true }) 
            })
            .setTimestamp();

        await interaction.reply({ embeds: [helpEmbed], ephemeral: true });
    }
};