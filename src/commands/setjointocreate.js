import { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } from 'discord.js';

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
                        .addChannelTypes(ChannelType.GuildVoice)
                        .setRequired(true)
                )
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('status')
                .setDescription('Show the current Join-to-Create lobby')
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('reset')
                .setDescription('Reset/Delete the existing Join-to-Create configuration')
        ),

    async execute(interaction, client) {
        const { guild, options } = interaction;
        const db = client.database;
        const sub = options.getSubcommand();
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const saved = await db.getGuildConfig(guild.id);
        const trigger = saved?.enabled && saved.triggerChannels?.[0];

        if (sub === 'status') {
            let status = 'No lobby configured. Use `/setjointocreate set`.';
            if (trigger) {
                const channel = guild.channels.cache.get(trigger);
                status = channel?.type === ChannelType.GuildVoice
                    ? `Lobby **<#${trigger}>**`
                    : `I can’t find the saved voice channel \`${trigger}\`. Check my access or reset the lobby.`;
            }
            return interaction.editReply(status);
        }

        if (sub === 'reset') {
            if (!saved) return interaction.editReply('There is no saved lobby on this server.');
            await db.removeGuildConfig(guild.id);
            return interaction.editReply('Removed the Join-to-Create lobby. Existing rooms will still close when empty.');
        }

        if (trigger) {
            return interaction.editReply('A lobby is already configured. Use `/setjointocreate status` to check it or `/setjointocreate reset` to change it.');
        }
        const channel = options.getChannel('channel', true);
        if (await db.getRoom(guild.id, channel.id)) {
            return interaction.editReply('Choose a permanent voice channel as the lobby.');
        }
        await db.setGuildConfig(guild.id, {
            enabled: true,
            triggerChannels: [channel.id],
            categoryId: channel.parentId,
            channelNameTemplate: "{username}'s VC"
        });
        return interaction.editReply(`Saved <#${channel.id}> as the Join-to-Create lobby.`);
    }
};
