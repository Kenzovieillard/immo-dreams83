begin;

alter table public.contacts add column if not exists first_name text;

create or replace function public.create_manual_contact_with_search(p_contact jsonb, p_search jsonb)
returns setof public.contacts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  input public.contacts := jsonb_populate_record(null::public.contacts, p_contact);
  criteria public.buyer_searches;
  created public.contacts;
begin
  insert into public.contacts (
    name, first_name, email, phone, request_type, city, estimated_budget, contact_source, assigned_to,
    message, status, archived, contact_role, qualification_status, qualification_source,
    active_prospect, address, postal_code, contact_preference, personal_situation, profession,
    current_residence, address_city, resides_at_contact_address, company_name, company_siren,
    priority, interest_score, interest_score_basis
  ) values (
    input.name, input.first_name, input.email, input.phone, input.request_type, input.city, input.estimated_budget,
    input.contact_source, input.assigned_to, input.message, input.status, input.archived,
    input.contact_role, input.qualification_status, input.qualification_source, input.active_prospect,
    input.address, input.postal_code, input.contact_preference, input.personal_situation,
    input.profession, input.current_residence, input.address_city, input.resides_at_contact_address,
    input.company_name, input.company_siren, input.priority, input.interest_score, input.interest_score_basis
  ) returning * into created;

  if p_search is not null and p_search <> 'null'::jsonb then
    criteria := jsonb_populate_record(null::public.buyer_searches, p_search);
    insert into public.buyer_searches (
      contact_id, assigned_to, property_types, cities, postal_code, min_budget, max_budget, min_surface, min_rooms,
      land_buildable, land_serviced
    ) values (
      created.id, created.assigned_to, criteria.property_types, criteria.cities,
      criteria.postal_code, criteria.min_budget, criteria.max_budget, criteria.min_surface, criteria.min_rooms, criteria.land_buildable,
      criteria.land_serviced
    );
  end if;

  return next created;
end;
$$;

create or replace function public.update_contact_with_search(
  p_id uuid, p_contact jsonb, p_search jsonb, p_search_id uuid, p_signals jsonb, p_agent_owner uuid
)
returns setof public.contacts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  previous public.contacts;
  edited public.contacts;
  previous_search public.buyer_searches;
  criteria public.buyer_searches;
begin
  select * into previous from public.contacts
  where id = p_id and not archived and canonical_contact_id is null
    and (p_agent_owner is null or assigned_to = p_agent_owner)
  for update;
  if not found then return; end if;

  if p_search is not null and p_search <> 'null'::jsonb then
    select * into previous_search from public.buyer_searches
    where contact_id = p_id and status = 'active'
      and (p_agent_owner is null or assigned_to = p_agent_owner)
    order by updated_at desc, id
    limit 1 for update;
    if previous_search.id is distinct from p_search_id then return; end if;
  end if;

  edited := jsonb_populate_record(previous, p_contact);
  update public.contacts set
    name = edited.name, first_name = edited.first_name, email = edited.email, phone = edited.phone,
    request_type = edited.request_type, city = edited.city, message = edited.message,
    estimated_budget = edited.estimated_budget, priority = edited.priority,
    address = edited.address, postal_code = edited.postal_code, address_city = edited.address_city,
    contact_preference = edited.contact_preference, personal_situation = edited.personal_situation,
    profession = edited.profession, current_residence = edited.current_residence,
    resides_at_contact_address = edited.resides_at_contact_address, company_name = edited.company_name,
    company_siren = edited.company_siren, contact_source = edited.contact_source, assigned_to = edited.assigned_to
  where id = p_id;

  if p_search is not null and p_search <> 'null'::jsonb then
    criteria := jsonb_populate_record(previous_search, p_search);
    if previous_search.id is null then
      insert into public.buyer_searches (
        contact_id, assigned_to, property_types, cities, postal_code, min_budget, max_budget,
        min_surface, min_rooms, land_buildable, land_serviced
      ) values (
        p_id, edited.assigned_to, coalesce(criteria.property_types, '{}'), coalesce(criteria.cities, '{}'),
        criteria.postal_code, criteria.min_budget, criteria.max_budget, criteria.min_surface, criteria.min_rooms,
        criteria.land_buildable, criteria.land_serviced
      );
    else
      -- The form edits the primary criterion. Additional saved choices remain attached.
      if p_search ? 'property_types' then
        criteria.property_types := criteria.property_types || array(
          select value from unnest(previous_search.property_types[2:]) as value
          where value <> all(criteria.property_types)
        );
      end if;
      if p_search ? 'cities' then
        criteria.cities := criteria.cities || array(
          select value from unnest(previous_search.cities[2:]) as value
          where value <> all(criteria.cities)
        );
      end if;
      update public.buyer_searches set
        property_types = criteria.property_types, cities = criteria.cities, postal_code = criteria.postal_code,
        min_budget = criteria.min_budget, max_budget = criteria.max_budget, min_surface = criteria.min_surface,
        min_rooms = criteria.min_rooms, land_buildable = criteria.land_buildable, land_serviced = criteria.land_serviced
      where id = previous_search.id;
    end if;
  end if;

  if p_signals <> '{}'::jsonb then
    return query select * from public.refresh_contact_interest_score(
      p_id,
      coalesce(p_signals->>'stage', previous.interest_score_basis->>'stage'),
      coalesce(p_signals->>'timeline', previous.interest_score_basis->>'timeline'),
      coalesce(p_signals->>'state', previous.interest_score_basis->>'state'),
      coalesce(p_signals->>'blocker', previous.interest_score_basis->>'blocker'), p_agent_owner
    );
  else
    return query select * from public.contacts where id = p_id;
  end if;
end;
$$;

revoke all on function public.update_contact_with_search(uuid, jsonb, jsonb, uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.update_contact_with_search(uuid, jsonb, jsonb, uuid, jsonb, uuid) to service_role;

commit;
