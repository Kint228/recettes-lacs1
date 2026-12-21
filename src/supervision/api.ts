import '../lienAuth' // doit rester le premier import : lit le lien avant Supabase
// Accès aux données pour la supervision. Les droits réels sont appliqués par la base
// (règles d'accès et fonctions) : l'interface ne fait que masquer ce qu'un rôle ne peut pas faire.
import { createClient } from '@supabase/supabase-js'
import { SUPABASE_KEY, SUPABASE_URL } from '../config'
import type { Profil, Role } from '../types'

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'supervision-lacs1-session' }
})

export const ROLES_SUPERVISION: Role[] = ['maire', 'finance', 'regie', 'receveur', 'comite']

export const libelleRole: Record<Role, string> = {
  maire: 'Maire', finance: 'Service finance', regie: 'Régie des recettes',
  receveur: 'Receveur', collecteur: 'Collecteur', comite: 'Comité de suivi'
}

// Ce que chaque rôle peut faire (miroir des contrôles de la base)
export const peut = {
  creerContribuable: (r: Role) => r === 'regie' || r === 'finance',
  annulerPaiement: (r: Role) => r === 'regie' || r === 'finance',
  traiterAnomalie: (r: Role) => r === 'regie' || r === 'finance',
  enregistrerVersement: (r: Role) => r === 'regie',
  genererAvis: (r: Role) => r === 'regie' || r === 'finance',
  appliquerPenalites: (r: Role) => r === 'finance',
  gererAgents: (r: Role) => r === 'maire' || r === 'finance',
  voirJournal: (r: Role) => ['maire', 'finance', 'receveur', 'comite'].includes(r)
}

function verifier<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data as T
}

export async function connexion(email: string, mdp: string): Promise<Profil> {
  const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: mdp })
  if (error) throw new Error(/invalid login/i.test(error.message) ? 'Adresse ou mot de passe incorrect' : error.message)
  const p = await profil()
  if (!p) { await sb.auth.signOut(); throw new Error("Ce compte n'est rattaché à aucun agent actif") }
  return p
}

export async function profil(): Promise<Profil | null> {
  const { data: s } = await sb.auth.getSession()
  if (!s.session) return null
  const d = verifier(await sb.rpc('mon_profil'))
  const p = (d as Profil[])[0] ?? null
  if (!p) return null
  const { data: aChanger } = await sb.rpc('dois_je_changer_mdp')
  return { ...p, doit_changer_mdp: aChanger === true }
}
export const motDePasseChange = async () => verifier(await sb.rpc('mot_de_passe_change'))

export const deconnexion = () => sb.auth.signOut()

// ---------- Lectures ----------
export interface Stats {
  recouvrement: { du: number; paye: number; nb_avis: number; nb_soldes: number }
  encaisse: { total: number; nombre: number; especes: number; mobile_money: number; autres: number; hors_ligne: number }
  par_jour: { jour: string; total: number }[]
  par_recette: { recette: string; du: number; paye: number }[]
  par_canton: { canton: string; du: number; paye: number }[]
  par_agent: { agent: string; code: string | null; nombre: number; total: number }[]
  retards: { montant: number; contribuables: number }
  anomalies_ouvertes: number
  versements_manquants: number
  contribuables_actifs: number
}
export const statistiques = async (debut: string, fin: string) =>
  verifier(await sb.rpc('statistiques', { p_debut: debut, p_fin: fin })) as Stats

export interface Paiement {
  id: string; numero_recu: string; numero_provisoire: string | null; paye_le: string; jour: string
  montant: number; canal: string; reference_externe: string | null; hors_ligne: boolean
  annule: boolean; motif_annulation: string | null
  anomalie: string | null; anomalie_traitee_le: string | null; anomalie_note: string | null
  contribuable_id: string; identifiant: string; contribuable: string; canton: string | null
  code_recette: string | null; recette: string | null; avis: string | null
  agent_id: string | null; agent: string | null; code_agent: string | null
}
export const paiements = async (filtre: { debut?: string; fin?: string; contribuable?: string; anomalies?: boolean }) => {
  let q = sb.from('v_paiements_detail').select('*').order('paye_le', { ascending: false }).limit(2000)
  if (filtre.debut) q = q.gte('jour', filtre.debut)
  if (filtre.fin) q = q.lte('jour', filtre.fin)
  if (filtre.contribuable) q = q.eq('contribuable_id', filtre.contribuable)
  if (filtre.anomalies) q = q.not('anomalie', 'is', null)
  return verifier(await q) as Paiement[]
}

export interface SituationAvis {
  avis_id: string; contribuable_id: string; identifiant: string; nom: string; telephone: string | null
  canton_id: string | null; recette: string; libelle: string; periode_debut: string; date_echeance: string
  montant_du: number; penalite: number; montant_paye: number; reste: number; statut: string; jours_retard: number
}
export const situation = async (filtre: { statut?: string; contribuable?: string }) => {
  let q = sb.from('v_situation_avis').select('*').order('date_echeance', { ascending: false }).limit(5000)
  if (filtre.statut) q = q.eq('statut', filtre.statut)
  if (filtre.contribuable) q = q.eq('contribuable_id', filtre.contribuable)
  return verifier(await q) as SituationAvis[]
}

export interface ContribuableLigne {
  id: string; identifiant: string; nom: string; nature: string; telephone: string | null; actif: boolean
  canton_id: string | null; cantons: { nom: string } | null
  assujettissements: { montant: number; periodicite: string; types_recette: { libelle: string } | null; biens: { site: string; numero: string } | null }[]
}
export const contribuables = async () =>
  verifier(await sb.from('contribuables')
    .select('id, identifiant, nom, nature, telephone, actif, canton_id, cantons(nom), assujettissements(montant, periodicite, types_recette(libelle), biens(site, numero))')
    .order('identifiant')) as unknown as ContribuableLigne[]

export const cantons = async () => verifier(await sb.from('cantons').select('id, nom').order('nom')) as { id: string; nom: string }[]
export const recettesPeriodiques = async () =>
  verifier(await sb.from('types_recette').select('code, libelle, periodicite, tarif_reference').in('periodicite', ['mois', 'annee']).eq('actif', true).order('phase')) as
    { code: string; libelle: string; periodicite: string; tarif_reference: string | null }[]

export interface Caisse {
  agent_id: string; agent: string; code_agent: string | null; role: Role; jour: string; nombre: number; encaisse: number
  versement_id: string | null; montant_verse: number | null; montant_attendu: number | null; verse_le: string | null; ecart: number | null
}
export const caisses = async (debut: string, fin: string) =>
  verifier(await sb.from('v_caisses').select('*').gte('jour', debut).lte('jour', fin).order('jour', { ascending: false }).order('agent')) as Caisse[]

export interface LigneJournal { id: number; action: string; objet: string; details: Record<string, unknown>; cree_le: string; agents: { nom: string } | null }
export const journal = async () =>
  verifier(await sb.from('journal').select('id, action, objet, details, cree_le, agents(nom)').order('cree_le', { ascending: false }).limit(300)) as unknown as LigneJournal[]

// ---------- Actions ----------
export const annulerPaiement = async (id: string, motif: string) =>
  verifier(await sb.rpc('annuler_paiement', { p_paiement_id: id, p_motif: motif }))
export const traiterAnomalie = async (id: string, note: string) =>
  verifier(await sb.rpc('traiter_anomalie', { p_paiement_id: id, p_note: note }))
export const enregistrerVersement = async (agent: string, jour: string, montant: number, note: string) =>
  (verifier(await sb.rpc('enregistrer_versement', { p_collecteur_id: agent, p_jour: jour, p_montant_verse: montant, p_note: note || null })) as { ecart: number }[])[0]
export const genererAvis = async (mois: string) => verifier(await sb.rpc('generer_avis', { p_mois: mois })) as number
export const appliquerPenalites = async () => verifier(await sb.rpc('appliquer_penalites', {})) as number
export const creerContribuable = async (p: {
  nom: string; telephone: string; canton: string | null; nature: string; recette: string; montant: number; debut: string
  typeBien: string | null; site: string; numero: string
}) => (verifier(await sb.rpc('creer_contribuable', {
  p_nom: p.nom, p_telephone: p.telephone || null, p_canton_id: p.canton, p_nature: p.nature, p_code_recette: p.recette,
  p_montant: p.montant, p_date_debut: p.debut, p_type_bien: p.site ? p.typeBien : null, p_site: p.site || null, p_numero: p.numero || null
})) as { identifiant: string }[])[0]
export const modifierTelephone = async (id: string, telephone: string) =>
  verifier(await sb.from('contribuables').update({ telephone: telephone || null }).eq('id', id).select('id'))

// ---------- Espace contribuable ----------
export interface EtatAcces { emis_le: string; essais_rates: number; bloque: boolean; definitif: boolean; derniere_consultation: string | null }
export const etatAcces = async (id: string) =>
  (verifier(await sb.rpc('etat_acces_contribuable', { p_contribuable_id: id })) as EtatAcces[] | null)?.[0] ?? null
export const emettreCode = async (id: string) => verifier(await sb.rpc('emettre_code_contribuable', { p_contribuable_id: id })) as string

// ---------- Agents ----------
export interface Agent { id: string; nom: string; email: string | null; telephone: string | null; role: Role; code_agent: string | null; actif: boolean; doit_changer_mdp: boolean }
export const agents = async () =>
  verifier(await sb.from('agents').select('id, nom, email, telephone, role, code_agent, actif, doit_changer_mdp').order('actif', { ascending: false }).order('nom')) as Agent[]
export const modifierAgent = async (a: { id: string; nom: string; telephone: string; role: Role; code_agent: string; actif: boolean }) =>
  verifier(await sb.rpc('modifier_agent', { p_agent_id: a.id, p_nom: a.nom, p_telephone: a.telephone, p_role: a.role, p_code_agent: a.code_agent, p_actif: a.actif }))

// Création et réinitialisation passent par la fonction serveur, seule à détenir la clé d'administration
async function gererAgents(corps: Record<string, unknown>): Promise<string> {
  const { data, error } = await sb.functions.invoke('gerer-agents', { body: corps })
  if (error) {
    let message = 'Service indisponible. Réessayez.'
    try { const d = await (error as { context?: Response }).context?.json(); if (d?.erreur) message = d.erreur } catch { /* réponse illisible */ }
    throw new Error(message)
  }
  if (!data?.ok) throw new Error(data?.erreur ?? 'Opération refusée')
  return data.mot_de_passe_provisoire as string
}
export const creerAgent = (a: { email: string; nom: string; telephone: string; role: Role; code_agent: string }) => gererAgents({ action: 'creer', ...a })
export const reinitialiserMotDePasse = (agentId: string) => gererAgents({ action: 'reinitialiser', agent_id: agentId })
