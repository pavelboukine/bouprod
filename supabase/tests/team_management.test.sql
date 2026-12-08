begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);

insert into auth.users(id,email,raw_user_meta_data) values
 ('68000000-0000-4000-8000-000000000001','phase66-sql-admin@example.test','{"full_name":"Fixture admin"}'),
 ('68000000-0000-4000-8000-000000000002','phase66-sql-editor@example.test','{"role":"administrator"}'),
 ('68000000-0000-4000-8000-000000000003','phase66-sql-inactive@example.test','{}');
insert into team_members(user_id,role,is_active) values
 ('68000000-0000-4000-8000-000000000001','administrator',true),
 ('68000000-0000-4000-8000-000000000002','editor',true),
 ('68000000-0000-4000-8000-000000000003','administrator',false);

set local role anon;
select throws_ok($$select list_team_members()$$,'42501',null,'anonymous sessions cannot list team information');
select throws_ok($$select admin_overview_counts()$$,'42501',null,'anonymous sessions cannot query private dashboard counts');
set local role authenticated;
set local request.jwt.claims = '{"sub":"68000000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$select reserve_team_invite('phase66-sql-new@example.test','administrator')$$,
  '42501',null,'inactive administrators cannot approve invitations');

set local request.jwt.claims = '{"sub":"68000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select list_team_members()$$,'42501',null,'editors cannot access Auth-backed emails');
select lives_ok($$select admin_overview_counts()$$,'active editors can load dashboard counts');
set local request.jwt.claims = '{"sub":"68000000-0000-4000-8000-000000000099","role":"authenticated","user_metadata":{"role":"administrator"}}';
select throws_ok($$select reserve_team_invite('phase66-sql-new@example.test','administrator')$$,
  '42501',null,'metadata cannot grant invitation rights');

set local request.jwt.claims = '{"sub":"68000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select email from list_team_members() where user_id='68000000-0000-4000-8000-000000000002'),
  'phase66-sql-editor@example.test','administrators can read applicable Auth email');
select is((select name from list_team_members() where user_id='68000000-0000-4000-8000-000000000001'),
  'Fixture admin','team listing uses available names');
select throws_ok($$update team_members set user_id='68000000-0000-4000-8000-000000000099'$$,'42501',null,'membership identity cannot be reassigned through the API');
select throws_ok($$select cancel_team_invite(null)$$,'42501',null,'only the Edge service can cancel delivery reservations');
select is(reserve_team_invite('phase66-sql-new@example.test','editor')->>'result','reserved','administrator can reserve an invitation with a fixed role');
select is(reserve_team_invite('phase66-sql-new@example.test','administrator')->>'result','in_progress','overlapping approvals cannot swap the reserved role');
select is(reserve_team_invite('phase66-sql-editor@example.test','administrator')->>'result','already_member','the owner must use membership controls to change an assigned role');

reset role;
select throws_ok($$insert into auth.users(id,email,raw_user_meta_data) values
 ('68000000-0000-4000-8000-000000000004','phase66-sql-new@example.test','{"bouprod_invite":"no-ticket"}')$$,
 '42501',null,'the Auth insert must present the approved ticket');
insert into auth.users(id,email,raw_user_meta_data)
  select '68000000-0000-4000-8000-000000000004', 'phase66-sql-new@example.test',
    jsonb_build_object('bouprod_invite', ticket, 'role', 'administrator')
  from private.team_invite_requests where email='phase66-sql-new@example.test';
select is((select role from team_members where user_id='68000000-0000-4000-8000-000000000004'),'editor','the approval supplies the role instead of metadata');

select * from finish();
rollback;
