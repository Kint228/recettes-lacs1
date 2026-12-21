"""Espace contribuable : identifiant + code, consultation seule. Faux serveur Supabase."""
import json, re, sys
from playwright.sync_api import sync_playwright

appels = []
SITUATION = {"ok": True, "commune": "Commune des Lacs 1", "identifiant": "L1-000004", "nom": "DÉMO Yao Dossou", "biens": ["DÉMO Kiosques de Glidji n° K04"], "reste_total": 2500,
  "avis": [{"libelle": "Location de boutiques et salles communales — DÉMO Kiosques de Glidji n° K04 — 12/2026", "periode_debut": "2026-12-01", "date_echeance": "2026-12-05", "montant_du": 5000, "penalite": 0, "montant_paye": 2500, "reste": 2500, "statut": "en_retard"},
           {"libelle": "Location de boutiques et salles communales — DÉMO Kiosques de Glidji n° K04 — 11/2026", "periode_debut": "2026-11-01", "date_echeance": "2026-11-05", "montant_du": 5000, "penalite": 0, "montant_paye": 5000, "reste": 0, "statut": "solde"}],
  "paiements": [{"numero_recu": "L1-2026-000011", "paye_le": "2026-12-02T14:00:00Z", "montant": 2500, "canal": "mobile_money", "avis": "Location — K04 — 12/2026"},
                {"numero_recu": "L1-2026-000004", "paye_le": "2026-11-03T13:00:00Z", "montant": 5000, "canal": "especes", "avis": "Location — K04 — 11/2026"}]}
def serveur(route):
    r = route.request
    h = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*"}
    if r.method == "OPTIONS": return route.fulfill(status=200, headers=h)
    if "/rpc/consulter_contribuable" in r.url:
        p = json.loads(r.post_data); appels.append((p, r.headers.get("authorization", "")))
        corps = SITUATION if p["p_code"] == "483920" else {"ok": False, "erreur": "Identifiant ou code incorrect."}
        return route.fulfill(status=200, content_type="application/json", headers=h, body=json.dumps(corps))
    print("non prévu", r.url); return route.fulfill(status=404, headers=h, body="{}")
res = []
def ok(n, c, d=""): res.append(bool(c)); print(("OK   " if c else "ÉCHEC ") + n + (f" ({d})" if d else ""))
with sync_playwright() as p:
    nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-proxy-server"])
    ctx = nav.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, locale="fr-FR")
    ctx.route(re.compile(r"https://huvrnvnvkxqiduihbugq\.supabase\.co/.*"), serveur)
    page = ctx.new_page(); erreurs = []; page.on("pageerror", lambda e: erreurs.append(str(e)))
    page.goto("http://localhost:4173/contribuable.html"); page.wait_for_selector("text=Mes taxes")
    page.screenshot(path="tests/captures/c1_connexion.png")
    page.fill("input[placeholder='L1-000123']", "L1-000004"); page.fill("input[type=password]", "12ab3")
    ok("le code n'accepte que des chiffres", page.input_value("input[type=password]") == "123")
    ok("bouton bloqué tant que le code n'a pas 6 chiffres", page.is_disabled("button.principal"))
    page.fill("input[type=password]", "000000"); page.click("button.principal"); page.wait_for_selector(".erreur")
    ok("mauvais code : message, pas de données", "incorrect" in page.inner_text(".erreur") and "Yao" not in page.inner_text("body"))
    page.fill("input[type=password]", "483920"); page.click("button.principal"); page.wait_for_selector("text=Reste à payer")
    page.screenshot(path="tests/captures/c2_situation.png", full_page=True)
    t = page.inner_text("body")
    ok("situation affichée", "DÉMO Yao Dossou" in t and "2 500 F" in t and "L1-2026-000011" in t and "Avis soldés" in t)
    ok("appel fait sans compte (clé publique seulement)", "sb_publishable" in appels[-1][1], appels[-1][1][:30])
    ok("aucun bouton d'action (lecture seule)", page.locator("main button").count() == 0)
    stock = page.evaluate("JSON.stringify(Object.assign({}, localStorage, sessionStorage))")
    ok("identifiant et code non gardés sur le téléphone", "483920" not in stock and "L1-000004" not in stock, stock[:60])
    page.click("text=Quitter"); page.wait_for_selector("text=Voir ma situation")
    ok("après Quitter : code effacé", page.input_value("input[type=password]") == "")
    page.reload(); page.wait_for_selector("text=Voir ma situation")
    ok("après rechargement : il faut ressaisir le code", "Yao" not in page.inner_text("body"))
    ok("aucune erreur JavaScript", not erreurs, "; ".join(erreurs))
    nav.close()
print(f"{sum(res)}/{len(res)} vérifications réussies"); sys.exit(0 if all(res) else 1)
