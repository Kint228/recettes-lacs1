import type { Encaissement, Profil } from './types'

const fcfa = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
export const montant = (n: number) => `${fcfa.format(n).replace(/\u202f|\u00a0/g, ' ')} F`

const fmtDate = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Lome', day: '2-digit', month: '2-digit', year: 'numeric' })
const fmtHeure = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Lome', hour: '2-digit', minute: '2-digit' })
export const date = (iso: string) => fmtDate.format(new Date(iso))
export const heure = (iso: string) => fmtHeure.format(new Date(iso))
export const dateHeure = (iso: string) => `${date(iso)} à ${heure(iso)}`

// Jour au Togo (UTC+0), au format AAAA-MM-JJ
export const jourLome = (iso: string) => new Date(iso).toISOString().slice(0, 10)

export function telephoneLien(tel: string) {
  return tel.replace(/[^\d+]/g, '')
}

export function texteRecu(e: Encaissement, profil: Profil) {
  const definitif = e.etat === 'synchronise' && e.numero_recu
  const numero = definitif ? e.numero_recu : e.numero_provisoire
  return [
    `${profil.commune}. ${definitif ? 'Reçu' : 'Reçu provisoire'} ${numero}.`,
    `${montant(e.montant)} reçus en espèces de ${e.contribuable_nom}`,
    `pour ${e.libelle}, le ${dateHeure(e.encaisse_le)}.`,
    `Agent ${profil.code_agent}.`,
    definitif ? '' : 'Le reçu définitif vous sera envoyé.'
  ].filter(Boolean).join(' ')
}

export function lienSms(tel: string | null, texte: string) {
  const dest = tel ? telephoneLien(tel) : ''
  return `sms:${dest}?body=${encodeURIComponent(texte)}`
}

export const libelleStatut: Record<string, string> = {
  a_payer: 'À payer',
  partiel: 'Paiement partiel',
  en_retard: 'En retard',
  solde: 'Soldé',
  annule: 'Annulé'
}
