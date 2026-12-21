import { useEffect, useState, type ReactNode } from 'react'
import { montant } from '../format'

export function Indicateur({ titre, valeur, detail, ton }: { titre: string; valeur: string; detail?: string; ton?: 'bon' | 'alerte' | 'neutre' }) {
  return (
    <div className={`indicateur ${ton ?? 'neutre'}`}>
      <div className="indicateur-titre">{titre}</div>
      <div className="indicateur-valeur">{valeur}</div>
      {detail && <div className="indicateur-detail">{detail}</div>}
    </div>
  )
}

// Encaissements par jour : barres verticales, une par jour de la période
export function BarresJours({ debut, fin, donnees }: { debut: string; fin: string; donnees: { jour: string; total: number }[] }) {
  const jours: string[] = []
  for (let d = new Date(debut + 'T00:00:00Z'); d <= new Date(fin + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
    jours.push(d.toISOString().slice(0, 10))
    if (jours.length > 92) break
  }
  const parJour = new Map(donnees.map((d) => [d.jour, d.total]))
  // Échelle ronde : 20 000 plutôt que 17 500, pour des graduations lisibles
  const brut = Math.max(1, ...donnees.map((d) => d.total))
  const puissance = 10 ** Math.floor(Math.log10(brut))
  const max = [1, 2, 2.5, 5, 10].map((f) => f * puissance).find((v) => v >= brut) ?? brut
  const L = 720, H = 180, bas = 22, largeur = L / Math.max(jours.length, 1)
  const graduations = [0, 0.5, 1].map((f) => Math.round(max * f))
  return (
    <svg viewBox={`0 0 ${L + 60} ${H + bas}`} className="graphique" role="img" aria-label="Encaissements par jour">
      {graduations.map((g) => {
        const y = H - (g / max) * (H - 10)
        return (
          <g key={g}>
            <line x1={60} x2={L + 60} y1={y} y2={y} className="grille" />
            <text x={54} y={y + 4} textAnchor="end" className="axe">{g >= 1000 ? `${Math.round(g / 1000)} k` : g}</text>
          </g>
        )
      })}
      {jours.map((j, i) => {
        const v = parJour.get(j) ?? 0
        const h = (v / max) * (H - 10)
        const x = 60 + i * largeur
        const etiquette = jours.length <= 31 ? (i % (jours.length > 15 ? 5 : 1) === 0 || i === jours.length - 1) : j.endsWith('-01')
        return (
          <g key={j}>
            <rect x={x + largeur * 0.15} y={H - h} width={largeur * 0.7} height={Math.max(h, v > 0 ? 2 : 0)} className="barre">
              <title>{`${j.split('-').reverse().join('/')} : ${montant(v)}`}</title>
            </rect>
            {etiquette && <text x={x + largeur / 2} y={H + 16} textAnchor="middle" className="axe">{j.slice(8, 10)}/{j.slice(5, 7)}</text>}
          </g>
        )
      })}
    </svg>
  )
}

// Dû contre payé, en barres horizontales
export function Recouvrement({ lignes }: { lignes: { libelle: string; du: number; paye: number }[] }) {
  if (lignes.length === 0) return <p className="discret">Aucun avis sur la période.</p>
  return (
    <div className="recouvrement">
      {lignes.map((l) => {
        const taux = l.du > 0 ? l.paye / l.du : 0
        return (
          <div key={l.libelle} className="recouvrement-ligne">
            <div className="recouvrement-libelle">{l.libelle}</div>
            <div className="jauge"><div className={`jauge-remplie ${taux < 0.5 ? 'bas' : taux < 0.8 ? 'moyen' : 'haut'}`} style={{ width: `${Math.min(taux, 1) * 100}%` }} /></div>
            <div className="recouvrement-chiffres"><strong>{Math.round(taux * 100)} %</strong> · {montant(l.paye)} sur {montant(l.du)}</div>
          </div>
        )
      })}
    </div>
  )
}

// Boîte de dialogue avec un champ texte (motif, note, montant)
export function Dialogue(props: {
  titre: string; texte?: ReactNode; champ: string; type?: 'text' | 'number'; valeurInitiale?: string
  libelleBouton: string; danger?: boolean; minimum?: number
  onValider: (valeur: string) => Promise<void>; onFermer: () => void
}) {
  const [v, setV] = useState(props.valeurInitiale ?? '')
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)
  const valide = props.type === 'number' ? v.trim() !== '' && Number(v) >= 0 : v.trim().length >= (props.minimum ?? 1)
  return (
    <div className="voile" onClick={props.onFermer}>
      <form className="dialogue" onClick={(e) => e.stopPropagation()} onSubmit={async (e) => {
        e.preventDefault(); setEnCours(true); setErreur('')
        try { await props.onValider(v.trim()); props.onFermer() } catch (err) { setErreur((err as Error).message) } finally { setEnCours(false) }
      }}>
        <h3>{props.titre}</h3>
        {props.texte && <div className="dialogue-texte">{props.texte}</div>}
        <label>{props.champ}
          {props.type === 'number'
            ? <input type="number" min={0} step={1} value={v} onChange={(e) => setV(e.target.value)} autoFocus />
            : <textarea rows={3} value={v} onChange={(e) => setV(e.target.value)} autoFocus />}
        </label>
        {erreur && <p className="erreur">{erreur}</p>}
        <div className="dialogue-boutons">
          <button type="button" className="bouton-secondaire" onClick={props.onFermer}>Annuler</button>
          <button className={props.danger ? 'bouton-danger' : 'bouton-principal'} disabled={!valide || enCours}>{enCours ? '…' : props.libelleBouton}</button>
        </div>
      </form>
    </div>
  )
}

// Chargement de données avec gestion d'erreur
export function useDonnees<T>(charger: () => Promise<T>, deps: unknown[]) {
  const [donnees, setDonnees] = useState<T>()
  const [erreur, setErreur] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let actif = true
    setErreur('')
    charger().then((d) => { if (actif) setDonnees(d) }).catch((e) => { if (actif) setErreur((e as Error).message) })
    return () => { actif = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version])
  return { donnees, erreur, recharger: () => setVersion((v) => v + 1) }
}

export function Etat({ erreur, charge }: { erreur: string; charge: boolean }) {
  if (erreur) return <p className="erreur">Erreur : {erreur}</p>
  if (!charge) return <p className="discret">Chargement…</p>
  return null
}

export function exporterCsv(nom: string, entetes: string[], lignes: (string | number | null)[][]) {
  const echapper = (x: string | number | null) => {
    const s = x === null ? '' : String(x)
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = '\ufeff' + [entetes, ...lignes].map((l) => l.map(echapper).join(';')).join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  a.download = nom
  a.click()
  URL.revokeObjectURL(a.href)
}
