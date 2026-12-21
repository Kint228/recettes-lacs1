import { useCallback, useEffect, useMemo, useState } from 'react'
import * as local from './stockage'
import * as serveur from './serveur'
import { date, dateHeure, heure, jourLome, libelleStatut, lienSms, montant, telephoneLien, texteRecu } from './format'
import type { Avis, Contribuable, Encaissement, Profil } from './types'
import ChoisirMotDePasse from './ChoisirMotDePasse'
import { erreurLien, typeLien } from './lienAuth'

type Ecran =
  | { nom: 'accueil' }
  | { nom: 'fiche'; contribuableId: string }
  | { nom: 'encaisser'; contribuableId: string; avisId: string }
  | { nom: 'recu'; clientId: string }
  | { nom: 'retards' }
  | { nom: 'caisse' }

export default function App() {
  const [profil, setProfil] = useState<Profil | null | undefined>(undefined)
  const [ecran, setEcran] = useState<Ecran>({ nom: 'accueil' })
  const [enLigne, setEnLigne] = useState(navigator.onLine)
  const [attente, setAttente] = useState(0)
  const [synchro, setSynchro] = useState<{ quand?: string; enCours: boolean; message?: string }>({ enCours: false })
  const [version, setVersion] = useState(0) // force le rechargement des listes après une synchro
  const [choixMdp, setChoixMdp] = useState<'oui' | 'fait' | null>(typeLien ? 'oui' : null)

  const rafraichirAttente = useCallback(async () => setAttente((await local.enAttente()).length), [])

  const lancerSynchro = useCallback(async (silencieux = false) => {
    setSynchro((s) => ({ ...s, enCours: true, message: silencieux ? s.message : undefined }))
    const b = await serveur.synchroniser()
    const quand = await local.lireMeta<string>('derniere_synchro')
    let message = b.message
    if (!message) {
      if (b.horsLigne) message = b.restants ? `Pas de réseau : ${b.restants} encaissement(s) en attente` : 'Pas de réseau : données du téléphone affichées'
      else if (b.refuses) message = `${b.refuses} encaissement(s) refusé(s) par le serveur : voir Ma caisse`
      else if (b.envoyes) message = `${b.envoyes} encaissement(s) envoyé(s)`
      else message = 'Données à jour'
    }
    setSynchro({ quand, enCours: false, message })
    if (b.message?.startsWith('Session expirée')) setProfil(null)
    await rafraichirAttente()
    setVersion((v) => v + 1)
  }, [rafraichirAttente])

  useEffect(() => {
    ;(async () => {
      const p = await local.lireMeta<Profil | null>('profil')
      const { data } = await serveur.supabase.auth.getSession()
      // Sans réseau, le profil enregistré suffit pour travailler.
      // En ligne sans session valide, il faut se reconnecter ; les encaissements en attente sont conservés.
      setProfil(p && (data.session || !navigator.onLine) ? p : null)
      setSynchro({ quand: await local.lireMeta<string>('derniere_synchro'), enCours: false })
      await rafraichirAttente()
    })()
  }, [rafraichirAttente])

  useEffect(() => {
    const on = () => { setEnLigne(true); if (profil) void lancerSynchro(true) }
    const off = () => setEnLigne(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    const minuteur = window.setInterval(() => { if (profil && navigator.onLine) void lancerSynchro(true) }, 5 * 60 * 1000)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); clearInterval(minuteur) }
  }, [profil, lancerSynchro])

  if (profil === undefined) return <div className="chargement">Chargement…</div>
  if (choixMdp === 'oui') {
    return (
      <div className="connexion">
        <ChoisirMotDePasse client={serveur.supabase} invitation={typeLien === 'invite'} classeBouton="principal"
          onFait={async () => { await serveur.supabase.auth.signOut(); setChoixMdp('fait'); setProfil(null) }} />
      </div>
    )
  }
  if (profil === null) {
    return <Connexion message={choixMdp === 'fait' ? 'Mot de passe enregistré. Connectez vous.' : undefined}
      onConnecte={async (p) => { setProfil(p); setChoixMdp(null); await lancerSynchro() }} />
  }

  if (profil.doit_changer_mdp) {
    return (
      <div className="connexion">
        <ChoisirMotDePasse client={serveur.supabase} invitation classeBouton="principal"
          onFait={async () => setProfil(await serveur.confirmerChangementMotDePasse(profil))} />
      </div>
    )
  }

  const retour = () => setEcran({ nom: 'accueil' })

  return (
    <div className="appli">
      <header className="entete">
        <div>
          <div className="entete-titre">{profil.commune}</div>
          <div className="entete-sous">{profil.nom} · {profil.code_agent}</div>
        </div>
        <button className={`etat-reseau ${enLigne ? 'ok' : 'hors'}`} onClick={() => void lancerSynchro()} disabled={synchro.enCours}>
          {synchro.enCours ? 'Envoi…' : enLigne ? 'En ligne' : 'Hors ligne'}
          {attente > 0 && <span className="pastille">{attente}</span>}
        </button>
      </header>

      {synchro.message && ecran.nom === 'accueil' && <div className="bandeau">{synchro.message}</div>}

      <main>
        {ecran.nom === 'accueil' && (
          <Accueil
            key={version}
            synchro={synchro.quand}
            attente={attente}
            onOuvrir={(id) => setEcran({ nom: 'fiche', contribuableId: id })}
            onRetards={() => setEcran({ nom: 'retards' })}
            onCaisse={() => setEcran({ nom: 'caisse' })}
            onSynchro={() => void lancerSynchro()}
            enCours={synchro.enCours}
            onDeconnexion={async () => {
              if (attente > 0) {
                alert(`${attente} encaissement(s) ne sont pas encore envoyés. Connectez vous au réseau et synchronisez avant de vous déconnecter.`)
                return
              }
              if (!confirm('Se déconnecter de ce téléphone ?')) return
              await serveur.seDeconnecter()
              setProfil(null)
            }}
          />
        )}
        {ecran.nom === 'fiche' && (
          <Fiche
            key={version}
            id={ecran.contribuableId}
            onRetour={retour}
            onEncaisser={(avisId) => setEcran({ nom: 'encaisser', contribuableId: ecran.contribuableId, avisId })}
          />
        )}
        {ecran.nom === 'encaisser' && (
          <Encaisser
            profil={profil}
            contribuableId={ecran.contribuableId}
            avisId={ecran.avisId}
            onAnnuler={() => setEcran({ nom: 'fiche', contribuableId: ecran.contribuableId })}
            onFait={async (e) => { await rafraichirAttente(); setEcran({ nom: 'recu', clientId: e.client_id }) }}
          />
        )}
        {ecran.nom === 'recu' && <Recu key={version} profil={profil} clientId={ecran.clientId} onRetour={retour} />}
        {ecran.nom === 'retards' && <Retards key={version} onRetour={retour} onOuvrir={(id) => setEcran({ nom: 'fiche', contribuableId: id })} />}
        {ecran.nom === 'caisse' && <Caisse key={version} profil={profil} onRetour={retour} onRecu={(id) => setEcran({ nom: 'recu', clientId: id })} />}
      </main>
    </div>
  )
}

/* ---------------- Connexion ---------------- */
function Connexion({ onConnecte, message }: { onConnecte: (p: Profil) => void; message?: string }) {
  const [email, setEmail] = useState('')
  const [mdp, setMdp] = useState('')
  const [erreur, setErreur] = useState(erreurLien ?? '')
  const [enCours, setEnCours] = useState(false)

  return (
    <div className="connexion">
      <img src="./icone.svg" alt="" className="connexion-logo" />
      <h1>Collecteur</h1>
      <p className="discret">Commune des Lacs 1 · Aného</p>
      {message && <p className="ok-texte">{message}</p>}
      <form
        onSubmit={async (ev) => {
          ev.preventDefault()
          if (!navigator.onLine) { setErreur('La première connexion demande du réseau'); return }
          setEnCours(true); setErreur('')
          try { onConnecte(await serveur.seConnecter(email, mdp)) }
          catch (e) { setErreur((e as Error).message) }
          finally { setEnCours(false) }
        }}
      >
        <label>Adresse de connexion<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Mot de passe<input type="password" autoComplete="current-password" value={mdp} onChange={(e) => setMdp(e.target.value)} required /></label>
        {erreur && <p className="erreur">{erreur}</p>}
        <button className="principal" disabled={enCours}>{enCours ? 'Connexion…' : 'Se connecter'}</button>
      </form>
      <p className="discret petit">Les comptes sont créés par la régie des recettes.</p>
    </div>
  )
}

/* ---------------- Accueil et recherche ---------------- */
function Accueil(props: {
  synchro?: string; attente: number; enCours: boolean
  onOuvrir: (id: string) => void; onRetards: () => void; onCaisse: () => void; onSynchro: () => void; onDeconnexion: () => void
}) {
  const [tous, setTous] = useState<Contribuable[]>([])
  const [q, setQ] = useState('')
  useEffect(() => { void local.tousContribuables().then(setTous) }, [])

  const resultats = useMemo(() => {
    const n = serveur.normaliser(q)
    if (!n) return []
    const mots = n.split(' ')
    return tous.filter((c) => mots.every((m) => c.recherche.includes(m))).slice(0, 40)
  }, [q, tous])

  return (
    <section>
      <input
        className="recherche" type="search" placeholder="Nom, n° de boutique, téléphone…"
        value={q} onChange={(e) => setQ(e.target.value)} autoFocus
      />
      {q && resultats.length === 0 && <p className="vide">Aucun contribuable trouvé sur ce téléphone.</p>}
      <ul className="liste">
        {resultats.map((c) => (
          <li key={c.id}>
            <button className="ligne" onClick={() => props.onOuvrir(c.id)}>
              <span className="ligne-titre">{c.nom}</span>
              <span className="ligne-sous">{c.identifiant}{c.biens[0] ? ` · ${c.biens[0]}` : ''}</span>
            </button>
          </li>
        ))}
      </ul>

      {!q && (
        <>
          <div className="grille-actions">
            <button className="tuile" onClick={props.onRetards}>Retards<span>à relancer</span></button>
            <button className="tuile" onClick={props.onCaisse}>Ma caisse<span>aujourd'hui</span></button>
          </div>
          <div className="carte">
            <p><strong>{tous.length}</strong> contribuables sur ce téléphone</p>
            <p className="discret">Dernière mise à jour : {props.synchro ? dateHeure(props.synchro) : 'jamais'}</p>
            {props.attente > 0 && <p className="attention">{props.attente} encaissement(s) à envoyer</p>}
            <button className="secondaire" onClick={props.onSynchro} disabled={props.enCours}>
              {props.enCours ? 'Synchronisation…' : 'Synchroniser maintenant'}
            </button>
          </div>
          <button className="lien" onClick={props.onDeconnexion}>Se déconnecter</button>
        </>
      )}
    </section>
  )
}

/* ---------------- Fiche contribuable ---------------- */
function useResteLocal(avis: Avis[]) {
  const [restes, setRestes] = useState<Record<string, number>>({})
  useEffect(() => {
    ;(async () => {
      const enc = await local.encaissements()
      const r: Record<string, number> = {}
      for (const a of avis) r[a.avis_id] = await serveur.resteLocal(a, enc)
      setRestes(r)
    })()
  }, [avis])
  return restes
}

function Fiche({ id, onRetour, onEncaisser }: { id: string; onRetour: () => void; onEncaisser: (avisId: string) => void }) {
  const [c, setC] = useState<Contribuable>()
  const [avis, setAvis] = useState<Avis[]>([])
  useEffect(() => {
    void local.contribuable(id).then(setC)
    void local.avisDe(id).then((l) => setAvis(l.sort((a, b) => a.date_echeance.localeCompare(b.date_echeance))))
  }, [id])
  const restes = useResteLocal(avis)
  const total = Object.values(restes).reduce((s, n) => s + Math.max(n, 0), 0)

  if (!c) return <p className="vide">Contribuable introuvable sur ce téléphone.</p>
  return (
    <section>
      <button className="retour" onClick={onRetour}>← Retour</button>
      <div className="carte">
        <h2>{c.nom}</h2>
        <p className="discret">{c.identifiant}{c.canton ? ` · ${c.canton}` : ''}</p>
        {c.biens.map((b) => <p key={b}>{b}</p>)}
        {c.telephone && (
          <div className="boutons-ligne">
            <a className="secondaire" href={`tel:${telephoneLien(c.telephone)}`}>Appeler</a>
            <span className="discret">{c.telephone}</span>
          </div>
        )}
      </div>

      <h3>Reste à payer : {montant(total)}</h3>
      {avis.length === 0 && <p className="vide">Aucun avis en cours : contribuable à jour.</p>}
      <ul className="liste">
        {avis.map((a) => {
          const reste = restes[a.avis_id] ?? a.montant_du + a.penalite - a.montant_paye
          const solde = reste <= 0
          return (
            <li key={a.avis_id} className={`avis ${solde ? 'solde' : a.statut}`}>
              <div className="avis-entete">
                <span className="badge">{solde ? 'Payé sur ce téléphone' : libelleStatut[a.statut]}</span>
                <span className="discret">échéance {date(a.date_echeance)}</span>
              </div>
              <p className="avis-libelle">{a.libelle}</p>
              <p>
                Dû {montant(a.montant_du)}{a.penalite > 0 ? ` + pénalité ${montant(a.penalite)}` : ''}
                {' · '}reste <strong>{montant(Math.max(reste, 0))}</strong>
              </p>
              {!solde && <button className="principal" onClick={() => onEncaisser(a.avis_id)}>Encaisser</button>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/* ---------------- Encaissement ---------------- */
function Encaisser(props: { profil: Profil; contribuableId: string; avisId: string; onAnnuler: () => void; onFait: (e: Encaissement) => void }) {
  const [c, setC] = useState<Contribuable>()
  const [a, setA] = useState<Avis>()
  const [reste, setReste] = useState(0)
  const [saisie, setSaisie] = useState('')
  const [confirmer, setConfirmer] = useState(false)
  const [enCours, setEnCours] = useState(false)

  useEffect(() => {
    ;(async () => {
      const ctb = await local.contribuable(props.contribuableId)
      const av = (await local.avisDe(props.contribuableId)).find((x) => x.avis_id === props.avisId)
      setC(ctb); setA(av)
      if (av) { const r = await serveur.resteLocal(av); setReste(r); setSaisie(String(Math.max(r, 0))) }
    })()
  }, [props.contribuableId, props.avisId])

  const valeur = Number(saisie.replace(/\s/g, ''))
  const invalide = !Number.isInteger(valeur) || valeur <= 0
  const tropPercu = !invalide && valeur > reste

  if (!c || !a) return <p className="vide">Chargement…</p>
  return (
    <section>
      <button className="retour" onClick={props.onAnnuler}>← Annuler</button>
      <div className="carte">
        <h2>{c.nom}</h2>
        <p className="avis-libelle">{a.libelle}</p>
        <p>Reste à payer : <strong>{montant(reste)}</strong></p>
      </div>

      {!confirmer ? (
        <>
          <label className="champ-montant">Montant reçu en espèces (FCFA)
            <input inputMode="numeric" pattern="[0-9 ]*" value={saisie} onChange={(e) => setSaisie(e.target.value.replace(/[^\d ]/g, ''))} />
          </label>
          {tropPercu && <p className="erreur">Le montant dépasse le reste à payer ({montant(reste)}).</p>}
          <button className="principal" disabled={invalide || tropPercu} onClick={() => setConfirmer(true)}>Continuer</button>
        </>
      ) : (
        <div className="carte confirmation">
          <p>Je confirme avoir reçu</p>
          <p className="gros">{montant(valeur)}</p>
          <p>en espèces de <strong>{c.nom}</strong></p>
          <button
            className="principal" disabled={enCours}
            onClick={async () => {
              setEnCours(true)
              const e = await serveur.encaisser({ profil: props.profil, avis: a, contribuable: c, montant: valeur })
              props.onFait(e)
            }}
          >{enCours ? 'Enregistrement…' : 'Confirmer et émettre le reçu'}</button>
          <button className="lien" onClick={() => setConfirmer(false)} disabled={enCours}>Modifier le montant</button>
        </div>
      )}
    </section>
  )
}

/* ---------------- Reçu ---------------- */
function Recu({ profil, clientId, onRetour }: { profil: Profil; clientId: string; onRetour: () => void }) {
  const [e, setE] = useState<Encaissement>()
  useEffect(() => { void local.encaissements().then((l) => setE(l.find((x) => x.client_id === clientId))) }, [clientId])
  if (!e) return <p className="vide">Chargement…</p>
  const definitif = e.etat === 'synchronise' && !!e.numero_recu
  const texte = texteRecu(e, profil)

  return (
    <section>
      <div className={`recu ${definitif ? 'definitif' : 'provisoire'}`}>
        <p className="recu-type">{definitif ? 'Reçu' : 'Reçu provisoire'}</p>
        <p className="recu-numero">{definitif ? e.numero_recu : e.numero_provisoire}</p>
        <p className="gros">{montant(e.montant)}</p>
        <p>reçus en espèces de <strong>{e.contribuable_nom}</strong></p>
        <p className="discret">{e.libelle}</p>
        <p className="discret">{dateHeure(e.encaisse_le)} · agent {profil.code_agent}</p>
        {definitif && <p className="discret petit">Provisoire {e.numero_provisoire}</p>}
        {!definitif && <p className="attention petit">Sera envoyé à la mairie au retour du réseau.</p>}
        {e.anomalie && <p className="attention">À régulariser par la régie : {e.anomalie}</p>}
        {e.etat === 'erreur' && <p className="erreur">Refusé par le serveur : {e.erreur}. Signalez le à la régie.</p>}
      </div>
      <a className="principal" href={lienSms(e.telephone, texte)}>Envoyer le reçu par SMS</a>
      <button className="secondaire" onClick={onRetour}>Terminé</button>
    </section>
  )
}

/* ---------------- Retards ---------------- */
function Retards({ onRetour, onOuvrir }: { onRetour: () => void; onOuvrir: (id: string) => void }) {
  const [lignes, setLignes] = useState<{ c: Contribuable; reste: number; jours: number }[]>([])
  useEffect(() => {
    ;(async () => {
      const [avis, enc, ctbs] = await Promise.all([local.tousAvis(), local.encaissements(), local.tousContribuables()])
      const parC = new Map<string, { reste: number; jours: number }>()
      for (const a of avis.filter((x) => x.statut === 'en_retard')) {
        const r = await serveur.resteLocal(a, enc)
        if (r <= 0) continue
        const v = parC.get(a.contribuable_id) ?? { reste: 0, jours: 0 }
        parC.set(a.contribuable_id, { reste: v.reste + r, jours: Math.max(v.jours, a.jours_retard) })
      }
      const index = new Map(ctbs.map((c) => [c.id, c]))
      setLignes([...parC.entries()].filter(([id]) => index.has(id))
        .map(([id, v]) => ({ c: index.get(id)!, ...v })).sort((x, y) => y.reste - x.reste))
    })()
  }, [])
  const total = lignes.reduce((s, l) => s + l.reste, 0)

  return (
    <section>
      <button className="retour" onClick={onRetour}>← Retour</button>
      <h2>Retards</h2>
      <p className="discret">{lignes.length} contribuable(s) · {montant(total)} en retard</p>
      <ul className="liste">
        {lignes.map(({ c, reste, jours }) => (
          <li key={c.id} className="retard">
            <button className="ligne" onClick={() => onOuvrir(c.id)}>
              <span className="ligne-titre">{c.nom}</span>
              <span className="ligne-sous">{montant(reste)} · {jours} jour(s) de retard</span>
            </button>
            {c.telephone && (
              <a className="secondaire petit-bouton"
                 href={lienSms(c.telephone, `Commune des Lacs 1. Rappel : ${montant(reste)} restent à payer (${c.identifiant}). Merci de régler auprès du collecteur ou de la régie.`)}>
                Rappel SMS
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/* ---------------- Caisse du jour ---------------- */
function Caisse({ profil, onRetour, onRecu }: { profil: Profil; onRetour: () => void; onRecu: (id: string) => void }) {
  const [liste, setListe] = useState<Encaissement[]>([])
  const [jour, setJour] = useState(jourLome(new Date().toISOString()))
  useEffect(() => { void local.encaissements().then(setListe) }, [])
  const duJour = liste.filter((e) => jourLome(e.encaisse_le) === jour)
  const total = duJour.reduce((s, e) => s + e.montant, 0)
  const nonEnvoyes = duJour.filter((e) => e.etat !== 'synchronise').length

  return (
    <section>
      <button className="retour" onClick={onRetour}>← Retour</button>
      <h2>Ma caisse</h2>
      <label className="champ-date">Jour<input type="date" value={jour} onChange={(e) => setJour(e.target.value)} /></label>
      <div className="carte">
        <p className="gros">{montant(total)}</p>
        <p>{duJour.length} encaissement(s) en espèces · agent {profil.code_agent}</p>
        {nonEnvoyes > 0
          ? <p className="attention">{nonEnvoyes} pas encore envoyé(s) à la mairie</p>
          : duJour.length > 0 && <p className="ok-texte">Tout est envoyé à la mairie</p>}
        <p className="discret petit">Ce montant doit être remis à la régie.</p>
      </div>
      <ul className="liste">
        {duJour.map((e) => (
          <li key={e.client_id}>
            <button className="ligne" onClick={() => onRecu(e.client_id)}>
              <span className="ligne-titre">{montant(e.montant)} · {e.contribuable_nom}</span>
              <span className="ligne-sous">
                {heure(e.encaisse_le)} · {e.etat === 'synchronise' ? e.numero_recu : e.etat === 'erreur' ? 'refusé, voir la régie' : `provisoire ${e.numero_provisoire}`}
                {e.anomalie ? ' · à régulariser' : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
