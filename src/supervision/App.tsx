import { useEffect, useMemo, useState } from 'react'
import * as api from './api'
import { BarresJours, Dialogue, Etat, Indicateur, Recouvrement, exporterCsv, useDonnees } from './composants'
import { date, dateHeure, heure, libelleStatut, montant } from '../format'
import type { Profil, Role } from '../types'
import ChoisirMotDePasse from '../ChoisirMotDePasse'
import { erreurLien, typeLien } from '../lienAuth'

type Page = 'tableau' | 'encaissements' | 'retards' | 'contribuables' | 'caisses' | 'anomalies' | 'avis' | 'agents' | 'journal'
const PAGES: { id: Page; titre: string; visible: (r: Role) => boolean }[] = [
  { id: 'tableau', titre: 'Tableau de bord', visible: () => true },
  { id: 'encaissements', titre: 'Encaissements', visible: () => true },
  { id: 'caisses', titre: 'Caisses des agents', visible: () => true },
  { id: 'retards', titre: 'Retards', visible: () => true },
  { id: 'contribuables', titre: 'Contribuables', visible: () => true },
  { id: 'anomalies', titre: 'Anomalies', visible: () => true },
  { id: 'avis', titre: 'Avis et pénalités', visible: api.peut.genererAvis },
  { id: 'agents', titre: 'Agents', visible: api.peut.gererAgents },
  { id: 'journal', titre: 'Journal', visible: api.peut.voirJournal }
]

const aujourdhui = () => new Date().toISOString().slice(0, 10)
function bornesMois(mois: string) {
  const [a, m] = mois.split('-').map(Number)
  const fin = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
  return { debut: `${mois}-01`, fin }
}

export default function Supervision() {
  const [profil, setProfil] = useState<Profil | null | undefined>(undefined)
  const [page, setPage] = useState<Page>('tableau')
  const [mois, setMois] = useState(aujourdhui().slice(0, 7))
  const [ficheId, setFicheId] = useState<string | null>(null)
  const [choixMdp, setChoixMdp] = useState(typeLien !== null)

  useEffect(() => { api.profil().then(setProfil).catch(() => setProfil(null)) }, [])
  const periode = useMemo(() => bornesMois(mois), [mois])

  if (profil === undefined) return <div className="sup-chargement">Chargement…</div>
  if (choixMdp) {
    return (
      <div className="sup-connexion">
        <ChoisirMotDePasse client={api.sb} invitation={typeLien === 'invite'} classeBouton="bouton-principal large"
          onFait={() => { setChoixMdp(false); api.profil().then(setProfil).catch(() => setProfil(null)) }} />
      </div>
    )
  }
  if (profil === null) return <Connexion onConnecte={setProfil} />
  if (profil.doit_changer_mdp) {
    return (
      <div className="sup-connexion">
        <ChoisirMotDePasse client={api.sb} invitation classeBouton="bouton-principal large"
          onFait={async () => { await api.motDePasseChange(); setProfil({ ...profil, doit_changer_mdp: false }) }} />
      </div>
    )
  }
  if (!api.ROLES_SUPERVISION.includes(profil.role)) {
    return (
      <div className="sup-connexion">
        <h1>Accès réservé</h1>
        <p>Le compte de {profil.nom} est un compte {api.libelleRole[profil.role].toLowerCase()}. La supervision est réservée à la régie, au service finance, au receveur, au maire et au comité de suivi.</p>
        <p><a href="./">Ouvrir l'application collecteur</a></p>
        <button className="bouton-secondaire" onClick={async () => { await api.deconnexion(); setProfil(null) }}>Se déconnecter</button>
      </div>
    )
  }

  const aller = (p: Page) => { setPage(p); setFicheId(null) }
  const avecPeriode = page === 'tableau' || page === 'encaissements' || page === 'caisses'

  return (
    <div className="sup">
      <nav className="sup-nav">
        <div className="sup-marque"><img src="./icone.svg" alt="" /><div><strong>{profil.commune}</strong><span>Supervision des recettes</span></div></div>
        {PAGES.filter((p) => p.visible(profil.role)).map((p) => (
          <button key={p.id} className={page === p.id ? 'actif' : ''} onClick={() => aller(p.id)}>{p.titre}</button>
        ))}
        <div className="sup-utilisateur">
          <strong>{profil.nom}</strong><span>{api.libelleRole[profil.role]}</span>
          <button className="lien" onClick={async () => { await api.deconnexion(); setProfil(null) }}>Se déconnecter</button>
        </div>
      </nav>
      <main className="sup-contenu">
        <header className="sup-entete">
          <h1>{ficheId ? 'Fiche contribuable' : PAGES.find((p) => p.id === page)?.titre}</h1>
          {avecPeriode && !ficheId && (
            <label className="sup-periode">Mois<input type="month" value={mois} onChange={(e) => e.target.value && setMois(e.target.value)} /></label>
          )}
        </header>
        {ficheId ? <Fiche id={ficheId} profil={profil} onRetour={() => setFicheId(null)} /> : (
          <>
            {page === 'tableau' && <TableauDeBord {...periode} onAller={aller} />}
            {page === 'encaissements' && <Encaissements {...periode} profil={profil} onFiche={setFicheId} />}
            {page === 'caisses' && <Caisses {...periode} profil={profil} />}
            {page === 'retards' && <Retards onFiche={setFicheId} />}
            {page === 'contribuables' && <Contribuables profil={profil} onFiche={setFicheId} />}
            {page === 'anomalies' && <Anomalies profil={profil} onFiche={setFicheId} />}
            {page === 'avis' && <AvisPenalites profil={profil} />}
            {page === 'agents' && <Agents profil={profil} />}
            {page === 'journal' && <Journal />}
          </>
        )}
      </main>
    </div>
  )
}

/* ---------------- Connexion ---------------- */
function Connexion({ onConnecte }: { onConnecte: (p: Profil) => void }) {
  const [email, setEmail] = useState(''); const [mdp, setMdp] = useState('')
  const [erreur, setErreur] = useState(erreurLien ?? ''); const [enCours, setEnCours] = useState(false)
  return (
    <div className="sup-connexion">
      <img src="./icone.svg" alt="" className="sup-logo" />
      <h1>Supervision des recettes</h1>
      <p className="discret">Commune des Lacs 1 · Aného</p>
      <form onSubmit={async (e) => {
        e.preventDefault(); setEnCours(true); setErreur('')
        try { onConnecte(await api.connexion(email, mdp)) } catch (err) { setErreur((err as Error).message) } finally { setEnCours(false) }
      }}>
        <label>Adresse de connexion<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Mot de passe<input type="password" autoComplete="current-password" value={mdp} onChange={(e) => setMdp(e.target.value)} required /></label>
        {erreur && <p className="erreur">{erreur}</p>}
        <button className="bouton-principal large" disabled={enCours}>{enCours ? 'Connexion…' : 'Se connecter'}</button>
      </form>
    </div>
  )
}

/* ---------------- Tableau de bord ---------------- */
function TableauDeBord({ debut, fin, onAller }: { debut: string; fin: string; onAller: (p: Page) => void }) {
  const { donnees: s, erreur } = useDonnees(() => api.statistiques(debut, fin), [debut, fin])
  if (!s) return <Etat erreur={erreur} charge={false} />
  const taux = s.recouvrement.du > 0 ? s.recouvrement.paye / s.recouvrement.du : null
  return (
    <div className="pile">
      <div className="indicateurs">
        <Indicateur titre="Taux de recouvrement" valeur={taux === null ? 'Aucun avis' : `${Math.round(taux * 100)} %`}
          detail={`${montant(s.recouvrement.paye)} payés sur ${montant(s.recouvrement.du)} dus · échéances du mois`}
          ton={taux === null ? 'neutre' : taux >= 0.8 ? 'bon' : 'alerte'} />
        <Indicateur titre="Encaissé dans le mois" valeur={montant(s.encaisse.total)}
          detail={`${s.encaisse.nombre} paiements · espèces ${montant(s.encaisse.especes)} · mobile money ${montant(s.encaisse.mobile_money)}`} />
        <Indicateur titre="Retards à ce jour" valeur={montant(s.retards.montant)} detail={`${s.retards.contribuables} contribuable(s)`} ton={s.retards.montant > 0 ? 'alerte' : 'bon'} />
        <Indicateur titre="À contrôler" valeur={`${s.anomalies_ouvertes + s.versements_manquants}`}
          detail={`${s.anomalies_ouvertes} anomalie(s) · ${s.versements_manquants} caisse(s) non versée(s)`}
          ton={s.anomalies_ouvertes + s.versements_manquants > 0 ? 'alerte' : 'bon'} />
      </div>

      <section className="panneau">
        <h2>Encaissements par jour</h2>
        <BarresJours debut={debut} fin={fin} donnees={s.par_jour} />
      </section>

      <div className="deux-colonnes">
        <section className="panneau">
          <h2>Recouvrement par recette</h2>
          <Recouvrement lignes={s.par_recette.map((r) => ({ libelle: r.recette, du: r.du, paye: r.paye }))} />
        </section>
        <section className="panneau">
          <h2>Recouvrement par canton</h2>
          <Recouvrement lignes={s.par_canton.map((r) => ({ libelle: r.canton, du: r.du, paye: r.paye }))} />
        </section>
      </div>

      <section className="panneau">
        <h2>Encaissé par agent</h2>
        {s.par_agent.length === 0 ? <p className="discret">Aucun encaissement ce mois.</p> : (
          <table className="tableau">
            <thead><tr><th>Agent</th><th>Code</th><th className="nombre">Paiements</th><th className="nombre">Montant</th></tr></thead>
            <tbody>{s.par_agent.map((a) => <tr key={a.agent + a.code}><td>{a.agent}</td><td>{a.code ?? ''}</td><td className="nombre">{a.nombre}</td><td className="nombre">{montant(a.total)}</td></tr>)}</tbody>
          </table>
        )}
        <p className="discret petit">{s.contribuables_actifs} contribuables actifs · {s.encaisse.hors_ligne} encaissement(s) faits hors connexion ce mois.
          {' '}<button className="lien-inline" onClick={() => onAller('caisses')}>Voir les caisses</button></p>
      </section>
    </div>
  )
}

/* ---------------- Encaissements ---------------- */
function Encaissements({ debut, fin, profil, onFiche }: { debut: string; fin: string; profil: Profil; onFiche: (id: string) => void }) {
  const { donnees, erreur, recharger } = useDonnees(() => api.paiements({ debut, fin }), [debut, fin])
  const [q, setQ] = useState(''); const [canal, setCanal] = useState(''); const [agent, setAgent] = useState('')
  const [aAnnuler, setAAnnuler] = useState<api.Paiement | null>(null)
  const agents = useMemo(() => [...new Set((donnees ?? []).map((p) => p.agent ?? ''))].filter(Boolean).sort(), [donnees])
  const liste = (donnees ?? []).filter((p) =>
    (!canal || p.canal === canal) && (!agent || p.agent === agent) &&
    (!q || `${p.numero_recu} ${p.numero_provisoire ?? ''} ${p.contribuable} ${p.identifiant}`.toLowerCase().includes(q.toLowerCase())))
  const total = liste.filter((p) => !p.annule).reduce((s, p) => s + p.montant, 0)

  return (
    <div className="pile">
      <div className="filtres">
        <input placeholder="Reçu, nom ou identifiant" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={canal} onChange={(e) => setCanal(e.target.value)}>
          <option value="">Tous les canaux</option><option value="especes">Espèces</option><option value="mobile_money">Mobile money</option>
          <option value="cheque">Chèque</option><option value="virement">Virement</option>
        </select>
        <select value={agent} onChange={(e) => setAgent(e.target.value)}>
          <option value="">Tous les agents</option>{agents.map((a) => <option key={a}>{a}</option>)}
        </select>
        <button className="bouton-secondaire" onClick={() => exporterCsv(`encaissements_${debut}_${fin}.csv`,
          ['Date', 'Reçu', 'Provisoire', 'Identifiant', 'Contribuable', 'Recette', 'Montant', 'Canal', 'Agent', 'Annulé', 'Anomalie'],
          liste.map((p) => [dateHeure(p.paye_le), p.numero_recu, p.numero_provisoire, p.identifiant, p.contribuable, p.recette, p.montant, p.canal, p.agent, p.annule ? 'oui' : '', p.anomalie]))}>
          Exporter (Excel)
        </button>
      </div>
      <Etat erreur={erreur} charge={!!donnees} />
      {donnees && <p className="discret">{liste.length} paiement(s) · {montant(total)} hors annulations</p>}
      {donnees && (
        <table className="tableau">
          <thead><tr><th>Date</th><th>Reçu</th><th>Contribuable</th><th>Recette</th><th className="nombre">Montant</th><th>Canal</th><th>Agent</th><th></th></tr></thead>
          <tbody>
            {liste.map((p) => (
              <tr key={p.id} className={p.annule ? 'annule' : ''}>
                <td>{date(p.paye_le)} {heure(p.paye_le)}</td>
                <td className="mono">{p.numero_recu}{p.numero_provisoire && <div className="discret petit">{p.numero_provisoire}</div>}</td>
                <td><button className="lien-inline" onClick={() => onFiche(p.contribuable_id)}>{p.contribuable}</button><div className="discret petit">{p.identifiant}</div></td>
                <td>{p.recette ?? ''}</td>
                <td className="nombre">{montant(p.montant)}</td>
                <td>{libelleCanal[p.canal] ?? p.canal}{p.hors_ligne && <div className="discret petit">hors connexion</div>}</td>
                <td>{p.agent ?? ''}</td>
                <td>
                  {p.annule ? <span className="etiquette gris" title={p.motif_annulation ?? ''}>Annulé</span>
                    : p.anomalie && !p.anomalie_traitee_le ? <span className="etiquette rouge" title={p.anomalie}>Anomalie</span> : null}
                  {!p.annule && api.peut.annulerPaiement(profil.role) && <button className="lien-inline" onClick={() => setAAnnuler(p)}>Annuler</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {aAnnuler && (
        <Dialogue titre={`Annuler le reçu ${aAnnuler.numero_recu}`} danger minimum={5}
          texte={<p>{montant(aAnnuler.montant)} de {aAnnuler.contribuable}. L'annulation est définitive et inscrite au journal. Le paiement n'est pas supprimé.</p>}
          champ="Motif de l'annulation" libelleBouton="Annuler le paiement"
          onValider={async (m) => { await api.annulerPaiement(aAnnuler.id, m); recharger() }} onFermer={() => setAAnnuler(null)} />
      )}
    </div>
  )
}
const libelleCanal: Record<string, string> = { especes: 'Espèces', mobile_money: 'Mobile money', cheque: 'Chèque', virement: 'Virement' }

/* ---------------- Caisses des agents ---------------- */
function Caisses({ debut, fin, profil }: { debut: string; fin: string; profil: Profil }) {
  const { donnees, erreur, recharger } = useDonnees(() => api.caisses(debut, fin), [debut, fin])
  const [aVerser, setAVerser] = useState<api.Caisse | null>(null)
  const auj = aujourdhui()
  return (
    <div className="pile">
      <p className="discret">Espèces encaissées par chaque agent, jour par jour, et argent remis à la régie. Un encaissement fait hors connexion compte pour le jour où il a été fait, même s'il est arrivé plus tard.</p>
      <Etat erreur={erreur} charge={!!donnees} />
      {donnees && donnees.length === 0 && <p className="discret">Aucune espèce encaissée ce mois.</p>}
      {donnees && donnees.length > 0 && (
        <table className="tableau">
          <thead><tr><th>Jour</th><th>Agent</th><th className="nombre">Encaissements</th><th className="nombre">Encaissé</th><th className="nombre">Remis</th><th className="nombre">Écart</th><th></th></tr></thead>
          <tbody>
            {donnees.map((c) => {
              const ecartActuel = c.montant_verse === null ? null : c.montant_verse - c.encaisse
              return (
                <tr key={c.agent_id + c.jour}>
                  <td>{date(c.jour)}</td>
                  <td>{c.agent}{c.code_agent && <span className="discret"> · {c.code_agent}</span>}</td>
                  <td className="nombre">{c.nombre}</td>
                  <td className="nombre">{montant(c.encaisse)}</td>
                  <td className="nombre">{c.montant_verse === null ? '' : montant(c.montant_verse)}</td>
                  <td className={`nombre ${ecartActuel ? 'texte-rouge' : ''}`}>
                    {ecartActuel === null ? '' : ecartActuel === 0 ? 'Juste' : montant(ecartActuel)}
                    {c.montant_attendu !== null && c.montant_attendu !== c.encaisse && <div className="discret petit">arrivé après le versement</div>}
                  </td>
                  <td>
                    {c.versement_id ? <span className="etiquette vert">Versé</span>
                      : c.jour < auj ? <span className="etiquette rouge">Non versé</span> : <span className="etiquette gris">En cours</span>}
                    {!c.versement_id && api.peut.enregistrerVersement(profil.role) && c.agent_id !== profil.agent_id &&
                      <button className="lien-inline" onClick={() => setAVerser(c)}>Enregistrer le versement</button>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {aVerser && (
        <Dialogue titre={`Versement de ${aVerser.agent} du ${date(aVerser.jour)}`} type="number" valeurInitiale={String(aVerser.encaisse)}
          texte={<p>Selon la base : {montant(aVerser.encaisse)} encaissés en {aVerser.nombre} fois. Saisissez l'argent réellement compté.</p>}
          champ="Montant remis (FCFA)" libelleBouton="Enregistrer"
          onValider={async (v) => {
            const r = await api.enregistrerVersement(aVerser.agent_id, aVerser.jour, Number(v), '')
            recharger()
            if (r.ecart !== 0) alert(`Versement enregistré avec un écart de ${montant(r.ecart)}.`)
          }}
          onFermer={() => setAVerser(null)} />
      )}
    </div>
  )
}

/* ---------------- Retards ---------------- */
function Retards({ onFiche }: { onFiche: (id: string) => void }) {
  const { donnees, erreur } = useDonnees(() => api.situation({ statut: 'en_retard' }), [])
  const lignes = useMemo(() => {
    const m = new Map<string, { id: string; nom: string; identifiant: string; telephone: string | null; reste: number; avis: number; jours: number }>()
    for (const a of donnees ?? []) {
      const l = m.get(a.contribuable_id) ?? { id: a.contribuable_id, nom: a.nom, identifiant: a.identifiant, telephone: a.telephone, reste: 0, avis: 0, jours: 0 }
      l.reste += a.reste; l.avis += 1; l.jours = Math.max(l.jours, a.jours_retard)
      m.set(a.contribuable_id, l)
    }
    return [...m.values()].sort((x, y) => y.reste - x.reste)
  }, [donnees])
  return (
    <div className="pile">
      <Etat erreur={erreur} charge={!!donnees} />
      {donnees && <p className="discret">{lignes.length} contribuable(s) · {montant(lignes.reduce((s, l) => s + l.reste, 0))} en retard</p>}
      {donnees && (
        <table className="tableau">
          <thead><tr><th>Contribuable</th><th>Téléphone</th><th className="nombre">Avis en retard</th><th className="nombre">Plus ancien</th><th className="nombre">Reste dû</th></tr></thead>
          <tbody>{lignes.map((l) => (
            <tr key={l.id}>
              <td><button className="lien-inline" onClick={() => onFiche(l.id)}>{l.nom}</button><div className="discret petit">{l.identifiant}</div></td>
              <td>{l.telephone ?? ''}</td><td className="nombre">{l.avis}</td><td className="nombre">{l.jours} j</td><td className="nombre">{montant(l.reste)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {donnees && <button className="bouton-secondaire" onClick={() => exporterCsv('retards.csv', ['Identifiant', 'Contribuable', 'Téléphone', 'Avis en retard', 'Jours', 'Reste dû'],
        lignes.map((l) => [l.identifiant, l.nom, l.telephone, l.avis, l.jours, l.reste]))}>Exporter (Excel)</button>}
    </div>
  )
}

/* ---------------- Contribuables ---------------- */
function Contribuables({ profil, onFiche }: { profil: Profil; onFiche: (id: string) => void }) {
  const { donnees, erreur, recharger } = useDonnees(() => api.contribuables(), [])
  const [q, setQ] = useState(''); const [creer, setCreer] = useState(false)
  const liste = (donnees ?? []).filter((c) => !q || `${c.identifiant} ${c.nom} ${c.telephone ?? ''} ${c.assujettissements.map((a) => a.biens ? a.biens.site + ' ' + a.biens.numero : '').join(' ')}`
    .toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')))
  return (
    <div className="pile">
      <div className="filtres">
        <input placeholder="Nom, identifiant, téléphone, boutique" value={q} onChange={(e) => setQ(e.target.value)} />
        {api.peut.creerContribuable(profil.role) && <button className="bouton-principal" onClick={() => setCreer(true)}>Nouveau contribuable</button>}
      </div>
      <Etat erreur={erreur} charge={!!donnees} />
      {donnees && (
        <table className="tableau">
          <thead><tr><th>Identifiant</th><th>Nom</th><th>Canton</th><th>Téléphone</th><th>Assujetti à</th></tr></thead>
          <tbody>{liste.map((c) => (
            <tr key={c.id} className={c.actif ? '' : 'annule'}>
              <td className="mono">{c.identifiant}</td>
              <td><button className="lien-inline" onClick={() => onFiche(c.id)}>{c.nom}</button></td>
              <td>{c.cantons?.nom ?? ''}</td><td>{c.telephone ?? ''}</td>
              <td>{c.assujettissements.map((a, i) => <div key={i}>{a.types_recette?.libelle}{a.biens ? ` · ${a.biens.site} n° ${a.biens.numero}` : ''} · {montant(a.montant)} / {a.periodicite === 'mois' ? 'mois' : 'an'}</div>)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {creer && <NouveauContribuable onFermer={() => setCreer(false)} onCree={(ident) => { setCreer(false); recharger(); alert(`Contribuable créé : ${ident}`) }} />}
    </div>
  )
}

function NouveauContribuable({ onFermer, onCree }: { onFermer: () => void; onCree: (identifiant: string) => void }) {
  const { donnees: cant } = useDonnees(() => api.cantons(), [])
  const { donnees: rec } = useDonnees(() => api.recettesPeriodiques(), [])
  const [f, setF] = useState({ nom: '', telephone: '', canton: '', nature: 'personne', recette: 'LOC', montant: '', debut: aujourdhui().slice(0, 7) + '-01', typeBien: 'boutique', site: '', numero: '' })
  const [erreur, setErreur] = useState(''); const [enCours, setEnCours] = useState(false)
  const maj = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const tarif = rec?.find((r) => r.code === f.recette)?.tarif_reference
  return (
    <div className="voile" onClick={onFermer}>
      <form className="dialogue large" onClick={(e) => e.stopPropagation()} onSubmit={async (e) => {
        e.preventDefault(); setEnCours(true); setErreur('')
        try {
          const r = await api.creerContribuable({ ...f, canton: f.canton || null, montant: Number(f.montant), typeBien: f.typeBien })
          onCree(r.identifiant)
        } catch (err) { setErreur((err as Error).message) } finally { setEnCours(false) }
      }}>
        <h3>Nouveau contribuable</h3>
        <div className="grille-form">
          <label>Nom complet ou raison sociale<input value={f.nom} onChange={maj('nom')} required minLength={3} /></label>
          <label>Téléphone<input value={f.telephone} onChange={maj('telephone')} placeholder="+228 90 00 00 00" /></label>
          <label>Canton<select value={f.canton} onChange={maj('canton')}><option value="">Non précisé</option>{cant?.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}</select></label>
          <label>Nature<select value={f.nature} onChange={maj('nature')}><option value="personne">Personne</option><option value="entreprise">Entreprise</option><option value="association">Association</option></select></label>
          <label className="pleine">Recette<select value={f.recette} onChange={maj('recette')}>{rec?.map((r) => <option key={r.code} value={r.code}>{r.libelle} ({r.periodicite === 'mois' ? 'mensuel' : 'annuel'})</option>)}</select>
            {tarif && <span className="discret petit">Tarif publié : {tarif}</span>}</label>
          <label>Montant par période (FCFA)<input type="number" min={1} step={1} value={f.montant} onChange={maj('montant')} required /></label>
          <label>À partir du<input type="date" value={f.debut} onChange={maj('debut')} required /></label>
          <label>Type de bien<select value={f.typeBien} onChange={maj('typeBien')}>
            {['boutique', 'kiosque', 'salle', 'terrain', 'emplacement', 'panneau', 'pompe', 'gab', 'embarcation', 'carriere', 'autre'].map((t) => <option key={t}>{t}</option>)}
          </select></label>
          <label>Site (marché, gare, rue)<input value={f.site} onChange={maj('site')} placeholder="Marché de Lagbonou" /></label>
          <label>Numéro<input value={f.numero} onChange={maj('numero')} placeholder="B12" /></label>
        </div>
        <p className="discret petit">Le site et le numéro sont facultatifs, mais nécessaires pour une boutique ou un kiosque. L'identifiant (L1-…) est attribué automatiquement.</p>
        {erreur && <p className="erreur">{erreur}</p>}
        <div className="dialogue-boutons">
          <button type="button" className="bouton-secondaire" onClick={onFermer}>Annuler</button>
          <button className="bouton-principal" disabled={enCours}>{enCours ? 'Création…' : 'Créer'}</button>
        </div>
      </form>
    </div>
  )
}

function Fiche({ id, profil, onRetour }: { id: string; profil: Profil; onRetour: () => void }) {
  const { donnees: c, recharger } = useDonnees(async () => (await api.contribuables()).find((x) => x.id === id), [id])
  const { donnees: avis } = useDonnees(() => api.situation({ contribuable: id }), [id])
  const { donnees: pay } = useDonnees(() => api.paiements({ contribuable: id }), [id])
  const [tel, setTel] = useState(false)
  const { donnees: acces, recharger: rechargerAcces } = useDonnees(() => api.etatAcces(id), [id])
  const [codeEmis, setCodeEmis] = useState<string | null>(null)
  const [erreurCode, setErreurCode] = useState('')
  if (!c) return <p className="discret">Chargement…</p>
  const reste = (avis ?? []).filter((a) => a.statut !== 'annule').reduce((s, a) => s + Math.max(a.reste, 0), 0)
  return (
    <div className="pile">
      <button className="lien-inline" onClick={onRetour}>← Retour</button>
      <section className="panneau fiche-entete">
        <div><h2>{c.nom}</h2><p className="mono">{c.identifiant}</p><p className="discret">{c.cantons?.nom ?? 'Canton non précisé'} · {c.nature}</p></div>
        <div><p>Téléphone : {c.telephone ?? 'non renseigné'}
          {api.peut.creerContribuable(profil.role) && <button className="lien-inline" onClick={() => setTel(true)}>Modifier</button>}</p>
          <p>Reste à payer : <strong>{montant(reste)}</strong></p></div>
      </section>
      <section className="panneau">
        <h2>Espace contribuable</h2>
        <p>{acces === undefined ? 'Chargement…' : acces === null ? "Aucun code d'accès émis : ce contribuable ne peut pas encore consulter sa situation en ligne."
          : <>Code émis le {dateHeure(acces.emis_le)}. {acces.derniere_consultation ? `Dernière consultation le ${dateHeure(acces.derniere_consultation)}.` : 'Jamais utilisé.'}
            {acces.definitif ? <span className="etiquette rouge"> Bloqué après 20 essais ratés : émettre un nouveau code</span>
              : acces.bloque ? <span className="etiquette rouge"> Bloqué une heure ({acces.essais_rates} essais ratés)</span>
              : acces.essais_rates > 0 ? <span className="discret"> {acces.essais_rates} essai(s) raté(s).</span> : null}</>}</p>
        {api.peut.creerContribuable(profil.role) && (
          <button className="bouton-secondaire" onClick={async () => {
            if (acces && !confirm("Un nouveau code remplace l'ancien, qui ne fonctionnera plus. Continuer ?")) return
            setErreurCode('')
            try { setCodeEmis(await api.emettreCode(c.id)); rechargerAcces() } catch (e) { setErreurCode((e as Error).message) }
          }}>{acces ? 'Émettre un nouveau code' : "Émettre un code d'accès"}</button>
        )}
        {erreurCode && <p className="erreur">{erreurCode}</p>}
      </section>
      {codeEmis && (
        <div className="voile">
          <div className="dialogue">
            <h3>Code d'accès de {c.nom}</h3>
            <p>À remettre au contribuable en main propre. Ce code ne sera plus jamais affiché.</p>
            <p className="code-emis">{codeEmis}</p>
            <p className="discret">Identifiant : <strong className="mono">{c.identifiant}</strong><br />Adresse : <span className="mono">{new URL('contribuable.html', window.location.href).href}</span></p>
            <div className="dialogue-boutons"><button className="bouton-principal" onClick={() => setCodeEmis(null)}>J'ai noté le code</button></div>
          </div>
        </div>
      )}
      <section className="panneau">
        <h2>Avis</h2>
        <table className="tableau">
          <thead><tr><th>Période</th><th>Libellé</th><th>Échéance</th><th className="nombre">Dû</th><th className="nombre">Payé</th><th className="nombre">Reste</th><th>Statut</th></tr></thead>
          <tbody>{(avis ?? []).map((a) => (
            <tr key={a.avis_id} className={a.statut === 'annule' ? 'annule' : ''}>
              <td>{a.periode_debut.slice(5, 7)}/{a.periode_debut.slice(0, 4)}</td><td>{a.libelle}</td><td>{date(a.date_echeance)}</td>
              <td className="nombre">{montant(a.montant_du + a.penalite)}</td><td className="nombre">{montant(a.montant_paye)}</td><td className="nombre">{montant(Math.max(a.reste, 0))}</td>
              <td><span className={`etiquette ${a.statut === 'solde' ? 'vert' : a.statut === 'en_retard' ? 'rouge' : 'gris'}`}>{libelleStatut[a.statut]}</span></td>
            </tr>
          ))}</tbody>
        </table>
      </section>
      <section className="panneau">
        <h2>Paiements</h2>
        {(pay ?? []).length === 0 ? <p className="discret">Aucun paiement.</p> : (
          <table className="tableau">
            <thead><tr><th>Date</th><th>Reçu</th><th>Avis</th><th className="nombre">Montant</th><th>Canal</th><th>Agent</th></tr></thead>
            <tbody>{(pay ?? []).map((p) => (
              <tr key={p.id} className={p.annule ? 'annule' : ''}>
                <td>{dateHeure(p.paye_le)}</td><td className="mono">{p.numero_recu}</td><td>{p.avis}</td>
                <td className="nombre">{montant(p.montant)}</td><td>{libelleCanal[p.canal]}</td><td>{p.agent ?? ''}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
      {tel && (
        <Dialogue titre="Modifier le téléphone" champ="Téléphone" valeurInitiale={c.telephone ?? ''} libelleBouton="Enregistrer" minimum={0}
          onValider={async (v) => { const r = await api.modifierTelephone(c.id, v); if (!(r as unknown[]).length) throw new Error('Modification refusée'); recharger() }}
          onFermer={() => setTel(false)} />
      )}
    </div>
  )
}

/* ---------------- Anomalies ---------------- */
function Anomalies({ profil, onFiche }: { profil: Profil; onFiche: (id: string) => void }) {
  const { donnees, erreur, recharger } = useDonnees(() => api.paiements({ anomalies: true }), [])
  const [aTraiter, setATraiter] = useState<api.Paiement | null>(null)
  const ouvertes = (donnees ?? []).filter((p) => !p.anomalie_traitee_le && !p.annule)
  const traitees = (donnees ?? []).filter((p) => p.anomalie_traitee_le || p.annule)
  const ligne = (p: api.Paiement) => (
    <tr key={p.id}>
      <td>{dateHeure(p.paye_le)}</td><td className="mono">{p.numero_recu}</td>
      <td><button className="lien-inline" onClick={() => onFiche(p.contribuable_id)}>{p.contribuable}</button></td>
      <td className="nombre">{montant(p.montant)}</td><td>{p.agent ?? ''}</td><td>{p.anomalie}</td>
      <td>{p.anomalie_traitee_le ? <span className="discret">{p.anomalie_note}</span>
        : api.peut.traiterAnomalie(profil.role) && <button className="lien-inline" onClick={() => setATraiter(p)}>Marquer comme réglée</button>}</td>
    </tr>
  )
  const entete = <thead><tr><th>Date</th><th>Reçu</th><th>Contribuable</th><th className="nombre">Montant</th><th>Agent</th><th>Anomalie</th><th>Suite</th></tr></thead>
  return (
    <div className="pile">
      <p className="discret">Une anomalie signale de l'argent reçu dans une situation anormale : trop perçu, avis annulé, encaissement envoyé plus de 7 jours après la collecte. L'argent est enregistré ; la régie doit décider de la suite (remboursement, report sur l'avis suivant).</p>
      <Etat erreur={erreur} charge={!!donnees} />
      {donnees && <section className="panneau"><h2>À régler ({ouvertes.length})</h2>
        {ouvertes.length ? <table className="tableau">{entete}<tbody>{ouvertes.map(ligne)}</tbody></table> : <p className="discret">Aucune anomalie en attente.</p>}</section>}
      {donnees && traitees.length > 0 && <section className="panneau"><h2>Réglées</h2><table className="tableau">{entete}<tbody>{traitees.map(ligne)}</tbody></table></section>}
      {aTraiter && <Dialogue titre={`Anomalie du reçu ${aTraiter.numero_recu}`} texte={<p>{aTraiter.anomalie}</p>} minimum={5}
        champ="Comment elle a été réglée" libelleBouton="Enregistrer"
        onValider={async (n) => { await api.traiterAnomalie(aTraiter.id, n); recharger() }} onFermer={() => setATraiter(null)} />}
    </div>
  )
}

/* ---------------- Avis et pénalités ---------------- */
function AvisPenalites({ profil }: { profil: Profil }) {
  const [mois, setMois] = useState(aujourdhui().slice(0, 7))
  const [message, setMessage] = useState(''); const [enCours, setEnCours] = useState(false)
  const action = async (f: () => Promise<string>) => {
    setEnCours(true); setMessage('')
    try { setMessage(await f()) } catch (e) { setMessage('Erreur : ' + (e as Error).message) } finally { setEnCours(false) }
  }
  return (
    <div className="pile">
      <section className="panneau">
        <h2>Émettre les avis du mois</h2>
        <p>Crée un avis pour chaque loyer et redevance mensuelle en cours. En janvier, crée aussi les avis annuels (échéance au 31 mars). Relancer la commande ne crée pas de doublon.</p>
        <div className="filtres">
          <input type="month" value={mois} onChange={(e) => setMois(e.target.value)} />
          <button className="bouton-principal" disabled={enCours || !mois} onClick={() => action(async () => `${await api.genererAvis(mois + '-01')} avis émis pour ${mois.slice(5)}/${mois.slice(0, 4)}.`)}>Émettre les avis</button>
        </div>
      </section>
      {api.peut.appliquerPenalites(profil.role) && (
        <section className="panneau">
          <h2>Appliquer les pénalités de retard</h2>
          <p>Ajoute la pénalité prévue par la grille (10 % pour la plupart des recettes) à chaque avis échu et non soldé qui n'en a pas encore. Décision du service finance, inscrite au journal.</p>
          <button className="bouton-danger" disabled={enCours} onClick={() => {
            if (confirm("Appliquer les pénalités à tous les avis échus et non soldés ?")) void action(async () => `Pénalité appliquée à ${await api.appliquerPenalites()} avis.`)
          }}>Appliquer les pénalités</button>
        </section>
      )}
      {message && <p className={message.startsWith('Erreur') ? 'erreur' : 'succes'}>{message}</p>}
    </div>
  )
}

/* ---------------- Agents ---------------- */
const ROLES_CHOIX: Role[] = ['collecteur', 'regie', 'finance', 'receveur', 'maire', 'comite']
const explicationRole: Record<Role, string> = {
  collecteur: 'Encaisse sur le terrain avec le téléphone. Pas d\'accès à la supervision.',
  regie: 'Tient le fichier, émet les avis, reçoit les versements des collecteurs, encaisse au guichet.',
  finance: 'Comme la régie sans les versements ; applique les pénalités ; gère les agents.',
  receveur: 'Voit tout, ne modifie rien.',
  maire: 'Voit tout ; gère les agents.',
  comite: 'Voit tout, ne modifie rien.'
}

function Agents({ profil }: { profil: Profil }) {
  const { donnees, erreur, recharger } = useDonnees(() => api.agents(), [])
  const [edition, setEdition] = useState<api.Agent | 'nouveau' | null>(null)
  const [provisoire, setProvisoire] = useState<{ nom: string; email: string | null; mdp: string } | null>(null)
  const [message, setMessage] = useState('')
  return (
    <div className="pile">
      <div className="filtres">
        <button className="bouton-principal" onClick={() => setEdition('nouveau')}>Nouvel agent</button>
        {message && <span className="erreur">{message}</span>}
      </div>
      <Etat erreur={erreur} charge={!!donnees} />
      {donnees && (
        <table className="tableau">
          <thead><tr><th>Nom</th><th>Rôle</th><th>Code</th><th>Adresse de connexion</th><th>Téléphone</th><th>État</th><th></th></tr></thead>
          <tbody>{donnees.map((a) => (
            <tr key={a.id} className={a.actif ? '' : 'annule'}>
              <td>{a.nom}{a.id === profil.agent_id && <span className="discret"> (vous)</span>}</td>
              <td>{api.libelleRole[a.role]}</td><td className="mono">{a.code_agent ?? ''}</td><td>{a.email ?? ''}</td><td>{a.telephone ?? ''}</td>
              <td>{!a.actif ? <span className="etiquette gris">Désactivé</span> : a.doit_changer_mdp ? <span className="etiquette gris">Mot de passe provisoire</span> : <span className="etiquette vert">Actif</span>}</td>
              <td>
                <button className="lien-inline" onClick={() => setEdition(a)}>Modifier</button>
                {a.actif && a.id !== profil.agent_id && <button className="lien-inline" onClick={async () => {
                  if (!confirm(`Donner un nouveau mot de passe provisoire à ${a.nom} ? L'ancien ne fonctionnera plus.`)) return
                  setMessage('')
                  try { setProvisoire({ nom: a.nom, email: a.email, mdp: await api.reinitialiserMotDePasse(a.id) }); recharger() } catch (e) { setMessage((e as Error).message) }
                }}>Nouveau mot de passe</button>}
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {edition && <FicheAgent agent={edition === 'nouveau' ? null : edition} moi={profil.agent_id} onFermer={() => setEdition(null)}
        onFait={(p) => { setEdition(null); recharger(); if (p) setProvisoire(p) }} />}
      {provisoire && (
        <div className="voile">
          <div className="dialogue">
            <h3>Mot de passe provisoire de {provisoire.nom}</h3>
            <p>À remettre à l'agent en main propre. Il ne sera plus jamais affiché. L'agent devra le remplacer par le sien à sa première connexion.</p>
            <p className="code-emis mdp">{provisoire.mdp}</p>
            <p className="discret">Adresse de connexion : <strong>{provisoire.email}</strong></p>
            <div className="dialogue-boutons"><button className="bouton-principal" onClick={() => setProvisoire(null)}>J'ai noté le mot de passe</button></div>
          </div>
        </div>
      )}
    </div>
  )
}

function FicheAgent({ agent, moi, onFermer, onFait }: {
  agent: api.Agent | null; moi: string; onFermer: () => void; onFait: (provisoire?: { nom: string; email: string | null; mdp: string }) => void
}) {
  const [f, setF] = useState({ nom: agent?.nom ?? '', email: agent?.email ?? '', telephone: agent?.telephone ?? '', role: (agent?.role ?? 'collecteur') as Role, code_agent: agent?.code_agent ?? '', actif: agent?.actif ?? true })
  const [erreur, setErreur] = useState(''); const [enCours, setEnCours] = useState(false)
  const codeRequis = f.role === 'collecteur' || f.role === 'regie'
  const soi = agent?.id === moi
  return (
    <div className="voile" onClick={onFermer}>
      <form className="dialogue large" onClick={(e) => e.stopPropagation()} onSubmit={async (e) => {
        e.preventDefault(); setEnCours(true); setErreur('')
        try {
          if (agent) { await api.modifierAgent({ id: agent.id, ...f }); onFait() }
          else { const mdp = await api.creerAgent(f); onFait({ nom: f.nom, email: f.email, mdp }) }
        } catch (err) { setErreur((err as Error).message) } finally { setEnCours(false) }
      }}>
        <h3>{agent ? `Modifier ${agent.nom}` : 'Nouvel agent'}</h3>
        <div className="grille-form">
          <label>Nom complet<input value={f.nom} onChange={(e) => setF({ ...f, nom: e.target.value })} required minLength={3} /></label>
          <label>Adresse de connexion (e‑mail)<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required disabled={!!agent} /></label>
          <label>Téléphone<input value={f.telephone} onChange={(e) => setF({ ...f, telephone: e.target.value })} placeholder="+228 90 00 00 00" /></label>
          <label>Code agent{codeRequis ? '' : ' (facultatif)'}<input value={f.code_agent} onChange={(e) => setF({ ...f, code_agent: e.target.value.toUpperCase() })} placeholder="C01" maxLength={6} required={codeRequis} pattern="[A-Za-z0-9]{2,6}" /></label>
          <label className="pleine">Rôle<select value={f.role} disabled={soi} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            {ROLES_CHOIX.map((r) => <option key={r} value={r}>{api.libelleRole[r]}</option>)}</select>
            <span className="discret petit">{explicationRole[f.role]}</span></label>
          {agent && !soi && <label className="pleine case"><input type="checkbox" checked={f.actif} onChange={(e) => setF({ ...f, actif: e.target.checked })} />
            Compte actif <span className="discret petit">Décocher retire immédiatement tout accès. L'historique de l'agent est conservé.</span></label>}
        </div>
        {!agent && <p className="discret petit">Le code agent figure sur les reçus (ex. C01). Un mot de passe provisoire s'affichera après la création.</p>}
        {erreur && <p className="erreur">{erreur}</p>}
        <div className="dialogue-boutons">
          <button type="button" className="bouton-secondaire" onClick={onFermer}>Annuler</button>
          <button className="bouton-principal" disabled={enCours}>{enCours ? '…' : agent ? 'Enregistrer' : "Créer l'agent"}</button>
        </div>
      </form>
    </div>
  )
}

/* ---------------- Journal ---------------- */
const libelleAction: Record<string, string> = {
  paiement: 'Paiement', annulation_paiement: 'Annulation de paiement', annulation_avis: "Annulation d'avis", generer_avis: 'Émission des avis',
  penalites: 'Pénalités', versement: 'Versement de caisse', anomalie_traitee: 'Anomalie réglée', creation_contribuable: 'Nouveau contribuable', creation_agent: 'Nouvel agent', modification_agent: 'Agent modifié', reinitialisation_mdp: 'Mot de passe réinitialisé', code_contribuable: "Code d'accès contribuable émis"
}
function Journal() {
  const { donnees, erreur } = useDonnees(() => api.journal(), [])
  return (
    <div className="pile">
      <p className="discret">Les 300 dernières opérations sensibles. Le journal ne peut être ni modifié ni effacé depuis l'application.</p>
      <Etat erreur={erreur} charge={!!donnees} />
      {donnees && (
        <table className="tableau">
          <thead><tr><th>Quand</th><th>Qui</th><th>Opération</th><th>Détails</th></tr></thead>
          <tbody>{donnees.map((l) => (
            <tr key={l.id}><td>{dateHeure(l.cree_le)}</td><td>{l.agents?.nom ?? 'Système'}</td><td>{libelleAction[l.action] ?? l.action}</td>
              <td className="petit">{Object.entries(l.details).filter(([, v]) => v !== null).map(([k, v]) => `${k} : ${typeof v === 'number' && /montant|verse|attendu/.test(k) ? montant(v) : String(v)}`).join(' · ')}</td></tr>
          ))}</tbody>
        </table>
      )}
    </div>
  )
}
