import { setTimeout as delay } from 'node:timers/promises';
import { createPool } from 'mysql2/promise';

async function transaction(pool, work) {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        await work(connection);
        await connection.commit();
    } catch (error) {
        await connection.rollback().catch(() => connection.destroy());
        throw error;
    } finally {
        connection.release();
    }
}

const select = 'SELECT payload FROM jtc_records WHERE guild_id = ? AND record_key = ?';
const insert = 'INSERT INTO jtc_records (guild_id, record_key, payload) VALUES (?, ?, ?)';

// Reserve the empty guild ID for the import marker. Commit it with the imported
// rows so a failed import can retry and a reset lobby never returns on restart.
async function importOnce(connection, readLegacy) {
    const [result] = await connection.execute(
        "INSERT IGNORE INTO jtc_records (guild_id, record_key, payload) VALUES ('', 'json-import-v1', '{}')"
    );
    if (!result.affectedRows) return;
    const legacy = readLegacy();
    if (!legacy) return;
    for (const [guildId, config] of Object.entries(legacy.guilds ?? {})) {
        await connection.execute(insert, [guildId, 'lobby', JSON.stringify(config)]);
    }
    for (const [guildId, config] of Object.entries(legacy.verification ?? {})) {
        await connection.execute(insert, [guildId, 'verification', JSON.stringify(config)]);
    }
    for (const [guildId, rooms] of Object.entries(legacy.temporaryChannels ?? {})) {
        for (const [id, room] of Object.entries(rooms)) {
            await connection.execute(insert, [guildId, id, JSON.stringify(room)]);
        }
    }
}

const temporary = new Set([
    'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH',
    'ENETUNREACH', 'EPIPE', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR',
    'PROTOCOL_SEQUENCE_TIMEOUT', 'ER_SERVER_SHUTDOWN', 'ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'
]);

export async function retryStartup(start, wait = delay) {
    const delays = [1000, 2000, 4000];
    for (let attempt = 0; ; attempt++) {
        try {
            return await start();
        } catch (error) {
            if (!temporary.has(error.code) || attempt === delays.length) throw error;
            const ms = delays[attempt];
            console.warn(`MySQL temporarily unavailable (${error.code}). Retrying in ${ms / 1000}s.`);
            await wait(ms);
        }
    }
}

async function initialize(pool, readLegacy) {
    // Avoid DDL on an initialized database so the runtime account can be
    // restricted to the records table. Only a confirmed missing table needs setup.
    try {
        const [rows] = await pool.execute({ sql: select, timeout: 5000 }, ['', 'json-import-v1']);
        if (rows.length) return;
    } catch (error) {
        if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
        await pool.query(`CREATE TABLE IF NOT EXISTS jtc_records (
            guild_id VARCHAR(20) NOT NULL,
            record_key VARCHAR(32) NOT NULL,
            payload JSON NOT NULL,
            PRIMARY KEY (guild_id, record_key)
        ) ENGINE=InnoDB`);
    }
    await transaction(pool, connection => importOnce(connection, readLegacy));
}

export async function openMysqlStore(options, readLegacy) {
    const pool = createPool({ ...options, connectTimeout: 5000, connectionLimit: 4, charset: 'utf8mb4' });
    try {
        await retryStartup(() => initialize(pool, readLegacy));
    } catch (error) {
        await pool.end();
        // Driver errors can include connection details or SQL parameters.
        const code = error instanceof SyntaxError ? 'invalid database.json' : error.code || 'unknown error';
        const hint = {
            'invalid database.json': 'Repair the local file before importing it.',
            PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED: 'Use verified TLS or set MYSQL_SERVER_PUBLIC_KEY from the provider.',
            HANDSHAKE_SSL_ERROR: 'Check the MySQL TLS certificate, hostname and trusted CA.',
            ERR_TLS_CERT_ALTNAME_INVALID: 'Use the hostname on the MySQL TLS certificate.',
            CERT_HAS_EXPIRED: 'Renew the MySQL TLS certificate.',
            ER_TABLEACCESS_DENIED_ERROR: 'Check access to jtc_records. Initial setup also requires CREATE.',
            ER_DBACCESS_DENIED_ERROR: 'Check the database name and account permissions.',
            ENOTFOUND: 'Check the private hostname and network.',
            ER_ACCESS_DENIED_ERROR: 'Check the database username and password.'
        }[code] || 'Check the private connection settings and database permissions.';
        throw new Error(`MySQL startup failed (${code}). ${hint} No local fallback was used.`);
    }

    return {
        name: 'MySQL',
        close: () => pool.end(),
        async listRoomIds(guildId) {
            const [rows] = await pool.execute('SELECT record_key FROM jtc_records WHERE guild_id = ?', [guildId]);
            return rows.map(row => row.record_key);
        },
        async get(guildId, key) {
            const [rows] = await pool.execute(select, [guildId, key]);
            return rows[0]?.payload ?? null;
        },
        change(guildId, key, update) {
            return transaction(pool, async connection => {
                const ids = [guildId, key];
                const [rows] = await connection.execute(select + ' FOR UPDATE', ids);
                const next = update(rows[0]?.payload ?? null);
                if (next === null) {
                    await connection.execute('DELETE FROM jtc_records WHERE guild_id = ? AND record_key = ?', ids);
                } else if (rows.length) {
                    await connection.execute('UPDATE jtc_records SET payload = ? WHERE guild_id = ? AND record_key = ?',
                        [JSON.stringify(next), ...ids]);
                } else {
                    await connection.execute(insert, [...ids, JSON.stringify(next)]);
                }
            });
        }
    };
}
