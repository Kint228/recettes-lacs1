// Stockage local sur le téléphone (IndexedDB) : tout ce qu'il faut pour travailler sans réseau.
import { openDB, type IDBPDatabase } from 'idb'
import type { Avis, Contribuable, Encaissement, Profil } from './types'

interface Schema {
  contribuables: { key: string; value: Contribuable }
  avis: { key: string; value: Avis; indexes: { par_contribuable: string } }
  encaissements: { key: string; value: Encaissement; indexes: { par_etat: string } }
  meta: { key: string; value: unknown }
}

let base: Promise<IDBPDatabase<Schema>> | null = null

function ouvrir() {
  if (!base) {
    base = openDB<Schema>('collecteur-lacs1', 1, {
      upgrade(db) {
        db.createObjectStore('contribuables', { keyPath: 'id' })
        const avis = db.createObjectStore('avis', { keyPath: 'avis_id' })
        avis.createIndex('par_contribuable', 'contribuable_id')
        const enc = db.createObjectStore('encaissements', { keyPath: 'client_id' })
        enc.createIndex('par_etat', 'etat')
        db.createObjectStore('meta')
      }
    })
  }
  return base
}

// --- Référentiel téléchargé ---
export async function remplacerReferentiel(contribuables: Contribuable[], avis: Avis[]) {
  const db = await ouvrir()
  const tx = db.transaction(['contribuables', 'avis', 'meta'], 'readwrite')
  await tx.objectStore('contribuables').clear()
  await tx.objectStore('avis').clear()
  for (const c of contribuables) await tx.objectStore('contribuables').put(c)
  for (const a of avis) await tx.objectStore('avis').put(a)
  await tx.objectStore('meta').put(new Date().toISOString(), 'derniere_synchro')
  await tx.done
}

export async function tousContribuables() {
  return (await ouvrir()).getAll('contribuables')
}
export async function contribuable(id: string) {
  return (await ouvrir()).get('contribuables', id)
}
export async function avisDe(contribuableId: string) {
  return (await ouvrir()).getAllFromIndex('avis', 'par_contribuable', contribuableId)
}
export async function tousAvis() {
  return (await ouvrir()).getAll('avis')
}

// --- Encaissements faits sur ce téléphone ---
export async function enregistrerEncaissement(e: Encaissement) {
  await (await ouvrir()).put('encaissements', e)
}
export async function encaissements() {
  const liste = await (await ouvrir()).getAll('encaissements')
  return liste.sort((a, b) => b.encaisse_le.localeCompare(a.encaisse_le))
}
export async function enAttente() {
  const db = await ouvrir()
  const a = await db.getAllFromIndex('encaissements', 'par_etat', 'en_attente')
  const e = await db.getAllFromIndex('encaissements', 'par_etat', 'erreur')
  return [...a, ...e].sort((x, y) => x.encaisse_le.localeCompare(y.encaisse_le))
}

// --- Méta : profil, dernière synchronisation, compteur des reçus provisoires ---
export async function lireMeta<T>(cle: string): Promise<T | undefined> {
  return (await ouvrir()).get('meta', cle) as Promise<T | undefined>
}
export async function ecrireMeta(cle: string, valeur: unknown) {
  await (await ouvrir()).put('meta', valeur, cle)
}

// Code propre à cette installation : évite deux numéros provisoires identiques
// si l'application est réinstallée ou utilisée sur deux téléphones.
export async function codeAppareil(): Promise<string> {
  let code = await lireMeta<string>('code_appareil')
  if (!code) {
    const lettres = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    const alea = crypto.getRandomValues(new Uint8Array(3))
    code = Array.from(alea, (n) => lettres[n % lettres.length]).join('')
    await ecrireMeta('code_appareil', code)
  }
  return code
}

export async function prochainNumeroProvisoire(codeAgent: string): Promise<string> {
  const db = await ouvrir()
  const tx = db.transaction('meta', 'readwrite')
  const n = ((await tx.store.get('compteur_provisoire')) as number | undefined ?? 0) + 1
  await tx.store.put(n, 'compteur_provisoire')
  await tx.done
  return `P-${codeAgent}-${await codeAppareil()}-${String(n).padStart(4, '0')}`
}

// Efface les données de la commune (déconnexion), jamais les encaissements non envoyés
export async function viderReferentiel() {
  const db = await ouvrir()
  const tx = db.transaction(['contribuables', 'avis'], 'readwrite')
  await tx.objectStore('contribuables').clear()
  await tx.objectStore('avis').clear()
  await tx.done
  await ecrireMeta('profil', null)
}

export type { Profil }
