-- ============================================================================
-- BTracker Leaderboard & Server-Verified Focus Sessions Schema (Supabase)
-- Run once in the Supabase SQL Editor (after supabase/schema.sql).
-- ============================================================================

-- Helper: current IST date and Monday week start (India Standard Time, UTC+5:30)
create or replace function public.btracker_ist_date(ts timestamptz default now())
returns date
language sql
immutable
as $$
  select (ts at time zone 'Asia/Kolkata')::date;
$$;

create or replace function public.btracker_ist_week_start(ts timestamptz default now())
returns date
language sql
immutable
as $$
  select date_trunc('week', ts at time zone 'Asia/Kolkata')::date;
$$;

create or replace function public.btracker_safe_int(p_val text, p_default int default 0)
returns int
language plpgsql
immutable
as $$
begin
  if p_val is null or trim(p_val) = '' then
    return p_default;
  end if;
  if trim(p_val) !~ '^-?\d+(\.\d+)?$' then
    return p_default;
  end if;
  return round(trim(p_val)::numeric)::int;
exception when others then
  return p_default;
end;
$$;

create or replace function public.btracker_safe_date(p_val text)
returns date
language plpgsql
immutable
as $$
begin
  if p_val is null or p_val !~ '^\d{4}-\d{2}-\d{2}$' then
    return null;
  end if;
  return p_val::date;
exception when others then
  return null;
end;
$$;

create or replace function public.btracker_safe_uuid(p_val text)
returns uuid
language plpgsql
immutable
as $$
begin
  if p_val is null or trim(p_val) = '' then
    return null;
  end if;
  return trim(p_val)::uuid;
exception when others then
  return null;
end;
$$;

-- Helper: compute healthy-study credited minutes for a single session given
-- minutes already credited earlier on the same IST day.
-- Full credit (1.0x): 0-480 min (8h)
-- Tapered (0.5x):     480-600 min (8-10h)
-- Hard cap (0x):      >600 min (10h)
create or replace function public.btracker_credit_focus_mins(
  p_already_today int,
  p_add_mins int
)
returns table(credited_mins int, weighted_score numeric, cap_hit boolean)
language plpgsql
immutable
as $$
declare
  v_start bigint := greatest(0, coalesce(p_already_today, 0)::bigint);
  v_add   bigint := greatest(0, coalesce(p_add_mins, 0)::bigint);
  v_end   int := least(600::bigint, v_start + v_add)::int;
  v_full  int := greatest(0, least(v_end, 480) - least(v_start, 480::bigint)::int);
  v_half  int := greatest(0, least(v_end, 600) - least(greatest(v_start, 480::bigint), 600::bigint)::int);
begin
  credited_mins := v_full + v_half;
  weighted_score := (v_full * 1.0) + (v_half * 0.5);
  cap_hit := (v_start + v_add) >= 600;
  return next;
end;
$$;

-- ── 1. Public-safe Profiles ─────────────────────────────────────────────────
create table if not exists public.profiles (
  user_id             uuid primary key references auth.users(id) on delete cascade,
  display_name        text not null default 'Aspirant',
  avatar_seed         text not null default '',
  show_on_leaderboard boolean not null default true,
  updated_at          timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles read opted-in or own" on public.profiles;
create policy "profiles read opted-in or own" on public.profiles
  for select using (auth.uid() = user_id or show_on_leaderboard = true);

drop policy if exists "profiles update own" on public.profiles;
drop policy if exists "profiles insert own" on public.profiles;

-- Direct client writes to profiles are revoked; mutations go through set_leaderboard_profile().
revoke insert, update, delete on public.profiles from anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_display_name_len_chk'
  ) then
    alter table public.profiles
      add constraint profiles_display_name_len_chk
      check (char_length(trim(display_name)) between 2 and 28);
  end if;
end $$;

-- ── 2. Server-Verified Focus Sessions Ledger ────────────────────────────────
create table if not exists public.focus_sessions (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users(id) on delete cascade,
  subject           text check (subject in ('P', 'C', 'M') or subject is null),
  mode              text not null default 'pomodoro' check (mode in ('pomodoro', 'stopwatch', 'deep-work')),
  ist_day           date not null default public.btracker_ist_date(now()),
  week_start        date not null default public.btracker_ist_week_start(now()),
  started_at        timestamptz not null default now(),
  last_heartbeat_at timestamptz not null default now(),
  paused_at         timestamptz,
  paused_seconds    int not null default 0,
  ended_at          timestamptz,
  verified_mins     int not null default 0,
  credited_score    numeric not null default 0,
  status            text not null default 'active' check (status in ('active', 'paused', 'completed', 'abandoned', 'capped'))
);

-- Guarantee at most one live session per user (blocks multi-tab time stacking).
create unique index if not exists idx_focus_sessions_one_live
  on public.focus_sessions (user_id)
  where status in ('active', 'paused');

create index if not exists idx_focus_sessions_user_day
  on public.focus_sessions (user_id, ist_day);

create index if not exists idx_focus_sessions_user_week
  on public.focus_sessions (user_id, week_start);

alter table public.focus_sessions enable row level security;

drop policy if exists "focus_sessions select own" on public.focus_sessions;
create policy "focus_sessions select own" on public.focus_sessions
  for select using (auth.uid() = user_id);

-- Direct client inserts/updates/deletes are intentionally revoked; mutations go via RPCs.
revoke insert, update, delete on public.focus_sessions from anon, authenticated;

-- ── 3. Leaderboard Roll-up Tables (Read-Only for Clients) ───────────────────
create table if not exists public.leaderboard_current (
  user_id             uuid primary key references auth.users(id) on delete cascade,
  season_id           text not null default '2026-S1',
  avg_elo             int not null default 300,
  elo_p               int not null default 300,
  elo_c               int not null default 300,
  elo_m               int not null default 300,
  prestige_count      int not null default 0,
  total_xp            int not null default 0,
  level               int not null default 1,
  streak_days         int not null default 0,
  best_streak         int not null default 0,
  total_questions     int not null default 0,
  solved_p            int not null default 0,
  solved_c            int not null default 0,
  solved_m            int not null default 0,
  verified_focus_mins  int not null default 0,
  verified_focus_score numeric not null default 0,
  verified_focus_p     int not null default 0,
  verified_focus_c     int not null default 0,
  verified_focus_m     int not null default 0,
  today_verified_mins  int not null default 0,
  today_ist_day        date not null default public.btracker_ist_date(now()),
  season_score         int not null default 0,
  flagged              boolean not null default false,
  last_q_sync_at       timestamptz,
  last_q_snapshot      int not null default 0,
  updated_at           timestamptz not null default now()
);

-- Safe idempotent migration for databases created before verified_focus_score / manual focus columns existed.
alter table public.leaderboard_current
  add column if not exists verified_focus_score numeric not null default 0,
  add column if not exists manual_focus_mins int not null default 0,
  add column if not exists manual_focus_p int not null default 0,
  add column if not exists manual_focus_c int not null default 0,
  add column if not exists manual_focus_m int not null default 0,
  add column if not exists today_manual_mins int not null default 0;

create index if not exists idx_lb_current_score on public.leaderboard_current (season_score desc) where not flagged;
create index if not exists idx_lb_current_elo   on public.leaderboard_current (avg_elo desc) where not flagged and total_questions >= 30;
create index if not exists idx_lb_current_focus on public.leaderboard_current (verified_focus_mins desc) where not flagged;

alter table public.leaderboard_current enable row level security;

drop policy if exists "lb_current read opted-in or own" on public.leaderboard_current;
create policy "lb_current read opted-in or own" on public.leaderboard_current
  for select using (
    auth.uid() = user_id
    or (
      not flagged
      and exists (
        select 1 from public.profiles p
        where p.user_id = leaderboard_current.user_id and p.show_on_leaderboard = true
      )
    )
  );

revoke insert, update, delete on public.leaderboard_current from anon, authenticated;

create table if not exists public.leaderboard_weekly (
  week_start          date not null,
  user_id             uuid not null references auth.users(id) on delete cascade,
  week_score          int not null default 0,
  week_verified_mins  int not null default 0,
  week_focus_score    numeric not null default 0,
  week_questions      int not null default 0,
  week_solved_p       int not null default 0,
  week_solved_c       int not null default 0,
  week_solved_m       int not null default 0,
  week_focus_p        int not null default 0,
  week_focus_c        int not null default 0,
  week_focus_m        int not null default 0,
  week_active_days    int not null default 0,
  daily_cap_hit_at    timestamptz,
  updated_at          timestamptz not null default now(),
  primary key (week_start, user_id)
);

alter table public.leaderboard_weekly
  add column if not exists week_manual_mins int not null default 0,
  add column if not exists week_manual_p int not null default 0,
  add column if not exists week_manual_c int not null default 0,
  add column if not exists week_manual_m int not null default 0;

create index if not exists idx_lb_weekly_score on public.leaderboard_weekly (week_start, week_score desc);
create index if not exists idx_lb_weekly_focus on public.leaderboard_weekly (week_start, week_verified_mins desc);

alter table public.leaderboard_weekly enable row level security;

drop policy if exists "lb_weekly read opted-in or own" on public.leaderboard_weekly;
create policy "lb_weekly read opted-in or own" on public.leaderboard_weekly
  for select using (
    auth.uid() = user_id
    or exists (
      select 1 from public.profiles p
      join public.leaderboard_current c on c.user_id = p.user_id
      where p.user_id = leaderboard_weekly.user_id
        and p.show_on_leaderboard = true
        and not c.flagged
    )
  );

revoke insert, update, delete on public.leaderboard_weekly from anon, authenticated;

-- ── 4. Internal Helpers ─────────────────────────────────────────────────────
create or replace function public.btracker_ensure_profile(p_user_id uuid, p_fallback_name text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean text;
  v_default text := 'Aspirant_' || substr(replace(p_user_id::text, '-', ''), 1, 4);
begin
  v_clean := trim(left(regexp_replace(trim(coalesce(p_fallback_name, '')), '[^a-zA-Z0-9 _.-]', '', 'g'), 28));
  if char_length(v_clean) < 2 then
    v_clean := v_default;
  end if;
  insert into public.profiles (user_id, display_name, avatar_seed, show_on_leaderboard)
  values (p_user_id, v_clean, substr(replace(p_user_id::text, '-', ''), 1, 8), true)
  on conflict (user_id) do nothing;
end;
$$;

create or replace function public.btracker_recalc_week_active_days(p_week date, p_user_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := public.btracker_ist_date(now());
  v_data jsonb;
  v_stat jsonb;
  v_days date[] := array[]::date[];
  v_key text;
  v_obj jsonb;
  v_day date;
  v_q int;
  v_count int := 0;
begin
  -- Cast both sides to text so this works whether tracker_state.user_id is uuid or text.
  select data into v_data from public.tracker_state where user_id::text = p_user_id::text;
  v_stat := case when v_data is not null and jsonb_typeof(v_data->'stat') = 'object' then v_data->'stat' else '{}'::jsonb end;

  for v_key, v_obj in select key, value from jsonb_each(v_stat) loop
    v_day := public.btracker_safe_date(v_key);
    if v_day is not null and v_day >= p_week and v_day <= v_today and jsonb_typeof(v_obj) = 'object' then
      v_q := greatest(0, public.btracker_safe_int(v_obj->>'P', 0))
           + greatest(0, public.btracker_safe_int(v_obj->>'C', 0))
           + greatest(0, public.btracker_safe_int(v_obj->>'M', 0));
      if v_q > 0 then
        v_days := array_append(v_days, v_day);
      end if;
    end if;
  end loop;

  -- Include active days from manual/non-timer logs in tracker_state.log
  select count(distinct d) into v_count
  from (
    select unnest(v_days) as d
    union
    select ist_day as d
      from public.focus_sessions
     where user_id = p_user_id
       and week_start = p_week
       and verified_mins > 0
       and ist_day <= v_today
    union
    select public.btracker_ist_date(to_timestamp((public.btracker_safe_int(e->>0, 0))::double precision * 60)) as d
      from jsonb_array_elements(
        case when v_data is not null and jsonb_typeof(v_data->'log') = 'array' then v_data->'log' else '[]'::jsonb end
      ) as e
     where jsonb_typeof(e) = 'array'
       and public.btracker_safe_int(e->>0, 0) > 0
       and public.btracker_safe_int(e->>1, 0) > 0
       and public.btracker_safe_int(e->>1, 0) <= 1440
       and coalesce(e->>2, '') not like 'Focus · %'
       and coalesce(e->>2, '') not like 'Stopwatch · %'
       and public.btracker_ist_date(to_timestamp((public.btracker_safe_int(e->>0, 0))::double precision * 60)) >= p_week
       and public.btracker_ist_date(to_timestamp((public.btracker_safe_int(e->>0, 0))::double precision * 60)) <= v_today
  ) active;

  return least(7, coalesce(v_count, 0));
end;
$$;

-- Rolling N-day active-day counter (default: past 7 IST days inclusive).
-- Used live by get_leaderboard() so inactive accounts drop off automatically
-- without deleting their underlying history or stats.
create or replace function public.btracker_recent_active_days(p_user_id uuid, p_lookback_days int default 7)
returns int
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := public.btracker_ist_date(now());
  v_start date := v_today - greatest(0, coalesce(p_lookback_days, 7) - 1);
  v_data jsonb;
  v_stat jsonb;
  v_days date[] := array[]::date[];
  v_key text;
  v_obj jsonb;
  v_day date;
  v_q int;
  v_count int := 0;
begin
  select data into v_data from public.tracker_state where user_id::text = p_user_id::text;
  v_stat := case when v_data is not null and jsonb_typeof(v_data->'stat') = 'object' then v_data->'stat' else '{}'::jsonb end;

  for v_key, v_obj in select key, value from jsonb_each(v_stat) loop
    v_day := public.btracker_safe_date(v_key);
    if v_day is not null and v_day >= v_start and v_day <= v_today and jsonb_typeof(v_obj) = 'object' then
      v_q := greatest(0, public.btracker_safe_int(v_obj->>'P', 0))
           + greatest(0, public.btracker_safe_int(v_obj->>'C', 0))
           + greatest(0, public.btracker_safe_int(v_obj->>'M', 0));
      if v_q > 0 then
        v_days := array_append(v_days, v_day);
      end if;
    end if;
  end loop;

  select count(distinct d) into v_count
  from (
    select unnest(v_days) as d
    union
    select ist_day as d
      from public.focus_sessions
     where user_id = p_user_id
       and ist_day >= v_start
       and ist_day <= v_today
       and verified_mins > 0
    union
    select public.btracker_ist_date(to_timestamp((public.btracker_safe_int(e->>0, 0))::double precision * 60)) as d
      from jsonb_array_elements(
        case when v_data is not null and jsonb_typeof(v_data->'log') = 'array' then v_data->'log' else '[]'::jsonb end
      ) as e
     where jsonb_typeof(e) = 'array'
       and public.btracker_safe_int(e->>0, 0) > 0
       and public.btracker_safe_int(e->>1, 0) > 0
       and public.btracker_safe_int(e->>1, 0) <= 1440
       and coalesce(e->>2, '') not like 'Focus · %'
       and coalesce(e->>2, '') not like 'Stopwatch · %'
       and public.btracker_ist_date(to_timestamp((public.btracker_safe_int(e->>0, 0))::double precision * 60)) >= v_start
       and public.btracker_ist_date(to_timestamp((public.btracker_safe_int(e->>0, 0))::double precision * 60)) <= v_today
  ) active;

  return coalesce(v_count, 0);
end;
$$;

-- Recompute season + current-week focus totals with STRICT separation:
--   1) Verified Focus: live Stopwatch / Deep Work timer sessions (public.focus_sessions only).
--      Drives competitive season_score and week_score.
--   2) Manual Focus: non-timer logs in tracker_state.data->'log' (excluding 'Focus · %'
--      and 'Stopwatch · %' so timer entries are never double-counted).
-- Daily healthy cap (8h taper, 10h max) applies to each mode independently.
create or replace function public.btracker_recalc_user_focus_totals(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := public.btracker_ist_date(now());
  v_week date := public.btracker_ist_week_start(now());
  v_data jsonb;
  v_log jsonb;
  v_v_season_mins int := 0;
  v_v_season_score numeric := 0;
  v_v_season_p int := 0;
  v_v_season_c int := 0;
  v_v_season_m int := 0;
  v_v_today_mins int := 0;
  v_v_week_mins int := 0;
  v_v_week_score numeric := 0;
  v_v_week_p int := 0;
  v_v_week_c int := 0;
  v_v_week_m int := 0;
  v_v_week_cap_hit boolean := false;
  v_m_season_mins int := 0;
  v_m_season_p int := 0;
  v_m_season_c int := 0;
  v_m_season_m int := 0;
  v_m_today_mins int := 0;
  v_m_week_mins int := 0;
  v_m_week_p int := 0;
  v_m_week_c int := 0;
  v_m_week_m int := 0;
  v_day record;
  v_credit record;
  v_scale numeric;
  v_cp int;
  v_cc int;
  v_cm int;
begin
  -- 1) Verified Focus (strictly live timer sessions from public.focus_sessions)
  for v_day in
    select
      fs.ist_day as d,
      sum(fs.verified_mins)::int as raw_mins,
      sum(case when fs.subject = 'P' then fs.verified_mins else 0 end)::int as raw_p,
      sum(case when fs.subject = 'C' then fs.verified_mins else 0 end)::int as raw_c,
      sum(case when fs.subject = 'M' then fs.verified_mins else 0 end)::int as raw_m
    from public.focus_sessions fs
    where fs.user_id = p_user_id
      and fs.verified_mins > 0
      and fs.ist_day <= v_today
    group by fs.ist_day
  loop
    select * into v_credit from public.btracker_credit_focus_mins(0, v_day.raw_mins);
    if v_day.raw_mins > 0 and v_credit.credited_mins < v_day.raw_mins then
      v_scale := v_credit.credited_mins::numeric / v_day.raw_mins::numeric;
      v_cp := floor(v_day.raw_p * v_scale)::int;
      v_cc := floor(v_day.raw_c * v_scale)::int;
      v_cm := floor(v_day.raw_m * v_scale)::int;
    else
      v_cp := v_day.raw_p;
      v_cc := v_day.raw_c;
      v_cm := v_day.raw_m;
    end if;

    v_v_season_mins := v_v_season_mins + v_credit.credited_mins;
    v_v_season_score := v_v_season_score + v_credit.weighted_score;
    v_v_season_p := v_v_season_p + v_cp;
    v_v_season_c := v_v_season_c + v_cc;
    v_v_season_m := v_v_season_m + v_cm;

    if v_day.d = v_today then
      v_v_today_mins := v_credit.credited_mins;
    end if;

    if v_day.d >= v_week then
      v_v_week_mins := v_v_week_mins + v_credit.credited_mins;
      v_v_week_score := v_v_week_score + v_credit.weighted_score;
      v_v_week_p := v_v_week_p + v_cp;
      v_v_week_c := v_v_week_c + v_cc;
      v_v_week_m := v_v_week_m + v_cm;
      if v_credit.cap_hit then
        v_v_week_cap_hit := true;
      end if;
    end if;
  end loop;

  -- 2) Manual Focus (strictly non-timer entries from tracker_state.data->'log')
  select data into v_data from public.tracker_state where user_id::text = p_user_id::text;
  v_log := case when v_data is not null and jsonb_typeof(v_data->'log') = 'array' then v_data->'log' else '[]'::jsonb end;

  for v_day in
    select
      public.btracker_ist_date(to_timestamp((public.btracker_safe_int(e->>0, 0))::double precision * 60)) as d,
      sum(least(1440, public.btracker_safe_int(e->>1, 0)))::int as raw_mins,
      sum(case when upper(coalesce(e->>7, '')) = 'P' then least(1440, public.btracker_safe_int(e->>1, 0)) else 0 end)::int as raw_p,
      sum(case when upper(coalesce(e->>7, '')) = 'C' then least(1440, public.btracker_safe_int(e->>1, 0)) else 0 end)::int as raw_c,
      sum(case when upper(coalesce(e->>7, '')) = 'M' then least(1440, public.btracker_safe_int(e->>1, 0)) else 0 end)::int as raw_m
    from jsonb_array_elements(v_log) as e
    where jsonb_typeof(e) = 'array'
      and public.btracker_safe_int(e->>0, 0) > 0
      and public.btracker_safe_int(e->>1, 0) > 0
      and public.btracker_safe_int(e->>1, 0) <= 1440
      and coalesce(e->>2, '') not like 'Focus · %'
      and coalesce(e->>2, '') not like 'Stopwatch · %'
      and public.btracker_ist_date(to_timestamp((public.btracker_safe_int(e->>0, 0))::double precision * 60)) <= v_today
    group by 1
  loop
    select * into v_credit from public.btracker_credit_focus_mins(0, v_day.raw_mins);
    if v_day.raw_mins > 0 and v_credit.credited_mins < v_day.raw_mins then
      v_scale := v_credit.credited_mins::numeric / v_day.raw_mins::numeric;
      v_cp := floor(v_day.raw_p * v_scale)::int;
      v_cc := floor(v_day.raw_c * v_scale)::int;
      v_cm := floor(v_day.raw_m * v_scale)::int;
    else
      v_cp := v_day.raw_p;
      v_cc := v_day.raw_c;
      v_cm := v_day.raw_m;
    end if;

    v_m_season_mins := v_m_season_mins + v_credit.credited_mins;
    v_m_season_p := v_m_season_p + v_cp;
    v_m_season_c := v_m_season_c + v_cc;
    v_m_season_m := v_m_season_m + v_cm;

    if v_day.d = v_today then
      v_m_today_mins := v_credit.credited_mins;
    end if;

    if v_day.d >= v_week then
      v_m_week_mins := v_m_week_mins + v_credit.credited_mins;
      v_m_week_p := v_m_week_p + v_cp;
      v_m_week_c := v_m_week_c + v_cc;
      v_m_week_m := v_m_week_m + v_cm;
    end if;
  end loop;

  perform public.btracker_ensure_profile(p_user_id);

  insert into public.leaderboard_current (
    user_id,
    verified_focus_mins, verified_focus_score,
    verified_focus_p, verified_focus_c, verified_focus_m,
    manual_focus_mins, manual_focus_p, manual_focus_c, manual_focus_m,
    today_verified_mins, today_manual_mins, today_ist_day, season_score, updated_at
  )
  values (
    p_user_id,
    v_v_season_mins, v_v_season_score,
    v_v_season_p, v_v_season_c, v_v_season_m,
    v_m_season_mins, v_m_season_p, v_m_season_c, v_m_season_m,
    v_v_today_mins, v_m_today_mins, v_today, round(v_v_season_score)::int, now()
  )
  on conflict (user_id) do update
    set verified_focus_mins = excluded.verified_focus_mins,
        verified_focus_score = excluded.verified_focus_score,
        verified_focus_p = excluded.verified_focus_p,
        verified_focus_c = excluded.verified_focus_c,
        verified_focus_m = excluded.verified_focus_m,
        manual_focus_mins = excluded.manual_focus_mins,
        manual_focus_p = excluded.manual_focus_p,
        manual_focus_c = excluded.manual_focus_c,
        manual_focus_m = excluded.manual_focus_m,
        today_verified_mins = excluded.today_verified_mins,
        today_manual_mins = excluded.today_manual_mins,
        today_ist_day = excluded.today_ist_day,
        season_score = round(excluded.verified_focus_score)::int + (leaderboard_current.total_questions * 2),
        updated_at = now();

  insert into public.leaderboard_weekly (
    week_start, user_id, week_verified_mins, week_focus_score,
    week_focus_p, week_focus_c, week_focus_m,
    week_manual_mins, week_manual_p, week_manual_c, week_manual_m,
    week_active_days, daily_cap_hit_at, updated_at
  )
  values (
    v_week, p_user_id, v_v_week_mins, v_v_week_score,
    v_v_week_p, v_v_week_c, v_v_week_m,
    v_m_week_mins, v_m_week_p, v_m_week_c, v_m_week_m,
    public.btracker_recalc_week_active_days(v_week, p_user_id),
    case when v_v_week_cap_hit then now() else null end,
    now()
  )
  on conflict (week_start, user_id) do update
    set week_verified_mins = excluded.week_verified_mins,
        week_focus_score = excluded.week_focus_score,
        week_focus_p = excluded.week_focus_p,
        week_focus_c = excluded.week_focus_c,
        week_focus_m = excluded.week_focus_m,
        week_manual_mins = excluded.week_manual_mins,
        week_manual_p = excluded.week_manual_p,
        week_manual_c = excluded.week_manual_c,
        week_manual_m = excluded.week_manual_m,
        week_active_days = excluded.week_active_days,
        daily_cap_hit_at = case when v_v_week_cap_hit then coalesce(leaderboard_weekly.daily_cap_hit_at, now()) else null end,
        updated_at = now();

  perform public.btracker_recalc_week_score(v_week, p_user_id);
end;
$$;

create or replace function public.btracker_recalc_week_score(p_week date, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  w record;
  v_mult numeric := 1.0;
  v_score int;
begin
  select * into w from public.leaderboard_weekly where week_start = p_week and user_id = p_user_id;
  if not found then return; end if;

  if w.week_active_days >= 5 then
    v_mult := 1.25;
  elsif w.week_active_days >= 3 then
    v_mult := 1.10;
  end if;

  v_score := round((coalesce(w.week_focus_score, 0) + (coalesce(w.week_questions, 0) * 2.0)) * v_mult);
  update public.leaderboard_weekly
     set week_score = v_score, updated_at = now()
   where week_start = p_week and user_id = p_user_id;
end;
$$;

-- Close a focus session using strictly server timestamps and healthy caps.
create or replace function public.btracker_finalize_session(p_session_id uuid, p_abandoned boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
  v_eff_end timestamptz;
  v_paused_extra int := 0;
  v_raw_mins int := 0;
  v_today_already int := 0;
  v_credit record;
  v_status text := 'completed';
  v_week date;
  v_day date;
begin
  select * into s from public.focus_sessions where id = p_session_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'session_not_found');
  end if;
  if s.status not in ('active', 'paused') then
    return jsonb_build_object('ok', true, 'verified_mins', s.verified_mins, 'status', s.status);
  end if;

  v_day := s.ist_day;
  v_week := s.week_start;
  -- Tight heartbeat grace window: 2m for abandoned/auto-closed stale sessions,
  -- 3m for normal stop/completion (3x the 60s client heartbeat interval).
  if p_abandoned then
    v_eff_end := least(now(), s.last_heartbeat_at + interval '2 minutes');
  else
    v_eff_end := least(now(), s.last_heartbeat_at + interval '3 minutes');
  end if;
  if s.status = 'paused' and s.paused_at is not null then
    v_paused_extra := greatest(0, floor(extract(epoch from (v_eff_end - s.paused_at)))::int);
  end if;

  v_raw_mins := greatest(0, floor((extract(epoch from (v_eff_end - s.started_at)) - (s.paused_seconds + v_paused_extra)) / 60)::int);
  -- Single continuous session ceiling: 180 minutes (3h)
  v_raw_mins := least(v_raw_mins, 180);
  -- Ignore micro-sessions under 5 minutes for competitive credit
  if v_raw_mins < 5 then
    v_raw_mins := 0;
    if p_abandoned then v_status := 'abandoned'; end if;
  end if;

  select coalesce(sum(verified_mins), 0) into v_today_already
    from public.focus_sessions
   where user_id = s.user_id and ist_day = v_day and id <> s.id and status in ('completed', 'capped', 'abandoned');

  select * into v_credit from public.btracker_credit_focus_mins(v_today_already, v_raw_mins);

  if v_credit.cap_hit and v_raw_mins > 0 then
    v_status := 'capped';
  elsif p_abandoned then
    v_status := 'abandoned';
  end if;

  update public.focus_sessions
     set ended_at = v_eff_end,
         paused_at = null,
         paused_seconds = s.paused_seconds + v_paused_extra,
         verified_mins = v_credit.credited_mins,
         credited_score = v_credit.weighted_score,
         status = v_status
   where id = s.id;

  if v_credit.credited_mins > 0 then
    perform public.btracker_recalc_user_focus_totals(s.user_id);
  end if;

  return jsonb_build_object(
    'ok', true,
    'verified_mins', v_credit.credited_mins,
    'credited_score', v_credit.weighted_score,
    'cap_hit', v_credit.cap_hit,
    'today_verified_mins', v_today_already + v_credit.credited_mins,
    'status', v_status
  );
end;
$$;

-- ── 5. Client-Facing SECURITY DEFINER RPCs ──────────────────────────────────
create or replace function public.start_focus_session(p_subject text default null, p_mode text default 'pomodoro')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_subj text := case when p_subject in ('P', 'C', 'M') then p_subject else null end;
  v_mode text := case when p_mode in ('pomodoro', 'stopwatch', 'deep-work') then p_mode else 'pomodoro' end;
  v_existing record;
  v_new record;
  v_today_mins int := 0;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  -- Serialize concurrent session starts for the same user so idx_focus_sessions_one_live cannot 23505-race.
  perform pg_advisory_xact_lock(hashtext('btracker_focus:' || v_uid::text));

  -- Auto-close any existing live session before opening a new one.
  for v_existing in
    select id from public.focus_sessions where user_id = v_uid and status in ('active', 'paused')
  loop
    perform public.btracker_finalize_session(v_existing.id, true);
  end loop;

  insert into public.focus_sessions (user_id, subject, mode, ist_day, week_start, started_at, last_heartbeat_at, status)
  values (v_uid, v_subj, v_mode, public.btracker_ist_date(now()), public.btracker_ist_week_start(now()), now(), now(), 'active')
  returning * into v_new;

  select coalesce(sum(verified_mins), 0) into v_today_mins
    from public.focus_sessions
   where user_id = v_uid and ist_day = v_new.ist_day and status in ('completed', 'capped', 'abandoned');

  return jsonb_build_object(
    'session_id', v_new.id,
    'started_at', v_new.started_at,
    'today_verified_mins', v_today_mins,
    'cap_remaining_mins', greatest(0, 600 - v_today_mins)
  );
end;
$$;

create or replace function public.heartbeat_focus_session(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_today_mins int := 0;
  v_day date := public.btracker_ist_date(now());
begin
  if v_uid is null then raise exception 'Authentication required'; end if;

  update public.focus_sessions
     set last_heartbeat_at = now()
   where id = p_session_id and user_id = v_uid and status = 'active';

  select coalesce(sum(verified_mins), 0) into v_today_mins
    from public.focus_sessions
   where user_id = v_uid and ist_day = v_day and status in ('completed', 'capped', 'abandoned');

  return jsonb_build_object(
    'ok', found,
    'today_verified_mins', v_today_mins,
    'cap_remaining_mins', greatest(0, 600 - v_today_mins)
  );
end;
$$;

create or replace function public.pause_focus_session(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  update public.focus_sessions
     set status = 'paused', paused_at = now(), last_heartbeat_at = now()
   where id = p_session_id and user_id = v_uid and status = 'active';
  return jsonb_build_object('ok', found);
end;
$$;

create or replace function public.resume_focus_session(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  update public.focus_sessions
     set status = 'active',
         paused_seconds = paused_seconds + case when paused_at is not null then greatest(0, floor(extract(epoch from (now() - paused_at)))::int) else 0 end,
         paused_at = null,
         last_heartbeat_at = now()
   where id = p_session_id and user_id = v_uid and status = 'paused';
  return jsonb_build_object('ok', found);
end;
$$;

create or replace function public.end_focus_session(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  select user_id into v_owner from public.focus_sessions where id = p_session_id;
  if v_owner is null or v_owner <> v_uid then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  return public.btracker_finalize_session(p_session_id, false);
end;
$$;

create or replace function public.set_leaderboard_profile(
  p_display_name text default null,
  p_show_on_leaderboard boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
  v_name text;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  perform public.btracker_ensure_profile(v_uid);

  v_name := null;
  if p_display_name is not null then
    v_name := trim(left(regexp_replace(trim(p_display_name), '[^a-zA-Z0-9 _.-]', '', 'g'), 28));
    if char_length(v_name) < 2 then
      return jsonb_build_object('ok', false, 'error', 'Display name must be 2–28 letters, numbers, spaces, _, ., or -.');
    end if;
  end if;

  update public.profiles
     set display_name = coalesce(v_name, display_name),
         show_on_leaderboard = coalesce(p_show_on_leaderboard, show_on_leaderboard),
         updated_at = now()
   where user_id = v_uid
   returning * into v_row;

  return to_jsonb(v_row) || jsonb_build_object('ok', true);
end;
$$;

-- ── 6. Trigger: Project tracker_state → leaderboard tables ──────────────────
create or replace function public.btracker_sync_leaderboard_from_state()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.btracker_safe_uuid(new.user_id::text);
  d jsonb := case when new.data is not null and jsonb_typeof(new.data) = 'object' then new.data else '{}'::jsonb end;
  g jsonb := case when jsonb_typeof(d->'gamification') = 'object' then d->'gamification' else '{}'::jsonb end;
  v_elo_obj jsonb := case when jsonb_typeof(g->'elo') = 'object' then g->'elo' else '{}'::jsonb end;
  v_prestige_obj jsonb := case when jsonb_typeof(g->'prestige') = 'object' then g->'prestige' else '{}'::jsonb end;
  v_meta_obj jsonb := case when jsonb_typeof(d->'meta') = 'object' then d->'meta' else '{}'::jsonb end;
  v_stat_obj jsonb := case when jsonb_typeof(d->'stat') = 'object' then d->'stat' else '{}'::jsonb end;
  v_name text := nullif(trim(coalesce(v_meta_obj->>'name', '')), '');
  v_elo_p int := greatest(100, least(3000, public.btracker_safe_int(v_elo_obj->>'P', 300)));
  v_elo_c int := greatest(100, least(3000, public.btracker_safe_int(v_elo_obj->>'C', 300)));
  v_elo_m int := greatest(100, least(3000, public.btracker_safe_int(v_elo_obj->>'M', 300)));
  v_avg_elo int := round((v_elo_p + v_elo_c + v_elo_m) / 3.0)::int;
  v_xp int := greatest(0, public.btracker_safe_int(g->>'xp', 0));
  v_level int := greatest(1, public.btracker_safe_int(g->>'level', 1));
  v_prestige_hist int := case when jsonb_typeof(v_prestige_obj->'history') = 'array' then jsonb_array_length(v_prestige_obj->'history') else 0 end;
  v_prestige int := greatest(greatest(0, public.btracker_safe_int(v_prestige_obj->>'count', 0)), v_prestige_hist);
  v_best_streak int := greatest(0, least(3650, public.btracker_safe_int(v_meta_obj->>'bestStreak', 0)));
  v_today date := public.btracker_ist_date(now());
  v_week date := public.btracker_ist_week_start(now());
  v_solved_p bigint := 0;
  v_solved_c bigint := 0;
  v_solved_m bigint := 0;
  v_total_q bigint := 0;
  v_week_q int := 0;
  v_week_sp int := 0;
  v_week_sc int := 0;
  v_week_sm int := 0;
  v_week_days int := 0;
  v_streak_days int := 0;
  v_cursor date;
  v_day_p bigint;
  v_day_c bigint;
  v_day_m bigint;
  v_day_sum bigint;
  v_day_cap int;
  v_scale numeric;
  v_prev_q int := 0;
  v_prev_sync timestamptz;
  v_flagged boolean := false;
  v_day_key text;
  v_day_obj jsonb;
  v_parsed_day date;
  v_active_dates date[] := array[]::date[];
begin
  if v_uid is null then
    return new;
  end if;

  perform public.btracker_ensure_profile(v_uid, v_name);

  -- Aggregate solved counts per subject from stat map (per day: { P, C, M })
  for v_day_key, v_day_obj in select key, value from jsonb_each(v_stat_obj) loop
    if jsonb_typeof(v_day_obj) = 'object' then
      v_day_p := greatest(0, public.btracker_safe_int(v_day_obj->>'P', 0));
      v_day_c := greatest(0, public.btracker_safe_int(v_day_obj->>'C', 0));
      v_day_m := greatest(0, public.btracker_safe_int(v_day_obj->>'M', 0));
      v_day_sum := v_day_p + v_day_c + v_day_m;

      v_solved_p := v_solved_p + v_day_p;
      v_solved_c := v_solved_c + v_day_c;
      v_solved_m := v_solved_m + v_day_m;

      v_parsed_day := public.btracker_safe_date(v_day_key);
      if v_parsed_day is not null and v_parsed_day <= v_today and v_day_sum > 0 then
        v_active_dates := array_append(v_active_dates, v_parsed_day);

        if v_parsed_day >= v_week then
          -- Per-day healthy cap of 250 questions credited toward weekly leaderboard
          v_day_cap := least(250, v_day_sum);
          v_week_q := v_week_q + v_day_cap;
          if v_day_sum <= 250 then
            v_week_sp := v_week_sp + v_day_p;
            v_week_sc := v_week_sc + v_day_c;
            v_week_sm := v_week_sm + v_day_m;
          else
            v_scale := 250.0 / v_day_sum;
            v_week_sp := v_week_sp + floor(v_day_p * v_scale)::int;
            v_week_sc := v_week_sc + floor(v_day_c * v_scale)::int;
            v_week_sm := v_week_sm + floor(v_day_m * v_scale)::int;
          end if;
        end if;
      end if;
    end if;
  end loop;

  -- Compute current consecutive question-active streak ending today or yesterday (IST)
  if v_today = any(v_active_dates) then
    v_cursor := v_today;
  elsif (v_today - 1) = any(v_active_dates) then
    v_cursor := v_today - 1;
  else
    v_cursor := null;
  end if;
  while v_cursor is not null and v_cursor = any(v_active_dates) and v_streak_days < 3650 loop
    v_streak_days := v_streak_days + 1;
    v_cursor := v_cursor - 1;
  end loop;

  v_total_q := least(2147483647::bigint, v_solved_p + v_solved_c + v_solved_m);
  v_solved_p := least(2147483647::bigint, v_solved_p);
  v_solved_c := least(2147483647::bigint, v_solved_c);
  v_solved_m := least(2147483647::bigint, v_solved_m);
  v_best_streak := greatest(v_best_streak, v_streak_days);

  select last_q_snapshot, last_q_sync_at, flagged
    into v_prev_q, v_prev_sync, v_flagged
    from public.leaderboard_current
   where user_id = v_uid;

  -- Soft anti-cheat spike check: > +400 Qs synced inside 10 minutes
  if v_prev_sync is not null
     and (now() - v_prev_sync) < interval '10 minutes'
     and (v_total_q - coalesce(v_prev_q, 0)) > 400 then
    v_flagged := true;
  end if;

  insert into public.leaderboard_current (
    user_id, avg_elo, elo_p, elo_c, elo_m, prestige_count,
    total_xp, level, streak_days, best_streak, total_questions,
    solved_p, solved_c, solved_m, season_score,
    flagged, last_q_sync_at, last_q_snapshot, updated_at
  )
  values (
    v_uid, v_avg_elo, v_elo_p, v_elo_c, v_elo_m, v_prestige,
    v_xp, v_level, v_streak_days, v_best_streak, v_total_q::int,
    v_solved_p::int, v_solved_c::int, v_solved_m::int, least(2147483647::bigint, v_total_q * 2)::int,
    coalesce(v_flagged, false), now(), v_total_q::int, now()
  )
  on conflict (user_id) do update
    set avg_elo = excluded.avg_elo,
        elo_p = excluded.elo_p,
        elo_c = excluded.elo_c,
        elo_m = excluded.elo_m,
        prestige_count = excluded.prestige_count,
        total_xp = excluded.total_xp,
        level = excluded.level,
        streak_days = excluded.streak_days,
        best_streak = greatest(leaderboard_current.best_streak, excluded.best_streak),
        total_questions = excluded.total_questions,
        solved_p = excluded.solved_p,
        solved_c = excluded.solved_c,
        solved_m = excluded.solved_m,
        -- Preserve tapered 0.5x weighting via verified_focus_score!
        season_score = least(2147483647::bigint, round(leaderboard_current.verified_focus_score)::bigint + (excluded.total_questions::bigint * 2))::int,
        flagged = coalesce(leaderboard_current.flagged, false) or excluded.flagged,
        last_q_sync_at = now(),
        last_q_snapshot = excluded.total_questions,
        updated_at = now();

  v_week_days := public.btracker_recalc_week_active_days(v_week, v_uid);

  insert into public.leaderboard_weekly (
    week_start, user_id, week_questions,
    week_solved_p, week_solved_c, week_solved_m,
    week_active_days, updated_at
  )
  values (
    v_week, v_uid, v_week_q,
    v_week_sp, v_week_sc, v_week_sm,
    least(7, v_week_days), now()
  )
  on conflict (week_start, user_id) do update
    set week_questions = excluded.week_questions,
        week_solved_p = excluded.week_solved_p,
        week_solved_c = excluded.week_solved_c,
        week_solved_m = excluded.week_solved_m,
        week_active_days = excluded.week_active_days,
        updated_at = now();

  perform public.btracker_recalc_user_focus_totals(v_uid);
  return new;
exception when others then
  -- Never block a user's core tracker_state cloud save due to leaderboard projection issues.
  raise warning 'btracker_sync_leaderboard_from_state skipped for %: %', new.user_id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists trg_sync_leaderboard_from_state on public.tracker_state;
create trigger trg_sync_leaderboard_from_state
  after insert or update on public.tracker_state
  for each row execute function public.btracker_sync_leaderboard_from_state();

-- ── 7. Unified Read RPC for Leaderboard UI ──────────────────────────────────
create or replace function public.get_leaderboard(
  p_scope text default 'overall',
  p_window text default 'week',
  p_metric text default 'score'
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with current_week as (select public.btracker_ist_week_start(now()) as ws),
  joined as (
    select
      p.user_id,
      p.display_name,
      p.avatar_seed,
      p.show_on_leaderboard,
      c.avg_elo,
      c.elo_p,
      c.elo_c,
      c.elo_m,
      c.prestige_count,
      c.total_xp,
      c.level,
      c.streak_days,
      c.best_streak,
      c.total_questions,
      c.solved_p,
      c.solved_c,
      c.solved_m,
      c.verified_focus_mins,
      c.verified_focus_p,
      c.verified_focus_c,
      c.verified_focus_m,
      c.manual_focus_mins,
      c.manual_focus_p,
      c.manual_focus_c,
      c.manual_focus_m,
      case when c.today_ist_day = public.btracker_ist_date(now()) then c.today_verified_mins else 0 end as today_verified_mins,
      case when c.today_ist_day = public.btracker_ist_date(now()) then c.today_manual_mins else 0 end as today_manual_mins,
      c.season_score,
      coalesce(w.week_score, 0) as week_score,
      coalesce(w.week_verified_mins, 0) as week_verified_mins,
      coalesce(w.week_manual_mins, 0) as week_manual_mins,
      coalesce(w.week_questions, 0) as week_questions,
      coalesce(w.week_solved_p, 0) as week_solved_p,
      coalesce(w.week_solved_c, 0) as week_solved_c,
      coalesce(w.week_solved_m, 0) as week_solved_m,
      coalesce(w.week_active_days, 0) as week_active_days,
      coalesce(w.week_focus_p, 0) as week_focus_p,
      coalesce(w.week_focus_c, 0) as week_focus_c,
      coalesce(w.week_focus_m, 0) as week_focus_m,
      coalesce(w.week_manual_p, 0) as week_manual_p,
      coalesce(w.week_manual_c, 0) as week_manual_c,
      coalesce(w.week_manual_m, 0) as week_manual_m,
      w.daily_cap_hit_at,
      c.flagged
    from public.profiles p
    join public.leaderboard_current c on c.user_id = p.user_id
    left join public.leaderboard_weekly w
      on w.user_id = p.user_id and w.week_start = (select ws from current_week)
    where p.show_on_leaderboard = true
      and not c.flagged
      and public.btracker_recent_active_days(p.user_id, 7) >= 2
  ),
  scored as (
    select
      *,
      case
        when p_scope = 'P' and p_metric = 'elo' then elo_p
        when p_scope = 'P' and p_metric = 'focus' then case when p_window = 'week' then week_focus_p else verified_focus_p end
        when p_scope = 'P' and p_metric = 'manual' then case when p_window = 'week' then week_manual_p else manual_focus_p end
        when p_scope = 'P' and p_metric in ('solved', 'questions') then case when p_window = 'week' then week_solved_p else solved_p end
        when p_scope = 'C' and p_metric = 'elo' then elo_c
        when p_scope = 'C' and p_metric = 'focus' then case when p_window = 'week' then week_focus_c else verified_focus_c end
        when p_scope = 'C' and p_metric = 'manual' then case when p_window = 'week' then week_manual_c else manual_focus_c end
        when p_scope = 'C' and p_metric in ('solved', 'questions') then case when p_window = 'week' then week_solved_c else solved_c end
        when p_scope = 'M' and p_metric = 'elo' then elo_m
        when p_scope = 'M' and p_metric = 'focus' then case when p_window = 'week' then week_focus_m else verified_focus_m end
        when p_scope = 'M' and p_metric = 'manual' then case when p_window = 'week' then week_manual_m else manual_focus_m end
        when p_scope = 'M' and p_metric in ('solved', 'questions') then case when p_window = 'week' then week_solved_m else solved_m end
        when p_metric = 'elo' then avg_elo
        when p_metric = 'focus' then case when p_window = 'week' then week_verified_mins else verified_focus_mins end
        when p_metric = 'manual' then case when p_window = 'week' then week_manual_mins else manual_focus_mins end
        when p_metric = 'questions' or p_metric = 'solved' then case when p_window = 'week' then week_questions else total_questions end
        when p_metric = 'streak' then best_streak
        else case when p_window = 'week' then week_score else season_score end
      end as metric_value,
      case
        when p_scope = 'P' then case when p_window = 'week' then week_focus_p else verified_focus_p end
        when p_scope = 'C' then case when p_window = 'week' then week_focus_c else verified_focus_c end
        when p_scope = 'M' then case when p_window = 'week' then week_focus_m else verified_focus_m end
        else case when p_window = 'week' then week_verified_mins else verified_focus_mins end
      end as display_focus_mins,
      case
        when p_scope = 'P' then case when p_window = 'week' then week_manual_p else manual_focus_p end
        when p_scope = 'C' then case when p_window = 'week' then week_manual_c else manual_focus_c end
        when p_scope = 'M' then case when p_window = 'week' then week_manual_m else manual_focus_m end
        else case when p_window = 'week' then week_manual_mins else manual_focus_mins end
      end as display_manual_mins,
      case
        when p_scope = 'P' then case when p_window = 'week' then week_solved_p else solved_p end
        when p_scope = 'C' then case when p_window = 'week' then week_solved_c else solved_c end
        when p_scope = 'M' then case when p_window = 'week' then week_solved_m else solved_m end
        else case when p_window = 'week' then week_questions else total_questions end
      end as display_questions
    from joined
    where (coalesce(p_metric, 'score') <> 'elo' or total_questions >= 30)
  ),
  ranked as (
    select
      row_number() over (order by metric_value desc, updated_at asc, user_id asc) as rank,
      *
    from (select s.*, c2.updated_at from scored s join public.leaderboard_current c2 on c2.user_id = s.user_id) x
  )
  select jsonb_build_object(
    'week_start', (select ws from current_week),
    'total_players', (select count(*) from ranked),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'rank', rank,
        'user_id', user_id,
        'display_name', display_name,
        'avatar_seed', avatar_seed,
        'prestige_count', prestige_count,
        'level', level,
        'metric_value', metric_value,
        'avg_elo', avg_elo,
        'elo_p', elo_p,
        'elo_c', elo_c,
        'elo_m', elo_m,
        'verified_focus_mins', display_focus_mins,
        'manual_focus_mins', display_manual_mins,
        'today_verified_mins', today_verified_mins,
        'today_manual_mins', today_manual_mins,
        'questions', display_questions,
        'best_streak', best_streak,
        'active_days', week_active_days,
        'is_me', user_id = auth.uid()
      ) order by rank)
      from ranked
      where rank <= 50 or user_id = auth.uid()
    ), '[]'::jsonb),
    'me', (
      select jsonb_build_object(
        'display_name', p.display_name,
        'show_on_leaderboard', p.show_on_leaderboard,
        'today_verified_mins', case when c.today_ist_day = public.btracker_ist_date(now()) then c.today_verified_mins else 0 end,
        'today_manual_mins', case when c.today_ist_day = public.btracker_ist_date(now()) then c.today_manual_mins else 0 end,
        'flagged', coalesce(c.flagged, false),
        'total_questions', coalesce(c.total_questions, 0),
        'recent_active_days', public.btracker_recent_active_days(p.user_id, 7)
      )
      from public.profiles p
      left join public.leaderboard_current c on c.user_id = p.user_id
      where p.user_id = auth.uid()
    )
  );
$$;

-- Lock down internal SECURITY DEFINER helpers so clients cannot invoke them directly.
revoke execute on function public.btracker_ensure_profile(uuid, text) from public, anon, authenticated;
revoke execute on function public.btracker_recalc_week_active_days(date, uuid) from public, anon, authenticated;
revoke execute on function public.btracker_recent_active_days(uuid, int) from public, anon, authenticated;
revoke execute on function public.btracker_recalc_user_focus_totals(uuid) from public, anon, authenticated;
revoke execute on function public.btracker_recalc_week_score(date, uuid) from public, anon, authenticated;
revoke execute on function public.btracker_finalize_session(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.btracker_sync_leaderboard_from_state() from public, anon, authenticated;

-- Explicitly grant only intended client-facing RPCs.
revoke execute on function public.start_focus_session(text, text) from public, anon;
revoke execute on function public.heartbeat_focus_session(uuid) from public, anon;
revoke execute on function public.pause_focus_session(uuid) from public, anon;
revoke execute on function public.resume_focus_session(uuid) from public, anon;
revoke execute on function public.end_focus_session(uuid) from public, anon;
revoke execute on function public.set_leaderboard_profile(text, boolean) from public, anon;
revoke execute on function public.get_leaderboard(text, text, text) from public;

grant execute on function public.start_focus_session(text, text) to authenticated;
grant execute on function public.heartbeat_focus_session(uuid) to authenticated;
grant execute on function public.pause_focus_session(uuid) to authenticated;
grant execute on function public.resume_focus_session(uuid) to authenticated;
grant execute on function public.end_focus_session(uuid) to authenticated;
grant execute on function public.set_leaderboard_profile(text, boolean) to authenticated;
grant execute on function public.get_leaderboard(text, text, text) to authenticated, anon;

-- Backfill existing users so previously logged manual time counts immediately.
do $$
declare
  v_user_id uuid;
begin
  for v_user_id in
    select distinct public.btracker_safe_uuid(ts.user_id::text) as uid
    from public.tracker_state ts
    where public.btracker_safe_uuid(ts.user_id::text) is not null
      and exists (select 1 from auth.users u where u.id = public.btracker_safe_uuid(ts.user_id::text))
    union
    select distinct fs.user_id as uid from public.focus_sessions fs
  loop
    begin
      perform public.btracker_recalc_user_focus_totals(v_user_id);
    exception when others then
      raise warning 'leaderboard backfill skipped for %: %', v_user_id, sqlerrm;
    end;
  end loop;
end;
$$;
