import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';

export default {
    data: new SlashCommandBuilder()
        .setName('help')
        .setDescription('Displays this interactive help menu with all available bot commands.'),

    async execute(interaction) {
        const helpEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('🤖 Bot Commands & Help Menu')
            .setDescription('Here is a complete list of all available commands and what they do:')
            .addFields(
                {
                    name: '⚙️ `/setverification`',
                    value: 'Server owners can choose roles and a log channel with `set`, review them with `status`, or disable verification with `reset`.',
                    inline: false
                },
                {
                    name: '🛡️ `/verify`',
                    value: 'Verifies a member by mention or ID, removes the unverified role if configured, sends a welcome DM and logs the role changes.',
                    inline: false
                },
                {
                    name: '🌸 `/verifygirl`',
                    value: 'Also gives the configured girl role. Already verified members can receive the extra role without a second welcome DM.',
                    inline: false
                },
                {
                    name: '✉️ `/mssg`',
                    value: 'Sends an announcement or embed to a channel.',
                    inline: false
                },
                {
                    name: '🔊 `/setjointocreate set`',
                    value: 'Sets up the Join-to-Create voice channel system.',
                    inline: false
                },
                {
                    name: '🔎 `/setjointocreate status`',
                    value: 'Shows which voice channel creates temporary rooms.',
                    inline: false
                },
                {
                    name: '🔇 `/setjointocreate reset`',
                    value: 'Resets and removes the Join-to-Create voice channel configuration.',
                    inline: false
                },
                {
                    name: '🎙️ Voice controls',
                    value: 'Join a temporary room and open its chat for buttons. Use `.v help` for text commands. Owners and co-owners can repost the controls with `.v panel`.',
                    inline: false
                },
                {
                    name: '❓ `/help`',
                    value: 'Displays this interactive help menu with all available bot commands.',
                    inline: false
                }
            )
            .setFooter({
                text: `Requested by ${interaction.user.tag}`,
                iconURL: interaction.user.displayAvatarURL({ dynamic: true })
            })
            .setTimestamp();

        await interaction.reply({ embeds: [helpEmbed], ephemeral: true });
    }
};
