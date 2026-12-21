"""Test de l'interface de supervision avec un faux serveur Supabase, pour chaque rôle.
Usage : npm run build && npm run preview, puis python3 tests/e2e_supervision.py
"""
import base64, json, re, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright, Route

ICI = Path(__file__).parent
CAPTURES = ICI / "captures_supervision"; CAPTURES.mkdir(exist_ok=True)
D = json.loads((ICI / "donnees_supervision.json").read_text())
URL = "http://localhost:4173/supervision.html"
ROLES = {"maire@t": ("maire", "Me Alexis Test"), "finance@t": ("finance", "Chef finance Test"), "regie@t": ("regie", "Régisseur Test"),
         "comite@t": ("comite", "Membre comité Test"), "collecteur@t": ("collecteur", "Collecteur Test")}
etat = {"role": None, "appels": []}

def jwt():
    b = lambda o: base64.urlsafe_b64encode(json.dumps(o).encode()).rstrip(b"=").decode()
    return f"{b({'alg':'HS256'})}.{b({'sub':'u','role':'authenticated','exp':int(time.time())+3600})}.x"

def rep(route, corps, statut=200):
    route.fulfill(status=statut, content_type="application/json", body=json.dumps(corps), headers={"access-control-allow-origin": "*", "content-range": "0-*/*"})

def serveur(route: Route):
    r = route.request; u = r.url
    if r.method == "OPTIONS":
        return route.fulfill(status=200, headers={"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*"})
    if "/auth/v1/token" in u:
        email = json.loads(r.post_data)["email"]
        etat["role"] = ROLES.get(email)
        return rep(route, {"access_token": jwt(), "token_type": "bearer", "expires_in": 3600, "expires_at": int(time.time()) + 3600, "refresh_token": "r",
                           "user": {"id": "u", "aud": "authenticated", "role": "authenticated", "email": email}})
    if "/auth/v1/logout" in u: return route.fulfill(status=204)
    if "/rpc/mon_profil" in u:
        role, nom = etat["role"]
        return rep(route, [{"agent_id": "moi", "nom": nom, "role": role, "code_agent": "R01" if role == "regie" else None, "commune_id": "c", "commune": "Commune des Lacs 1", "code_commune": "L1"}])
    if "/rpc/" in u:
        nom = u.split("/rpc/")[1].split("?")[0]
        etat["appels"].append((nom, json.loads(r.post_data or "{}")))
        reponses = {"statistiques": D["stats"], "annuler_paiement": None, "traiter_anomalie": None, "generer_avis": 10, "appliquer_penalites": 7,
                    "enregistrer_versement": [{"versement_id": "v", "montant_attendu": 5000, "ecart": -500}],
                    "creer_contribuable": [{"contribuable_id": "n", "identifiant": "L1-000011"}],
                    "etat_acces_contribuable": [], "emettre_code_contribuable": "483920"}
        return rep(route, reponses.get(nom))
    for vue, cle in [("v_paiements_detail", "paiements"), ("v_situation_avis", "situation"), ("contribuables", "contribuables"),
                     ("cantons", "cantons"), ("types_recette", "recettes"), ("v_caisses", "caisses")]:
        if f"/rest/v1/{vue}?" in u:
            lignes = D[cle]
            if vue == "v_situation_avis":
                m = re.search(r"statut=eq\.(\w+)", u); lignes = [l for l in lignes if not m or l["statut"] == m.group(1)]
                m = re.search(r"contribuable_id=eq\.([\w-]+)", u); lignes = [l for l in lignes if not m or l["contribuable_id"] == m.group(1)]
            if vue == "v_paiements_detail":
                if "anomalie=not.is.null" in u: lignes = [l for l in lignes if l["anomalie"]]
                m = re.search(r"contribuable_id=eq\.([\w-]+)", u); lignes = [l for l in lignes if not m or l["contribuable_id"] == m.group(1)]
                m = re.search(r"jour=gte\.([\d-]+)", u); lignes = [l for l in lignes if not m or l["jour"] >= m.group(1)]
                m = re.search(r"jour=lte\.([\d-]+)", u); lignes = [l for l in lignes if not m or l["jour"] <= m.group(1)]
            if vue == "v_caisses":
                m = re.search(r"jour=gte\.([\d-]+)", u); lignes = [l for l in lignes if not m or l["jour"] >= m.group(1)]
            if r.method == "PATCH": lignes = [{"id": "x"}]
            return rep(route, lignes)
    if "/rest/v1/journal" in u:
        return rep(route, [{"id": 1, "action": "versement", "objet": "versements", "details": {"jour": "2026-11-03", "attendu": 20000, "verse": 19000}, "cree_le": "2026-11-03T18:00:00Z", "agents": {"nom": "Régisseur Test"}},
                           {"id": 2, "action": "paiement", "objet": "paiements", "details": {"recu": "L1-2026-000011", "montant": 7500, "canal": "mobile_money"}, "cree_le": "2026-12-02T14:00:00Z", "agents": None}])
    print("non prévu", r.method, u); return rep(route, [], 200)

res = []
def ok(nom, cond, det=""):
    res.append(bool(cond)); print(("OK   " if cond else "ÉCHEC ") + nom + (f" ({det})" if det else ""))

def connecter(page, email):
    page.goto(URL); page.wait_for_selector("text=Supervision des recettes")
    page.fill("input[type=email]", email); page.fill("input[type=password]", "x"); page.click("button.bouton-principal")

with sync_playwright() as p:
    nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-proxy-server"])
    def contexte():
        c = nav.new_context(viewport={"width": 1440, "height": 900}, locale="fr-FR", timezone_id="Africa/Lome")
        c.route(re.compile(r"https://huvrnvnvkxqiduihbugq\.supabase\.co/.*"), serveur); return c
    erreurs = []

    # ---- Service finance : tout voir, tout faire sauf les versements ----
    ctx = contexte(); page = ctx.new_page(); page.on("pageerror", lambda e: erreurs.append(str(e)))
    connecter(page, "finance@t"); page.wait_for_selector(".indicateur")
    page.fill(".sup-periode input", "2026-12"); page.wait_for_timeout(600)
    page.screenshot(path=str(CAPTURES / "01_tableau_de_bord.png"), full_page=True)
    t = page.inner_text("main")
    ok("tableau : taux de recouvrement", "19 %" in t, re.search(r"Taux de recouvrement\s+([^\n]+)", t).group(1))
    ok("tableau : encaissé du mois", "17 500 F" in t)
    menu = page.inner_text(".sup-nav")
    ok("finance voit Avis et Journal", "Avis et pénalités" in menu and "Journal" in menu)

    page.click("text=Encaissements"); page.fill(".sup-periode input", "2026-11"); page.wait_for_selector(".tableau tbody tr")
    ok("encaissements : novembre chargé", page.locator(".tableau tbody tr").count() == 7, f"{page.locator('.tableau tbody tr').count()} lignes")
    page.screenshot(path=str(CAPTURES / "02_encaissements.png"), full_page=True)
    page.locator("text=Annuler").first.click(); page.wait_for_selector(".dialogue")
    ok("annulation : bouton bloqué sans motif", page.is_disabled(".dialogue .bouton-danger"))
    page.fill(".dialogue textarea", "Erreur de saisie du montant"); page.click(".dialogue .bouton-danger"); page.wait_for_selector(".dialogue", state="detached")
    ok("annulation envoyée avec motif", etat["appels"][-1] == ("annuler_paiement", {"p_paiement_id": etat["appels"][-1][1]["p_paiement_id"], "p_motif": "Erreur de saisie du montant"}))

    page.click("text=Contribuables"); page.wait_for_selector(".tableau tbody tr")
    page.click("text=Nouveau contribuable"); page.wait_for_selector(".dialogue.large select option", state="attached"); page.wait_for_timeout(300)
    page.fill(".dialogue input >> nth=0", "Afua Nouvelle")
    page.fill(".grille-form input[type=number]", "7500")
    page.fill("input[placeholder='Marché de Lagbonou']", "Marché de Lagbonou"); page.fill("input[placeholder='B12']", "B12")
    page.screenshot(path=str(CAPTURES / "03_nouveau_contribuable.png"))
    page.once("dialog", lambda d: d.accept())
    page.click(".dialogue .bouton-principal"); page.wait_for_selector(".dialogue", state="detached")
    a = etat["appels"][-1]
    ok("création contribuable envoyée", a[0] == "creer_contribuable" and a[1]["p_montant"] == 7500 and a[1]["p_site"] == "Marché de Lagbonou", json.dumps(a[1], ensure_ascii=False)[:90])

    page.locator(".tableau tbody tr button.lien-inline").nth(8).click(); page.wait_for_selector("text=Fiche contribuable")
    page.wait_for_timeout(500); page.screenshot(path=str(CAPTURES / "04_fiche.png"), full_page=True)
    ok("fiche : avis et paiements", "Avis" in page.inner_text("main") and "Reste à payer" in page.inner_text("main"))
    ok("fiche : aucun code émis au départ", "Aucun code d'accès émis" in page.inner_text("main"))
    page.click("text=Émettre un code d'accès"); page.wait_for_selector(".code-emis")
    page.screenshot(path=str(CAPTURES / "10_code_contribuable.png"))
    ok("code affiché une fois, avec identifiant et adresse", page.inner_text(".code-emis") == "483920" and "contribuable.html" in page.inner_text(".dialogue") and "L1-0000" in page.inner_text(".dialogue"))
    page.click("text=J'ai noté le code"); page.wait_for_selector(".code-emis", state="detached")

    page.click("text=Retards"); page.wait_for_selector(".tableau tbody tr")
    page.screenshot(path=str(CAPTURES / "05_retards.png"), full_page=True)
    ok("retards : liste", page.locator(".tableau tbody tr").count() >= 5, f"{page.locator('.tableau tbody tr').count()} contribuables")

    page.click("text=Anomalies"); page.wait_for_selector("text=À régler")
    page.click("text=Marquer comme réglée"); page.fill(".dialogue textarea", "Remboursé au guichet, reçu R-0042")
    page.click(".dialogue .bouton-principal"); page.wait_for_selector(".dialogue", state="detached")
    ok("anomalie réglée envoyée", etat["appels"][-1][0] == "traiter_anomalie")
    page.screenshot(path=str(CAPTURES / "06_anomalies.png"), full_page=True)

    page.click("text=Avis et pénalités"); page.click("button:has-text('Émettre les avis')"); page.wait_for_selector(".succes")
    ok("émission des avis", "10 avis émis" in page.inner_text(".succes"))
    page.once("dialog", lambda d: d.accept()); page.click("button.bouton-danger:has-text('Appliquer les pénalités')"); page.wait_for_selector("text=Pénalité appliquée")
    ok("pénalités (finance)", True)
    page.click("text=Journal"); page.wait_for_selector(".tableau tbody tr")
    page.screenshot(path=str(CAPTURES / "07_journal.png"), full_page=True)
    ctx.close()

    # ---- Régie : versements de caisse ----
    ctx = contexte(); page = ctx.new_page(); page.on("pageerror", lambda e: erreurs.append(str(e)))
    connecter(page, "regie@t"); page.wait_for_selector(".indicateur")
    ok("régie ne voit pas le journal", "Journal" not in page.inner_text(".sup-nav"))
    page.click("text=Caisses des agents"); page.fill(".sup-periode input", "2026-11"); page.wait_for_selector(".tableau tbody tr")
    page.screenshot(path=str(CAPTURES / "08_caisses.png"), full_page=True)
    ok("caisses : écart affiché", "-1 000 F" in page.inner_text("main"))
    page.click("text=Enregistrer le versement"); page.fill(".dialogue input", "4500")
    page.once("dialog", lambda d: d.accept())
    page.click(".dialogue .bouton-principal"); page.wait_for_selector(".dialogue", state="detached")
    a = etat["appels"][-1]
    ok("versement envoyé", a[0] == "enregistrer_versement" and a[1]["p_montant_verse"] == 4500, json.dumps(a[1]))
    ctx.close()

    # ---- Maire : lecture seule ----
    ctx = contexte(); page = ctx.new_page(); page.on("pageerror", lambda e: erreurs.append(str(e)))
    connecter(page, "maire@t"); page.wait_for_selector(".indicateur")
    menu = page.inner_text(".sup-nav")
    ok("maire : pas d'avis ni pénalités", "Avis et pénalités" not in menu and "Journal" in menu)
    page.click("text=Encaissements"); page.fill(".sup-periode input", "2026-11"); page.wait_for_selector(".tableau tbody tr")
    ok("maire : aucun bouton Annuler", page.locator("td >> text=Annuler").count() == 0)
    page.click("text=Contribuables"); page.wait_for_selector(".tableau tbody tr")
    ok("maire : pas de création", page.locator("text=Nouveau contribuable").count() == 0)
    page.click("text=Caisses des agents"); page.fill(".sup-periode input", "2026-11"); page.wait_for_selector(".tableau tbody tr")
    ok("maire : pas de saisie de versement", page.locator("text=Enregistrer le versement").count() == 0)
    ctx.close()

    # ---- Collecteur : refusé ----
    ctx = contexte(); page = ctx.new_page()
    connecter(page, "collecteur@t"); page.wait_for_selector("text=Accès réservé")
    ok("collecteur renvoyé vers son application", "application collecteur" in page.inner_text("body"))
    ctx.close()

    # ---- Écran étroit (tablette) ----
    ctx = nav.new_context(viewport={"width": 820, "height": 1100}, locale="fr-FR"); ctx.route(re.compile(r"https://huvrnvnvkxqiduihbugq\.supabase\.co/.*"), serveur)
    page = ctx.new_page(); connecter(page, "finance@t"); page.wait_for_selector(".indicateur"); page.fill(".sup-periode input", "2026-12"); page.wait_for_timeout(500)
    page.screenshot(path=str(CAPTURES / "09_tablette.png"), full_page=True)
    ctx.close()

    ok("aucune erreur JavaScript", not erreurs, "; ".join(erreurs))
    nav.close()

print(f"\n{sum(res)}/{len(res)} vérifications réussies")
sys.exit(0 if all(res) else 1)
