import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, ComponentType,
    EmbedBuilder, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder
} from 'discord.js';

const silent = { parse: [] };

function draft(content, title, designed, notify) {
    if (!content?.trim()) return { error: 'Enter a message before posting.' };
    if (title?.length > 256) return { error: 'Shorten the title to 256 characters or fewer.' };
    const ping = notify ? `@${notify}` : '';
    const mentions = notify ? { parse: ['everyone'] } : silent;
    if (designed) {
        if (content.length > 4096) return { error: 'Shorten the embed to 4,096 characters or fewer.' };
        const embed = new EmbedBuilder().setColor(0x2b2d31).setDescription(content);
        if (title) embed.setTitle(title);
        return { content: ping || undefined, embeds: [embed], allowedMentions: mentions };
    }

    let body = title ? `**${title}**\n${content}` : content;
    // Discord groups both broadcast mentions under one allowedMentions flag.
    // Only the selected prefix may notify people, even if the body quotes another one.
    if (notify) body = ping + '\n' + body.replace(/@(everyone|here)/gi, '@\u200b$1');
    if (body.length > 2000) {
        return { error: 'Plain messages must fit in 2,000 characters including the title and ping. Shorten it or choose an embed.' };
    }
    return { content: body, allowedMentions: mentions };
}

async function confirmBroadcast(interaction, channel, payload, notify) {
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('announce:send').setLabel(`Send @${notify}`).setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('announce:cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    );
    const message = await interaction.editReply({
        content: `**Preview for <#${channel.id}>**\nThis will notify **@${notify}**. Confirm within 60 seconds.`,
        embeds: payload.embeds ?? [new EmbedBuilder().setDescription(payload.content)],
        allowedMentions: silent, components: [row]
    });
    const click = await message.awaitMessageComponent({
        componentType: ComponentType.Button, time: 60_000,
        filter: button => button.user.id === interaction.user.id && button.guildId === interaction.guildId
    }).catch(() => null);
    if (!click) return 'Preview expired. Nothing was sent.';
    await click.deferUpdate();
    if (click.customId !== 'announce:send') return 'Cancelled. Nothing was sent.';
    if (!click.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
        return 'You need Administrator permission to send this announcement.';
    }
    if (!channel.permissionsFor(interaction.guild.members.me)?.has(PermissionFlagsBits.MentionEveryone)) {
        return 'I need permission to mention everyone in the selected channel. Nothing was sent.';
    }
    return null;
}

export default {
    data: new SlashCommandBuilder()
        .setName('mssg')
        .setDescription('Post a message or embed. Broadcast notifications require confirmation.')
        .setContexts(InteractionContextType.Guild)
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addChannelOption(option => option.setName('channel').setDescription('Where to post')
            .setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildAnnouncement))
        .addStringOption(option => option.setName('content').setDescription('Message text. Typed mentions are silent.')
            .setRequired(true).setMaxLength(4096))
        .addStringOption(option => option.setName('title').setDescription('Optional title').setMaxLength(256))
        .addBooleanOption(option => option.setName('designed').setDescription('Display as an embed'))
        .addStringOption(option => option.setName('notify').setDescription('Optional broadcast with a private preview')
            .addChoices({ name: '@here', value: 'here' }, { name: '@everyone', value: 'everyone' })),

    async execute(interaction) {
        if (!interaction.guild || !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: 'You need Administrator permission.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const { options } = interaction;
        const channel = options.getChannel('channel', true);
        const notify = options.getString('notify');
        const finish = content => interaction.editReply({ content, embeds: [], components: [], allowedMentions: silent });
        if (notify && !['everyone', 'here'].includes(notify)) return finish('Choose a valid notification.');
        const payload = draft(options.getString('content', true), options.getString('title'),
            options.getBoolean('designed'), notify);
        if (payload.error) return finish(payload.error);
        if (notify) {
            const cancelled = await confirmBroadcast(interaction, channel, payload, notify);
            if (cancelled) return finish(cancelled);
        }
        try {
            await channel.send({ ...payload, nonce: interaction.id, enforceNonce: true });
        } catch (error) {
            console.error('Announcement delivery failed', channel.id, error.code);
            return finish('I could not confirm delivery. Check the destination and my permissions before retrying.');
        }
        return finish(`Message sent to <#${channel.id}>.`);
    }
};
