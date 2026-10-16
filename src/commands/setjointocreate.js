import { SlashCommandBuilder, PermissionFlagsBits } from 'discord.js';
import { setJoinToCreateConfig } from '../utils/database.js';

export default {
    data: new SlashCommandBuilder()
        .setName('setjointocreate')
        .setDescription('Configure the Join-to-Create system for this server')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addChannelOption(option =>
            option.setName('channel')
                .setDescription('The voice channel that triggers room creation')
                .setRequired(true)
        )
        .addStringOption(option =>
            option.setName('template')
                .setDescription('Name template (default: {username}\'s VC)')
                .setRequired(false)
        ),

    async execute(interaction, client) {
        const guildId = interaction.guild.id;
        const triggerChannel = interaction.options.getChannel('channel');
        
        // Set the default template here to use {username}'s VC
        const customTemplate = interaction.options.getString('template') || "{username}'s VC";

        if (triggerChannel.type !== 2) { // 2 = GuildVoice
            return interaction.reply({ content: '❌ Please select a valid **Voice Channel** as the trigger!', ephemeral: true });
        }

        const config = {
            enabled: true,
            triggerChannels: [triggerChannel.id],
            categoryId: triggerChannel.parentId,
            channelNameTemplate: customTemplate
        };

        await setJoinToCreateConfig(client, guildId, config);

        return interaction.reply({
            content: `✅ **Join-to-Create configured successfully!**\n` +
                     `• **Trigger Channel:** ${triggerChannel}\n` +
                     `• **Naming Template:** \`${customTemplate}\``,
            ephemeral: true
        });
    }
};
