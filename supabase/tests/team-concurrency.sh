#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
container=supabase_db_bouprod
if [[ $(docker port "$container" 5432/tcp) != 127.0.0.1:55322 ]]; then
  printf '%s\n' 'Expected the loopback BOUPROD database.' >&2
  exit 1
fi
scratch="bouprod_team_check_$(openssl rand -hex 6)"
work=$(mktemp -d)
docker exec -u postgres "$container" createdb --template=template0 "$scratch"
cleanup() {
  docker exec -u postgres "$container" dropdb --force "$scratch"
  rm -rf "$work"
}
trap cleanup EXIT
psql_scratch() {
  docker exec -i -u postgres "$container" psql -XqAt -v ON_ERROR_STOP=1 -d "$scratch" "$@"
}
{
  printf '%s\n' 'create schema auth; create table auth.users (id uuid primary key, email_confirmed_at timestamptz, encrypted_password text);'
  sed '/^create table public.categories/,$d' supabase/migrations/20261204061600_core_content_and_access.sql
  sed '/^-- Clients can edit/,$d' supabase/migrations/20261213090000_team_and_overview.sql
} | psql_scratch

a=68000000-0000-4000-8000-000000000001
b=68000000-0000-4000-8000-000000000002
psql_scratch -c "insert into auth.users values ('$a',now(),'fixture'),('$b',now(),'fixture');
  insert into public.team_members(user_id,role) values ('$a','administrator'),('$b','administrator');"

assert_blocked() {
  if psql_scratch "$@" >"$work/error" 2>&1; then
    printf '%s\n' 'The last administrator mutation unexpectedly committed.' >&2
    exit 1
  fi
  if ! rg -q 'At least one active administrator is required|could not serialize access due to concurrent update' "$work/error"; then
    cat "$work/error" >&2
    exit 1
  fi
}

compete() {
  local isolation=$1 competing=$2
  psql_scratch -c "update public.team_members set role='administrator',is_active=true;" -v ON_ERROR_STOP=1 -c 'select 1' >/dev/null
  psql_scratch -c "set application_name='bouprod_team_guard_first'; begin;
    update public.team_members set role='editor' where user_id='$a';
    select pg_sleep(2); commit;" >"$work/first" 2>&1 &
  local first=$!
  for ((poll=0;poll<40;poll++)); do
    if [[ $(psql_scratch -c "select count(*) from pg_stat_activity where application_name='bouprod_team_guard_first' and wait_event='PgSleep';") == 1 ]]; then break; fi
    sleep 0.05
  done
  [[ $poll -lt 40 ]]
  assert_blocked -c "begin isolation level $isolation; $competing; commit;"
  wait "$first"
  [[ $(psql_scratch -c "select count(*) from public.team_members where is_active and role='administrator';") == 1 ]]
}

compete 'read committed' "delete from auth.users where id='$b'"
compete 'repeatable read' "update public.team_members set is_active=false where user_id='$b'"
assert_blocked -c "delete from public.team_members where user_id='$b';"
pending=68000000-0000-4000-8000-000000000003
psql_scratch -c "insert into auth.users(id) values ('$pending');
  insert into public.team_members(user_id,role) values ('$pending','administrator');"
assert_blocked -c "update public.team_members set role='editor' where user_id='$b';"
printf '%s\n' 'Verified concurrent demotion/deletion, concurrent demotion/deactivation, final direct deletion, and pending invitation exclusion in a disposable database.'
