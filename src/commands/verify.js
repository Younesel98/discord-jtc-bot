import { SlashCommandBuilder, PermissionFlagsBits } from 'discord.js';
import { verifyMember } from '../utils/verification.js';

export default {
    data: new SlashCommandBuilder()
        .setName('verify')
        .setDescription('Verifies a user by ID or mention, swaps roles, sends a DM, and logs the action.')
        .addStringOption(option =>
            option.setName('user')
                .setDescription('Tag the user or paste their ID')
                .setRequired(true)
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),

    execute(interaction) {
        return verifyMember(interaction);
    }
};
