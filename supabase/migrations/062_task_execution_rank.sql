-- Internal sibling execution order for project-lead sequencing.
-- Client queries omit the column. External accounts cannot change it.

alter table public.tasks
  add column if not exists execution_rank integer;

comment on column public.tasks.execution_rank is
  'Internal sibling execution order. Null means the task has not been placed. Lower numbers run first.';

create index if not exists tasks_execution_rank_idx
  on public.tasks (project_id, parent_task_id, execution_rank);

create or replace function public.guard_external_task_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_internal_user() or auth.uid() is null then
    return new;
  end if;

  if new.execution_rank is distinct from old.execution_rank
     or new.sb_status is distinct from old.sb_status
     or new.sb_owner is distinct from old.sb_owner
     or new.sb_note is distinct from old.sb_note
     or new.response_sb is distinct from old.response_sb
     or new.risk is distinct from old.risk
     or new.risk_comment is distinct from old.risk_comment
     or new.visibility_scope is distinct from old.visibility_scope
     or new.project_id is distinct from old.project_id
  then
    raise exception 'External client accounts cannot modify Standard Bio internal fields.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_external_task_update on public.tasks;
create trigger trg_guard_external_task_update
  before update on public.tasks
  for each row
  execute function public.guard_external_task_update();
