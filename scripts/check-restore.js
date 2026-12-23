import assert from 'node:assert/strict';
import { createConnection } from 'mysql2/promise';
import { readBotConfig } from '../src/utils/botConfig.js';
import { openDatabase } from '../src/utils/database.js';

const { mysql } = readBotConfig({
    MYSQL_URL: process.env.JTC_TEST_MYSQL_URL,
    MYSQL_SERVER_PUBLIC_KEY: process.env.JTC_TEST_MYSQL_SERVER_PUBLIC_KEY
}, new URL('./no-env', import.meta.url));
assert.equal(mysql.host, '127.0.0.1');
assert.equal(mysql.database, 'jtc_test');
const restored = { ...mysql, database: 'jtc_test_restore', user: 'runtime', password: 'test_runtime_only' };
async function snapshot(options) {
    const client = await createConnection(options);
    try {
        const [rows] = await client.query('SELECT * FROM jtc_records ORDER BY guild_id, record_key');
        return rows;
    } finally {
        await client.end();
    }
}

const original = await snapshot(mysql);
assert.ok(original.some(row => row.record_key === 'lobby'));
assert.ok(original.some(row => row.record_key === 'verification'));
assert.ok(original.some(row => /^\d+$/.test(row.record_key)));
assert.deepEqual(await snapshot(restored), original);

const db = await openDatabase({ mysql: restored });
try {
    const guild = '800000000000000001', room = '800000000000000002', owner = '800000000000000003';
    await db.registerRoom(guild, room, owner);
    await db.updateRoom(guild, room, owner, { antiAbuse: true });
    assert.equal((await db.getRoom(guild, room)).antiAbuse, true);
    await db.removeRoom(guild, room);
} finally {
    await db.close();
}
assert.deepEqual(await snapshot(restored), original);
console.log('Backup restored and verified with table-only runtime permissions.');
