-- Fonctions d'aide : commune et rôle de l'agent connecté
create or replace function private.ma_commune() returns uuid
language sql stable security definer set search_path = '' as $$
  select a.commune_id from public.agents a where a.id = (select auth.uid()) and a.actif
$$;

create or replace function private.a_role(variadic roles public.role_agent[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.agents a
    where a.id = (select auth.uid()) and a.actif and a.role = any(roles)
  )
$$;

grant usage on schema private to authenticated;
revoke all on all functions in schema private from public, anon;
grant execute on function private.ma_commune() to authenticated;
grant execute on function private.a_role(public.role_agent[]) to authenticated;

-- Activer RLS partout
alter table public.communes enable row level security;
alter table public.agents enable row level security;
alter table public.cantons enable row level security;
alter table public.types_recette enable row level security;
alter table public.contribuables enable row level security;
alter table public.biens enable row level security;
alter table public.assujettissements enable row level security;
alter table public.avis enable row level security;
alter table public.paiements enable row level security;
alter table public.journal enable row level security;
alter table private.compteurs enable row level security;

-- Aucun accès anonyme
revoke all on all tables in schema public from anon;

-- Lecture : tout agent actif, uniquement sa commune
create policy lecture_commune on public.communes for select to authenticated
  using (id = (select private.ma_commune()));
create policy lecture_agents on public.agents for select to authenticated
  using (commune_id = (select private.ma_commune()));
create policy lecture_cantons on public.cantons for select to authenticated
  using (commune_id = (select private.ma_commune()));
create policy lecture_recettes on public.types_recette for select to authenticated
  using (commune_id = (select private.ma_commune()));
create policy lecture_contribuables on public.contribuables for select to authenticated
  using (commune_id = (select private.ma_commune()));
create policy lecture_biens on public.biens for select to authenticated
  using (commune_id = (select private.ma_commune()));
create policy lecture_assujettissements on public.assujettissements for select to authenticated
  using (commune_id = (select private.ma_commune()));
create policy lecture_avis on public.avis for select to authenticated
  using (commune_id = (select private.ma_commune()));
create policy lecture_paiements on public.paiements for select to authenticated
  using (commune_id = (select private.ma_commune()));
create policy lecture_journal on public.journal for select to authenticated
  using (commune_id = (select private.ma_commune())
         and (select private.a_role('maire','finance','receveur','comite')));

-- Écriture du référentiel : service finance (et régie pour le fichier)
create policy ecriture_cantons on public.cantons for all to authenticated
  using (commune_id = (select private.ma_commune()) and (select private.a_role('finance')))
  with check (commune_id = (select private.ma_commune()) and (select private.a_role('finance')));

create policy ecriture_recettes on public.types_recette for all to authenticated
  using (commune_id = (select private.ma_commune()) and (select private.a_role('finance')))
  with check (commune_id = (select private.ma_commune()) and (select private.a_role('finance')));

create policy creation_contribuables on public.contribuables for insert to authenticated
  with check (commune_id = (select private.ma_commune()) and (select private.a_role('finance','regie')));
create policy modification_contribuables on public.contribuables for update to authenticated
  using (commune_id = (select private.ma_commune()) and (select private.a_role('finance','regie')))
  with check (commune_id = (select private.ma_commune()) and (select private.a_role('finance','regie')));

create policy creation_biens on public.biens for insert to authenticated
  with check (commune_id = (select private.ma_commune()) and (select private.a_role('finance','regie')));
create policy modification_biens on public.biens for update to authenticated
  using (commune_id = (select private.ma_commune()) and (select private.a_role('finance','regie')))
  with check (commune_id = (select private.ma_commune()) and (select private.a_role('finance','regie')));

create policy creation_assujettissements on public.assujettissements for insert to authenticated
  with check (commune_id = (select private.ma_commune()) and (select private.a_role('finance','regie')));
create policy modification_assujettissements on public.assujettissements for update to authenticated
  using (commune_id = (select private.ma_commune()) and (select private.a_role('finance','regie')))
  with check (commune_id = (select private.ma_commune()) and (select private.a_role('finance','regie')));

-- Pas de suppression directe nulle part ; avis, paiements et journal : écriture uniquement par fonctions
revoke delete on all tables in schema public from authenticated;
revoke insert, update on public.avis, public.paiements, public.journal, public.agents, public.communes from authenticated;
