// Espace contribuable : consultation seule, avec l'identifiant et le code remis par la régie.
// Aucun compte, aucune session : l'identifiant et le code ne sont gardés qu'en mémoire, le temps de la visite.
import { useState } from 'react'
import { createClient } from '@supabase/supabase-js'
import { SUPABASE_KEY, SUPABASE_URL } from '../config'
import { date, dateHeure, libelleStatut, montant } from '../format'

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'contribuable-lacs1' }
})

interface Situation {
  ok: true; commune: string; identifiant: string; nom: string; biens: string[]; reste_total: number
  avis: { libelle: string; periode_debut: string; date_echeance: string; montant_du: number; penalite: number; montant_paye: number; reste: number; statut: string }[]
  paiements: { numero_recu: string; paye_le: string; montant: number; canal: string; avis: string | null }[]
}
const libelleCanal: Record<string, string> = { especes: 'espèces', mobile_money: 'mobile money', cheque: 'chèque', virement: 'virement' }

export default function EspaceContribuable() {
  const [identifiant, setIdentifiant] = useState('')
  const [code, setCode] = useState('')
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)
  const [s, setS] = useState<Situation | null>(null)

  async function consulter() {
    setEnCours(true); setErreur('')
    try {
      const { data, error } = await sb.rpc('consulter_contribuable', { p_identifiant: identifiant, p_code: code })
      if (error) throw new Error('Service indisponible. Réessayez plus tard.')
      if (!data?.ok) { setErreur(data?.erreur ?? 'Identifiant ou code incorrect.'); return }
      setS(data as Situation)
    } catch (e) {
      setErreur(navigator.onLine ? (e as Error).message : 'Pas de connexion internet.')
    } finally { setEnCours(false) }
  }

  if (!s) {
    return (
      <div className="connexion">
        <img src="./icone.svg" alt="" className="connexion-logo" />
        <h1>Mes taxes</h1>
        <p className="discret">Commune des Lacs 1 · Aného</p>
        <form onSubmit={(e) => { e.preventDefault(); void consulter() }}>
          <label>Identifiant
            <input value={identifiant} onChange={(e) => setIdentifiant(e.target.value)} placeholder="L1-000123" autoCapitalize="characters" autoComplete="username" required />
          </label>
          <label>Code secret (6 chiffres)
            <input type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoComplete="off" required />
          </label>
          {erreur && <p className="erreur">{erreur}</p>}
          <button className="principal" disabled={enCours || code.length !== 6 || !identifiant.trim()}>{enCours ? 'Vérification…' : 'Voir ma situation'}</button>
        </form>
        <p className="discret petit">L'identifiant figure sur votre carte ou vos reçus. Le code secret est remis par la régie des recettes, à la mairie.</p>
      </div>
    )
  }

  const enCoursAvis = s.avis.filter((a) => a.statut !== 'solde')
  const soldes = s.avis.filter((a) => a.statut === 'solde')
  return (
    <div className="appli">
      <header className="entete">
        <div><div className="entete-titre">{s.commune}</div><div className="entete-sous">Mes taxes</div></div>
        <button className="etat-reseau ok" onClick={() => { setS(null); setCode('') }}>Quitter</button>
      </header>
      <main>
        <div className="carte">
          <h2>{s.nom}</h2>
          <p className="discret">{s.identifiant}</p>
          {s.biens.map((b) => <p key={b}>{b}</p>)}
        </div>

        <div className={`carte solde-total ${s.reste_total > 0 ? 'du' : 'ajour'}`}>
          <p>{s.reste_total > 0 ? 'Reste à payer' : 'Vous êtes à jour'}</p>
          <p className="gros">{montant(s.reste_total)}</p>
          {s.reste_total > 0 && <p className="discret petit">Paiement auprès du collecteur ou à la régie des recettes. Exigez toujours un reçu numéroté.</p>}
        </div>

        {enCoursAvis.length > 0 && <h3>À payer</h3>}
        <ul className="liste">
          {enCoursAvis.map((a) => (
            <li key={a.libelle + a.periode_debut} className={`avis ${a.statut}`}>
              <div className="avis-entete"><span className="badge">{libelleStatut[a.statut]}</span><span className="discret">échéance {date(a.date_echeance)}</span></div>
              <p className="avis-libelle">{a.libelle}</p>
              <p>Dû {montant(a.montant_du)}{a.penalite > 0 ? ` + pénalité ${montant(a.penalite)}` : ''}{a.montant_paye > 0 ? ` · payé ${montant(a.montant_paye)}` : ''} · reste <strong>{montant(a.reste)}</strong></p>
            </li>
          ))}
        </ul>

        <h3>Mes paiements</h3>
        {s.paiements.length === 0 && <p className="vide">Aucun paiement enregistré.</p>}
        <ul className="liste">
          {s.paiements.map((p) => (
            <li key={p.numero_recu} className="ligne statique">
              <span className="ligne-titre">{montant(p.montant)} · reçu {p.numero_recu}</span>
              <span className="ligne-sous">{dateHeure(p.paye_le)} · {libelleCanal[p.canal] ?? p.canal}</span>
              {p.avis && <span className="ligne-sous">{p.avis}</span>}
            </li>
          ))}
        </ul>

        {soldes.length > 0 && <h3>Avis soldés</h3>}
        <ul className="liste">
          {soldes.map((a) => (
            <li key={a.libelle + a.periode_debut} className="avis solde">
              <div className="avis-entete"><span className="badge">Soldé</span><span className="discret">{montant(a.montant_du + a.penalite)}</span></div>
              <p className="avis-libelle">{a.libelle}</p>
            </li>
          ))}
        </ul>
        <p className="discret petit">Un paiement manque ou un montant vous semble faux ? Présentez votre reçu à la régie des recettes.</p>
      </main>
    </div>
  )
}
