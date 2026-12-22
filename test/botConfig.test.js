import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBotConfig } from '../src/utils/botConfig.js';

function configPath(t) {
    const directory = mkdtempSync(join(tmpdir(), 'jtc-config-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    return join(directory, '.env');
}

test('startup accepts each supported host variable without a file', t => {
    const path = configPath(t);
    for (const key of ['TOKEN', 'BOT_TOKEN', 'DISCORD_TOKEN']) {
        assert.equal(readBotConfig({ [key]: '  example  ' }, path).token, 'example');
    }
    assert.ok(!readBotConfig({ TOKEN: '  ' }, path).token);
});

test('empty host variables fall back to the private file for login and deployment', t => {
    const path = configPath(t);
    writeFileSync(path, 'TOKEN="from-file"\r\nCLIENT_ID=12345\r\nBOT_DATA_DIR=data\r\n');
    assert.deepEqual(readBotConfig({ TOKEN: ' ' }, path), { token: 'from-file', clientId: '12345', mysql: undefined, dataDir: 'data' });
});

test('nonempty host settings take precedence over the file', t => {
    const path = configPath(t);
    writeFileSync(path, 'TOKEN=from-file\nCLIENT_ID=12345\n');
    const host = { TOKEN: '', BOT_TOKEN: 'from-host', DISCORD_TOKEN: 'other', CLIENT_ID: '67890' };
    assert.deepEqual(readBotConfig(host, path), { token: 'from-host', clientId: '67890', mysql: undefined, dataDir: undefined });
    assert.equal(readBotConfig({ ...host, TOKEN: 'primary' }, path).token, 'primary');
});

test('MySQL supports a private URL, escaped credentials and separate panel fields', t => {
    const path = configPath(t);
    writeFileSync(path, 'MYSQL_URL=mysql://file%40user:p%23%3Aa@db.internal:3406/voice%2Dbot?ssl=true\n');
    const fromFile = readBotConfig({ MYSQL_URL: '' }, path).mysql;
    assert.deepEqual(fromFile, {
        host: 'db.internal', port: 3406, database: 'voice-bot', user: 'file@user', password: 'p#:a',
        ssl: { ca: undefined, rejectUnauthorized: true, verifyIdentity: true }
    });
    const panel = { MYSQL_HOST: 'private', MYSQL_DATABASE: 'voice', MYSQL_USER: 'app', MYSQL_PASSWORD: 'raw#@/%' };
    assert.deepEqual(readBotConfig(panel, path).mysql,
        { host: 'private', port: 3306, database: 'voice', user: 'app', password: 'raw#@/%' });
    assert.equal(readBotConfig({ ...panel, MYSQL_PORT: '3333' }, path).mysql.port, 3333);
    assert.equal(readBotConfig({ BOT_STORAGE: 'json' }, path).mysql, undefined);
    assert.throws(() => readBotConfig({ MYSQL_HOST: 'other' }, path), /Incomplete MySQL/);
    assert.throws(() => readBotConfig({ ...panel, MYSQL_PORT: '99999' }, path), /MYSQL_PORT/);
});

test('missing or malformed MySQL details fail safely without logging secrets', t => {
    const path = configPath(t);
    assert.throws(() => readBotConfig({ BOT_STORAGE: 'mysql' }, path), /Missing MySQL/);
    for (const url of ['mysql://', 'mysql://app:private-value@db:bad/voice', 'bad-private-value']) {
        assert.throws(() => readBotConfig({ MYSQL_URL: url }, path), error => {
            assert.doesNotMatch(error.stack, /private-value/);
            return /MySQL/.test(error.message);
        });
    }
});
