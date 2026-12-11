-- Permite eventos de contingência retidos localmente por até 30 dias
-- durante interrupções prolongadas. Alteração sem efeitos em OS/financeiro.
begin;
alter table public.contingency_events drop constraint if exists contingency_time_guard;
alter table public.contingency_events add constraint contingency_time_guard check(
 captured_at <= received_at + interval '5 minutes'
 and captured_at >= received_at - interval '30 days'
);
commit;
