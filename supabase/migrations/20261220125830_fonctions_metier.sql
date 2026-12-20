-- Compteur atomique par commune
create or replace function private.prochain_numero(p_commune uuid, p_cle text) returns bigint
language sql security definer set search_path = '' as $$
  insert into private.compteurs (commune_id, cle, valeur) values (p_commune, p_cle, 1)
  on conflict (commune_id, cle) do update set valeur = private.compteurs.valeur + 1
  returning valeur
$$;

-- Identifiant contribuable automatique : L1-000001
create or replace function private.attribuer_identifiant() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_code text;
begin
  if new.identifiant is null or new.identifiant = '' then
    select code into v_code from public.communes where id = new.commune_id;
    new.identifiant := v_code || '-' || lpad(private.prochain_numero(new.commune_id, 'contribuable')::text, 6, '0');
  end if;
  return new;
end $$;
create trigger contribuables_identifiant before insert on public.contribuables
for each row execute function private.attribuer_identifiant();

-- Journal
create or replace function private.journaliser(p_commune uuid, p_action text, p_objet text, p_objet_id uuid, p_details jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.journal (commune_id, agent_id, action, objet, objet_id, details)
  values (p_commune, (select auth.uid()), p_action, p_objet, p_objet_id, coalesce(p_details, '{}'::jsonb))
$$;

-- Générer les avis d'une période (mensuels chaque mois, annuels en janvier)
create or replace function public.generer_avis(p_mois date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_commune uuid := private.ma_commune();
  v_debut date := date_trunc('month', p_mois)::date;
  v_nb integer;
begin
  if v_commune is null or not private.a_role('finance','regie') then
    raise exception 'Accès refusé : réservé au service finance et à la régie';
  end if;

  insert into public.avis (commune_id, assujettissement_id, contribuable_id, type_recette_id,
                           periode_debut, periode_fin, libelle, montant_du, date_echeance, emis_par)
  select s.commune_id, s.id, s.contribuable_id, s.type_recette_id,
         case s.periodicite when 'mois' then v_debut else make_date(extract(year from v_debut)::int, 1, 1) end,
         case s.periodicite when 'mois' then (v_debut + interval '1 month - 1 day')::date
                            else make_date(extract(year from v_debut)::int, 12, 31) end,
         t.libelle
           || coalesce(' — ' || b.site || ' n° ' || b.numero, '')
           || ' — ' || case s.periodicite when 'mois' then to_char(v_debut, 'MM/YYYY')
                                          else to_char(v_debut, 'YYYY') end,
         s.montant,
         case s.periodicite when 'mois' then v_debut + (s.jour_echeance - 1)
                            else make_date(extract(year from v_debut)::int, 3, 31) end,
         (select auth.uid())
  from public.assujettissements s
  join public.types_recette t on t.id = s.type_recette_id
  left join public.biens b on b.id = s.bien_id
  where s.commune_id = v_commune
    and s.actif
    and s.date_debut <= (v_debut + interval '1 month - 1 day')::date
    and (s.date_fin is null or s.date_fin >= v_debut)
    and (s.periodicite = 'mois' or (s.periodicite = 'annee' and extract(month from v_debut) = 1))
  on conflict (assujettissement_id, periode_debut) do nothing;

  get diagnostics v_nb = row_count;
  perform private.journaliser(v_commune, 'generer_avis', 'avis', null,
    jsonb_build_object('periode', v_debut, 'nombre', v_nb));
  return v_nb;
end $$;

-- Enregistrer un paiement et émettre le reçu
create or replace function public.enregistrer_paiement(
  p_avis_id uuid, p_montant integer, p_canal public.canal_paiement,
  p_reference text default null, p_telephone text default null)
returns table (paiement_id uuid, numero_recu text, reste_a_payer integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_commune uuid := private.ma_commune();
  v_avis public.avis%rowtype;
  v_deja integer;
  v_reste integer;
  v_code text;
  v_annee text := to_char(now(), 'YYYY');
  v_recu text;
  v_id uuid;
begin
  if v_commune is null then raise exception 'Accès refusé'; end if;
  if p_canal = 'especes' then
    if not private.a_role('regie','collecteur') then
      raise exception 'Accès refusé : espèces encaissées par la régie ou un collecteur'; end if;
  elsif not private.a_role('regie') then
    raise exception 'Accès refusé : ce canal est enregistré par la régie';
  end if;
  if p_montant is null or p_montant <= 0 then raise exception 'Montant invalide'; end if;
  if p_canal = 'mobile_money' and coalesce(trim(p_reference), '') = '' then
    raise exception 'La référence de la transaction mobile money est obligatoire'; end if;

  select * into v_avis from public.avis where id = p_avis_id and commune_id = v_commune for update;
  if not found then raise exception 'Avis introuvable'; end if;
  if v_avis.annule then raise exception 'Cet avis est annulé'; end if;

  select coalesce(sum(montant), 0) into v_deja from public.paiements where avis_id = p_avis_id and not annule;
  v_reste := v_avis.montant_du + v_avis.penalite - v_deja;
  if v_reste <= 0 then raise exception 'Cet avis est déjà soldé'; end if;
  if p_montant > v_reste then
    raise exception 'Montant supérieur au reste à payer (% FCFA)', v_reste; end if;

  select code into v_code from public.communes where id = v_commune;
  v_recu := v_code || '-' || v_annee || '-' ||
            lpad(private.prochain_numero(v_commune, 'recu-' || v_annee)::text, 6, '0');

  insert into public.paiements (commune_id, avis_id, contribuable_id, montant, canal,
                                reference_externe, numero_recu, telephone_payeur, encaisse_par)
  values (v_commune, p_avis_id, v_avis.contribuable_id, p_montant, p_canal,
          nullif(trim(p_reference), ''), v_recu, p_telephone, (select auth.uid()))
  returning id into v_id;

  perform private.journaliser(v_commune, 'paiement', 'paiements', v_id,
    jsonb_build_object('recu', v_recu, 'montant', p_montant, 'canal', p_canal, 'avis', p_avis_id));

  return query select v_id, v_recu, v_reste - p_montant;
end $$;

-- Annuler un paiement (jamais de suppression)
create or replace function public.annuler_paiement(p_paiement_id uuid, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_commune uuid := private.ma_commune(); v_p public.paiements%rowtype;
begin
  if v_commune is null or not private.a_role('regie','finance') then
    raise exception 'Accès refusé : annulation réservée à la régie et au service finance'; end if;
  if coalesce(length(trim(p_motif)), 0) < 5 then raise exception 'Motif obligatoire (5 caractères minimum)'; end if;
  select * into v_p from public.paiements where id = p_paiement_id and commune_id = v_commune for update;
  if not found then raise exception 'Paiement introuvable'; end if;
  if v_p.annule then raise exception 'Paiement déjà annulé'; end if;
  update public.paiements set annule = true, annule_le = now(), annule_par = (select auth.uid()),
         motif_annulation = trim(p_motif) where id = p_paiement_id;
  perform private.journaliser(v_commune, 'annulation_paiement', 'paiements', p_paiement_id,
    jsonb_build_object('recu', v_p.numero_recu, 'montant', v_p.montant, 'motif', trim(p_motif)));
end $$;

-- Annuler un avis émis par erreur (seulement s'il n'a reçu aucun paiement valide)
create or replace function public.annuler_avis(p_avis_id uuid, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_commune uuid := private.ma_commune();
begin
  if v_commune is null or not private.a_role('finance') then
    raise exception 'Accès refusé : réservé au service finance'; end if;
  if coalesce(length(trim(p_motif)), 0) < 5 then raise exception 'Motif obligatoire (5 caractères minimum)'; end if;
  if exists (select 1 from public.paiements where avis_id = p_avis_id and not annule) then
    raise exception 'Avis déjà payé en tout ou partie : annuler d''abord les paiements'; end if;
  update public.avis set annule = true, motif_annulation = trim(p_motif)
  where id = p_avis_id and commune_id = v_commune and not annule;
  if not found then raise exception 'Avis introuvable ou déjà annulé'; end if;
  perform private.journaliser(v_commune, 'annulation_avis', 'avis', p_avis_id, jsonb_build_object('motif', trim(p_motif)));
end $$;

-- Appliquer les pénalités prévues par la grille, sur décision du service finance
create or replace function public.appliquer_penalites(p_date date default current_date)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_commune uuid := private.ma_commune(); v_nb integer;
begin
  if v_commune is null or not private.a_role('finance') then
    raise exception 'Accès refusé : réservé au service finance'; end if;
  update public.avis a
     set penalite = round(a.montant_du * t.taux_penalite / 100)::integer + t.penalite_fixe
    from public.types_recette t
   where t.id = a.type_recette_id
     and a.commune_id = v_commune and not a.annule and a.penalite = 0
     and a.date_echeance < p_date
     and (t.taux_penalite > 0 or t.penalite_fixe > 0)
     and a.montant_du > coalesce((select sum(p.montant) from public.paiements p
                                  where p.avis_id = a.id and not p.annule), 0);
  get diagnostics v_nb = row_count;
  perform private.journaliser(v_commune, 'penalites', 'avis', null,
    jsonb_build_object('date', p_date, 'nombre', v_nb));
  return v_nb;
end $$;

-- Situation de chaque avis
create or replace view public.v_situation_avis with (security_invoker = true) as
select a.id as avis_id, a.commune_id, a.contribuable_id, c.identifiant, c.nom, c.telephone,
       c.canton_id, t.code as code_recette, t.libelle as recette, a.libelle,
       a.periode_debut, a.date_echeance, a.montant_du, a.penalite,
       coalesce(p.paye, 0) as montant_paye,
       a.montant_du + a.penalite - coalesce(p.paye, 0) as reste,
       case
         when a.annule then 'annule'
         when a.montant_du + a.penalite - coalesce(p.paye, 0) <= 0 then 'solde'
         when current_date > a.date_echeance then 'en_retard'
         when coalesce(p.paye, 0) > 0 then 'partiel'
         else 'a_payer'
       end as statut,
       greatest(current_date - a.date_echeance, 0) as jours_retard
from public.avis a
join public.contribuables c on c.id = a.contribuable_id
join public.types_recette t on t.id = a.type_recette_id
left join (select avis_id, sum(montant)::integer as paye from public.paiements
           where not annule group by avis_id) p on p.avis_id = a.id;

-- Encaissements par jour, recette et canal
create or replace view public.v_encaissements_jour with (security_invoker = true) as
select p.commune_id, (p.paye_le at time zone 'Africa/Lome')::date as jour,
       t.code as code_recette, t.libelle as recette, p.canal,
       count(*) as nombre, sum(p.montant)::bigint as total
from public.paiements p
left join public.avis a on a.id = p.avis_id
left join public.types_recette t on t.id = a.type_recette_id
where not p.annule
group by 1, 2, 3, 4, 5;

grant select on public.v_situation_avis, public.v_encaissements_jour to authenticated;
revoke all on public.v_situation_avis, public.v_encaissements_jour from anon;

-- Droits d'exécution
revoke all on all functions in schema private from public, anon;
grant execute on function private.ma_commune(), private.a_role(public.role_agent[]) to authenticated;
revoke all on function public.generer_avis(date), public.enregistrer_paiement(uuid, integer, public.canal_paiement, text, text),
  public.annuler_paiement(uuid, text), public.annuler_avis(uuid, text), public.appliquer_penalites(date) from public, anon;
grant execute on function public.generer_avis(date), public.enregistrer_paiement(uuid, integer, public.canal_paiement, text, text),
  public.annuler_paiement(uuid, text), public.annuler_avis(uuid, text), public.appliquer_penalites(date) to authenticated;
