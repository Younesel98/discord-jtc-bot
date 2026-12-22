import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';

function tokenFrom(source) {
    return source.TOKEN?.trim() || source.BOT_TOKEN?.trim() || source.DISCORD_TOKEN?.trim();
}

function mysqlFrom(source) {
    const url = source.MYSQL_URL?.trim() || source.DATABASE_URL?.trim();
    let host = source.MYSQL_HOST?.trim();
    let database = source.MYSQL_DATABASE?.trim();
    let user = source.MYSQL_USER?.trim();
    let password = source.MYSQL_PASSWORD;
    let portValue = source.MYSQL_PORT?.trim();
    let tls = source.MYSQL_SSL?.trim();
    const ca = source.MYSQL_SSL_CA?.replace(/\\n/g, '\n');
    const serverPublicKey = source.MYSQL_SERVER_PUBLIC_KEY?.replace(/\\n/g, '\n');
    if (url) {
        // URL parser exceptions can include the entire private connection string.
        try {
            const link = new URL(url);
            if (link.protocol !== 'mysql:' || link.hash) throw new Error();
            for (const [key, value] of link.searchParams) {
                if (key !== 'ssl' || value !== 'true') throw new Error();
                tls = 'true';
            }
            host = link.hostname.replace(/^\[|\]$/g, '');
            portValue = link.port;
            database = decodeURIComponent(link.pathname.slice(1));
            user = decodeURIComponent(link.username);
            password = decodeURIComponent(link.password);
        } catch {
            throw new Error('Invalid MySQL URL. Use the private mysql:// connection URL or the five MYSQL_ fields.');
        }
    } else if (!host && !database && !user && !password && !portValue && !tls && !ca && !serverPublicKey) {
        return undefined;
    }
    if (!host || !database || !user || !password) {
        throw new Error('Incomplete MySQL settings. Set MYSQL_HOST, MYSQL_DATABASE, MYSQL_USER and MYSQL_PASSWORD.');
    }
    const port = Number(portValue || 3306);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('Invalid MYSQL_PORT. Use a number from 1 to 65535.');
    }
    if (tls && !['true', 'false'].includes(tls)) throw new Error('Set MYSQL_SSL to true or false.');
    const options = { host, port, database, user, password };
    if (tls === 'true' || ca) options.ssl = { ca, rejectUnauthorized: true, verifyIdentity: true };
    if (serverPublicKey) options.serverPublicKey = serverPublicKey;
    return options;
}

// A non-empty hosting panel setting takes precedence over any local file.
export function readBotConfig(env = process.env, path = new URL('../../.env', import.meta.url)) {
    let file = {};
    try {
        file = parse(readFileSync(path));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    const storage = env.BOT_STORAGE?.trim() || file.BOT_STORAGE?.trim();
    if (storage && !['json', 'mysql'].includes(storage)) throw new Error('Set BOT_STORAGE to json or mysql.');
    // Keep each set of credentials together so one host cannot receive another host's password.
    const mysql = storage === 'json' ? undefined : mysqlFrom(env) || mysqlFrom(file);
    if (storage === 'mysql' && !mysql) throw new Error('Missing MySQL credentials. Set MYSQL_URL or the MYSQL_ fields.');
    return {
        token: tokenFrom(env) || tokenFrom(file),
        clientId: env.CLIENT_ID?.trim() || file.CLIENT_ID?.trim(),
        mysql,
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
