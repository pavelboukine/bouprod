create table public.inquiries (
  id uuid primary key default gen_random_uuid(),
  first_name text not null check (char_length(first_name) between 1 and 80),
  last_name text not null check (char_length(last_name) between 1 and 80),
  email text not null check (char_length(email) between 3 and 254),
  phone text check (char_length(phone) <= 40),
  inquiry_type text not null check (inquiry_type in ('production', 'wedding', 'general')),
  message text not null check (char_length(message) between 1 and 5000),
  language text not null check (language in ('en', 'fr')),
  organization text check (char_length(organization) <= 160),
  event_type text check (char_length(event_type) <= 120),
  event_date date,
  venue text check (char_length(venue) <= 250),
  attendance integer check (attendance between 1 and 1000000),
  partner_name text check (char_length(partner_name) <= 160),
  source text check (source in ('contact', 'production', 'weddings', 'project', 'capability')),
  -- These snapshots are assembled from public records during admission and survive their deletion.
  project_context jsonb,
  capability_context jsonb,
  selected_capabilities jsonb not null default '[]' check (jsonb_typeof(selected_capabilities) = 'array' and jsonb_array_length(selected_capabilities) <= 12),
  status text not null default 'new' check (status in ('new', 'in_progress', 'closed', 'spam')),
  internal_note text check (char_length(internal_note) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index inquiries_recent_idx on public.inquiries(created_at desc, id desc);
create index inquiries_status_idx on public.inquiries(status, created_at desc, id desc);

create table public.inquiry_notifications (
  inquiry_id uuid primary key references public.inquiries(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts integer not null default 0 check (attempts between 0 and 8),
  created_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  sent_at timestamptz,
  last_error text check (last_error in ('configuration', 'provider_rejected', 'provider_unavailable', 'lease_expired')),
  lease_id uuid,
  lease_expires_at timestamptz,
  check ((lease_id is null) = (lease_expires_at is null)),
  check ((status = 'sent') = (sent_at is not null))
);
create index inquiry_notifications_due_idx on public.inquiry_notifications(next_attempt_at, inquiry_id) where status <> 'sent';

-- Receipts contain only an opaque request key and keyed fingerprints. Keep
-- them independent of the inbox so a replay after deletion cannot recreate it.
create table private.inquiry_receipts (
  key uuid primary key,
  payload_hash text not null check (payload_hash ~ '^[a-f0-9]{64}$'),
  sender_hash text not null check (sender_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now()
);
create index inquiry_receipts_created_idx on private.inquiry_receipts(created_at);
create index inquiry_receipts_sender_idx on private.inquiry_receipts(sender_hash, created_at);

create trigger inquiries_set_updated_at before update on public.inquiries
  for each row execute function private.set_updated_at();

alter table public.inquiries enable row level security;
alter table public.inquiry_notifications enable row level security;
alter table private.inquiry_receipts enable row level security;

revoke all on public.inquiries, public.inquiry_notifications, private.inquiry_receipts from public, anon, authenticated, service_role;
grant select on public.inquiries to authenticated;
grant update(status, internal_note) on public.inquiries to authenticated;
grant select(inquiry_id, status, attempts, created_at, last_attempt_at, sent_at, last_error)
  on public.inquiry_notifications to authenticated;

create policy inquiries_staff_read on public.inquiries for select to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'));
create policy inquiries_staff_update on public.inquiries for update to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'))
  with check ((select private.current_team_role()) in ('administrator', 'editor'));
create policy inquiry_notifications_staff_read on public.inquiry_notifications for select to authenticated
  using ((select private.current_team_role()) in ('administrator', 'editor'));

create function public.check_inquiry_receipt(request_key uuid, fingerprint text)
returns text language sql stable security definer set search_path = ''
as $$
  select case when r.payload_hash = fingerprint then 'duplicate' else 'conflict' end
  from private.inquiry_receipts r where r.key = request_key and r.created_at > now() - interval '48 hours';
$$;

create function public.prune_inquiry_receipts()
returns void language sql security definer set search_path = ''
as $$
  delete from private.inquiry_receipts where created_at <= now() - interval '48 hours';
$$;

create function public.submit_inquiry(request_key uuid, fingerprint text, sender_fingerprint text, payload jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  result text;
  inquiry_id uuid;
  project_snapshot jsonb;
  capability_snapshot jsonb;
  selections jsonb;
  kind text := payload->>'inquiry_type';
begin
  -- Serialize admission so concurrent retries and rate checks cannot race.
  perform pg_advisory_xact_lock(19720816, 1);
  perform public.prune_inquiry_receipts();
  result := public.check_inquiry_receipt(request_key, fingerprint);
  if result is not null then
    return jsonb_build_object('result', result);
  end if;
  if (select count(*) from private.inquiry_receipts where created_at > now() - interval '1 hour') >= 100
    or (select count(*) from private.inquiry_receipts where sender_hash = sender_fingerprint
        and created_at > now() - interval '1 hour') >= 5
  then
    return jsonb_build_object('result', 'limited');
  end if;

  -- Match the anonymous projects policy, including the parent series rule.
  select jsonb_build_object('id', p.id, 'slug', p.slug, 'title_en', p.title_en, 'title_fr', p.title_fr)
    into project_snapshot from public.projects p
    where p.id = (payload->>'project_id')::uuid and p.status = 'published'
      and (p.event_series_id is null or exists (select 1 from public.event_series s
        where s.id = p.event_series_id and s.status = 'published'));
  select jsonb_build_object('id', c.id, 'title_en', c.title_en, 'title_fr', c.title_fr)
    into capability_snapshot from public.capabilities c
    where c.id = (payload->>'capability_id')::uuid and c.status = 'published';
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title_en', c.title_en, 'title_fr', c.title_fr)
    order by requested.position), '[]'::jsonb)
    into selections from jsonb_array_elements_text(payload->'selected_capability_ids') with ordinality requested(id, position)
    join public.capabilities c on c.id = requested.id::uuid and c.status = 'published'
    where kind = 'general' or c.placement = 'both'
      or (kind = 'production' and c.placement = 'production')
      or (kind = 'wedding' and c.placement = 'weddings');

  insert into public.inquiries(first_name, last_name, email, phone, inquiry_type, message, language, organization,
    event_type, event_date, venue, attendance, partner_name, source, project_context, capability_context, selected_capabilities)
  values (payload->>'first_name', payload->>'last_name', payload->>'email', payload->>'phone', kind,
    payload->>'message', payload->>'language', payload->>'organization', payload->>'event_type', (payload->>'event_date')::date,
    payload->>'venue', (payload->>'attendance')::integer, payload->>'partner_name', payload->>'source',
    project_snapshot, capability_snapshot, selections)
  returning id into inquiry_id;

  insert into public.inquiry_notifications(inquiry_id) values (inquiry_id);
  insert into private.inquiry_receipts(key, payload_hash, sender_hash) values (request_key, fingerprint, sender_fingerprint);
  return jsonb_build_object('result', 'accepted', 'id', inquiry_id);
end;
$$;

create function public.claim_inquiry_notification(target uuid default null, manual boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  claimed public.inquiry_notifications;
  row_data public.inquiries;
begin
  -- Recover final attempts whose worker stopped before recording an outcome.
  update public.inquiry_notifications n set status = 'failed', lease_id = null, lease_expires_at = null,
    next_attempt_at = now() + interval '1 minute', last_error = 'lease_expired'
    where n.status = 'pending' and n.attempts >= 5 and n.lease_expires_at <= now()
      and (target is null or n.inquiry_id = target);
  with candidate as (
    select n.inquiry_id from public.inquiry_notifications n join public.inquiries i on i.id = n.inquiry_id
    where (target is null or n.inquiry_id = target) and i.status <> 'spam'
      and (n.lease_expires_at is null or n.lease_expires_at <= now())
      and (
        (manual and target is not null and n.status = 'failed' and n.attempts < 8
          and n.last_attempt_at <= now() - interval '30 seconds')
        or (not manual and n.status <> 'sent' and n.attempts < 5 and n.next_attempt_at <= now())
      )
    order by n.next_attempt_at, n.inquiry_id limit 1
    for update of n skip locked
  )
  update public.inquiry_notifications n set status = 'pending', attempts = n.attempts + 1,
    last_attempt_at = now(), lease_id = gen_random_uuid(), lease_expires_at = now() + interval '90 seconds'
    from candidate c where n.inquiry_id = c.inquiry_id returning n.* into claimed;
  if claimed.inquiry_id is null then return null; end if;
  select * into row_data from public.inquiries where id = claimed.inquiry_id;
  return jsonb_build_object('lease_id', claimed.lease_id, 'inquiry', to_jsonb(row_data) - 'internal_note' - 'updated_at');
end;
$$;

create function public.finish_inquiry_notification(target uuid, lease uuid, failure text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  update public.inquiry_notifications n
    set status = case when failure is null then 'sent' else 'failed' end,
      sent_at = case when failure is null then now() end,
      last_error = failure, next_attempt_at = now() + make_interval(mins => least(60, (1 << n.attempts))),
      lease_id = null, lease_expires_at = null
    where n.inquiry_id = target and n.lease_id = lease;
  return found;
end;
$$;

create function public.delete_inquiry(target uuid, version timestamptz)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if (select private.current_team_role()) is distinct from 'administrator' then
    raise exception 'Active administrator required.' using errcode = '42501';
  end if;
  perform 1 from public.inquiry_notifications n where n.inquiry_id = target for update;
  if exists (select 1 from public.inquiry_notifications n where n.inquiry_id = target and n.lease_expires_at > now()) then
    raise exception 'Delivery in progress.' using errcode = '55000';
  end if;
  delete from public.inquiries i where i.id = target and i.updated_at = version and i.status in ('closed', 'spam');
  return found;
end;
$$;

revoke all on function public.check_inquiry_receipt(uuid, text), public.prune_inquiry_receipts(),
  public.submit_inquiry(uuid, text, text, jsonb), public.claim_inquiry_notification(uuid, boolean),
  public.finish_inquiry_notification(uuid, uuid, text), public.delete_inquiry(uuid, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.check_inquiry_receipt(uuid, text), public.prune_inquiry_receipts(),
  public.submit_inquiry(uuid, text, text, jsonb), public.claim_inquiry_notification(uuid, boolean),
  public.finish_inquiry_notification(uuid, uuid, text) to service_role;
grant execute on function public.delete_inquiry(uuid, timestamptz) to authenticated;
