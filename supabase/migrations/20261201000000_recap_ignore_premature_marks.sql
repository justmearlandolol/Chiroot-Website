-- Recap "sudah dilihat" yang ditandai SEBELUM periodenya selesai (mis. preview
-- manual recap November pada 16 November) dulu ikut menyembunyikan recap resmi
-- di awal bulan berikutnya. Mulai sekarang mark prematur ditolak dan diabaikan.
--
-- Batas akhir periode dihitung dalam UTC lalu dikurangi 14 jam, supaya zona
-- waktu paling timur (UTC+14) tetap dianggap sudah masuk periode baru pada
-- tengah malam lokal. WIB (UTC+7) aman di dalam toleransi ini.

create or replace function public.recap_period_end(p_period_key text)
returns timestamptz
language sql
immutable
set search_path to 'public'
as $$
  select case
    when p_period_key ~ '^month:[0-9]{4}-(0[1-9]|1[0-2])$'
      then (make_date(substr(p_period_key, 7, 4)::int, substr(p_period_key, 12, 2)::int, 1)
            + interval '1 month')::timestamp at time zone 'UTC'
    when p_period_key ~ '^year:[0-9]{4}$'
      then make_date(substr(p_period_key, 6, 4)::int + 1, 1, 1)::timestamp at time zone 'UTC'
    else null
  end
$$;

create or replace function public.recap_mark_is_valid(p_period_key text, p_shown_at timestamptz)
returns boolean
language sql
immutable
set search_path to 'public'
as $$
  select public.recap_period_end(p_period_key) is null
      or p_shown_at >= public.recap_period_end(p_period_key) - interval '14 hours'
$$;

grant execute on function public.recap_period_end(text) to authenticated, anon;
grant execute on function public.recap_mark_is_valid(text, timestamptz) to authenticated, anon;

create or replace function public.recap_mark_shown(p_period_key text)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  if p_period_key is null or p_period_key !~ '^(month|year):' then
    return jsonb_build_object('ok', false, 'error', 'bad_period');
  end if;
  if not public.recap_mark_is_valid(p_period_key, now()) then
    return jsonb_build_object('ok', false, 'error', 'period_not_finished');
  end if;
  insert into public.recap_shown (user_id, period_key, shown_at)
  values (v_uid, p_period_key, now())
  on conflict (user_id, period_key) do update set shown_at = excluded.shown_at;
  return jsonb_build_object('ok', true);
end;
$function$;

-- ON CONFLICT DO UPDATE butuh policy UPDATE; tanpa ini mark prematur lama tidak
-- bisa diperbarui saat recap resmi akhirnya ditonton.
drop policy if exists recap_shown_update on public.recap_shown;
create policy recap_shown_update on public.recap_shown for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create or replace function public.recap_summary(p_kind text default 'month', p_key text default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_start date;
  v_end date;
  v_first text;
  v_last text;
  v_usage bigint;
  v_listen bigint;
  v_night bigint;
  v_days jsonb;
  v_tracks jsonb;
  v_biggest jsonb;
  v_marks jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('error', 'not_authenticated');
  end if;

  if p_kind = 'year' then
    if p_key is null or p_key !~ '^[0-9]{4}$' then
      return jsonb_build_object('error', 'bad_key');
    end if;
    v_start := (p_key || '-01-01')::date;
    v_end := (v_start + interval '1 year')::date;
  else
    if p_key is null or p_key !~ '^[0-9]{4}-[0-9]{2}$' then
      return jsonb_build_object('error', 'bad_key');
    end if;
    v_start := (p_key || '-01')::date;
    v_end := (v_start + interval '1 month')::date;
  end if;

  v_first := to_char(v_start, 'YYYY-MM');
  v_last := to_char((v_end - interval '1 day')::date, 'YYYY-MM');

  select
    coalesce(sum(usage_seconds), 0),
    coalesce(sum(listen_seconds), 0),
    coalesce(sum(night_seconds), 0)
  into v_usage, v_listen, v_night
  from public.recap_usage_daily
  where user_id = v_uid and day >= v_start and day < v_end;

  select coalesce(jsonb_agg(jsonb_build_object(
      'day', to_char(s.day, 'YYYY-MM-DD'),
      'usage_seconds', s.usage_seconds,
      'listen_seconds', s.listen_seconds,
      'night_seconds', s.night_seconds
    ) order by s.day), '[]'::jsonb)
  into v_days
  from public.recap_usage_daily s
  where s.user_id = v_uid and s.day >= v_start and s.day < v_end;

  select coalesce(jsonb_agg(jsonb_build_object(
      'track_id', t.track_id,
      'title', t.title,
      'artist', t.artist,
      'cover_url', t.cover_url,
      'play_count', t.plays,
      'loop_count', t.loops,
      'listen_seconds', t.listens,
      'last_played_at', t.last_played_at
    ) order by t.listens desc, t.plays desc), '[]'::jsonb)
  into v_tracks
  from (
    select
      r.track_id,
      max(r.title) as title,
      max(r.artist) as artist,
      max(r.cover_url) as cover_url,
      sum(r.play_count) as plays,
      sum(r.loop_count) as loops,
      sum(r.listen_seconds) as listens,
      max(r.last_played_at) as last_played_at
    from public.recap_track_stats r
    where r.user_id = v_uid and r.month_key between v_first and v_last
    group by r.track_id
  ) t;

  select to_jsonb(b)
  into v_biggest
  from (
    select
      to_char(day, 'YYYY-MM-DD') as day,
      usage_seconds,
      listen_seconds
    from public.recap_usage_daily
    where user_id = v_uid and day >= v_start and day < v_end
    order by listen_seconds desc, usage_seconds desc
    limit 1
  ) b;

  -- Hanya mark yang dibuat setelah periodenya selesai yang dikirim ke klien.
  select coalesce(jsonb_agg(period_key), '[]'::jsonb)
  into v_marks
  from public.recap_shown
  where user_id = v_uid
    and public.recap_mark_is_valid(period_key, shown_at);

  return jsonb_build_object(
    'kind', p_kind,
    'key', p_key,
    'usage_seconds', v_usage,
    'listen_seconds', v_listen,
    'night_seconds', v_night,
    'days', v_days,
    'tracks', v_tracks,
    'biggest_day', coalesce(v_biggest, 'null'::jsonb),
    'marks', v_marks
  );
end;
$function$;
