// Création d'un compte agent et réinitialisation de son mot de passe.
// Seule partie du logiciel qui utilise la clé d'administration : elle reste sur le serveur.
// L'appelant est vérifié ici (jeton de session, puis rôle maire ou finance dans sa commune).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (corps: unknown, statut = 200) =>
  new Response(JSON.stringify(corps), { status: statut, headers: { ...cors, "Content-Type": "application/json" } });
const refus = (erreur: string) => json({ ok: false, erreur });

const ROLES = ["maire", "finance", "regie", "receveur", "collecteur", "comite"];

// Mot de passe provisoire : 10 caractères sans lettres ni chiffres ambigus (pas de 0/O, 1/l/I)
function motDePasseProvisoire() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const octets = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(octets, (o) => alphabet[o % alphabet.length]).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: true, service: "gerer-agents" });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Qui appelle ?
  const jeton = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jeton) return json({ ok: false, erreur: "Non connecté" }, 401);
  const { data: u, error: errU } = await admin.auth.getUser(jeton);
  if (errU || !u?.user) return json({ ok: false, erreur: "Session invalide ou expirée" }, 401);

  const { data: moi } = await admin.from("agents").select("id, commune_id, role, actif").eq("id", u.user.id).maybeSingle();
  if (!moi || !moi.actif || !["maire", "finance"].includes(moi.role)) {
    return json({ ok: false, erreur: "Accès refusé : réservé au maire et au service finance" }, 403);
  }

  let corps: Record<string, unknown>;
  try { corps = await req.json(); } catch { return refus("Demande illisible"); }

  // 2. Créer un agent
  if (corps.action === "creer") {
    const email = String(corps.email ?? "").trim().toLowerCase();
    const nom = String(corps.nom ?? "").trim();
    const telephone = String(corps.telephone ?? "").trim() || null;
    const role = String(corps.role ?? "");
    const code = String(corps.code_agent ?? "").trim().toUpperCase() || null;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return refus("Adresse e-mail invalide");
    if (nom.length < 3) return refus("Nom obligatoire");
    if (!ROLES.includes(role)) return refus("Rôle inconnu");
    if (["collecteur", "regie"].includes(role) && !code) return refus("Un code agent est obligatoire pour un collecteur ou la régie");
    if (code && !/^[A-Z0-9]{2,6}$/.test(code)) return refus("Code agent : 2 à 6 lettres ou chiffres");
    if (code) {
      const { data: pris } = await admin.from("agents").select("id").eq("commune_id", moi.commune_id).eq("code_agent", code).maybeSingle();
      if (pris) return refus("Ce code agent est déjà utilisé");
    }

    const provisoire = motDePasseProvisoire();
    const { data: cree, error: errC } = await admin.auth.admin.createUser({ email, password: provisoire, email_confirm: true });
    if (errC || !cree?.user) {
      return refus(/already|exists|registered/i.test(errC?.message ?? "") ? "Un compte existe déjà avec cette adresse" : "Création impossible : " + (errC?.message ?? "erreur inconnue"));
    }
    const { error: errA } = await admin.from("agents").insert({
      id: cree.user.id, commune_id: moi.commune_id, nom, telephone, role, code_agent: code, email, doit_changer_mdp: true,
    });
    if (errA) {
      await admin.auth.admin.deleteUser(cree.user.id); // ne pas laisser un compte sans agent
      return refus("Création impossible : " + errA.message);
    }
    await admin.from("journal").insert({
      commune_id: moi.commune_id, agent_id: moi.id, action: "creation_agent", objet: "agents", objet_id: cree.user.id,
      details: { nom, role, code_agent: code },
    });
    return json({ ok: true, agent_id: cree.user.id, mot_de_passe_provisoire: provisoire });
  }

  // 3. Nouveau mot de passe provisoire
  if (corps.action === "reinitialiser") {
    const agentId = String(corps.agent_id ?? "");
    if (agentId === moi.id) return refus("Pour votre propre compte, utilisez le lien « mot de passe oublié »");
    const { data: cible } = await admin.from("agents").select("id, nom, commune_id").eq("id", agentId).maybeSingle();
    if (!cible || cible.commune_id !== moi.commune_id) return refus("Agent introuvable");

    const provisoire = motDePasseProvisoire();
    const { error: errM } = await admin.auth.admin.updateUserById(agentId, { password: provisoire });
    if (errM) return refus("Réinitialisation impossible : " + errM.message);
    await admin.from("agents").update({ doit_changer_mdp: true }).eq("id", agentId);
    await admin.from("journal").insert({
      commune_id: moi.commune_id, agent_id: moi.id, action: "reinitialisation_mdp", objet: "agents", objet_id: agentId, details: { nom: cible.nom },
    });
    return json({ ok: true, agent_id: agentId, mot_de_passe_provisoire: provisoire });
  }

  return refus("Action inconnue");
});
