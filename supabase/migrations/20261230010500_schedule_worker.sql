-- Install after Caretaker and the household are ready. The secret never appears in the job text.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (select 1 from vault.secrets where name='caretaker_worker') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'), 'caretaker_worker');
  end if;
end;
$$;

select cron.schedule('caretaker-alerts', '30 seconds', $job$
  select net.http_post(
    url := 'https://xeyxscyamgcpyyvcddlg.supabase.co/functions/v1/caretaker/api/tick?forceFunctionRegion=us-east-1',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='caretaker_worker')),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
$job$);
commit;
