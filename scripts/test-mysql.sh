#!/usr/bin/env bash
# Run only against a new local container. Never use the bot's hosting credentials.
set -euo pipefail
container=$(docker run --detach --rm --publish 127.0.0.1::3306 \
    --env MYSQL_ROOT_PASSWORD=test_root_only --env MYSQL_DATABASE=jtc_test \
    --env MYSQL_USER=jtc_test --env MYSQL_PASSWORD=test_local_only mysql:8.4)
trap 'docker stop "$container" >/dev/null' EXIT
run_mysql() {
    docker exec -i "$container" sh -c 'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mysql --user=root "$@"' -- "$@"
}
for attempt in {1..60}; do
    if run_mysql --protocol=TCP --execute='SELECT 1' >/dev/null 2>&1; then break; fi
    if [[ $attempt == 60 ]]; then echo "MySQL startup timed out" >&2; exit 1; fi
    sleep 2
done
port=$(docker port "$container" 3306)
export JTC_TEST_MYSQL_URL="mysql://jtc_test:test_local_only@${port}/jtc_test"
JTC_TEST_MYSQL_SERVER_PUBLIC_KEY=$(docker exec "$container" cat /var/lib/mysql/public_key.pem | tr -d '\000')
export JTC_TEST_MYSQL_SERVER_PUBLIC_KEY
npm test

# Exercise the same dump and restore procedure documented for operators.
run_mysql --execute="CREATE DATABASE jtc_test_restore"
docker exec "$container" sh -c 'export MYSQL_PWD="$MYSQL_PASSWORD"; exec mysqldump --user=jtc_test \
    --single-transaction --no-tablespaces --set-gtid-purged=OFF --skip-add-drop-table \
    --skip-triggers jtc_test jtc_records' | run_mysql jtc_test_restore
run_mysql <<'SQL'
CREATE USER 'runtime'@'%' IDENTIFIED BY 'test_runtime_only';
GRANT SELECT, INSERT, UPDATE, DELETE ON jtc_test_restore.jtc_records TO 'runtime'@'%';
SQL
node scripts/check-restore.js
