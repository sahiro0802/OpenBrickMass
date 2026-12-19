DO $obm$
DECLARE machine_uid uuid;
BEGIN
  SELECT id INTO STRICT machine_uid FROM auth.users WHERE email='obm-storage@openbrickmass.invalid';
  EXECUTE format('CREATE POLICY obm_storage_machine_guard ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated USING (auth.uid() IS DISTINCT FROM %L::uuid OR bucket_id = %L) WITH CHECK (auth.uid() IS DISTINCT FROM %L::uuid OR bucket_id = %L)',machine_uid,'obm-evidence',machine_uid,'obm-evidence');
  EXECUTE format('CREATE POLICY obm_storage_machine_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = %L AND auth.uid() = %L::uuid AND name ~ %L)','obm-evidence',machine_uid,'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(part|evidence)[.]jpg$');
  EXECUTE format('CREATE POLICY obm_storage_machine_read ON storage.objects FOR SELECT TO authenticated USING (bucket_id = %L AND auth.uid() = %L::uuid)','obm-evidence',machine_uid);
  EXECUTE format('CREATE POLICY obm_storage_machine_delete ON storage.objects FOR DELETE TO authenticated USING (bucket_id = %L AND auth.uid() = %L::uuid)','obm-evidence',machine_uid);
END $obm$;