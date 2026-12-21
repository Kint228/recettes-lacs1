import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'

// Écran affiché après un clic sur un lien d'invitation ou de mot de passe oublié.
export default function ChoisirMotDePasse({ client, invitation, onFait, classeBouton }: {
  client: SupabaseClient; invitation: boolean; onFait: () => void; classeBouton: string
}) {
  const [mdp, setMdp] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)
  const trop_court = mdp.length > 0 && mdp.length < 8
  const different = confirmation.length > 0 && confirmation !== mdp

  return (
    <form
      className="choix-mdp"
      onSubmit={async (e) => {
        e.preventDefault()
        if (mdp.length < 8 || mdp !== confirmation) return
        setEnCours(true); setErreur('')
        const { error } = await client.auth.updateUser({ password: mdp })
        setEnCours(false)
        if (error) { setErreur(error.message.includes('different from the old') ? 'Choisissez un mot de passe différent de l\'ancien.' : error.message); return }
        // Retirer le jeton de l'adresse pour qu'un rechargement ne rouvre pas cet écran
        window.history.replaceState(null, '', window.location.pathname)
        onFait()
      }}
    >
      <h1>{invitation ? 'Bienvenue' : 'Nouveau mot de passe'}</h1>
      <p className="discret">{invitation ? 'Choisissez le mot de passe de votre compte. Vous seul le connaîtrez.' : 'Choisissez votre nouveau mot de passe.'}</p>
      <label>Mot de passe (8 caractères minimum)
        <input type="password" autoComplete="new-password" value={mdp} onChange={(e) => setMdp(e.target.value)} required minLength={8} autoFocus />
      </label>
      {trop_court && <p className="erreur">8 caractères minimum.</p>}
      <label>Confirmer le mot de passe
        <input type="password" autoComplete="new-password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} required />
      </label>
      {different && <p className="erreur">Les deux mots de passe ne sont pas identiques.</p>}
      {erreur && <p className="erreur">{erreur}</p>}
      <button className={classeBouton} disabled={enCours || mdp.length < 8 || mdp !== confirmation}>
        {enCours ? 'Enregistrement…' : 'Enregistrer mon mot de passe'}
      </button>
    </form>
  )
}
