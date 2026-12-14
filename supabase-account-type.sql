-- Execute no SQL Editor do Supabase. Pode rodar novamente sem duplicar a coluna/constraint.
alter table public.players
  add column if not exists account_type text not null default 'smurf';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'players_account_type_check'
      and conrelid = 'public.players'::regclass
  ) then
    alter table public.players
      add constraint players_account_type_check
      check (account_type in ('main', 'smurf'));
  end if;
end
$$;

alter table public.players
  add column if not exists target_tier text,
  add column if not exists target_division text;
