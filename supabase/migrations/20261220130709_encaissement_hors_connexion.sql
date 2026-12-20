-- Code court de l'agent, imprimé dans les reçus provisoires (ex. C01)
alter table public.agents add column code_agent text check (code_agent is null or code_agent ~ '^[A-Z0-9]{2,6}$');
create unique index agents_code_unique on public.agents (commune_id, code_agent) where code_agent is not null;

-- Traçabilité de l'encaissement fait sur le téléphone
alter table public.paiements
  add column client_id uuid,
  add column numero_provisoire text,
  add column hors_ligne boolean not null default false,
  add column synchronise_le timestamptz,
  add column anomalie text;
create unique index paiements_client_unique on public.paiements (client_id) where client_id is not null;
create unique index paiements_provisoire_unique on public.paiements (commune_id, numero_provisoire) where numero_provisoire is not null;
create index on public.paiements (commune_id) where anomalie is not null;
comment on column public.paiements.client_id is 'Identifiant créé par le téléphone : renvoyer deux fois le même encaissement ne crée pas de doublon.';
comment on column public.paiements.anomalie is 'Renseigné quand l''argent a été reçu mais que l''encaissement pose problème (trop perçu, avis annulé...). À régulariser par la régie.';

-- Encaissement en espèces par l'application, en ligne ou à la synchronisation
create or replace function public.synchroniser_encaissement(
  p_client_id uuid, p_avis_id uuid, p_montant integer,
  p_numero_provisoire text default null, p_encaisse_le timestamptz default null,
  p_telephone text default null)
returns table (paiement_id uuid, numero_recu text, numero_provisoire text, anomalie text, deja_enregistre boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_commune uuid := private.ma_commune();
  v_moi uuid := (select auth.uid());
  v_exist public.paiements%rowtype;
  v_avis public.avis%rowtype;
  v_deja integer; v_reste integer;
  v_quand timestamptz := coalesce(p_encaisse_le, now());
  v_anomalie text := null;
  v_code text; v_annee text; v_recu text; v_id uuid;
begin
  if v_commune is null or not private.a_role('regie','collecteur') then
    raise exception 'Accès refusé : encaissement réservé à la régie et aux collecteurs'; end if;
  if p_client_id is null then raise exception 'Identifiant d''encaissement manquant'; end if;
  if p_montant is null or p_montant <= 0 then raise exception 'Montant invalide'; end if;

  -- Déjà reçu : renvoyer le même résultat, sans doublon
  select * into v_exist from public.paiements where client_id = p_client_id;
  if found then
    if v_exist.encaisse_par is distinct from v_moi then raise exception 'Identifiant d''encaissement déjà utilisé'; end if;
    return query select v_exist.id, v_exist.numero_recu, v_exist.numero_provisoire, v_exist.anomalie, true;
    return;
  end if;

  if v_quand > now() + interval '10 minutes' then
    raise exception 'Date d''encaissement dans le futur : vérifier l''horloge du téléphone'; end if;

  select * into v_avis from public.avis where id = p_avis_id and commune_id = v_commune for update;
  if not found then raise exception 'Avis introuvable'; end if;

  select coalesce(sum(montant), 0) into v_deja from public.paiements where avis_id = p_avis_id and not annule;
  v_reste := v_avis.montant_du + v_avis.penalite - v_deja;

  -- L'argent a été reçu : on l'enregistre toujours, mais on signale le problème
  if v_avis.annule then
    v_anomalie := 'Avis annulé avant la synchronisation';
  elsif v_reste <= 0 then
    v_anomalie := format('Avis déjà soldé : trop perçu de %s FCFA', p_montant);
  elsif p_montant > v_reste then
    v_anomalie := format('Trop perçu de %s FCFA', p_montant - v_reste);
  end if;
  if v_anomalie is null and v_quand < now() - interval '7 days' then
    v_anomalie := 'Encaissement synchronisé plus de 7 jours après la collecte';
  end if;

  select code into v_code from public.communes where id = v_commune;
  v_annee := to_char(v_quand at time zone 'Africa/Lome', 'YYYY');
  v_recu := v_code || '-' || v_annee || '-' ||
            lpad(private.prochain_numero(v_commune, 'recu-' || v_annee)::text, 6, '0');

  insert into public.paiements (commune_id, avis_id, contribuable_id, montant, canal, numero_recu,
         telephone_payeur, encaisse_par, paye_le, client_id, numero_provisoire, hors_ligne, synchronise_le, anomalie)
  values (v_commune, p_avis_id, v_avis.contribuable_id, p_montant, 'especes', v_recu,
          p_telephone, v_moi, v_quand, p_client_id, nullif(trim(p_numero_provisoire), ''),
          p_numero_provisoire is not null, now(), v_anomalie)
  returning id into v_id;

  perform private.journaliser(v_commune, 'paiement', 'paiements', v_id,
    jsonb_build_object('recu', v_recu, 'provisoire', p_numero_provisoire, 'montant', p_montant,
                       'canal', 'especes', 'avis', p_avis_id, 'anomalie', v_anomalie));

  return query select v_id, v_recu, nullif(trim(p_numero_provisoire), ''), v_anomalie, false;
end $$;

revoke all on function public.synchroniser_encaissement(uuid, uuid, integer, text, timestamptz, text) from public, anon;
grant execute on function public.synchroniser_encaissement(uuid, uuid, integer, text, timestamptz, text) to authenticated;

-- Profil de l'agent connecté (nom, rôle, code, commune)
create or replace function public.mon_profil()
returns table (agent_id uuid, nom text, role public.role_agent, code_agent text, commune_id uuid, commune text, code_commune text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.nom, a.role, a.code_agent, c.id, c.nom, c.code
  from public.agents a join public.communes c on c.id = a.commune_id
  where a.id = (select auth.uid()) and a.actif
$$;
revoke all on function public.mon_profil() from public, anon;
grant execute on function public.mon_profil() to authenticated;
