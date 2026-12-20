do $$
declare
  v_c uuid;
  v_glidji uuid; v_nlessi uuid; v_lolan uuid;
  v_loc uuid;
  i integer;
  v_bien uuid; v_ctb uuid; v_ass uuid; v_avis uuid;
  v_noms text[] := array['DÉMO Afi Mensah','DÉMO Kossi Agbeko','DÉMO Ama Lawson','DÉMO Yao Dossou',
                         'DÉMO Akossiwa Ayivi','DÉMO Komla Ahadji','DÉMO Abla Gbedevi','DÉMO Edem Kpodar',
                         'DÉMO Sena Amouzou','DÉMO Mawuli Adjovi'];
begin
  insert into public.communes (code, nom, chef_lieu) values ('L1', 'Commune des Lacs 1', 'Aného')
  returning id into v_c;

  -- Cantons cités dans la reddition des comptes 2025 ; liste à compléter par la mairie
  insert into public.cantons (commune_id, nom) values (v_c, 'Glidji') returning id into v_glidji;
  insert into public.cantons (commune_id, nom) values (v_c, 'Nlessi') returning id into v_nlessi;
  insert into public.cantons (commune_id, nom) values (v_c, 'Lolan') returning id into v_lolan;

  -- Les 12 recettes non fiscales publiées sur lacs1.mairie.tg/fiscalite-1 (page d'avril 2024)
  insert into public.types_recette (commune_id, code, libelle, periodicite, taux_penalite, penalite_fixe, tarif_reference, phase) values
  (v_c, 'LOC',    'Location de boutiques et salles communales', 'mois',     10, 0,    '3 000 à 35 000 F par mois selon le marché et la catégorie ; salles 60 000 à 130 000 F par jour', 1),
  (v_c, 'RODP',   'Occupation du domaine public',               'annee',    10, 0,    'Selon la surface, fixé par délibération ; échéance au 1er trimestre', 2),
  (v_c, 'TSP',    'Taxe sur la publicité',                      'annee',    10, 0,    'Selon type, surface et nombre de faces ; échéance au 1er trimestre', 2),
  (v_c, 'PLT',    'Location de terrain',                        'annee',    10, 0,    '300 F par m² et par an', 2),
  (v_c, 'RCARR',  'Exploitation de carrières et mines',         'mois',     10, 0,    'Sable : 50 000, 100 000 ou 200 000 F par mois ; au plus tard le 5 du mois suivant', 2),
  (v_c, 'POMPE',  'Taxe sur les pompes à carburant',            'mois',     10, 0,    '5 000 F par pistolet et par mois', 2),
  (v_c, 'GAB',    'Taxe sur les distributeurs de billets',      'annee',    10, 0,    '100 000 F par appareil et par an ; échéance au 1er trimestre', 2),
  (v_c, 'ACCOST', 'Droit d''accostage',                         'annee',    10, 0,    'Installation 5 000 à 20 000 F, puis 10 000 à 50 000 F par an selon la catégorie', 2),
  (v_c, 'PLACE',  'Droits de place (marchés et foires)',        'jour',     0,  0,    '100 à 500 F par jour de marché selon le produit et l''étal', 3),
  (v_c, 'STAT',   'Stationnement et parking',                   'jour',     0,  5000, '50 F (taxi moto) à 2 000 F (camion > 12 t) par passage ou par jour', 3),
  (v_c, 'TCARR',  'Taxe sur les produits de carrière',          'ponctuel', 0,  5000, '1 000 F (6 roues), 1 500 F (10 roues), 2 000 F (> 10 roues) par voyage', 3),
  (v_c, 'ABAT',   'Abattage et inspection sanitaire',           'ponctuel', 0,  5000, '1 000 F par bovin, 500 F par ovin ou caprin, 250 F par jour pour les restaurants', 3);

  select id into v_loc from public.types_recette where commune_id = v_c and code = 'LOC';

  -- Données de démonstration : noms, téléphones (+228 00...) et loyers fictifs
  for i in 1..10 loop
    insert into public.contribuables (commune_id, identifiant, nom, telephone, canton_id, est_demo)
    values (v_c, null, v_noms[i], '+228 00 00 00 ' || lpad(i::text, 2, '0'),
            case when i <= 6 then v_glidji else v_lolan end, true)
    returning id into v_ctb;

    insert into public.biens (commune_id, type, site, numero, canton_id, est_demo)
    values (v_c,
            case when i <= 6 then 'kiosque'::public.type_bien else 'boutique'::public.type_bien end,
            case when i <= 6 then 'DÉMO Kiosques de Glidji' else 'DÉMO Gare routière de Sanvee Condji' end,
            case when i <= 6 then 'K' || lpad(i::text, 2, '0') else 'B' || lpad((i - 6)::text, 2, '0') end,
            case when i <= 6 then v_glidji else v_lolan end, true)
    returning id into v_bien;

    insert into public.assujettissements (commune_id, contribuable_id, type_recette_id, bien_id, montant, periodicite, jour_echeance, date_debut)
    values (v_c, v_ctb, v_loc, v_bien, case when i <= 6 then 5000 else 15000 end, 'mois', 5, date '2026-11-01')
    returning id into v_ass;

    -- Avis de novembre et décembre 2026
    insert into public.avis (commune_id, assujettissement_id, contribuable_id, type_recette_id, periode_debut, periode_fin, libelle, montant_du, date_echeance)
    select v_c, v_ass, v_ctb, v_loc, m, (m + interval '1 month - 1 day')::date,
           'Location de boutiques et salles communales — ' ||
           case when i <= 6 then 'DÉMO Kiosques de Glidji n° K' || lpad(i::text, 2, '0')
                else 'DÉMO Gare routière de Sanvee Condji n° B' || lpad((i - 6)::text, 2, '0') end
           || ' — ' || to_char(m, 'MM/YYYY'),
           case when i <= 6 then 5000 else 15000 end, m + 4
    from (values (date '2026-11-01'), (date '2026-12-01')) as mois(m);
  end loop;

  -- Paiements de démonstration : novembre payé par 7 sur 10, décembre par 4, dont un partiel
  for v_avis, i in
    select a.id, row_number() over (order by c.identifiant)::int
    from public.avis a join public.contribuables c on c.id = a.contribuable_id
    where a.commune_id = v_c and a.periode_debut = date '2026-11-01'
  loop
    if i <= 7 then
      insert into public.paiements (commune_id, avis_id, contribuable_id, montant, canal, reference_externe, numero_recu, paye_le)
      select v_c, a.id, a.contribuable_id, a.montant_du,
             case when i % 2 = 0 then 'mobile_money'::public.canal_paiement else 'especes'::public.canal_paiement end,
             case when i % 2 = 0 then 'DEMO-MM-11-' || i end,
             'L1-2026-' || lpad(private.prochain_numero(v_c, 'recu-2026')::text, 6, '0'),
             timestamptz '2026-11-03 09:00+00' + (i || ' hours')::interval
      from public.avis a where a.id = v_avis;
    end if;
  end loop;

  for v_avis, i in
    select a.id, row_number() over (order by c.identifiant)::int
    from public.avis a join public.contribuables c on c.id = a.contribuable_id
    where a.commune_id = v_c and a.periode_debut = date '2026-12-01'
  loop
    if i <= 4 then
      insert into public.paiements (commune_id, avis_id, contribuable_id, montant, canal, reference_externe, numero_recu, paye_le)
      select v_c, a.id, a.contribuable_id,
             case when i = 4 then a.montant_du / 2 else a.montant_du end,
             'mobile_money', 'DEMO-MM-12-' || i,
             'L1-2026-' || lpad(private.prochain_numero(v_c, 'recu-2026')::text, 6, '0'),
             timestamptz '2026-12-02 10:00+00' + (i || ' hours')::interval
      from public.avis a where a.id = v_avis;
    end if;
  end loop;
end $$;
