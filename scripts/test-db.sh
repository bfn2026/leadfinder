#!/usr/bin/env bash
# Applies the migrations to a throwaway local Postgres (with a minimal Supabase auth stub) and runs the RLS smoke test.
# Usage: PGHOST=... PGPORT=... PGUSER=postgres scripts/test-db.sh   (database must be empty)
set -euo pipefail
cd "$(dirname "$0")/.."
psql -v ON_ERROR_STOP=1 -q -f supabase/tests/supabase_stub.sql
for f in supabase/migrations/*.sql; do psql -v ON_ERROR_STOP=1 -q -f "$f"; done
psql -q -f supabase/tests/rls_smoke.sql
