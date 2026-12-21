-- Index sur les clés étrangères (performance)
create index if not exists assujettissements_bien_id_idx on public.assujettissements (bien_id);
create index if not exists assujettissements_type_recette_id_idx on public.assujettissements (type_recette_id);
create index if not exists avis_emis_par_idx on public.avis (emis_par);
create index if not exists avis_type_recette_id_idx on public.avis (type_recette_id);
create index if not exists biens_canton_id_idx on public.biens (canton_id);
create index if not exists journal_agent_id_idx on public.journal (agent_id);
create index if not exists paiements_annule_par_idx on public.paiements (annule_par);
create index if not exists paiements_contribuable_id_idx on public.paiements (contribuable_id);
create index if not exists paiements_encaisse_par_idx on public.paiements (encaisse_par);

-- ===== Anomalies : traitement par la régie =====
alter table public.paiements
  add column anomalie_traitee_le timestamptz,
  add column anomalie_traitee_par uuid references public.agents(id),
  add column anomalie_note text;
create index if not exists paiements_anomalie_traitee_par_idx on public.paiements (anomalie_traitee_par);

create or replace function public.traiter_anomalie(p_paiement_id uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_commune uuid := private.ma_commune();
begin
  if v_commune is null or not private.a_role('regie','finance') then
    raise exception 'Accès refusé : réservé à la régie et au service finance'; end if;
  if coalesce(length(trim(p_note)), 0) < 5 then raise exception 'Indiquer comment l''anomalie a été réglée (5 caractères minimum)'; end if;
  update public.paiements set anomalie_traitee_le = now(), anomalie_traitee_par = (select auth.uid()), anomalie_note = trim(p_note)
  where id = p_paiement_id and commune_id = v_commune and anomalie is not null and anomalie_traitee_le is null;
  if not found then raise exception 'Anomalie introuvable ou déjà traitée'; end if;
  perform private.journaliser(v_commune, 'anomalie_traitee', 'paiements', p_paiement_id, jsonb_build_object('note', trim(p_note)));
end $$;

-- ===== Versements : argent remis par chaque agent à la régie =====
create table public.versements (
  id uuid primary key default gen_random_uuid(),
  commune_id uuid not null references public.communes(id),
  collecteur_id uuid not null references public.agents(id),
  jour date not null,
  montant_attendu integer not null check (montant_attendu >= 0),
  montant_verse integer not null check (montant_verse >= 0),
  recu_par uuid references public.agents(id),
  note text,
  cree_le timestamptz not null default now(),
  unique (collecteur_id, jour)
);
create index on public.versements (commune_id, jour);
create index on public.versements (recu_par);
comment on table public.versements is 'Espèces remises à la régie par un agent pour un jour. montant_attendu = encaissé selon la base au moment du versement.';
alter table public.versements enable row level security;
create policy lecture_versements on public.versements for select to authenticated
  using (commune_id = (select private.ma_commune()));
revoke insert, update, delete on public.versements from authenticated;
revoke all on public.versements from anon;

create or replace function public.enregistrer_versement(p_collecteur_id uuid, p_jour date, p_montant_verse integer, p_note text default null)
returns table (versement_id uuid, montant_attendu integer, ecart integer)
language plpgsql security definer set search_path = '' as $$
declare v_commune uuid := private.ma_commune(); v_attendu integer; v_id uuid;
begin
  if v_commune is null or not private.a_role('regie') then
    raise exception 'Accès refusé : versements reçus par la régie'; end if;
  if p_montant_verse is null or p_montant_verse < 0 then raise exception 'Montant invalide'; end if;
  if not exists (select 1 from public.agents where id = p_collecteur_id and commune_id = v_commune) then
    raise exception 'Agent introuvable'; end if;
  if p_collecteur_id = (select auth.uid()) then raise exception 'Un agent ne peut pas enregistrer son propre versement'; end if;
  select coalesce(sum(montant), 0) into v_attendu from public.paiements
   where commune_id = v_commune and encaisse_par = p_collecteur_id and canal = 'especes' and not annule
     and (paye_le at time zone 'Africa/Lome')::date = p_jour;
  insert into public.versements (commune_id, collecteur_id, jour, montant_attendu, montant_verse, recu_par, note)
  values (v_commune, p_collecteur_id, p_jour, v_attendu, p_montant_verse, (select auth.uid()), nullif(trim(p_note), ''))
  returning id into v_id;
  perform private.journaliser(v_commune, 'versement', 'versements', v_id,
    jsonb_build_object('agent', p_collecteur_id, 'jour', p_jour, 'attendu', v_attendu, 'verse', p_montant_verse));
  return query select v_id, v_attendu, p_montant_verse - v_attendu;
exception when unique_violation then
  raise exception 'Le versement de cet agent pour ce jour est déjà enregistré';
end $$;

-- ===== Création d'un contribuable avec son bien et son assujettissement, en une seule opération =====
create or replace function public.creer_contribuable(
  p_nom text, p_telephone text, p_canton_id uuid, p_nature text,
  p_code_recette text, p_montant integer, p_date_debut date,
  p_type_bien public.type_bien default null, p_site text default null, p_numero text default null)
returns table (contribuable_id uuid, identifiant text)
language plpgsql security definer set search_path = '' as $$
declare v_commune uuid := private.ma_commune(); v_c uuid; v_ident text; v_rec public.types_recette%rowtype; v_bien uuid;
begin
  if v_commune is null or not private.a_role('regie','finance') then
    raise exception 'Accès refusé : réservé à la régie et au service finance'; end if;
  if coalesce(length(trim(p_nom)), 0) < 3 then raise exception 'Nom obligatoire'; end if;
  if p_canton_id is not null and not exists (select 1 from public.cantons where id = p_canton_id and commune_id = v_commune) then
    raise exception 'Canton inconnu'; end if;
  select * into v_rec from public.types_recette where commune_id = v_commune and code = p_code_recette and actif;
  if not found then raise exception 'Recette inconnue'; end if;
  if v_rec.periodicite not in ('mois', 'annee') then
    raise exception 'Cette recette se paie au ticket : pas d''assujettissement périodique'; end if;
  if p_montant is null or p_montant <= 0 then raise exception 'Montant invalide'; end if;

  insert into public.contribuables (commune_id, identifiant, nom, nature, telephone, canton_id)
  values (v_commune, null, trim(p_nom), coalesce(p_nature, 'personne'), nullif(trim(p_telephone), ''), p_canton_id)
  returning id, contribuables.identifiant into v_c, v_ident;

  if p_site is not null and p_numero is not null then
    insert into public.biens (commune_id, type, site, numero, canton_id)
    values (v_commune, coalesce(p_type_bien, 'boutique'), trim(p_site), upper(trim(p_numero)), p_canton_id)
    returning id into v_bien;
  end if;

  insert into public.assujettissements (commune_id, contribuable_id, type_recette_id, bien_id, montant, periodicite, date_debut)
  values (v_commune, v_c, v_rec.id, v_bien, p_montant, v_rec.periodicite, coalesce(p_date_debut, current_date));

  perform private.journaliser(v_commune, 'creation_contribuable', 'contribuables', v_c,
    jsonb_build_object('identifiant', v_ident, 'recette', p_code_recette, 'montant', p_montant));
  return query select v_c, v_ident;
exception when unique_violation then
  raise exception 'Ce bien (site et numéro) est déjà enregistré';
end $$;

-- ===== Vues de supervision (droits de l'utilisateur appliqués) =====
create or replace view public.v_paiements_detail with (security_invoker = true) as
select p.id, p.commune_id, p.numero_recu, p.numero_provisoire, p.paye_le,
       (p.paye_le at time zone 'Africa/Lome')::date as jour, p.montant, p.canal, p.reference_externe,
       p.hors_ligne, p.synchronise_le, p.annule, p.motif_annulation, p.annule_le,
       p.anomalie, p.anomalie_traitee_le, p.anomalie_note,
       c.id as contribuable_id, c.identifiant, c.nom as contribuable, k.nom as canton,
       t.code as code_recette, t.libelle as recette, a.libelle as avis,
       g.id as agent_id, g.nom as agent, g.code_agent
from public.paiements p
join public.contribuables c on c.id = p.contribuable_id
left join public.cantons k on k.id = c.canton_id
left join public.avis a on a.id = p.avis_id
left join public.types_recette t on t.id = a.type_recette_id
left join public.agents g on g.id = p.encaisse_par;

create or replace view public.v_caisses with (security_invoker = true) as
with e as (
  select p.commune_id, p.encaisse_par as agent_id, (p.paye_le at time zone 'Africa/Lome')::date as jour,
         count(*) as nombre, sum(p.montant)::integer as encaisse
  from public.paiements p
  where not p.annule and p.canal = 'especes' and p.encaisse_par is not null
  group by 1, 2, 3
)
select coalesce(e.commune_id, v.commune_id) as commune_id, coalesce(e.agent_id, v.collecteur_id) as agent_id,
       g.nom as agent, g.code_agent, g.role, coalesce(e.jour, v.jour) as jour,
       coalesce(e.nombre, 0) as nombre, coalesce(e.encaisse, 0) as encaisse,
       v.id as versement_id, v.montant_verse, v.montant_attendu, v.cree_le as verse_le,
       case when v.id is null then null else v.montant_verse - coalesce(e.encaisse, 0) end as ecart
from e
full join public.versements v on v.collecteur_id = e.agent_id and v.jour = e.jour
join public.agents g on g.id = coalesce(e.agent_id, v.collecteur_id);

grant select on public.v_paiements_detail, public.v_caisses to authenticated;
revoke all on public.v_paiements_detail, public.v_caisses from anon;

-- ===== Statistiques d'une période (droits de l'utilisateur appliqués) =====
create or replace function public.statistiques(p_debut date, p_fin date)
returns jsonb language sql stable security invoker set search_path = '' as $$
with av as (
  select * from public.v_situation_avis
  where statut <> 'annule' and date_echeance between p_debut and p_fin
),
pa as (
  select * from public.v_paiements_detail where not annule and jour between p_debut and p_fin
)
select jsonb_build_object(
  'recouvrement', (select jsonb_build_object(
      'du', coalesce(sum(montant_du + penalite), 0),
      'paye', coalesce(sum(least(montant_paye, montant_du + penalite)), 0),
      'nb_avis', count(*),
      'nb_soldes', count(*) filter (where statut = 'solde')) from av),
  'encaisse', (select jsonb_build_object(
      'total', coalesce(sum(montant), 0), 'nombre', count(*),
      'especes', coalesce(sum(montant) filter (where canal = 'especes'), 0),
      'mobile_money', coalesce(sum(montant) filter (where canal = 'mobile_money'), 0),
      'autres', coalesce(sum(montant) filter (where canal in ('cheque','virement')), 0),
      'hors_ligne', count(*) filter (where hors_ligne)) from pa),
  'par_jour', coalesce((select jsonb_agg(jsonb_build_object('jour', jour, 'total', total) order by jour)
      from (select jour, sum(montant) total from pa group by jour) x), '[]'),
  'par_recette', coalesce((select jsonb_agg(jsonb_build_object('recette', recette, 'du', du, 'paye', paye) order by du desc)
      from (select recette, sum(montant_du + penalite) du, sum(least(montant_paye, montant_du + penalite)) paye from av group by recette) x), '[]'),
  'par_canton', coalesce((select jsonb_agg(jsonb_build_object('canton', canton, 'du', du, 'paye', paye) order by du desc)
      from (select coalesce(k.nom, 'Sans canton') canton, sum(av.montant_du + av.penalite) du,
                   sum(least(av.montant_paye, av.montant_du + av.penalite)) paye
            from av left join public.cantons k on k.id = av.canton_id group by 1) x), '[]'),
  'par_agent', coalesce((select jsonb_agg(jsonb_build_object('agent', agent, 'code', code_agent, 'nombre', n, 'total', total) order by total desc)
      from (select coalesce(agent, 'Paiement mobile ou guichet') agent, code_agent, count(*) n, sum(montant) total from pa group by 1, 2) x), '[]'),
  'retards', (select jsonb_build_object('montant', coalesce(sum(reste), 0), 'contribuables', count(distinct contribuable_id))
      from public.v_situation_avis where statut = 'en_retard'),
  'anomalies_ouvertes', (select count(*) from public.paiements where anomalie is not null and anomalie_traitee_le is null and not annule),
  'versements_manquants', (select count(*) from public.v_caisses where versement_id is null and jour < (now() at time zone 'Africa/Lome')::date),
  'contribuables_actifs', (select count(*) from public.contribuables where actif)
)
$$;

revoke all on function public.traiter_anomalie(uuid, text), public.enregistrer_versement(uuid, date, integer, text),
  public.creer_contribuable(text, text, uuid, text, text, integer, date, public.type_bien, text, text),
  public.statistiques(date, date) from public, anon;
grant execute on function public.traiter_anomalie(uuid, text), public.enregistrer_versement(uuid, date, integer, text),
  public.creer_contribuable(text, text, uuid, text, text, integer, date, public.type_bien, text, text),
  public.statistiques(date, date) to authenticated;
