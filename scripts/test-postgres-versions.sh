#!/usr/bin/env bash
# Runs the live PostgreSQL integration tests of go-server against throwaway
# containers, one per PostgreSQL major.
#
#   scripts/test-postgres-versions.sh            # 14 15 16 17 18 19
#   scripts/test-postgres-versions.sh 18 19      # just these
#
# Needs Docker (images are pulled if missing). Each container is removed again.
set -euo pipefail

cd "$(dirname "$0")/../go-server"
versions=("$@")
[ ${#versions[@]} -gt 0 ] || versions=(14 15 16 17 18 19)

port=55439
name=omnidb-pg-test
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT

for v in "${versions[@]}"; do
	echo "=== PostgreSQL $v ==="
	docker rm -f "$name" >/dev/null 2>&1 || true
	docker run -d --name "$name" -e POSTGRES_HOST_AUTH_METHOD=trust -p "127.0.0.1:$port:5432" "postgres:$v" >/dev/null
	for _ in $(seq 1 60); do
		docker exec "$name" pg_isready -U postgres >/dev/null 2>&1 && break
		sleep 1
	done
	sleep 2
	OMNIDB_TEST_PG_ADDR="127.0.0.1:$port" go test -count=1 -run 'PostgreSQL' -v . | grep -E '^(=== RUN|--- |\s+---|ok|FAIL|PASS|\s+postgresql_)' || exit 1
done
