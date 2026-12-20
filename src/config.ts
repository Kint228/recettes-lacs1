// Projet Supabase de démonstration « aneho-taxes-demo ».
// La clé publiable peut figurer dans l'application : les droits réels sont fixés
// par les règles d'accès (RLS) et les fonctions de la base, pas par cette clé.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL ?? 'https://huvrnvnvkxqiduihbugq.supabase.co'
export const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_KEY ?? 'sb_publishable_vbu7e1Su74FKp4uxap219Q_5uLbkOZQ'

// Délai au delà duquel un appel réseau est considéré comme perdu (réseau faible)
export const DELAI_RESEAU_MS = 10000
