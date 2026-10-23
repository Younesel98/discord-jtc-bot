import { SlashCommandBuilder, PermissionFlagsBits, ChannelType } from 'discord.js';

export default {
    data: new SlashCommandBuilder()
        .setName('mssg')
        .setDescription('Send a custom message to a specified channel (Admin only).')
        // Restrict execution to server Administrators by default
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addChannelOption(option =>
            option
                .setName('channel')
                .setDescription('The channel where the message will be sent')
                .setRequired(true)
                // Restrict selection to text or voice channels with chat
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildAnnouncement)
        )
        .addStringOption(option =>
            option
                .setName('content')
                .setDescription('The message text to send')
                .setRequired(true)
        ),

    async execute(interaction) {
        // Double-check Administrator permissions for safety
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ You need Administrator permissions to use this command.',
                flags: 64 // Ephemeral message (only visible to the command user)
            });
        }

        const targetChannel = interaction.options.getChannel('channel');
        const messageContent = interaction.options.getString('content');

        try {
            // Send the message to the requested channel
            await targetChannel.send({ content: messageContent });

            // Confirm sending to the admin executing the command
            return interaction.reply({
                content: `✅ Message successfully sent to ${targetChannel}!`,
                flags: 64
            });
        } catch (error) {
            console.error('Failed to send message via /mssg:', error);
            return interaction.reply({
                content: '❌ Failed to send message. Make sure I have permission to view and send messages in that channel.',
                flags: 64
            });
        }
    }
};
