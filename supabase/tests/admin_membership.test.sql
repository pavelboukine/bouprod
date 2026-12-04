begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);

insert into auth.users (id, raw_user_meta_data) values
  ('11000000-0000-0000-0000-000000000001', '{}'),
  ('11000000-0000-0000-0000-000000000002', '{}'),
  ('11000000-0000-0000-0000-000000000003', '{"role":"administrator"}'),
  ('11000000-0000-0000-0000-000000000004', '{}');
insert into team_members (user_id, role, is_active) values
  ('11000000-0000-0000-0000-000000000001', 'administrator', true),
  ('11000000-0000-0000-0000-000000000002', 'editor', true),
  ('11000000-0000-0000-0000-000000000004', 'administrator', false);

set local role anon;
select throws_ok('select public.admin_membership_role()', '42501', null, 'anonymous callers cannot execute the RPC');
set local role authenticated;
set local request.jwt.claims = '{"sub":"11000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(public.admin_membership_role(), 'administrator', 'administrator can retrieve their role');
set local request.jwt.claims = '{"sub":"11000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(public.admin_membership_role(), 'editor', 'editor can retrieve their role');
select is((select count(*) from team_members), 0::bigint, 'editor still cannot read membership records');
set local request.jwt.claims = '{"sub":"11000000-0000-0000-0000-000000000003","role":"authenticated","user_metadata":{"role":"administrator"}}';
select is(public.admin_membership_role(), null::text, 'non-member cannot obtain a role from user metadata');
set local request.jwt.claims = '{"sub":"11000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(public.admin_membership_role(), null::text, 'inactive membership confers no role');
reset role;
delete from team_members where user_id = '11000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claims = '{"sub":"11000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(public.admin_membership_role(), null::text, 'revocation takes effect with the existing token');
reset role;
select * from finish();
rollback;
