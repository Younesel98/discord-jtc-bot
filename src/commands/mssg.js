import { SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder } from 'discord.js';

export default {
    data: new SlashCommandBuilder()
        .setName('mssg')
        .setDescription('Send a custom message or designed embed to a channel (Admin only).')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addChannelOption(option =>
            option
                .setName('channel')
                .setDescription('The channel where the message will be sent')
                .setRequired(true)
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildAnnouncement)
        )
        .addStringOption(option =>
            option
                .setName('content')
                .setDescription('The text or content to send')
                .setRequired(true)
        )
        .addBooleanOption(option =>
            option
                .setName('designed')
                .setDescription('Set to true to format the message as a designed embed with a sidebar stripe')
                .setRequired(false)
        ),

    async execute(interaction) {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({
                content: '❌ You need Administrator permissions to use this command.',
                flags: 64
            });
        }

        const targetChannel = interaction.options.getChannel('channel');
        const contentText = interaction.options.getString('content');
        const isDesigned = interaction.options.getBoolean('designed') ?? false;

        try {
            if (isDesigned) {
                // Creates a clean embed style matching the requested border stripe layout
                const designedEmbed = new EmbedBuilder()
                    .setColor('#2B2D31') // Dark neutral color matching Discord's dark theme panel
                    .setDescription(contentText);

                await targetChannel.send({ embeds: [designedEmbed] });
            } else {
                // Sends as regular plain text message
                await targetChannel.send({ content: contentText });
            }

            return interaction.reply({
                content: `✅ Message successfully sent to ${targetChannel}!`,
                flags: 64
            });
        } catch (error) {
            console.error('Failed to send message via /mssg:', error);
            return interaction.reply({
                content: '❌ Failed to send message. Check bot permissions in that channel.',
                flags: 64
            });
        }
    }
};
