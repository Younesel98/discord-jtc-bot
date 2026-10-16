import { SlashCommandBuilder, PermissionFlagsBits } from 'discord.js';

// We will store server configurations globally in memory or your database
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
                .setDescription('Name template (e.g., {username}\'s Room)')
                .setRequired(false)
        ),

    async execute(interaction, client) {
        const guildId = interaction.guild.id;
        const triggerChannel = interaction.options.getChannel('channel');
        const customTemplate = interaction.options.getString('template') || "{username}'s Vc";

        if (triggerChannel.type !== 2) { // 2 = GuildVoice
            return interaction.reply({ content: '❌ Please select a valid **Voice Channel** as the trigger!', ephemeral: true });
        }

        // Save configuration to database/memory helper
        // We'll update getJoinToCreateConfig to support saving per guild
        const config = {
            enabled: true,
            triggerChannels: [triggerChannel.id],
            categoryId: triggerChannel.parentId,
            channelNameTemplate: customTemplate
        };

        // Save to your database storage map
        client.jtcConfigs = client.jtcConfigs || new Map();
        client.jtcConfigs.set(guildId, config);

        return interaction.reply({
            content: `✅ **Join-to-Create configured successfully!**\n` +
                     `• **Trigger Channel:** ${triggerChannel}\n` +
                     `• **Naming Template:** \`${customTemplate}\``,
            ephemeral: true
        });
    }
};
