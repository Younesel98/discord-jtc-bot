import { SlashCommandBuilder, PermissionFlagsBits } from 'discord.js';
import { verifyMember } from '../utils/verification.js';

export default {
    data: new SlashCommandBuilder()
        .setName('verifygirl')
        .setDescription('Verifies a female user or adds the girl role, sends a DM, and logs the action.')
        .addStringOption(option =>
            option.setName('user')
                .setDescription('Tag the user or paste their ID')
                .setRequired(true)
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),

    execute(interaction) {
        return verifyMember(interaction, { addGirlRole: true });
    }
};
