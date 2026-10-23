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
                .setDescription('The text content (supports Markdown headers like # text)')
                .setRequired(true)
        )
        .addStringOption(option =>
            option
                .setName('title')
                .setDescription('Optional bold title at the top of the embed')
                .setRequired(false)
        )
        .addBooleanOption(option =>
            option
                .setName('designed')
                .setDescription('Set to true to format as a designed embed with a sidebar stripe')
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
        const titleText = interaction.options.getString('title');
        const isDesigned = interaction.options.getBoolean('designed') ?? false;

        try {
            // Check if @everyone or @here is included in the text
            const containsEveryone = contentText.includes('@everyone');
            const containsHere = contentText.includes('@here');

            // Build outer content ping string if present
            let outerContent = '';
            if (containsEveryone) outerContent += '@everyone ';
            if (containsHere) outerContent += '@here ';

            if (isDesigned) {
                // Remove @everyone/@here from description so it doesn't duplicate
                let cleanEmbedText = contentText
                    .replace(/@everyone/g, '')
                    .replace(/@here/g, '')
                    .trim();

                const designedEmbed = new EmbedBuilder()
                    .setColor('#2B2D31')
                    .setDescription(cleanEmbedText || contentText);

                if (titleText) {
                    designedEmbed.setTitle(titleText);
                }

                await targetChannel.send({ 
                    content: outerContent.trim() || undefined,
                    embeds: [designedEmbed],
                    allowedMentions: { parse: ['everyone', 'roles', 'users'] }
                });
            } else {
                let fullMessage = contentText;
                if (titleText) {
                    fullMessage = `**${titleText}**\n${contentText}`;
                }

                await targetChannel.send({ 
                    content: fullMessage,
                    allowedMentions: { parse: ['everyone', 'roles', 'users'] }
                });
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
