begin;

create or replace function public.contact_workspace_action(
  p_contact_id uuid, p_actor_id uuid, p_action jsonb
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_actor profiles%rowtype;
  v_contact contacts%rowtype;
  v_task tasks%rowtype;
  v_project leads%rowtype;
  v_id uuid;
  v_owner uuid;
  v_label text;
  v_kind text := p_action->>'action';
begin
  select * into v_actor from profiles where id = p_actor_id and is_active;
  if not found or v_actor.role not in ('ADMIN','DIRECTOR','AGENT','ASSISTANT') then
    raise exception 'Contact write permission required' using errcode = '42501';
  end if;
  select * into v_contact from contacts where id = p_contact_id for update;
  if not found then raise exception 'Contact not found' using errcode = 'P0002'; end if;
  if v_actor.role = 'AGENT' and v_contact.assigned_to is distinct from p_actor_id then
    raise exception 'Contact assignment required' using errcode = '42501';
  end if;
  if v_contact.archived then raise exception 'Restore contact before editing' using errcode = '23514'; end if;

  if v_kind = 'update-project' then
    select * into v_project from leads where id = (p_action->>'projectId')::uuid and contact_id = p_contact_id for update;
    if not found or (v_actor.role = 'AGENT' and v_project.assigned_to is distinct from p_actor_id) then raise exception 'Project access forbidden' using errcode = '42501'; end if;
    if (p_action->>'budgetMin')::numeric < 0 or (p_action->>'budgetMax')::numeric < 0 or (p_action->>'budgetMin')::numeric > (p_action->>'budgetMax')::numeric or jsonb_typeof(p_action->'financingApproved') is distinct from 'boolean' then raise exception 'Invalid project values' using errcode = '23514'; end if;
    update leads set budget_min = (p_action->>'budgetMin')::numeric, budget_max = (p_action->>'budgetMax')::numeric,
      financing_approved = (p_action->>'financingApproved')::boolean, city = nullif(trim(p_action->>'city'),''), notes = p_action->>'notes', updated_at = now()
      where id = v_project.id;
    v_id := v_project.id; v_label := 'Projet du contact mis à jour';
  elsif v_kind = 'create-task' then
    if length(trim(coalesce(p_action->>'title',''))) not between 2 and 200 or nullif(p_action->>'dueAt','') is null then
      raise exception 'Invalid task' using errcode = '23514';
    end if;
    v_owner := coalesce(nullif(p_action->>'assignedTo','')::uuid, v_contact.assigned_to, p_actor_id);
    if v_actor.role = 'AGENT' and v_owner <> p_actor_id then raise exception 'Assignment forbidden' using errcode = '42501'; end if;
    if not exists(select 1 from profiles where id = v_owner and is_active and role in ('ADMIN','DIRECTOR','AGENT','ASSISTANT')) then
      raise exception 'Invalid assignee' using errcode = '23514';
    end if;
    insert into tasks(contact_id, assigned_to, created_by, title, description, due_at, status, task_type)
    values(p_contact_id, v_owner, p_actor_id, trim(p_action->>'title'), p_action->>'description', (p_action->>'dueAt')::timestamptz, 'TODO', 'FOLLOW_UP') returning id into v_id;
    v_label := 'Tâche créée : ' || trim(p_action->>'title');
  elsif v_kind = 'complete-task' then
    select * into v_task from tasks where id = (p_action->>'taskId')::uuid for update;
    if not found or (v_task.contact_id is distinct from p_contact_id and not exists(select 1 from leads where id = v_task.lead_id and contact_id = p_contact_id)) then
      raise exception 'Task not linked to contact' using errcode = '42501';
    end if;
    if v_actor.role = 'AGENT' and v_task.assigned_to is distinct from p_actor_id then raise exception 'Task assignment required' using errcode = '42501'; end if;
    if v_task.status = 'CANCELLED' then raise exception 'Cancelled task' using errcode = '23514'; end if;
    if jsonb_typeof(p_action->'completed') is distinct from 'boolean' then raise exception 'Invalid completion' using errcode = '23514'; end if;
    update tasks set status = case when (p_action->>'completed')::boolean then 'COMPLETED' else 'TODO' end,
      completed_at = case when (p_action->>'completed')::boolean then now() else null end,
      completed_by = case when (p_action->>'completed')::boolean then p_actor_id else null end
    where id = v_task.id;
    v_id := v_task.id;
    v_label := case when (p_action->>'completed')::boolean then 'Tâche terminée : ' else 'Tâche rouverte : ' end || v_task.title;
  elsif v_kind = 'log-activity' then
    if p_action->>'kind' not in ('CALL','EMAIL','NOTE','MEETING') or length(trim(coalesce(p_action->>'description',''))) not between 2 and 4000 then
      raise exception 'Invalid activity' using errcode = '23514';
    end if;
    if p_action->>'outcome' is not null and (
      p_action->>'outcome' not in ('NO_REPLY','REPLIED') or
      p_action->>'kind' not in ('CALL','EMAIL')
    ) then raise exception 'Invalid exchange outcome' using errcode = '23514'; end if;
    v_id := gen_random_uuid();
    v_label := case p_action->>'kind' when 'CALL' then 'Appel consigné' when 'EMAIL' then 'Email consigné' when 'MEETING' then 'Rendez-vous consigné' else 'Note de suivi' end;
    if p_action->>'kind' in ('CALL','EMAIL','MEETING') then update contacts set last_contacted_at = now() where id = p_contact_id; end if;
  else raise exception 'Unknown contact action' using errcode = '23514';
  end if;
  insert into activities(id, entity_type, entity_id, action, user_name, actor_id, metadata)
  values(case when v_kind = 'log-activity' then v_id else gen_random_uuid() end, 'contact', p_contact_id, v_label, coalesce(v_actor.full_name,v_actor.email), p_actor_id,
    jsonb_build_object('kind', coalesce(p_action->>'kind',case when v_kind = 'update-project' then 'PROJECT' else 'TASK' end), 'description', p_action->>'description', 'outcome', p_action->>'outcome', 'task_id', case when v_kind in ('create-task','complete-task') then v_id else null end));
  insert into audit_logs(actor_id, actor_email, actor_role, action, entity_type, entity_id, metadata)
  values(p_actor_id, v_actor.email, v_actor.role, 'contact.' || v_kind, 'contact', p_contact_id, jsonb_build_object('result_id',v_id));
  return v_id;
end;
$$;
revoke all on function public.contact_workspace_action(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.contact_workspace_action(uuid, uuid, jsonb) to service_role;


create function public.contact_archive_suggestions(p_owner uuid default null, p_contact_id uuid default null)
returns table(contact_id uuid, reason text)
language sql stable security invoker set search_path = ''
as $$
  select c.id, case when project.closed then 'CLOSED_PROJECT' else 'NO_REPLY' end
  from public.contacts c
  cross join lateral (
    select c.status = 'LOST' or coalesce(c.interest_score_basis->>'state' = 'withdrawn', false)
      or exists(select 1 from public.leads l where l.contact_id = c.id
                and (l.status = 'LOST' or l.pipeline_stage = 'BUYER_FINALIZED')) as closed
  ) project
  where not c.archived and c.canonical_contact_id is null
    and (p_owner is null or c.assigned_to = p_owner)
    and (p_contact_id is null or c.id = p_contact_id)
    and not exists (
      select 1 from public.leads l where l.contact_id = c.id and not l.archived
        and l.status is distinct from 'LOST' and l.pipeline_stage is distinct from 'BUYER_FINALIZED'
    )
    and not exists (
      select 1 from public.tasks t
      where t.completed_at is null and t.status not in ('COMPLETED','CANCELLED')
        and (t.contact_id = c.id or exists (
          select 1 from public.leads l where l.id = t.lead_id and l.contact_id = c.id
        ))
    )
    and (
      project.closed or (
        select count(*) >= 2
        from public.activities a
        where a.entity_type = 'contact' and a.entity_id = c.id::text
          and a.metadata->>'outcome' = 'NO_REPLY' and a.metadata->>'kind' in ('CALL','EMAIL')
          and a.created_at >= now() - interval '30 days' and a.created_at <= now()
          and not exists (
            select 1 from public.activities reply
            where reply.entity_type = 'contact' and reply.entity_id = c.id::text
              and reply.metadata->>'outcome' = 'REPLIED' and reply.created_at >= a.created_at
          )
      )
    );
$$;

create function public.confirm_contact_archive_suggestion(p_contact_id uuid, p_actor_id uuid)
returns setof public.contacts
language plpgsql security invoker set search_path = ''
as $$
declare
  actor public.profiles;
  contact public.contacts;
  archive_reason text;
begin
  select p.* into actor from public.profiles p where p.id = p_actor_id and p.is_active
    and p.role in ('ADMIN','DIRECTOR','AGENT','ASSISTANT');
  if not found then raise exception 'Contact write permission required' using errcode = '42501'; end if;

  select c.* into contact from public.contacts c where c.id = p_contact_id for update;
  if not found or (actor.role = 'AGENT' and contact.assigned_to is distinct from p_actor_id) then
    raise exception 'Contact access forbidden' using errcode = '42501';
  end if;

  select suggestion.reason into archive_reason
  from public.contact_archive_suggestions(null, contact.id) suggestion;
  if not found then return; end if;

  update public.contacts set archived = true where id = contact.id returning * into contact;
  insert into public.activities(entity_type, entity_id, action, user_name, actor_id, metadata)
  values ('contact', contact.id, 'Archivage suggéré confirmé', coalesce(actor.full_name, actor.email), actor.id,
          jsonb_build_object('kind', 'ARCHIVE', 'reason', archive_reason));
  insert into public.audit_logs(actor_id, actor_email, actor_role, action, entity_type, entity_id, metadata)
  values (actor.id, actor.email, actor.role, 'contact.archive.suggestion.confirmed', 'contact', contact.id,
          jsonb_build_object('reason', archive_reason));
  return next contact;
end;
$$;

revoke all on function public.contact_archive_suggestions(uuid, uuid) from public, anon, authenticated;
grant execute on function public.contact_archive_suggestions(uuid, uuid) to service_role;
revoke all on function public.confirm_contact_archive_suggestion(uuid, uuid) from public, anon, authenticated;
grant execute on function public.confirm_contact_archive_suggestion(uuid, uuid) to service_role;

commit;
