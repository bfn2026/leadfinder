-- LeadFinder core schema
-- All tables are prefixed lf_ and protected by row-level security.
-- Access is granted only to users listed in lf_team_members.

create extension if not exists pgcrypto;
create extension if not exists citext;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
do $$ begin
  create type lf_team_role as enum ('admin', 'manager', 'viewer');
exception when duplicate_object then null; end $$;

do $$ begin
  create type lf_lead_status as enum (
    'new', 'qualified', 'contacted', 'follow_up', 'interested',
    'application_started', 'funded', 'not_interested'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type lf_fact_kind as enum ('verified', 'estimated', 'ai');
exception when duplicate_object then null; end $$;

do $$ begin
  create type lf_verification as enum ('unverified', 'partial', 'verified');
exception when duplicate_object then null; end $$;

do $$ begin
  create type lf_channel as enum ('email', 'sms', 'linkedin', 'call');
exception when duplicate_object then null; end $$;

do $$ begin
  create type lf_outreach_status as enum ('draft', 'approved', 'rejected', 'sending', 'sent', 'failed', 'blocked');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- Team and access helpers
-- ---------------------------------------------------------------------------
create table if not exists lf_team_members (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  email       citext not null,
  role        lf_team_role not null default 'viewer',
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id)
);

create or replace function lf_role(_uid uuid default auth.uid())
returns lf_team_role
language sql stable security definer set search_path = public
as $$ select role from lf_team_members where user_id = _uid $$;

create or replace function lf_can_read() returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from lf_team_members where user_id = auth.uid()) $$;

create or replace function lf_can_write() returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from lf_team_members where user_id = auth.uid() and role in ('admin','manager')) $$;

create or replace function lf_is_admin() returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from lf_team_members where user_id = auth.uid() and role = 'admin') $$;

-- ---------------------------------------------------------------------------
-- Searches
-- ---------------------------------------------------------------------------
create table if not exists lf_searches (
  id               uuid primary key default gen_random_uuid(),
  created_by       uuid references auth.users(id),
  query_text       text,
  industry         text,
  business_type    text,
  funding_category text,
  location         text,
  filters          jsonb not null default '{}'::jsonb,
  providers        text[] not null default '{}',
  requested_count  int not null check (requested_count between 1 and 1000),
  found_count      int not null default 0,
  new_count        int not null default 0,
  duplicate_count  int not null default 0,
  api_calls        int not null default 0,
  status           text not null default 'running' check (status in ('running','completed','partial','failed')),
  message          text,
  created_at       timestamptz not null default now(),
  finished_at      timestamptz
);

-- ---------------------------------------------------------------------------
-- Leads
-- ---------------------------------------------------------------------------
create table if not exists lf_leads (
  id                  uuid primary key default gen_random_uuid(),
  business_name       text not null check (length(business_name) between 1 and 300),
  normalized_name     text not null,
  industry            text,
  business_type       text,
  categories          text[] not null default '{}',
  address_line        text,
  city                text,
  state               text check (state is null or state ~ '^[A-Z]{2}$'),
  zip                 text,
  latitude            double precision,
  longitude           double precision,
  phone               text,
  phone_e164          text,
  email               citext,
  website             text,
  website_domain      text,
  contact_name        text,
  contact_title       text,
  contact_source      text,
  social_links        jsonb not null default '{}'::jsonb,
  employee_estimate   text,
  years_in_business   numeric(5,1),
  founded_on          date,
  revenue_estimate    text,
  rating              numeric(2,1),
  review_count        int,
  business_status     text,
  funding_categories  text[] not null default '{}',
  funding_potential   text,
  score               int check (score between 0 and 100),
  score_band          text check (score_band in ('hot','warm','potential','low')),
  status              lf_lead_status not null default 'new',
  verification_status lf_verification not null default 'unverified',
  primary_source      text not null,
  google_place_id     text unique,
  dedup_key           text not null unique,
  search_id           uuid references lf_searches(id) on delete set null,
  owner_id            uuid references auth.users(id),
  discovered_at       timestamptz not null default now(),
  last_contacted_at   timestamptz,
  next_follow_up_at   timestamptz,
  converted_at        timestamptz,
  source_refreshed_at timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists lf_leads_status_idx   on lf_leads(status);
create index if not exists lf_leads_score_idx    on lf_leads(score desc nulls last);
create index if not exists lf_leads_state_city   on lf_leads(state, city);
create index if not exists lf_leads_industry_idx on lf_leads(industry);
create index if not exists lf_leads_phone_idx    on lf_leads(phone_e164);
create index if not exists lf_leads_domain_idx   on lf_leads(website_domain);
create index if not exists lf_leads_name_trgm    on lf_leads using gin (to_tsvector('simple', business_name));

-- Every source record behind a lead, so each fact can be traced.
create table if not exists lf_lead_sources (
  id           uuid primary key default gen_random_uuid(),
  lead_id      uuid not null references lf_leads(id) on delete cascade,
  provider     text not null,
  external_id  text not null,
  url          text,
  fetched_at   timestamptz not null default now(),
  raw          jsonb not null default '{}'::jsonb,
  unique (provider, external_id)
);
create index if not exists lf_lead_sources_lead on lf_lead_sources(lead_id);

-- Field-level provenance: verified facts vs estimates vs AI assessments.
create table if not exists lf_lead_facts (
  id           uuid primary key default gen_random_uuid(),
  lead_id      uuid not null references lf_leads(id) on delete cascade,
  field        text not null,
  value        jsonb not null,
  kind         lf_fact_kind not null,
  source       text not null,
  confidence   numeric(3,2) check (confidence between 0 and 1),
  observed_at  timestamptz not null default now(),
  unique (lead_id, field, source)
);
create index if not exists lf_lead_facts_lead on lf_lead_facts(lead_id);

create table if not exists lf_scores (
  id             uuid primary key default gen_random_uuid(),
  lead_id        uuid not null references lf_leads(id) on delete cascade,
  score          int not null check (score between 0 and 100),
  band           text not null,
  rules_score    int not null,
  ai_adjustment  int not null default 0 check (ai_adjustment between -15 and 15),
  factors        jsonb not null,
  ai_summary     text,
  ai_signals     jsonb,
  model          text,
  created_by     uuid references auth.users(id),
  created_at     timestamptz not null default now()
);
create index if not exists lf_scores_lead on lf_scores(lead_id, created_at desc);

-- ---------------------------------------------------------------------------
-- CRM
-- ---------------------------------------------------------------------------
create table if not exists lf_notes (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references lf_leads(id) on delete cascade,
  body        text not null check (length(body) between 1 and 10000),
  author_id   uuid references auth.users(id) default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists lf_notes_lead on lf_notes(lead_id, created_at desc);

create table if not exists lf_follow_ups (
  id           uuid primary key default gen_random_uuid(),
  lead_id      uuid not null references lf_leads(id) on delete cascade,
  due_at       timestamptz not null,
  channel      lf_channel,
  note         text check (note is null or length(note) <= 2000),
  assigned_to  uuid references auth.users(id),
  done_at      timestamptz,
  created_by   uuid references auth.users(id) default auth.uid(),
  created_at   timestamptz not null default now()
);
create index if not exists lf_follow_ups_due on lf_follow_ups(due_at) where done_at is null;

create table if not exists lf_activities (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references lf_leads(id) on delete cascade,
  type        text not null,
  summary     text not null,
  meta        jsonb not null default '{}'::jsonb,
  actor_id    uuid references auth.users(id) default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists lf_activities_lead on lf_activities(lead_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Outreach and compliance
-- ---------------------------------------------------------------------------
create table if not exists lf_outreach (
  id                   uuid primary key default gen_random_uuid(),
  lead_id              uuid not null references lf_leads(id) on delete cascade,
  channel              lf_channel not null,
  kind                 text not null check (kind in ('cold_email','follow_up_email','sms','funding_offer','linkedin')),
  to_address           text,
  subject              text,
  body                 text not null,
  status               lf_outreach_status not null default 'draft',
  model                text,
  created_by           uuid references auth.users(id) default auth.uid(),
  approved_by          uuid references auth.users(id),
  approved_at          timestamptz,
  sent_at              timestamptz,
  provider_message_id  text,
  error                text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists lf_outreach_status on lf_outreach(status, created_at desc);
create index if not exists lf_outreach_lead on lf_outreach(lead_id);

create table if not exists lf_suppressions (
  id          uuid primary key default gen_random_uuid(),
  type        text not null check (type in ('email','phone','domain')),
  value       text not null,
  reason      text not null default 'opt_out',
  source      text not null default 'manual',
  created_at  timestamptz not null default now(),
  unique (type, value)
);

create table if not exists lf_consents (
  id           uuid primary key default gen_random_uuid(),
  lead_id      uuid not null references lf_leads(id) on delete cascade,
  channel      lf_channel not null,
  value        text not null,
  method       text not null,
  wording      text not null,
  evidence     jsonb not null default '{}'::jsonb,
  captured_at  timestamptz not null default now(),
  revoked_at   timestamptz,
  recorded_by  uuid references auth.users(id) default auth.uid()
);
create index if not exists lf_consents_lead on lf_consents(lead_id, channel);

-- ---------------------------------------------------------------------------
-- Audit log and rate limits
-- ---------------------------------------------------------------------------
create table if not exists lf_audit_log (
  id          bigserial primary key,
  actor_id    uuid,
  action      text not null,
  entity      text not null,
  entity_id   text,
  meta        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists lf_audit_created on lf_audit_log(created_at desc);

create table if not exists lf_rate_limits (
  key           text not null,
  window_start  timestamptz not null,
  count         int not null default 0,
  primary key (key, window_start)
);

-- Returns true when the call is allowed, false when the limit is exceeded.
create or replace function lf_rate_limit_hit(_key text, _limit int, _window_seconds int)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  _start timestamptz := to_timestamp(floor(extract(epoch from now()) / _window_seconds) * _window_seconds);
  _count int;
begin
  insert into lf_rate_limits(key, window_start, count) values (_key, _start, 1)
  on conflict (key, window_start) do update set count = lf_rate_limits.count + 1
  returning count into _count;
  delete from lf_rate_limits where window_start < now() - interval '1 day';
  return _count <= _limit;
end $$;
revoke all on function lf_rate_limit_hit(text, int, int) from public, anon, authenticated;

create or replace function lf_audit(_action text, _entity text, _entity_id text, _meta jsonb default '{}'::jsonb)
returns void
language sql security definer set search_path = public
as $$ insert into lf_audit_log(actor_id, action, entity, entity_id, meta) values (auth.uid(), _action, _entity, _entity_id, coalesce(_meta, '{}'::jsonb)) $$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
create or replace function lf_touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

drop trigger if exists lf_leads_touch on lf_leads;
create trigger lf_leads_touch before update on lf_leads
  for each row execute function lf_touch_updated_at();
drop trigger if exists lf_outreach_touch on lf_outreach;
create trigger lf_outreach_touch before update on lf_outreach
  for each row execute function lf_touch_updated_at();

-- Status changes: activity row, converted_at, audit.
create or replace function lf_leads_after_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into lf_audit_log(actor_id, action, entity, entity_id, meta)
      values (auth.uid(), 'lead.create', 'lf_leads', new.id::text, jsonb_build_object('source', new.primary_source));
    return new;
  elsif tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      insert into lf_activities(lead_id, type, summary, meta, actor_id)
        values (new.id, 'status_change', 'Status changed from ' || old.status || ' to ' || new.status,
                jsonb_build_object('from', old.status, 'to', new.status), auth.uid());
    end if;
    insert into lf_audit_log(actor_id, action, entity, entity_id, meta)
      values (auth.uid(), 'lead.update', 'lf_leads', new.id::text,
              jsonb_build_object('changed', (
                select coalesce(jsonb_agg(key), '[]'::jsonb) from jsonb_each(to_jsonb(new))
                where key not in ('updated_at') and to_jsonb(new)->key is distinct from to_jsonb(old)->key)));
    return new;
  else
    insert into lf_audit_log(actor_id, action, entity, entity_id, meta)
      values (auth.uid(), 'lead.delete', 'lf_leads', old.id::text, jsonb_build_object('business_name', old.business_name));
    return old;
  end if;
end $$;

create or replace function lf_leads_before_update() returns trigger
language plpgsql as $$
begin
  if new.status = 'funded' and old.status is distinct from 'funded' and new.converted_at is null then
    new.converted_at := now();
  end if;
  if new.status in ('contacted','follow_up') and old.status is distinct from new.status then
    new.last_contacted_at := coalesce(new.last_contacted_at, now());
  end if;
  return new;
end $$;

drop trigger if exists lf_leads_before_update on lf_leads;
create trigger lf_leads_before_update before update on lf_leads
  for each row execute function lf_leads_before_update();
drop trigger if exists lf_leads_audit on lf_leads;
create trigger lf_leads_audit after insert or update or delete on lf_leads
  for each row execute function lf_leads_after_change();

-- Keep next_follow_up_at on the lead in sync.
create or replace function lf_sync_next_follow_up() returns trigger
language plpgsql security definer set search_path = public as $$
declare _lead uuid := coalesce(new.lead_id, old.lead_id);
begin
  update lf_leads set next_follow_up_at = (
    select min(due_at) from lf_follow_ups where lead_id = _lead and done_at is null
  ) where id = _lead;
  return null;
end $$;
drop trigger if exists lf_follow_ups_sync on lf_follow_ups;
create trigger lf_follow_ups_sync after insert or update or delete on lf_follow_ups
  for each row execute function lf_sync_next_follow_up();

-- Notes create an activity entry.
create or replace function lf_note_activity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into lf_activities(lead_id, type, summary, meta, actor_id)
    values (new.lead_id, 'note', left(new.body, 140), jsonb_build_object('note_id', new.id), new.author_id);
  return new;
end $$;
drop trigger if exists lf_notes_activity on lf_notes;
create trigger lf_notes_activity after insert on lf_notes
  for each row execute function lf_note_activity();

-- ---------------------------------------------------------------------------
-- Dashboard
-- ---------------------------------------------------------------------------
create or replace function lf_dashboard_stats()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare result jsonb;
begin
  if not lf_can_read() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'total',       count(*),
    'new',         count(*) filter (where status = 'new'),
    'qualified',   count(*) filter (where status not in ('new','not_interested') or score >= 60),
    'high_intent', count(*) filter (where score >= 80),
    'contacted',   count(*) filter (where status in ('contacted','follow_up','interested','application_started','funded')),
    'converted',   count(*) filter (where status = 'funded'),
    'conversion_rate', case when count(*) filter (where status in ('contacted','follow_up','interested','application_started','funded','not_interested')) = 0 then 0
                        else round(100.0 * count(*) filter (where status = 'funded')
                             / count(*) filter (where status in ('contacted','follow_up','interested','application_started','funded','not_interested')), 1) end,
    'by_source',   (select coalesce(jsonb_object_agg(primary_source, c), '{}'::jsonb) from (select primary_source, count(*) c from lf_leads group by 1) s),
    'by_status',   (select coalesce(jsonb_object_agg(status, c), '{}'::jsonb) from (select status, count(*) c from lf_leads group by 1) s),
    'by_band',     (select coalesce(jsonb_object_agg(coalesce(score_band,'unscored'), c), '{}'::jsonb) from (select score_band, count(*) c from lf_leads group by 1) s),
    'by_industry', (select coalesce(jsonb_object_agg(coalesce(industry,'unknown'), c), '{}'::jsonb) from (select industry, count(*) c from lf_leads group by 1 order by 2 desc limit 10) s),
    'by_week',     (select coalesce(jsonb_agg(jsonb_build_object('week', w, 'count', c) order by w), '[]'::jsonb)
                    from (select date_trunc('week', discovered_at)::date w, count(*) c from lf_leads
                          where discovered_at > now() - interval '12 weeks' group by 1) s),
    'follow_ups_due', (select count(*) from lf_follow_ups where done_at is null and due_at <= now() + interval '1 day'),
    'outreach_pending', (select count(*) from lf_outreach where status = 'draft')
  ) into result
  from lf_leads;
  return result;
end $$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table lf_team_members  enable row level security;
alter table lf_searches      enable row level security;
alter table lf_leads         enable row level security;
alter table lf_lead_sources  enable row level security;
alter table lf_lead_facts    enable row level security;
alter table lf_scores        enable row level security;
alter table lf_notes         enable row level security;
alter table lf_follow_ups    enable row level security;
alter table lf_activities    enable row level security;
alter table lf_outreach      enable row level security;
alter table lf_suppressions  enable row level security;
alter table lf_consents      enable row level security;
alter table lf_audit_log     enable row level security;
alter table lf_rate_limits   enable row level security;

-- Team: members can see the team; only admins change it.
drop policy if exists lf_team_read on lf_team_members;
create policy lf_team_read on lf_team_members for select to authenticated using (lf_can_read());
drop policy if exists lf_team_admin on lf_team_members;
create policy lf_team_admin on lf_team_members for all to authenticated using (lf_is_admin()) with check (lf_is_admin());

-- Read for any team member, write for admin/manager.
do $$
declare t text;
begin
  foreach t in array array['lf_searches','lf_leads','lf_lead_sources','lf_lead_facts','lf_scores',
                           'lf_notes','lf_follow_ups','lf_activities','lf_outreach','lf_suppressions','lf_consents']
  loop
    execute format('drop policy if exists %I on %I', t || '_read', t);
    execute format('create policy %I on %I for select to authenticated using (lf_can_read())', t || '_read', t);
    execute format('drop policy if exists %I on %I', t || '_insert', t);
    execute format('create policy %I on %I for insert to authenticated with check (lf_can_write())', t || '_insert', t);
    execute format('drop policy if exists %I on %I', t || '_update', t);
    execute format('create policy %I on %I for update to authenticated using (lf_can_write()) with check (lf_can_write())', t || '_update', t);
  end loop;
end $$;

-- Deletes: leads and notes by admin/manager; suppressions only by admins (an opt-out must not be undone casually).
drop policy if exists lf_leads_delete on lf_leads;
create policy lf_leads_delete on lf_leads for delete to authenticated using (lf_can_write());
drop policy if exists lf_notes_delete on lf_notes;
create policy lf_notes_delete on lf_notes for delete to authenticated using (lf_can_write());
drop policy if exists lf_follow_ups_delete on lf_follow_ups;
create policy lf_follow_ups_delete on lf_follow_ups for delete to authenticated using (lf_can_write());
drop policy if exists lf_suppressions_delete on lf_suppressions;
create policy lf_suppressions_delete on lf_suppressions for delete to authenticated using (lf_is_admin());

-- Outreach cannot be marked approved/sent from the browser; the edge function does that with the service role.
drop policy if exists lf_outreach_update on lf_outreach;
create policy lf_outreach_update on lf_outreach for update to authenticated
  using (lf_can_write()) with check (lf_can_write() and status in ('draft','rejected'));
drop policy if exists lf_outreach_insert on lf_outreach;
create policy lf_outreach_insert on lf_outreach for insert to authenticated
  with check (lf_can_write() and status = 'draft');

-- Audit log: admins read; nobody writes directly (triggers and lf_audit() do).
drop policy if exists lf_audit_read on lf_audit_log;
create policy lf_audit_read on lf_audit_log for select to authenticated using (lf_is_admin());
-- lf_rate_limits: no policies, so only the service role and security definer functions touch it.

grant execute on function lf_dashboard_stats() to authenticated;
grant execute on function lf_audit(text, text, text, jsonb) to authenticated;
grant execute on function lf_can_read(), lf_can_write(), lf_is_admin(), lf_role(uuid) to authenticated;
