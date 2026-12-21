// Lu au tout premier chargement, avant que Supabase ne nettoie l'adresse :
// indique si la page a été ouverte depuis un e-mail d'invitation ou de mot de passe oublié.
const hash = new URLSearchParams(window.location.hash.slice(1))
const query = new URLSearchParams(window.location.search)

export const typeLien: 'invite' | 'recovery' | null = (() => {
  const t = hash.get('type') ?? query.get('type')
  return t === 'invite' || t === 'recovery' ? t : null
})()

// Lien expiré ou déjà utilisé
export const erreurLien: string | null = (() => {
  const code = hash.get('error_code') ?? query.get('error_code')
  if (!code) return null
  if (code === 'otp_expired') return "Ce lien a expiré ou a déjà été utilisé. Demandez à la régie de vous en renvoyer un."
  return hash.get('error_description') ?? query.get('error_description') ?? 'Lien invalide'
})()
