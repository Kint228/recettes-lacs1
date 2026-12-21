create extension if not exists pgcrypto with schema extensions;

-- Codes d'accès des contribuables : jamais stockés en clair, hors API
create table private.acces_contribuables (
  contribuable_id uuid primary key references public.contribuables(id) on delete cascade,
  code_hash text not null,
  essais_rates integer not null default 0,
  bloque_jusqua timestamptz,
  emis_le timestamptz not null default now(),
  emis_par uuid references public.agents(id),
  derniere_consultation timestamptz
);
create index on private.acces_contribuables (emis_par);
alter table private.acces_contribuables enable row level security;
comment on table private.acces_contribuables is 'Accès uniquement par fonctions SECURITY DEFINER ; aucune politique volontairement.';

-- La régie ou le service finance émet (ou remplace) le code d'un contribuable. Le code n'est montré qu'une fois.
create or replace function public.emettre_code_contribuable(p_contribuable_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_commune uuid := private.ma_commune(); v_code text;
begin
  if v_commune is null or not private.a_role('regie','finance') then
    raise exception 'Accès refusé : réservé à la régie et au service finance'; end if;
  if not exists (select 1 from public.contribuables where id = p_contribuable_id and commune_id = v_commune and actif) then
    raise exception 'Contribuable introuvable'; end if;
  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into private.acces_contribuables (contribuable_id, code_hash, emis_par)
  values (p_contribuable_id, extensions.crypt(v_code, extensions.gen_salt('bf', 8)), (select auth.uid()))
  on conflict (contribuable_id) do update
    set code_hash = excluded.code_hash, essais_rates = 0, bloque_jusqua = null, emis_le = now(), emis_par = excluded.emis_par;
  perform private.journaliser(v_commune, 'code_contribuable', 'contribuables', p_contribuable_id, '{}'::jsonb);
  return v_code;
end $$;

-- État de l'accès (sans le code), pour la supervision
create or replace function public.etat_acces_contribuable(p_contribuable_id uuid)
returns table (emis_le timestamptz, essais_rates integer, bloque boolean, definitif boolean, derniere_consultation timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.emis_le, a.essais_rates,
         a.essais_rates >= 20 or (a.bloque_jusqua is not null and a.bloque_jusqua > now()),
         a.essais_rates >= 20, a.derniere_consultation
  from private.acces_contribuables a
  join public.contribuables c on c.id = a.contribuable_id
  where a.contribuable_id = p_contribuable_id and c.commune_id = private.ma_commune()
$$;

-- Consultation par le contribuable, sans compte : identifiant + code.
-- Ne lève jamais d'exception sur un mauvais code, pour que le compteur d'essais soit bien enregistré.
create or replace function public.consulter_contribuable(p_identifiant text, p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_c public.contribuables%rowtype;
  v_a private.acces_contribuables%rowtype;
  v_refus jsonb := jsonb_build_object('ok', false, 'erreur', 'Identifiant ou code incorrect.');
begin
  if p_identifiant is null or p_code is null or p_code !~ '^[0-9]{6}$' then return v_refus; end if;
  select * into v_c from public.contribuables where identifiant = upper(trim(p_identifiant)) and actif;
  if found then
    select * into v_a from private.acces_contribuables where contribuable_id = v_c.id for update;
  end if;
  if v_a.contribuable_id is null then
    perform extensions.crypt(p_code, extensions.gen_salt('bf', 8)); -- même durée que pour un identifiant connu
    return v_refus;
  end if;

  if v_a.essais_rates >= 20 then
    return jsonb_build_object('ok', false, 'erreur', 'Accès bloqué après trop d''essais. Demandez un nouveau code à la régie des recettes.');
  end if;
  if v_a.bloque_jusqua is not null and v_a.bloque_jusqua > now() then
    return jsonb_build_object('ok', false, 'erreur', 'Trop d''essais. Réessayez dans une heure.');
  end if;

  if extensions.crypt(p_code, v_a.code_hash) <> v_a.code_hash then
    update private.acces_contribuables
       set essais_rates = essais_rates + 1,
           bloque_jusqua = case when (essais_rates + 1) % 5 = 0 then now() + interval '1 hour' else bloque_jusqua end
     where contribuable_id = v_c.id;
    return v_refus;
  end if;

  update private.acces_contribuables set essais_rates = 0, bloque_jusqua = null, derniere_consultation = now()
   where contribuable_id = v_c.id;

  return jsonb_build_object(
    'ok', true,
    'commune', (select nom from public.communes where id = v_c.commune_id),
    'identifiant', v_c.identifiant,
    'nom', v_c.nom,
    'biens', coalesce((select jsonb_agg(b.site || ' n° ' || b.numero order by b.site, b.numero)
        from public.assujettissements s join public.biens b on b.id = s.bien_id
        where s.contribuable_id = v_c.id and s.actif), '[]'),
    'avis', coalesce((select jsonb_agg(jsonb_build_object(
          'libelle', v.libelle, 'periode_debut', v.periode_debut, 'date_echeance', v.date_echeance,
          'montant_du', v.montant_du, 'penalite', v.penalite, 'montant_paye', v.montant_paye,
          'reste', greatest(v.reste, 0), 'statut', v.statut) order by v.date_echeance desc)
        from public.v_situation_avis v where v.contribuable_id = v_c.id and v.statut <> 'annule'), '[]'),
    'paiements', coalesce((select jsonb_agg(jsonb_build_object(
          'numero_recu', p.numero_recu, 'paye_le', p.paye_le, 'montant', p.montant, 'canal', p.canal,
          'avis', a.libelle) order by p.paye_le desc)
        from public.paiements p left join public.avis a on a.id = p.avis_id
        where p.contribuable_id = v_c.id and not p.annule), '[]'),
    'reste_total', coalesce((select sum(greatest(v.reste, 0)) from public.v_situation_avis v
        where v.contribuable_id = v_c.id and v.statut <> 'annule'), 0)
  );
end $$;

revoke all on function public.emettre_code_contribuable(uuid), public.etat_acces_contribuable(uuid),
  public.consulter_contribuable(text, text) from public, anon;
grant execute on function public.emettre_code_contribuable(uuid), public.etat_acces_contribuable(uuid) to authenticated;
-- Seule fonction ouverte sans compte
grant execute on function public.consulter_contribuable(text, text) to anon, authenticated;
