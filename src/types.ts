export type Role = 'maire' | 'finance' | 'regie' | 'receveur' | 'collecteur' | 'comite'

export interface Profil {
  agent_id: string
  nom: string
  role: Role
  code_agent: string | null
  commune_id: string
  commune: string
  code_commune: string
  doit_changer_mdp?: boolean
}

export interface Contribuable {
  id: string
  identifiant: string
  nom: string
  telephone: string | null
  canton: string | null
  biens: string[] // ex. « Kiosques de Glidji n° K01 »
  recherche: string // texte normalisé pour la recherche
}

export type Statut = 'a_payer' | 'partiel' | 'en_retard' | 'solde' | 'annule'

export interface Avis {
  avis_id: string
  contribuable_id: string
  libelle: string
  recette: string
  periode_debut: string
  date_echeance: string
  montant_du: number
  penalite: number
  montant_paye: number // payé selon le serveur à la dernière synchronisation
  statut: Statut
  jours_retard: number
}

export interface Encaissement {
  client_id: string
  avis_id: string
  contribuable_id: string
  contribuable_nom: string
  telephone: string | null
  libelle: string
  montant: number
  numero_provisoire: string
  encaisse_le: string // ISO
  etat: 'en_attente' | 'synchronise' | 'erreur'
  numero_recu?: string
  anomalie?: string | null
  synchronise_le?: string
  erreur?: string
  tentatives: number
}
