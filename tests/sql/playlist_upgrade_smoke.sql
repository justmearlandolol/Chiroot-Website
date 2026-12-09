-- Runs in the PostgreSQL 17 existing-schema upgrade fixture after the
-- hardening migrations. Confirms migration 060 preserves a live-style legacy
-- cover and still lets its owner set that already-existing key through RPC.
DO $$
DECLARE
  v_cover text;
  v_result jsonb;
BEGIN
  SELECT cover_path INTO v_cover
    FROM public.playlists
   WHERE id = '30000000-0000-0000-0000-000000000001'
     AND owner_id = '10000000-0000-0000-0000-000000000001';
  IF v_cover IS DISTINCT FROM
     '10000000-0000-0000-0000-000000000001/playlist-cover/30000000-0000-0000-0000-000000000001.png' THEN
    RAISE EXCEPTION 'existing-schema upgrade changed or lost the legacy cover key';
  END IF;

  IF has_column_privilege('anon', 'public.playlists', 'cover_path', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.playlists', 'cover_path', 'UPDATE') THEN
    RAISE EXCEPTION 'existing-schema upgrade left a direct client cover_path write grant';
  END IF;
END $$;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);
DO $$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.playlist_set_cover(
    '30000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001/playlist-cover/30000000-0000-0000-0000-000000000001.png'
  );
  IF v_result->>'ok' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'owner could not retain a valid legacy cover after upgrade: %', v_result;
  END IF;
END $$;
RESET ROLE;
