"""Lien d'invitation : la page doit proposer de choisir un mot de passe, puis l'enregistrer."""
import base64, json, re, sys, time
from playwright.sync_api import sync_playwright

def jwt():
    b = lambda o: base64.urlsafe_b64encode(json.dumps(o).encode()).rstrip(b"=").decode()
    return f"{b({'alg':'HS256'})}.{b({'sub':'u','role':'authenticated','exp':int(time.time())+3600,'email':'x@t'})}.x"
recu = {}
def serveur(route):
    r = route.request; u = r.url
    h = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*"}
    if r.method == "OPTIONS": return route.fulfill(status=200, headers=h)
    if "/auth/v1/user" in u:
        if r.method == "PUT": recu["mdp"] = json.loads(r.post_data).get("password")
        return route.fulfill(status=200, content_type="application/json", headers=h, body=json.dumps({"id": "u", "aud": "authenticated", "role": "authenticated", "email": "x@t"}))
    if "/auth/v1/logout" in u: return route.fulfill(status=204, headers=h)
    if "/rpc/mon_profil" in u:
        return route.fulfill(status=200, content_type="application/json", headers=h, body=json.dumps([{"agent_id": "u", "nom": "Jacques Test", "role": "finance", "code_agent": "JK1", "commune_id": "c", "commune": "Commune des Lacs 1", "code_commune": "L1"}]))
    if "/rpc/statistiques" in u:
        return route.fulfill(status=200, content_type="application/json", headers=h, body=json.dumps({"recouvrement": {"du": 0, "paye": 0, "nb_avis": 0, "nb_soldes": 0}, "encaisse": {"total": 0, "nombre": 0, "especes": 0, "mobile_money": 0, "autres": 0, "hors_ligne": 0}, "par_jour": [], "par_recette": [], "par_canton": [], "par_agent": [], "retards": {"montant": 0, "contribuables": 0}, "anomalies_ouvertes": 0, "versements_manquants": 0, "contribuables_actifs": 0}))
    return route.fulfill(status=200, content_type="application/json", headers=h, body="[]")
ok = []
def v(n, c): ok.append(c); print(("OK   " if c else "ÉCHEC ") + n)
with sync_playwright() as p:
    nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-proxy-server"])
    for page_nom, url, attendu_apres in [("supervision", "supervision.html", "Tableau de bord"), ("collecteur", "", "Mot de passe enregistré")]:
        ctx = nav.new_context(viewport={"width": 390, "height": 844}); ctx.route(re.compile(r"https://huvrnvnvkxqiduihbugq\.supabase\.co/.*"), serveur)
        page = ctx.new_page()
        page.goto(f"http://localhost:4173/{url}#access_token={jwt()}&expires_in=3600&refresh_token=r&token_type=bearer&type=invite")
        page.wait_for_selector("text=Bienvenue", timeout=15000)
        page.screenshot(path=f"tests/captures/mdp_{page_nom}.png")
        page.fill("input[autocomplete=new-password] >> nth=0", "court")
        v(f"{page_nom} : bouton bloqué si trop court", page.locator("button[disabled]").count() == 1)
        page.fill("input[autocomplete=new-password] >> nth=0", "MotDePasseTest2026")
        page.fill("input[autocomplete=new-password] >> nth=1", "MotDePasseTest2026")
        page.click("button:has-text('Enregistrer mon mot de passe')")
        page.wait_for_selector(f"text={attendu_apres}", timeout=15000)
        v(f"{page_nom} : mot de passe envoyé à Supabase puis suite normale", recu.get("mdp") == "MotDePasseTest2026")
        v(f"{page_nom} : jeton retiré de l'adresse", "access_token" not in page.url)
        recu.clear(); ctx.close()
    ctx = nav.new_context(); page = ctx.new_page(); ctx.route(re.compile(r"https://huvrnvnvkxqiduihbugq\.supabase\.co/.*"), serveur)
    page.goto("http://localhost:4173/supervision.html#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid")
    page.wait_for_selector(".erreur", timeout=15000)
    v("lien expiré : message clair", "expiré" in page.inner_text(".erreur"))
    nav.close()
print(f"{sum(ok)}/{len(ok)}"); sys.exit(0 if all(ok) else 1)
