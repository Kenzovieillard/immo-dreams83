begin;

create function public.calculate_contact_interest(
  contact public.contacts, p_stage text, p_timeline text, p_state text, p_blocker text
)
returns table(score smallint, basis jsonb)
language plpgsql
set search_path = ''
as $$
declare
  criteria public.buyer_searches;
  project public.leads;
  buying boolean;
  land boolean;
  known_type boolean;
  points jsonb;
  penalties jsonb;
  total integer;
begin
  -- Imported contact shells can contain administrative notes without a real project.
  if contact.request_type = 'Contact Lesty' and contact.contact_role = 'UNKNOWN'
    and nullif(p_stage, '') is null and nullif(p_timeline, '') is null
    and nullif(p_state, '') is null and nullif(p_blocker, '') is null then
    if not exists (select from public.buyer_searches s where s.contact_id = contact.id and s.status = 'active')
      and not exists (select from public.leads l where l.contact_id = contact.id and not coalesce(l.archived, false))
      and contact.estimated_budget is null then
      return query select 0::smallint, jsonb_build_object('version', 3, 'insufficientData', true);
      return;
    end if;
  end if;

  select s.* into criteria from public.buyer_searches s
  where s.contact_id = contact.id and s.status = 'active'
  order by s.created_at desc, s.id limit 1;

  select l.* into project from public.leads l
  where l.contact_id = contact.id and not coalesce(l.archived, false)
  order by l.created_at desc, l.id limit 1;

  buying := contact.request_type in ('Achat', 'Terrain')
    or contact.contact_role in ('BUYER', 'BOTH') or criteria.id is not null;
  land := contact.request_type = 'Terrain' or coalesce('land' = any(criteria.property_types), false);
  known_type := land or coalesce(criteria.property_types && array[
    'apartment', 'house', 'commercial', 'parking', 'other'
  ], false);

  points := jsonb_build_object(
    'stage', case coalesce(p_stage, '')
      when 'exploring' then 6 when 'needs' then 10 when 'defined' then 15 when 'price_confirmed' then 18
      when 'market_started' then 21 when 'visits_started' then 24 when 'ready' then 25
      when 'negotiating' then 27 when 'signing' then 30 else 0 end,
    'timeline', case coalesce(p_timeline, '')
      when 'over_12_months' then 2 when '6_to_12_months' then 5 when 'later' then 5
      when '4_to_6_months' then 9 when '3_to_4_months' then 12 when 'medium' then 12
      when '2_to_3_months' then 14 when '1_to_2_months' then 16
      when '2_weeks_to_1_month' then 18 when 'under_2_weeks' then 20 when 'soon' then 20 else 0 end,
    'description', case when nullif(btrim(contact.message), '') is not null or nullif(btrim(project.notes), '') is not null then 5 else 0 end,
    'budget', case when criteria.min_budget >= 0 or criteria.max_budget >= 0 or contact.estimated_budget >= 0 or project.budget_min >= 0 or project.budget_max >= 0
      then case when buying then 15 else 25 end else 0 end,
    'city', case when nullif(btrim(contact.city), '') is not null
        or nullif(btrim(project.city), '') is not null
        or exists (select from unnest(criteria.cities) as city where btrim(city) <> '')
      then case when buying then 10 else 20 end else 0 end,
    'propertyType', case when buying and known_type then case when land then 5 else 8 end else 0 end,
    'surface', case when buying and criteria.min_surface > 0 then case when land then 5 else 7 end else 0 end,
    'rooms', case when buying and not land and criteria.min_rooms > 0 and trunc(criteria.min_rooms) = criteria.min_rooms then 5 else 0 end,
    'constructibility', case when buying and land and criteria.land_buildable is not null then 6 else 0 end,
    'servicing', case when buying and land and criteria.land_serviced is not null then 4 else 0 end
  );
  penalties := jsonb_build_object(
    'state', case p_state when 'postponed' then -12 when 'paused' then -25 when 'withdrawn' then -100 else 0 end,
    'blocker', case when p_state = 'withdrawn' then 0 else case p_blocker
      when 'sale_required' then -8 when 'administrative' then -15 when 'funding_declined' then -20 else 0 end end
  );
  select sum(value::integer) into total from jsonb_each_text(points || (
    jsonb_build_object('statePenalty', penalties->'state', 'blockerPenalty', penalties->'blocker')
  ));

  return query select greatest(0, least(100, total))::smallint,
    jsonb_build_object(
      'version', 3, 'stage', nullif(p_stage, ''), 'timeline', nullif(p_timeline, ''),
      'state', nullif(p_state, ''), 'blocker', nullif(p_blocker, ''),
      'points', points, 'penalties', penalties
    );
end;
$$;

create or replace function public.refresh_contact_interest_score(
  p_contact_id uuid, p_stage text, p_timeline text, p_state text, p_blocker text,
  p_agent_owner uuid default null
)
returns setof public.contacts
language plpgsql security invoker set search_path = ''
as $$
declare
  contact public.contacts;
  computed record;
begin
  select c.* into contact from public.contacts c
  where c.id = p_contact_id and not c.archived and c.canonical_contact_id is null
    and (p_agent_owner is null or c.assigned_to = p_agent_owner)
  for update;
  if not found then return; end if;
  select * into computed from public.calculate_contact_interest(contact, p_stage, p_timeline, p_state, p_blocker);
  if (contact.interest_score, contact.interest_score_basis) is distinct from (computed.score, computed.basis) then
    update public.contacts set interest_score = computed.score, interest_score_basis = computed.basis
    where id = contact.id returning * into contact;
  end if;
  return next contact;
end;
$$;

create function public.sync_contact_interest_on_contact()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare computed record;
begin
  if tg_op = 'UPDATE' then
    if new.interest_score is not null and
       (new.request_type, new.contact_role, new.city, new.estimated_budget, new.message)
         is not distinct from
       (old.request_type, old.contact_role, old.city, old.estimated_budget, old.message) then
      return new;
    end if;
  elsif new.interest_score is not null then
    return new;
  end if;

  select * into computed from public.calculate_contact_interest(
    new, new.interest_score_basis->>'stage', new.interest_score_basis->>'timeline',
    new.interest_score_basis->>'state', new.interest_score_basis->>'blocker'
  );
  new.interest_score := computed.score;
  new.interest_score_basis := computed.basis;
  return new;
end;
$$;

create trigger sync_contact_interest_on_contact
before insert or update of request_type, contact_role, city, estimated_budget, message, interest_score
on public.contacts for each row execute function public.sync_contact_interest_on_contact();

create function public.sync_contact_interest_on_project()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  contact public.contacts;
  previous_id uuid;
  current_id uuid;
begin
  -- Suppress no-op updates, including writes limited to unscored fields and timestamps.
  if tg_op = 'UPDATE' then
    if tg_table_name = 'leads' then
      if (new.contact_id, new.archived, new.budget_min, new.budget_max, new.city, new.notes)
         is not distinct from
         (old.contact_id, old.archived, old.budget_min, old.budget_max, old.city, old.notes) then return null; end if;
    else
      if (new.contact_id, new.status, new.property_types, new.cities, new.min_budget, new.max_budget,
          new.min_surface, new.min_rooms, new.land_buildable, new.land_serviced)
         is not distinct from
         (old.contact_id, old.status, old.property_types, old.cities, old.min_budget, old.max_budget,
          old.min_surface, old.min_rooms, old.land_buildable, old.land_serviced) then return null; end if;
    end if;
  end if;

  if tg_op <> 'INSERT' then previous_id := old.contact_id; end if;
  if tg_op <> 'DELETE' then current_id := new.contact_id; end if;
  for contact in
    select c.* from public.contacts c
    where c.id in (previous_id, current_id)
    order by c.id for update
  loop
    perform public.refresh_contact_interest_score(
      contact.id, contact.interest_score_basis->>'stage', contact.interest_score_basis->>'timeline',
      contact.interest_score_basis->>'state', contact.interest_score_basis->>'blocker'
    );
  end loop;
  return null;
end;
$$;

create trigger sync_contact_interest_on_search
after insert or update of contact_id, status, property_types, cities, min_budget, max_budget, min_surface, min_rooms, land_buildable, land_serviced or delete
on public.buyer_searches for each row execute function public.sync_contact_interest_on_project();

create trigger sync_contact_interest_on_dossier
after insert or update of contact_id, archived, budget_min, budget_max, city, notes or delete
on public.leads for each row execute function public.sync_contact_interest_on_project();

revoke all on function public.calculate_contact_interest(public.contacts, text, text, text, text) from public, anon, authenticated;
grant execute on function public.calculate_contact_interest(public.contacts, text, text, text, text) to service_role;
revoke all on function public.sync_contact_interest_on_contact() from public, anon, authenticated;
revoke all on function public.sync_contact_interest_on_project() from public, anon, authenticated;

-- Every visible contact gets a score. Preserve an existing declared score.
update public.contacts set interest_score = null where interest_score is null;
alter table public.contacts alter column interest_score set not null;

commit;
