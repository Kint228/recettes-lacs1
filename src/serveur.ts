import './lienAuth' // doit rester le premier import : lit le lien avant Supabase
// Échanges avec Supabase : connexion, téléchargement du référentiel, envoi des encaissements.
import { createClient } from '@supabase/supabase-js'
import { DELAI_RESEAU_MS, SUPABASE_KEY, SUPABASE_URL } from './config'
import * as local from './stockage'
import type { Avis, Contribuable, Encaissement, Profil } from './types'

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'collecteur-lacs1-session' }
})

function delai() {
  return AbortSignal.timeout(DELAI_RESEAU_MS)
}

// Une erreur Postgres porte un code (ex. P0001) : c'est un refus de la base, pas une panne réseau.
function estRefusServeur(err: { code?: string; message?: string } | null) {
  return !!err?.code && /^[0-9A-Z]{5}$/.test(err.code)
}

export function normaliser(t: string) {
  return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

// ---------- Connexion ----------
export async function seConnecter(email: string, motDePasse: string): Promise<Profil> {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: motDePasse })
  if (error) {
    if (/invalid login/i.test(error.message)) throw new Error('Adresse ou mot de passe incorrect')
    throw new Error('Connexion impossible : ' + error.message)
  }
  const profil = await chargerProfil()
  if (!profil) {
    await supabase.auth.signOut()
    throw new Error("Ce compte n'est rattaché à aucun agent actif de la commune")
  }
  if (profil.role !== 'collecteur' && profil.role !== 'regie') {
    await supabase.auth.signOut()
    throw new Error('Cette application est réservée aux collecteurs et à la régie. Votre compte s\'utilise dans la supervision (supervision.html).')
  }
  if (!profil.code_agent) {
    await supabase.auth.signOut()
    throw new Error("Code agent manquant : la régie doit l'attribuer avant la première connexion")
  }
  // Des encaissements d'un autre agent attendent sur ce téléphone : ils doivent partir sous son nom.
  const precedent = await local.lireMeta<Profil | null>('profil')
  const attente = (await local.enAttente()).length
  if (precedent && precedent.agent_id !== profil.agent_id && attente > 0) {
    await supabase.auth.signOut()
    throw new Error(`${attente} encaissement(s) de ${precedent.nom} attendent sur ce téléphone. ${precedent.nom} doit se reconnecter pour les envoyer.`)
  }
  await local.ecrireMeta('profil', profil)
  return profil
}

async function chargerProfil(): Promise<Profil | null> {
  const { data, error } = await supabase.rpc('mon_profil').abortSignal(delai())
  if (error) throw new Error(error.message)
  const p = (data as Profil[])?.[0] ?? null
  if (!p) return null
  const { data: aChanger } = await supabase.rpc('dois_je_changer_mdp').abortSignal(delai())
  return { ...p, doit_changer_mdp: aChanger === true }
}

export async function confirmerChangementMotDePasse(profil: Profil): Promise<Profil> {
  const { error } = await supabase.rpc('mot_de_passe_change').abortSignal(delai())
  if (error) throw new Error(error.message)
  const p = { ...profil, doit_changer_mdp: false }
  await local.ecrireMeta('profil', p)
  return p
}

export async function seDeconnecter() {
  await supabase.auth.signOut().catch(() => undefined)
  await local.viderReferentiel()
}

// ---------- Téléchargement ----------
async function toutesLesLignes<T>(requete: (de: number, a: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const resultat: T[] = []
  const pas = 1000
  for (let de = 0; ; de += pas) {
    const { data, error } = await requete(de, de + pas - 1)
    if (error) throw error
    resultat.push(...(data ?? []))
    if (!data || data.length < pas) break
  }
  return resultat
}

export async function telechargerReferentiel() {
  type LigneC = { id: string; identifiant: string; nom: string; telephone: string | null; cantons: { nom: string } | null }
  type LigneA = { contribuable_id: string; biens: { site: string; numero: string } | null }

  const [ctbs, assuj, avis] = await Promise.all([
    toutesLesLignes<LigneC>((de, a) =>
      supabase.from('contribuables').select('id, identifiant, nom, telephone, cantons(nom)')
        .eq('actif', true).order('identifiant').range(de, a).abortSignal(delai()) as never),
    toutesLesLignes<LigneA>((de, a) =>
      supabase.from('assujettissements').select('contribuable_id, biens(site, numero)')
        .eq('actif', true).range(de, a).abortSignal(delai()) as never),
    toutesLesLignes<Avis>((de, a) =>
      supabase.from('v_situation_avis')
        .select('avis_id, contribuable_id, libelle, recette, periode_debut, date_echeance, montant_du, penalite, montant_paye, statut, jours_retard')
        .in('statut', ['a_payer', 'partiel', 'en_retard'])
        .order('date_echeance').range(de, a).abortSignal(delai()) as never)
  ])

  const biens = new Map<string, string[]>()
  for (const s of assuj) {
    if (!s.biens) continue
    const l = biens.get(s.contribuable_id) ?? []
    l.push(`${s.biens.site} n° ${s.biens.numero}`)
    biens.set(s.contribuable_id, l)
  }

  const contribuables: Contribuable[] = ctbs.map((c) => {
    const b = biens.get(c.id) ?? []
    return {
      id: c.id, identifiant: c.identifiant, nom: c.nom, telephone: c.telephone,
      canton: c.cantons?.nom ?? null, biens: b,
      recherche: normaliser([c.identifiant, c.nom, c.telephone ?? '', ...b].join(' ') + ' ' + (c.telephone ?? '').replace(/\D/g, ''))
    }
  })

  await local.remplacerReferentiel(contribuables, avis)
  return { contribuables: contribuables.length, avis: avis.length }
}

// ---------- Envoi des encaissements ----------
export type BilanSynchro = { envoyes: number; refuses: number; restants: number; horsLigne: boolean; message?: string }

let synchroEnCours: Promise<BilanSynchro> | null = null

export function synchroniser(): Promise<BilanSynchro> {
  if (!synchroEnCours) synchroEnCours = faireSynchro().finally(() => { synchroEnCours = null })
  return synchroEnCours
}

async function faireSynchro(): Promise<BilanSynchro> {
  const file = await local.enAttente()
  let envoyes = 0, refuses = 0

  const { data: session } = await supabase.auth.getSession()
  if (!session.session) {
    return { envoyes, refuses, restants: file.length, horsLigne: false, message: 'Session expirée : reconnectez vous pour envoyer' }
  }

  for (const e of file) {
    const res = await envoyer(e)
    if (res === 'reseau') {
      return { envoyes, refuses, restants: (await local.enAttente()).length, horsLigne: true }
    }
    if (res === 'ok') envoyes++
    else refuses++
  }

  try {
    await telechargerReferentiel()
  } catch {
    return { envoyes, refuses, restants: (await local.enAttente()).length, horsLigne: true }
  }
  return { envoyes, refuses, restants: (await local.enAttente()).length, horsLigne: false }
}

async function envoyer(e: Encaissement): Promise<'ok' | 'refus' | 'reseau'> {
  try {
    const { data, error } = await supabase.rpc('synchroniser_encaissement', {
      p_client_id: e.client_id,
      p_avis_id: e.avis_id,
      p_montant: e.montant,
      p_numero_provisoire: e.numero_provisoire,
      p_encaisse_le: e.encaisse_le,
      p_telephone: e.telephone
    }).abortSignal(delai())

    if (error) {
      if (!estRefusServeur(error)) return 'reseau'
      await local.enregistrerEncaissement({ ...e, etat: 'erreur', erreur: error.message, tentatives: e.tentatives + 1 })
      return 'refus'
    }
    const r = (data as { numero_recu: string; anomalie: string | null }[])[0]
    await local.enregistrerEncaissement({
      ...e, etat: 'synchronise', numero_recu: r.numero_recu, anomalie: r.anomalie,
      erreur: undefined, synchronise_le: new Date().toISOString(), tentatives: e.tentatives + 1
    })
    return 'ok'
  } catch {
    return 'reseau'
  }
}

// Encaissement : toujours enregistré d'abord sur le téléphone, puis envoyé si le réseau le permet.
export async function encaisser(params: {
  profil: Profil; avis: Avis; contribuable: Contribuable; montant: number
}): Promise<Encaissement> {
  const e: Encaissement = {
    client_id: crypto.randomUUID(),
    avis_id: params.avis.avis_id,
    contribuable_id: params.contribuable.id,
    contribuable_nom: params.contribuable.nom,
    telephone: params.contribuable.telephone,
    libelle: params.avis.libelle,
    montant: params.montant,
    numero_provisoire: await local.prochainNumeroProvisoire(params.profil.code_agent ?? 'XX'),
    encaisse_le: new Date().toISOString(),
    etat: 'en_attente',
    tentatives: 0
  }
  await local.enregistrerEncaissement(e)
  if (navigator.onLine) await envoyer(e)
  const apres = (await local.encaissements()).find((x) => x.client_id === e.client_id)
  return apres ?? e
}

// Reste à payer vu par le téléphone : serveur moins ce qui a été encaissé ici depuis
export async function resteLocal(avis: Avis, tous?: Encaissement[]) {
  const liste = tous ?? (await local.encaissements())
  const synchro = (await local.lireMeta<string>('derniere_synchro')) ?? ''
  const nonCompte = liste
    .filter((e) => e.avis_id === avis.avis_id && (e.etat !== 'synchronise' || (e.synchronise_le ?? '') > synchro))
    .reduce((s, e) => s + e.montant, 0)
  return avis.montant_du + avis.penalite - avis.montant_paye - nonCompte
}
