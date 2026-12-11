-- REALIZA Resiliência: eventos operacionais de contingência, sem alterar OS/financeiro.
-- LoRaWAN -> network server local -> agente de fila local -> webhook autenticado -> registro append-only.
-- Apenas o titular pode consultar. O gateway usa serviço com chave server-only e device allowlist.
begin;
create table if not exists public.contingency_devices (
 device_id text primary key check (device_id ~ '^[a-z0-9][a-z0-9_-]{2,47}$'),
 label text not null check (length(label) between 3 and 100),
 channel text not null check (channel in ('web','lorawan','gateway')),
 active boolean not null default false,
 created_at timestamptz not null default now()
);
insert into public.contingency_devices(device_id,label,channel,active)
values('painel-web','Painel de contingência do titular','web',true)
on conflict(device_id) do nothing;

create table if not exists public.contingency_events (
 event_id uuid primary key,
 device_id text not null references public.contingency_devices(device_id),
 sequence bigint check (sequence between 0 and 9223372036854775807),
 origin text not null check (origin in ('web','lorawan')),
 event_code text not null check(event_code in (
  'check_in','arrived','delay','service_issue','request_contact','signal_restored'
 )),
 captured_at timestamptz not null,
 received_at timestamptz not null default now(),
 -- Somente estado curto e código. Não inserir PII, fotos, credenciais, localização precisa nem texto livre.
 gateway_id text check (gateway_id is null or gateway_id ~ '^[a-z0-9_-]{3,48}$'),
 constraint contingency_seq_origin check (
  (origin='lorawan' and sequence is not null and gateway_id is not null) or
  (origin='web' and sequence is null and gateway_id is null)
 ),
 constraint contingency_time_guard check(captured_at <= received_at + interval '5 minutes'
  and captured_at >= received_at - interval '7 days')
);
create unique index if not exists contingency_radio_dedup
 on public.contingency_events(device_id,sequence)
 where sequence is not null;
create index if not exists contingency_recent_idx
 on public.contingency_events(received_at desc);
create index if not exists contingency_device_idx
 on public.contingency_events(device_id,received_at desc);

alter table public.contingency_devices enable row level security;
alter table public.contingency_events enable row level security;
revoke all on public.contingency_devices,public.contingency_events from anon;
grant select on public.contingency_devices to authenticated;
grant select,insert on public.contingency_events to authenticated;

create policy contingency_devices_owner_read on public.contingency_devices for select to authenticated
 using ((select private.is_platform_owner()));
create policy contingency_events_owner_read on public.contingency_events for select to authenticated
 using ((select private.is_platform_owner()));
create policy contingency_events_owner_web_insert on public.contingency_events for insert to authenticated
 with check (
  (select private.is_platform_owner())
  and device_id='painel-web' and origin='web'
  and sequence is null and gateway_id is null
  and exists(select 1 from public.contingency_devices d
    where d.device_id='painel-web' and d.active)
 );
comment on table public.contingency_events is
 'Registros append-only, não constituem prova de entrega e NÃO atualizam OS/financeiro. LoRa necessita gateway real e servidor local configurado.';
commit;