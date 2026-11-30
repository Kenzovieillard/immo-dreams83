begin;

alter table public.contacts
  add column if not exists address_city text,
  add column if not exists resides_at_contact_address boolean,
  add column if not exists company_name text,
  add column if not exists company_siren text,
  add constraint contacts_company_siren_check check (
    company_siren is null or (nullif(btrim(company_name), '') is not null and company_siren ~ '^[0-9]{9}$')
  );

alter table public.buyer_searches
  add column if not exists postal_code text,
  add column if not exists min_budget numeric,
  add constraint buyer_searches_min_budget_check check (
    min_budget is null or (min_budget >= 0 and (max_budget is null or min_budget <= max_budget))
  );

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
    name, email, phone, request_type, city, estimated_budget, contact_source, assigned_to,
    message, status, archived, contact_role, qualification_status, qualification_source,
    active_prospect, address, postal_code, contact_preference, personal_situation, profession,
    current_residence, address_city, resides_at_contact_address, company_name, company_siren,
    priority, interest_score, interest_score_basis
  ) values (
    input.name, input.email, input.phone, input.request_type, input.city, input.estimated_budget,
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

revoke all on function public.create_manual_contact_with_search(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.create_manual_contact_with_search(jsonb, jsonb) to service_role;

commit;
