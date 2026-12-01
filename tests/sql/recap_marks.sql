-- Mark "recap sudah dilihat" yang dibuat sebelum periodenya selesai harus
-- ditolak (recap_mark_shown) dan diabaikan (recap_summary).
begin;

-- Mark prematur lama: recap Nov 2026 "dilihat" tanggal 16 Nov 2026.
insert into public.recap_shown values
  ('10000000-0000-0000-0000-000000000001', 'month:2026-11', '2026-11-16 11:00:00+00'),
  ('10000000-0000-0000-0000-000000000001', 'month:2026-10', '2026-11-16 11:01:00+00');

do $$
begin
  -- 1 Des 00:05 WIB = 30 Nov 17:05 UTC: sudah dianggap selesai (toleransi 14 jam).
  assert public.recap_mark_is_valid('month:2026-11', '2026-11-30 17:05:00+00'), 'WIB midnight should count as finished';
  assert not public.recap_mark_is_valid('month:2026-11', '2026-11-16 11:00:00+00'), 'mid-month mark must be invalid';
  assert public.recap_mark_is_valid('year:2026', '2027-01-01 00:00:00+00'), 'year end';
  assert not public.recap_mark_is_valid('year:2026', '2026-12-01 00:00:00+00'), 'year not finished';
  assert public.recap_period_end('month:2026-12') = '2027-01-01 00:00:00+00'::timestamptz, 'december rolls over';
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);

do $$
declare
  v_marks jsonb;
  v_res jsonb;
begin
  v_marks := public.recap_summary('month', '2026-11') -> 'marks';
  assert v_marks @> '["month:2026-10"]'::jsonb, 'valid mark is returned';
  assert not (v_marks @> '["month:2026-11"]'::jsonb), 'premature mark must be hidden';

  v_res := public.recap_mark_shown('month:2999-01');
  assert v_res ->> 'error' = 'period_not_finished', 'future period cannot be marked';

  -- Re-marking a finished period updates the stale premature row (needs UPDATE policy).
  v_res := public.recap_mark_shown('month:2026-11');
  assert (v_res ->> 'ok')::boolean, 'finished period can be marked';
  v_marks := public.recap_summary('month', '2026-11') -> 'marks';
  assert v_marks @> '["month:2026-11"]'::jsonb, 'fresh mark is returned';
end $$;

rollback;
