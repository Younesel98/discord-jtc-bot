import {
    ActionRowBuilder, ButtonStyle, MessageFlags, ModalBuilder,
    TextInputBuilder, TextInputStyle, UserSelectMenuBuilder
} from 'discord.js';
import { setTimeout as delay } from 'node:timers/promises';
import { roomAccess, runAction } from './actions.js';
import { buttons } from './views.js';

const noPings = { parse: [], repliedUser: false };
const failure = 'I could not finish that room action. Check my channel permissions and try again.';

export async function handleVoiceMessage(message) {
    if (message.author.bot || !message.guild || !/^\.v(?:\s|$)/i.test(message.content)) return;
    const reply = payload => message.reply({ ...payload, allowedMentions: noPings });
    const channelId = message.member?.voice?.channelId;
    if (!channelId) return reply({ content: 'Join a voice room first.' });

    const args = message.content.trim().split(/\s+/).slice(1);
    let action = args.shift()?.toLowerCase() || 'help';
    if (action === 'bl' || action === 'cowner') {
        const sub = args.shift()?.toLowerCase();
        if (!['add', 'remove', 'list', 'clear'].includes(sub)) {
            return reply({ content: `Use \`.v ${action} add @user\`, \`remove @user\`, \`list\` or \`clear\`.` });
        }
        action += '-' + sub;
    }

    try {
        const result = await runAction(message.member, channelId, action, args.join(' '));
        return reply(result);
    } catch (error) {
        console.error('Voice command failed:', error);
        return reply({ content: failure });
    }
}

const forms = new Map([
    ['name', ['Rename room', 'Room name', 100]],
    ['limit', ['Set room limit', 'Member limit (0–99, 0 for unlimited)', 2]],
    ['status', ['Set voice status', 'Voice status', 500]]
]);

const pickers = new Map([
    ['permit', 'Choose who can view and join the room.'],
    ['reject', 'Choose who to disconnect and block from rejoining.'],
    ['transfer', 'Choose a member in this room to become the new owner. You will lose ownership.'],
    ['bl-add', 'Choose who to blacklist and disconnect.'],
    ['bl-remove', 'Choose who to remove from the blacklist.'],
    ['cowner-add', 'Choose who can help manage this room.'],
    ['cowner-remove', 'Choose who to remove as co-owner.']
]);

const confirmations = new Map([
    ['reset', 'Restore default room permissions? This removes custom permits and rejections. The blacklist stays active.'],
    ['bl-clear', 'Clear the entire blacklist and restore previous join permissions?'],
    ['cowner-clear', 'Remove all co-owners from this room?']
]);

function prompt(interaction, channelId, action) {
    const reply = (content, row) => interaction.editReply({
        content, components: [row], allowedMentions: noPings
    });
    if (forms.has(action)) {
        const [title, label, maxLength] = forms.get(action);
        const input = new TextInputBuilder()
            .setCustomId('value').setLabel(label).setStyle(TextInputStyle.Short)
            .setRequired(true).setMaxLength(maxLength);
        const modal = new ModalBuilder().setTitle(title).setCustomId(`vc:${channelId}:${action}`)
            .addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
    }
    if (pickers.has(action)) {
        const menu = new UserSelectMenuBuilder()
            .setCustomId(`vc:${channelId}:${action}`)
            .setPlaceholder('Select one member').setMinValues(1).setMaxValues(1);
        return reply(pickers.get(action), new ActionRowBuilder().addComponents(menu));
    }
    if (action === 'bl' || action === 'cowner') {
        const title = action === 'bl' ? 'Blacklist' : 'Co-owners';
        return reply(`**${title}** · Choose an action.`, buttons(channelId, [
            [action + '-add', 'Add', '➕'], [action + '-remove', 'Remove', '➖'],
            [action + '-list', 'List', '📋'], [action + '-clear', 'Clear', '🗑️', ButtonStyle.Danger]
        ]));
    }
    return reply(confirmations.get(action), buttons(channelId, [
        ['confirm-' + action, 'Confirm', '✔️', ButtonStyle.Danger], ['cancel', 'Cancel', '✖️']
    ]));
}

// A modal must be the initial Discord response. Give a slow access check
// a private continuation button instead of letting the interaction expire.
async function openForm(interaction, channelId, action) {
    const access = roomAccess(interaction.member, channelId, action);
    const timer = new AbortController();
    let result;
    try {
        result = await Promise.race([access, delay(1000, null, { signal: timer.signal })]);
    } finally {
        timer.abort();
    }
    if (result) {
        if (result.error) return interaction.reply({ content: result.error, flags: MessageFlags.Ephemeral });
        return prompt(interaction, channelId, action);
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { error } = await access;
    if (error) return interaction.editReply({ content: error });
    const [title] = forms.get(action);
    return interaction.editReply({
        content: 'Your form is ready.',
        components: [buttons(channelId, [['open-' + action, title, '✏️', ButtonStyle.Primary]])]
    });
}

export async function handleVoiceInteraction(interaction) {
    const [, channelId, action] = interaction.customId.split(':');
    const privateReply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
    if (!interaction.guild || interaction.channelId !== channelId) {
        return privateReply('Use the control panel inside its own voice room.');
    }

    let command = action;
    let value = '';
    let updatePrompt = false;
    if (interaction.isButton()) {
        if (action === 'cancel') return interaction.update({ content: 'Cancelled.', components: [] });
        if (forms.has(action)) return openForm(interaction, channelId, action);
        if (action.startsWith('open-') && forms.has(action.slice(5))) {
            if (interaction.member.voice.channelId !== channelId) return privateReply('Join this voice room before using its controls.');
            // The form holds no private data. runAction rechecks access on submission.
            return prompt(interaction, channelId, action.slice(5));
        }
        if (pickers.has(action) || confirmations.has(action) || action === 'bl' || action === 'cowner') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const { error } = await roomAccess(interaction.member, channelId, action);
            if (error) return interaction.editReply({ content: error });
            return prompt(interaction, channelId, action);
        }
        if (action.startsWith('confirm-')) {
            command = action.slice('confirm-'.length);
            if (!confirmations.has(command)) return privateReply('Unknown confirmation.');
            updatePrompt = true;
        }
    } else if (interaction.isModalSubmit() && forms.has(action)) {
        value = interaction.fields.getTextInputValue('value').trim();
    } else if (interaction.isUserSelectMenu() && pickers.has(action)) {
        value = interaction.values[0];
        updatePrompt = true;
    } else {
        return privateReply('Unknown room control.');
    }

    // Only edit private prompts. The shared panel must remain usable for everyone.
    if (updatePrompt) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    let result;
    try {
        result = await runAction(interaction.member, channelId, command, value);
    } catch (error) {
        console.error('Voice panel action failed:', error);
        result = { content: failure };
    }
    await interaction.editReply({ ...result, components: [], allowedMentions: noPings });
}
