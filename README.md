# Recettes Lacs 1

Logiciel de collecte des taxes non fiscales de la commune des Lacs 1 (Aného). Une seule base de code, une seule base de données, trois interfaces :

| Interface | Pour qui | Adresse |
| --- | --- | --- |
| Collecteur | Collecteurs et régie, sur téléphone, avec ou sans réseau | `index.html` (et l'APK Android) |
| Supervision | Régie, service finance, receveur, maire, comité de suivi, sur ordinateur | `supervision.html` |
| Espace contribuable | Les contribuables, avec leur identifiant et un code secret | `contribuable.html` |

## Supervision

| Page | Contenu | Qui peut agir |
| --- | --- | --- |
| Tableau de bord | Taux de recouvrement, encaissé du mois, retards, points à contrôler, encaissements par jour, recouvrement par recette et par canton, encaissé par agent | lecture pour tous |
| Encaissements | Tous les paiements du mois, filtres, export Excel | annulation motivée : régie, finance |
| Caisses des agents | Espèces encaissées par agent et par jour, argent remis, écart | saisie du versement : régie (jamais le sien) |
| Retards | Contribuables en retard, du plus gros montant au plus petit, export Excel | lecture |
| Contribuables | Liste, fiche (avis et paiements) | création, téléphone : régie, finance |
| Anomalies | Trop perçus et autres cas à régler | règlement motivé : régie, finance |
| Avis et pénalités | Émission des avis du mois, pénalités de retard | avis : régie, finance ; pénalités : finance |
| Agents | Comptes du personnel : création, rôle, désactivation, mot de passe provisoire | maire, finance |
| Journal | 300 dernières opérations sensibles | lecture : maire, finance, receveur, comité |

Les droits sont appliqués par la base de données elle même ; l'interface ne fait que masquer les boutons inutiles.

## Espace contribuable

Consultation seule : reste à payer, avis, paiements et numéros de reçu. Pas de compte ni de mot de passe.

1. La régie ou le service finance ouvre la fiche du contribuable dans la supervision et clique sur « Émettre un code d'accès ».
2. Le code à 6 chiffres s'affiche une seule fois. Il est remis en main propre avec l'identifiant (L1-…). La base n'en garde qu'une empreinte.
3. Le contribuable ouvre `contribuable.html`, saisit son identifiant et son code.

Protection : 5 codes faux de suite bloquent l'accès une heure ; 20 essais ratés le bloquent jusqu'à l'émission d'un nouveau code par la régie. Un identifiant inconnu et un mauvais code donnent le même message.

## Application collecteur

Une seule base de code donne deux versions :

- **Version web installable** : s'ouvre dans le navigateur du téléphone, s'ajoute à l'écran d'accueil, fonctionne hors connexion. Publiée sur GitHub Pages.
- **Application Android (APK)** : la même application emballée avec Capacitor, compilée par GitHub Actions et publiée dans l'onglet Releases du dépôt.

La base de données est le projet Supabase `aneho-taxes-demo`.

## Ce que fait l'application

| Écran | Usage |
| --- | --- |
| Connexion | Compte créé par la régie. La première connexion demande du réseau. |
| Recherche | Par nom (accents ignorés), identifiant L1, téléphone ou numéro de boutique. |
| Fiche | Avis en cours, reste à payer, appel du contribuable. |
| Encaisser | Montant en espèces, confirmation, reçu. Le trop perçu est bloqué à la saisie. |
| Reçu | Définitif (L1-2026-000123) si le réseau répond, provisoire (P-C01-ABC-0007) sinon. Envoi par SMS depuis le téléphone du collecteur. |
| Retards | Contribuables en retard, du plus gros montant au plus petit, avec rappel par SMS. |
| Ma caisse | Total du jour à remettre à la régie, et ce qui n'est pas encore envoyé. |

## Hors connexion

1. Chaque encaissement est d'abord enregistré sur le téléphone, avec un identifiant unique et un numéro de reçu provisoire.
2. Si le réseau répond, il part tout de suite et reçoit son numéro définitif.
3. Sinon, il attend. Il part automatiquement au retour du réseau, toutes les 5 minutes, ou en touchant le bouton d'état en haut à droite.
4. Un encaissement envoyé deux fois n'est enregistré qu'une fois (fonction `synchroniser_encaissement`).
5. Si l'avis a été payé ailleurs entre temps, l'argent reçu est quand même enregistré, avec une anomalie à régulariser par la régie.
6. La déconnexion est bloquée tant que des encaissements attendent. Un autre agent ne peut pas se connecter sur le téléphone tant que ceux du précédent ne sont pas envoyés.

## Créer un compte agent

Depuis la supervision, onglet « Agents » (maire ou service finance) : « Nouvel agent », puis nom, adresse e‑mail, rôle et code agent. Un mot de passe provisoire s'affiche une seule fois ; l'agent doit le remplacer à sa première connexion. « Nouveau mot de passe » sert en cas d'oubli. Décocher « Compte actif » retire tout accès sans effacer l'historique.

La création passe par la fonction serveur `supabase/functions/gerer-agents`, seule à utiliser la clé d'administration. Elle vérifie la session et le rôle de celui qui demande.

Le tout premier compte d'une commune se crée encore à la main : Supabase > Authentication > Users > « Create new user », puis une ligne dans `public.agents` avec le rôle `finance`.

Rôles : `collecteur`, `regie`, `finance`, `receveur`, `maire`, `comite`. L'application collecteur accepte `collecteur` et `regie` ; la supervision accepte tous les rôles sauf `collecteur`.

## Développement

```bash
npm install
npm run dev        # version de travail sur http://localhost:5173
npm run build      # version de production dans dist/
npm run preview    # sert dist/ sur http://localhost:4173
python3 tests/e2e.py               # test de l'application collecteur (faux serveur Supabase)
python3 tests/e2e_supervision.py   # test de la supervision, rôle par rôle
python3 tests/e2e_contribuable.py  # test de l'espace contribuable
```

Le schéma de la base est dans `supabase/migrations/`, dans l'ordre d'application.

## Limites connues

- L'APK produit est une version de test : il s'installe en autorisant les sources inconnues. La publication sur le Play Store demande un compte développeur Google et une clé de signature.
- Les reçus par SMS partent du téléphone du collecteur, à ses frais. L'envoi automatique par la mairie demande un fournisseur de SMS.
- Le paiement mobile money par le contribuable lui même n'est pas encore branché : il demande un contrat avec un opérateur ou un agrégateur.
- Les données affichées sur le téléphone datent de la dernière synchronisation. Un paiement fait à la régie n'apparaît qu'après la synchronisation suivante.
