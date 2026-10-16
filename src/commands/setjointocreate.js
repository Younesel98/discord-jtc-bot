import { SlashCommandBuilder, PermissionFlagsBits } from 'discord.js';
import { getJoinToCreateConfig, setJoinToCreateConfig, removeJoinToCreateConfig } from '../utils/database.js';

export default {
    data: new SlashCommandBuilder()
        .setName('setjointocreate')
        .setDescription('Configure the Join-to-Create system for this server')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand(subcommand =>
            subcommand
                .setName('set')
                .setDescription('Set the Join-to-Create trigger channel')
                .addChannelOption(option =>
                    option.setName('channel')
                        .setDescription('The voice channel that triggers room creation')
                        .setRequired(true)
                )
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('reset')
                .setDescription('Reset/Delete the existing Join-to-Create configuration')
        ),

    async execute(interaction, client) {
        const guildId = interaction.guild.id;
        const sub = interaction.options.getSubcommand();
        const existingConfig = await getJoinToCreateConfig(client, guildId);

        if (sub === 'reset') {
            if (!existingConfig || !existingConfig.enabled) {
                return interaction.reply({ content: '❌ There is no active Join-to-Create trigger configured on this server.', ephemeral: true });
            }

            await removeJoinToCreateConfig(client, guildId);
            return interaction.reply({ content: '✅ Successfully **reset and removed** the Join-to-Create configuration for this server.', ephemeral: true });
        }

        if (sub === 'set') {
            // Block setting a second trigger if one already exists
            if (existingConfig && existingConfig.enabled) {
                return interaction.reply({ 
                    content: `❌ **A Join-to-Create trigger is already assigned on this server!**\n` +
                             `You must reset the current configuration first by running:\n` +
                             `\`/\` \`setjointocreate reset\``, 
                    ephemeral: true 
                });
            }

            const triggerChannel = interaction.options.getChannel('channel');

            if (triggerChannel.type !== 2) { // 2 = GuildVoice
                return interaction.reply({ content: '❌ Please select a valid **Voice Channel** as the trigger!', ephemeral: true });
            }

            // Directly hardcoded template: {username}'s VC
            const config = {
                enabled: true,
                triggerChannels: [triggerChannel.id],
                categoryId: triggerChannel.parentId,
                channelNameTemplate: "{username}'s VC"
            };

            await setJoinToCreateConfig(client, guildId, config);

            return interaction.reply({
                content: `✅ **Join-to-Create configured successfully!**\n` +
                         `• **Trigger Channel:** ${triggerChannel}\n` +
                         `• **Naming Format:** \`{username}'s VC\``,
                ephemeral: true
            });
        }
    }
};
