-- Execute uma única vez no SQL Editor do Supabase.
alter table public.players
  add column if not exists account_type text not null default 'smurf';

alter table public.players
  add constraint players_account_type_check
  check (account_type in ('main', 'smurf'));
