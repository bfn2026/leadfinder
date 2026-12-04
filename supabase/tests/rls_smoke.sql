-- Expected: stranger insert and dashboard fail; outreach insert as approved and update to sent fail; direct audit insert fails; third rate-limit call returns f.
\set ON_ERROR_STOP 0
set client_min_messages = warning;
insert into auth.users values ('11111111-1111-1111-1111-111111111111','admin@x.com'),('22222222-2222-2222-2222-222222222222','stranger@x.com');
insert into lf_team_members(user_id,email,role) values ('11111111-1111-1111-1111-111111111111','admin@x.com','admin');
-- stranger
set role authenticated; select set_config('request.jwt.claim.sub','22222222-2222-2222-2222-222222222222',false);
insert into lf_leads(business_name,normalized_name,primary_source,dedup_key) values ('X','x','google_places','k1');
select 'stranger_dashboard' as t, lf_dashboard_stats();
reset role;
-- admin
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
insert into lf_leads(business_name,normalized_name,primary_source,dedup_key,state) values ('Joe''s Diner','joes diner','google_places','k1','FL') returning id \gset
update lf_leads set status='funded' where id = :'id';
select status, converted_at is not null as converted from lf_leads;
insert into lf_notes(lead_id, body) values (:'id','Called, wants 50k equipment');
insert into lf_follow_ups(lead_id, due_at) values (:'id', now()+interval '2 days');
select next_follow_up_at is not null as has_followup from lf_leads;
select type, summary from lf_activities order by created_at;
insert into lf_outreach(lead_id, channel, kind, body, status) values (:'id','email','cold_email','hi','approved');
insert into lf_outreach(lead_id, channel, kind, body) values (:'id','email','cold_email','hi') returning id as oid \gset
update lf_outreach set status='sent' where id=:'oid';
select status from lf_outreach;
select lf_dashboard_stats();
select count(*) as audit_rows from lf_audit_log;
insert into lf_audit_log(action,entity) values ('x','y');
reset role;
select lf_rate_limit_hit('k',2,60), lf_rate_limit_hit('k',2,60), lf_rate_limit_hit('k',2,60);
