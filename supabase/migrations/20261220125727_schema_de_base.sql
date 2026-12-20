-- Schéma privé : fonctions d'aide et compteurs, non exposés par l'API
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create type public.role_agent as enum ('maire','finance','regie','receveur','collecteur','comite');
create type public.canal_paiement as enum ('mobile_money','especes','cheque','virement');
create type public.periodicite as enum ('jour','semaine','mois','trimestre','annee','ponctuel');
create type public.type_bien as enum ('boutique','kiosque','salle','terrain','emplacement','panneau','pompe','gab','embarcation','carriere','autre');

create table public.communes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{1,6}$'),
  nom text not null,
  chef_lieu text,
  created_at timestamptz not null default now()
);
comment on table public.communes is 'Commune cliente. Code court utilisé dans les identifiants et numéros de reçu (ex. L1).';

create table public.agents (
  id uuid primary key references auth.users(id) on delete cascade,
  commune_id uuid not null references public.communes(id),
  nom text not null,
  telephone text,
  role public.role_agent not null,
  actif boolean not null default true,
  created_at timestamptz not null default now()
);
create index on public.agents (commune_id);
comment on table public.agents is 'Personnel communal autorisé. Un compte = une commune = un rôle.';

create table public.cantons (
  id uuid primary key default gen_random_uuid(),
  commune_id uuid not null references public.communes(id),
  nom text not null,
  unique (commune_id, nom)
);

create table public.types_recette (
  id uuid primary key default gen_random_uuid(),
  commune_id uuid not null references public.communes(id),
  code text not null,
  libelle text not null,
  periodicite public.periodicite not null,
  taux_penalite numeric(5,2) not null default 0 check (taux_penalite between 0 and 100),
  penalite_fixe integer not null default 0 check (penalite_fixe >= 0),
  tarif_reference text,
  phase smallint not null default 1 check (phase between 1 and 3),
  actif boolean not null default true,
  unique (commune_id, code)
);
comment on column public.types_recette.tarif_reference is 'Tarif tel que voté ou publié, en texte. Le montant dû réel est porté par chaque assujettissement.';

create table public.contribuables (
  id uuid primary key default gen_random_uuid(),
  commune_id uuid not null references public.communes(id),
  identifiant text not null,
  nom text not null,
  nature text not null default 'personne' check (nature in ('personne','entreprise','association')),
  telephone text check (telephone is null or telephone ~ '^\+?[0-9 ]{8,16}$'),
  canton_id uuid references public.cantons(id),
  adresse text,
  actif boolean not null default true,
  motif_radiation text,
  radie_le date,
  est_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (commune_id, identifiant),
  check (actif or motif_radiation is not null)
);
create index on public.contribuables (commune_id, telephone);
create index on public.contribuables (canton_id);

create table public.biens (
  id uuid primary key default gen_random_uuid(),
  commune_id uuid not null references public.communes(id),
  type public.type_bien not null,
  site text not null,
  numero text not null,
  canton_id uuid references public.cantons(id),
  description text,
  actif boolean not null default true,
  est_demo boolean not null default false,
  unique (commune_id, site, numero)
);
comment on table public.biens is 'Ce qui est loué ou taxé : boutique, kiosque, panneau, pompe, embarcation...';

create table public.assujettissements (
  id uuid primary key default gen_random_uuid(),
  commune_id uuid not null references public.communes(id),
  contribuable_id uuid not null references public.contribuables(id),
  type_recette_id uuid not null references public.types_recette(id),
  bien_id uuid references public.biens(id),
  montant integer not null check (montant > 0),
  periodicite public.periodicite not null,
  jour_echeance smallint not null default 5 check (jour_echeance between 1 and 28),
  date_debut date not null,
  date_fin date,
  actif boolean not null default true,
  check (date_fin is null or date_fin >= date_debut)
);
create index on public.assujettissements (contribuable_id);
create index on public.assujettissements (commune_id, actif);
comment on column public.assujettissements.montant is 'Montant par période, en FCFA.';

create table public.avis (
  id uuid primary key default gen_random_uuid(),
  commune_id uuid not null references public.communes(id),
  assujettissement_id uuid references public.assujettissements(id),
  contribuable_id uuid not null references public.contribuables(id),
  type_recette_id uuid not null references public.types_recette(id),
  periode_debut date not null,
  periode_fin date not null,
  libelle text not null,
  montant_du integer not null check (montant_du > 0),
  penalite integer not null default 0 check (penalite >= 0),
  date_echeance date not null,
  annule boolean not null default false,
  motif_annulation text,
  emis_le timestamptz not null default now(),
  emis_par uuid references public.agents(id),
  unique (assujettissement_id, periode_debut),
  check (periode_fin >= periode_debut),
  check (not annule or motif_annulation is not null)
);
create index on public.avis (contribuable_id);
create index on public.avis (commune_id, date_echeance);
comment on table public.avis is 'Avis de paiement : ce qui est dû, pour quelle période, avant quelle date.';

create table public.paiements (
  id uuid primary key default gen_random_uuid(),
  commune_id uuid not null references public.communes(id),
  avis_id uuid references public.avis(id),
  contribuable_id uuid not null references public.contribuables(id),
  montant integer not null check (montant > 0),
  canal public.canal_paiement not null,
  reference_externe text,
  numero_recu text not null unique,
  telephone_payeur text,
  encaisse_par uuid references public.agents(id),
  paye_le timestamptz not null default now(),
  annule boolean not null default false,
  annule_le timestamptz,
  annule_par uuid references public.agents(id),
  motif_annulation text,
  created_at timestamptz not null default now(),
  check (not annule or (motif_annulation is not null and annule_le is not null)),
  check (canal <> 'mobile_money' or reference_externe is not null)
);
create unique index paiements_reference_unique on public.paiements (canal, reference_externe) where reference_externe is not null;
create index on public.paiements (avis_id);
create index on public.paiements (commune_id, paye_le);
comment on table public.paiements is 'Encaissements. Jamais supprimés ni modifiés : une erreur se corrige par annulation motivée.';

create table public.journal (
  id bigint generated always as identity primary key,
  commune_id uuid references public.communes(id),
  agent_id uuid references public.agents(id),
  action text not null,
  objet text not null,
  objet_id uuid,
  details jsonb not null default '{}'::jsonb,
  cree_le timestamptz not null default now()
);
create index on public.journal (commune_id, cree_le desc);
comment on table public.journal is 'Trace de chaque opération sensible : qui, quoi, quand.';

-- Compteurs pour identifiants et numéros de reçu, hors API
create table private.compteurs (
  commune_id uuid not null references public.communes(id),
  cle text not null,
  valeur bigint not null default 0,
  primary key (commune_id, cle)
);

-- Mise à jour automatique de updated_at
create or replace function private.maj_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger contribuables_updated_at before update on public.contribuables
for each row execute function private.maj_updated_at();
