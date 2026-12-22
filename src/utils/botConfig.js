import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';

function tokenFrom(source) {
    return source.TOKEN?.trim() || source.BOT_TOKEN?.trim() || source.DISCORD_TOKEN?.trim();
}

// A non-empty hosting panel setting takes precedence over any local file.
export function readBotConfig(env = process.env, path = new URL('../../.env', import.meta.url)) {
    let file = {};
    try {
        file = parse(readFileSync(path));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    return {
        token: tokenFrom(env) || tokenFrom(file),
        clientId: env.CLIENT_ID?.trim() || file.CLIENT_ID?.trim(),
        dataDir: env.BOT_DATA_DIR?.trim() || file.BOT_DATA_DIR?.trim()
    };
}

export function requireBotConfig() {
    const config = readBotConfig();
    if (!config.token) {
        console.error('Missing Discord bot token. Set TOKEN in the hosting panel or in a private .env file beside index.js, then restart.');
        process.exit(1);
    }
    return config;
}
