"""Test de bout en bout de l'application collecteur, avec un faux serveur Supabase.

Le faux serveur imite les réponses de la base (connexion, profil, référentiel,
synchroniser_encaissement idempotent). Usage : npm run build && npm run preview,
puis python3 tests/e2e.py
"""
import base64, json, re, sys, time, uuid
from pathlib import Path
from playwright.sync_api import sync_playwright, Route

ICI = Path(__file__).parent
CAPTURES = ICI / "captures"; CAPTURES.mkdir(exist_ok=True)
DONNEES = json.loads((ICI / "donnees_demo.json").read_text())
URL_APP = "http://localhost:4173/"

etat = {"recu": 11, "paiements": {}, "appels_sync": 0, "refuser_reseau": False}
avis = {a["avis_id"]: dict(a) for a in DONNEES["avis"]}

def jwt():
    entete = base64.urlsafe_b64encode(b'{"alg":"HS256","typ":"JWT"}').rstrip(b"=").decode()
    corps = base64.urlsafe_b64encode(json.dumps({"sub": "u-test", "role": "authenticated", "exp": int(time.time()) + 3600}).encode()).rstrip(b"=").decode()
    return f"{entete}.{corps}.signature"

def repondre(route: Route, corps, statut=200):
    route.fulfill(status=statut, content_type="application/json", body=json.dumps(corps),
                  headers={"access-control-allow-origin": "*", "content-range": "0-*/*"})

def faux_supabase(route: Route):
    req = route.request
    url = req.url
    if req.method == "OPTIONS":
        return route.fulfill(status=200, headers={"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*"})
    if "/auth/v1/token" in url:
        corps = json.loads(req.post_data or "{}")
        if corps.get("password") != "bon-mot-de-passe":
            return repondre(route, {"error": "invalid_grant", "error_description": "Invalid login credentials", "msg": "Invalid login credentials"}, 400)
        return repondre(route, {"access_token": jwt(), "token_type": "bearer", "expires_in": 3600, "expires_at": int(time.time()) + 3600,
                                "refresh_token": "r", "user": {"id": "u-test", "aud": "authenticated", "role": "authenticated", "email": corps.get("email")}})
    if "/auth/v1/logout" in url:
        return route.fulfill(status=204)
    if "/auth/v1/user" in url:
        return repondre(route, {"id": "u-test", "aud": "authenticated", "role": "authenticated"})
    if "/rpc/mon_profil" in url:
        return repondre(route, [{"agent_id": "u-test", "nom": "Kodjo Test", "role": "collecteur", "code_agent": "C01",
                                 "commune_id": "c", "commune": "Commune des Lacs 1", "code_commune": "L1"}])
    if "/rest/v1/contribuables" in url:
        return repondre(route, DONNEES["contribuables"])
    if "/rest/v1/assujettissements" in url:
        return repondre(route, DONNEES["assujettissements"])
    if "/rest/v1/v_situation_avis" in url:
        return repondre(route, [a for a in avis.values() if a["statut"] != "solde"])
    if "/rpc/synchroniser_encaissement" in url:
        etat["appels_sync"] += 1
        p = json.loads(req.post_data)
        if p["p_client_id"] in etat["paiements"]:
            r = etat["paiements"][p["p_client_id"]]
            return repondre(route, [{**r, "deja_enregistre": True}])
        a = avis.get(p["p_avis_id"])
        if not a:
            return repondre(route, {"code": "P0001", "message": "Avis introuvable"}, 400)
        reste = a["montant_du"] + a["penalite"] - a["montant_paye"]
        anomalie = f"Trop perçu de {p['p_montant'] - reste} FCFA" if p["p_montant"] > reste else None
        etat["recu"] += 1
        a["montant_paye"] += p["p_montant"]
        if a["montant_paye"] >= a["montant_du"] + a["penalite"]:
            a["statut"] = "solde"
        r = {"paiement_id": str(uuid.uuid4()), "numero_recu": f"L1-2026-{etat['recu']:06d}",
             "numero_provisoire": p["p_numero_provisoire"], "anomalie": anomalie}
        etat["paiements"][p["p_client_id"]] = r
        return repondre(route, [{**r, "deja_enregistre": False}])
    print("Requête non prévue :", req.method, url)
    return repondre(route, {"message": "inconnu"}, 404)

resultats = []
def verifier(nom, condition, detail=""):
    resultats.append((nom, bool(condition), detail))
    print(("OK   " if condition else "ÉCHEC ") + nom + (f" ({detail})" if detail else ""))

def capture(page, nom):
    page.screenshot(path=str(CAPTURES / f"{nom}.png"))

with sync_playwright() as p:
    nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-proxy-server"])
    ctx = nav.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, locale="fr-FR")
    ctx.route(re.compile(r"https://huvrnvnvkxqiduihbugq\.supabase\.co/.*"), faux_supabase)
    page = ctx.new_page()
    erreurs_js = []
    page.on("pageerror", lambda e: erreurs_js.append(str(e)))

    page.goto(URL_APP); page.wait_for_selector("text=Se connecter")
    capture(page, "01_connexion")

    # Mauvais mot de passe
    page.fill("input[type=email]", "collecteur@lacs1.test")
    page.fill("input[type=password]", "faux")
    page.click("button.principal")
    page.wait_for_selector(".erreur")
    verifier("mauvais mot de passe refusé", "incorrect" in page.inner_text(".erreur"), page.inner_text(".erreur"))

    page.fill("input[type=password]", "bon-mot-de-passe")
    page.click("button.principal")
    page.wait_for_selector("text=contribuables sur ce téléphone")
    page.wait_for_function("document.body.innerText.includes('10') && document.body.innerText.includes('contribuables sur ce téléphone')")
    verifier("connexion et téléchargement", "10" in page.inner_text(".carte"), page.inner_text(".carte").split("\n")[0])
    capture(page, "02_accueil")

    # Recherche par nom sans accent et par numéro de kiosque
    page.fill("input.recherche", "afi mensah")
    page.wait_for_selector(".ligne")
    verifier("recherche par nom", page.locator(".ligne").count() == 1)
    page.fill("input.recherche", "k03")
    page.wait_for_selector(".ligne")
    verifier("recherche par n° de kiosque", "K03" in page.inner_text(".liste"), page.inner_text(".liste").replace("\n", " "))
    page.fill("input.recherche", "afi")
    page.click(".ligne"); page.wait_for_selector("text=Reste à payer")
    verifier("contribuable à jour : message clair", "contribuable à jour" in page.inner_text("main"))
    page.click("text=← Retour")
    page.fill("input.recherche", "sena")
    capture(page, "03_recherche")
    page.click(".ligne")
    page.wait_for_selector("text=Reste à payer")
    capture(page, "04_fiche")
    nb_avis = page.locator("li.avis").count()
    verifier("fiche : avis non soldés affichés", nb_avis >= 1, f"{nb_avis} avis")

    # Encaissement en ligne
    page.locator("li.avis button.principal").first.click()
    page.wait_for_selector(".champ-montant")
    reste = int(re.sub(r"\D", "", page.input_value(".champ-montant input")))
    page.fill(".champ-montant input", str(reste + 1000))
    verifier("trop perçu bloqué à la saisie", page.locator(".erreur").count() == 1 and page.is_disabled("button.principal"))
    page.fill(".champ-montant input", str(reste))
    capture(page, "05_saisie")
    page.click("button.principal")
    page.wait_for_selector(".confirmation")
    capture(page, "06_confirmation")
    page.click(".confirmation button.principal")
    page.wait_for_selector(".recu")
    capture(page, "07_recu_definitif")
    verifier("en ligne : reçu définitif", "L1-2026-" in page.inner_text(".recu-numero"), page.inner_text(".recu-numero"))
    lien = page.get_attribute("a.principal", "href")
    verifier("lien SMS vers le contribuable", lien.startswith("sms:+22800000009?body="), lien[:40])
    page.click("text=Terminé")

    # Coupure du réseau : encaissement hors connexion
    ctx.set_offline(True)
    page.wait_for_selector(".etat-reseau.hors")
    page.fill("input.recherche", "yao")
    page.click(".ligne")
    page.wait_for_selector("text=Reste à payer")
    page.locator("li.avis button.principal").first.click()
    page.wait_for_selector(".champ-montant")
    page.fill(".champ-montant input", "2000")
    page.click("button.principal")
    page.click(".confirmation button.principal")
    page.wait_for_selector(".recu.provisoire")
    capture(page, "08_recu_provisoire")
    num_prov = page.inner_text(".recu-numero")
    verifier("hors ligne : reçu provisoire", re.match(r"P-C01-[A-Z0-9]{3}-0002$", num_prov), num_prov)
    page.click("text=Terminé")
    verifier("pastille : 1 encaissement en attente", page.inner_text(".pastille") == "1")

    # Reste diminué localement
    page.fill("input.recherche", "yao"); page.click(".ligne"); page.wait_for_selector("text=Reste à payer")
    capture(page, "09_fiche_apres_hors_ligne")
    verifier("hors ligne : reste diminué sur le téléphone", "reste 500 F" in page.inner_text("main"), page.inner_text("li.avis").replace("\n"," "))
    page.click("text=← Retour")

    # Rechargement de l'application sans réseau (service worker)
    page.reload(); page.wait_for_selector("text=contribuables sur ce téléphone", timeout=15000)
    verifier("l'application se rouvre sans réseau", page.locator(".etat-reseau.hors").count() == 1)
    verifier("l'encaissement attend toujours après réouverture", page.inner_text(".pastille") == "1")

    # Retour du réseau : synchronisation automatique
    avant = etat["appels_sync"]
    ctx.set_offline(False)
    page.wait_for_function("!document.querySelector('.pastille')", timeout=20000)
    verifier("retour du réseau : envoi automatique", etat["appels_sync"] == avant + 1)

    # Ma caisse
    page.click("text=Ma caisse")
    page.wait_for_selector("text=encaissement(s) en espèces")
    capture(page, "10_caisse")
    texte = page.inner_text("main")
    verifier("caisse : 2 encaissements, tout envoyé", "2 encaissement(s)" in texte and "Tout est envoyé" in texte)
    verifier("caisse : le provisoire a reçu son numéro définitif", "provisoire" not in texte.split("Tout est envoyé")[1])
    page.click("text=← Retour")

    # Renvoi du même encaissement : pas de doublon côté serveur
    nb_paiements = len(etat["paiements"])
    page.evaluate("""async () => {
      const req = indexedDB.open('collecteur-lacs1');
      await new Promise(r => req.onsuccess = r);
      const db = req.result; const tx = db.transaction('encaissements', 'readwrite');
      const st = tx.objectStore('encaissements'); const all = await new Promise(r => { const g = st.getAll(); g.onsuccess = () => r(g.result) });
      for (const e of all) { e.etat = 'en_attente'; st.put(e) }
      await new Promise(r => tx.oncomplete = r);
    }""")
    page.click(".etat-reseau"); page.wait_for_timeout(1500)
    verifier("renvoi des mêmes encaissements : aucun doublon", len(etat["paiements"]) == nb_paiements, f"{len(etat['paiements'])} paiements")

    # Retards
    page.click("text=Retards"); page.wait_for_selector("h2:has-text('Retards')")
    capture(page, "11_retards")
    verifier("liste des retards", page.locator("li.retard").count() >= 1, f"{page.locator('li.retard').count()} contribuables")
    page.click("text=← Retour")

    verifier("aucune erreur JavaScript", not erreurs_js, "; ".join(erreurs_js))
    nav.close()

echecs = [r for r in resultats if not r[1]]
print(f"\n{len(resultats) - len(echecs)}/{len(resultats)} vérifications réussies")
sys.exit(1 if echecs else 0)
