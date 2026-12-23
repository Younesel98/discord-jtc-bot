import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { commandGuide } from '../voice/views.js';

function slashGuide() {
    return new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('📖 Command guide')
        .setDescription('Use `/help` to open this private guide. Choose **Rooms**, **Access** or **Ownership** below for voice commands. Server administrators can use every slash command. Only room owners and co-owners can manage temporary rooms.')
        .addFields(
            {
                name: '🔊 Join-to-Create · Manage Server',
                value: [
                    '`/setjointocreate set` Choose a voice lobby. Joining it creates a temporary room and moves you into it.',
                    '`/setjointocreate status` Find the current lobby.',
                    '`/setjointocreate reset` Stop creating rooms. Existing rooms close when empty. Reset before choosing a different lobby.'
                ].join('\n')
            },
            {
                name: '⚙️ Verification setup · Server owner or administrator',
                value: [
                    '`/setverification set` Choose the verified role and staff log channel. This replaces the previous setup, so reselect any optional unverified and girl roles you want to keep.',
                    '`/setverification status` Review the roles, log channel and permission issues.',
                    '`/setverification reset` Disable verification for this server. Members keep their current roles.'
                ].join('\n')
            },
            {
                name: '🛡️ Verify members · Manage Roles',
                value: [
                    '`/verify` Give the verified role and remove the unverified role if configured.',
                    '`/verifygirl` Also give the configured girl role, even if the member is already verified.',
                    'Mention a member or enter their ID. Your role must be above the roles you change. Both commands log changes and send a welcome DM only when adding the verified role.'
                ].join('\n')
            },
            {
                name: '🔎 Server checks · Administrator',
                value: '`/diagnose` Privately check the voice lobby, panel permissions, verification roles and staff logs. Join a temporary room to check it too.'
            },
            {
                name: '📣 Announcements · Administrator',
                value: '`/mssg` Post a message as the bot. Choose a channel and enter your content. Add a title or turn on `designed` for an embed. Typed mentions are silent. To ping @here or @everyone, select `notify` and confirm the private preview within 60 seconds.'
            }
        );
}

const pages = new Map([
    ['slash', 'Slash'],
    ['rooms', 'Rooms'],
    ['access', 'Access'],
    ['ownership', 'Ownership']
]);

function guide(page) {
    const embed = page === 'slash' ? slashGuide() : commandGuide(page);
    const buttons = Array.from(pages, ([id, label]) =>
        new ButtonBuilder()
            .setCustomId(`help:${id}`)
            .setLabel(label)
            .setStyle(id === page ? ButtonStyle.Primary : ButtonStyle.Secondary)
            .setDisabled(id === page)
    );
    return { embeds: [embed], components: [new ActionRowBuilder().addComponents(buttons)] };
}

export default {
    data: new SlashCommandBuilder()
        .setName('help')
        .setDescription('Browse slash commands, voice controls and the permissions needed to use them.'),

    execute(interaction) {
        return interaction.reply({ ...guide('slash'), flags: MessageFlags.Ephemeral });
    },

    handleButton(interaction) {
        const page = interaction.customId.slice('help:'.length);
        return interaction.update(guide(pages.has(page) ? page : 'slash'));
    }
};
