-- BTracker Community Workspace Gallery Schema & RPCs
-- Run once in Supabase SQL Editor. Safe to re-run (idempotent).

create extension if not exists pgcrypto;

create table if not exists public.workspace_templates (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null default 'Anonymous' check (char_length(author_name) between 1 and 40),
  title text not null check (char_length(title) between 2 and 60),
  description text not null default '' check (char_length(description) <= 280),
  tags text[] not null default '{}'::text[] check (cardinality(tags) <= 3),
  template_json jsonb not null check (pg_column_size(template_json) <= 24000),
  columns smallint not null default 3 check (columns between 1 and 4),
  pages_count smallint not null default 2 check (pages_count between 1 and 20),
  widgets_count smallint not null default 0 check (widgets_count between 0 and 40),
  uses_count integer not null default 0 check (uses_count >= 0),
  stars_count integer not null default 0 check (stars_count >= 0),
  is_official boolean not null default false,
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_workspace_templates_public_created
  on public.workspace_templates (is_public, created_at desc);

create index if not exists idx_workspace_templates_public_popular
  on public.workspace_templates (is_public, stars_count desc, uses_count desc);

create table if not exists public.workspace_template_stars (
  template_id uuid not null references public.workspace_templates(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (template_id, user_id)
);

alter table public.workspace_templates enable row level security;
alter table public.workspace_template_stars enable row level security;

drop policy if exists "workspace_templates_select_public" on public.workspace_templates;
create policy "workspace_templates_select_public"
  on public.workspace_templates
  for select
  using (is_public = true or auth.uid() = author_id);

drop policy if exists "workspace_templates_insert_own" on public.workspace_templates;
create policy "workspace_templates_insert_own"
  on public.workspace_templates
  for insert
  with check (
    auth.uid() = author_id
    and is_official = false
    and uses_count = 0
    and stars_count = 0
  );

drop policy if exists "workspace_templates_update_own" on public.workspace_templates;
create policy "workspace_templates_update_own"
  on public.workspace_templates
  for update
  using (auth.uid() = author_id)
  with check (auth.uid() = author_id and is_official = false);

-- Prevent direct client tampering with server-managed counters, authorship, or official flag.
-- In PostgreSQL, revoking a column privilege is a no-op when table-level UPDATE is granted,
-- so revoke table-level UPDATE and grant only author-editable columns.
revoke update on public.workspace_templates from anon, authenticated;
grant update (
  author_name,
  title,
  description,
  tags,
  template_json,
  columns,
  pages_count,
  widgets_count,
  is_public,
  updated_at
) on public.workspace_templates to authenticated;

drop policy if exists "workspace_templates_delete_own" on public.workspace_templates;
create policy "workspace_templates_delete_own"
  on public.workspace_templates
  for delete
  using (auth.uid() = author_id);

drop policy if exists "workspace_template_stars_select_own" on public.workspace_template_stars;
create policy "workspace_template_stars_select_own"
  on public.workspace_template_stars
  for select
  using (auth.uid() = user_id);

drop policy if exists "workspace_template_stars_insert_own" on public.workspace_template_stars;
create policy "workspace_template_stars_insert_own"
  on public.workspace_template_stars
  for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.workspace_templates wt
      where wt.id = template_id and (wt.is_public = true or wt.author_id = auth.uid())
    )
  );

drop policy if exists "workspace_template_stars_delete_own" on public.workspace_template_stars;
create policy "workspace_template_stars_delete_own"
  on public.workspace_template_stars
  for delete
  using (auth.uid() = user_id);

-- All star mutations must go through toggle_workspace_star() so stars_count stays in sync.
revoke insert, update, delete on public.workspace_template_stars from anon, authenticated;

create or replace function public.list_workspace_templates(
  p_sort text default 'popular',
  p_tag text default null,
  p_search text default null
)
returns table (
  id uuid,
  author_id uuid,
  author_name text,
  title text,
  description text,
  tags text[],
  template_json jsonb,
  columns smallint,
  pages_count smallint,
  widgets_count smallint,
  uses_count integer,
  stars_count integer,
  is_official boolean,
  is_public boolean,
  created_at timestamptz,
  updated_at timestamptz,
  starred_by_me boolean,
  is_mine boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    wt.id,
    wt.author_id,
    wt.author_name,
    wt.title,
    wt.description,
    wt.tags,
    wt.template_json,
    wt.columns,
    wt.pages_count,
    wt.widgets_count,
    wt.uses_count,
    wt.stars_count,
    wt.is_official,
    wt.is_public,
    wt.created_at,
    wt.updated_at,
    exists (
      select 1 from public.workspace_template_stars s
      where s.template_id = wt.id and s.user_id = auth.uid()
    ) as starred_by_me,
    (auth.uid() is not null and wt.author_id = auth.uid()) as is_mine
  from public.workspace_templates wt
  where (wt.is_public = true or (auth.uid() is not null and wt.author_id = auth.uid()))
    and (p_tag is null or p_tag = '' or p_tag = any(wt.tags))
    and (
      p_search is null or btrim(p_search) = ''
      or wt.title ilike '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%' escape '\'
      or wt.description ilike '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%' escape '\'
      or wt.author_name ilike '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%' escape '\'
    )
  order by
    case when p_sort = 'popular' then wt.stars_count end desc nulls last,
    case when p_sort = 'uses' then wt.uses_count end desc nulls last,
    case when p_sort = 'newest' then wt.created_at end desc nulls last,
    wt.uses_count desc,
    wt.created_at desc
  limit 60;
$$;

create or replace function public.use_workspace_template(p_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uses integer;
begin
  update public.workspace_templates
  set uses_count = uses_count + 1
  where id = p_id and (is_public = true or author_id = auth.uid())
  returning uses_count into v_uses;

  return coalesce(v_uses, 0);
end;
$$;

create or replace function public.toggle_workspace_star(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_starred boolean;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'Sign in required to star templates.';
  end if;

  -- Lock parent template row to prevent double-tap unique violations and stale stars_count.
  perform 1
  from public.workspace_templates wt
  where wt.id = p_id and (wt.is_public = true or wt.author_id = v_uid)
  for update;
  if not found then
    raise exception 'Template not found.';
  end if;

  if exists (
    select 1 from public.workspace_template_stars
    where template_id = p_id and user_id = v_uid
  ) then
    delete from public.workspace_template_stars
    where template_id = p_id and user_id = v_uid;
    v_starred := false;
  else
    insert into public.workspace_template_stars (template_id, user_id)
    values (p_id, v_uid)
    on conflict (template_id, user_id) do nothing;
    v_starred := true;
  end if;

  select count(*)::integer into v_count
  from public.workspace_template_stars
  where template_id = p_id;

  update public.workspace_templates
  set stars_count = v_count
  where id = p_id;

  return jsonb_build_object('starred', v_starred, 'stars_count', v_count);
end;
$$;

revoke all on function public.list_workspace_templates(text, text, text) from public;
grant execute on function public.list_workspace_templates(text, text, text) to anon, authenticated;

revoke all on function public.use_workspace_template(uuid) from public;
grant execute on function public.use_workspace_template(uuid) to anon, authenticated;

revoke all on function public.toggle_workspace_star(uuid) from public;
grant execute on function public.toggle_workspace_star(uuid) to authenticated;
