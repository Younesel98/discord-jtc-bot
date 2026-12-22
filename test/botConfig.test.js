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
    assert.deepEqual(readBotConfig({ TOKEN: ' ' }, path), { token: 'from-file', clientId: '12345', dataDir: 'data' });
});

test('nonempty host settings take precedence over the file', t => {
    const path = configPath(t);
    writeFileSync(path, 'TOKEN=from-file\nCLIENT_ID=12345\n');
    const host = { TOKEN: '', BOT_TOKEN: 'from-host', DISCORD_TOKEN: 'other', CLIENT_ID: '67890' };
    assert.deepEqual(readBotConfig(host, path), { token: 'from-host', clientId: '67890', dataDir: undefined });
    assert.equal(readBotConfig({ ...host, TOKEN: 'primary' }, path).token, 'primary');
});
