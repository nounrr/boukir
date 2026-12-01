# Suivi du Maalem et notifications Back-office

Le détail d’une demande comporte un onglet « Suivi du Maalem » : état de
l’intervention, progression déclarée, messages, problèmes et comptes rendus
historiques. Les notifications couvrent les deux historiques existants
(`service_request_history` et `service_intervention_history`), dont la création
d’une demande, les étapes du Maalem, ses progressions, rapports et photos.

Les rôles PDG, Manager et ManagerPlus disposent d’un panneau dans l’en-tête et
d’un compteur dans le menu latéral. La lecture est enregistrée par employé.
Les événements Socket.IO demandent un rafraîchissement après validation de la
transaction ; une interrogation toutes les 15 secondes récupère les événements
manqués. La première récupération est silencieuse. Le son peut être désactivé
dans le panneau ; le navigateur peut nécessiter un premier clic pour l’autoriser.

## Déploiement

Exécuter la migration avant de mettre le nouveau backend en service :

```sh
node backend/scripts/run-single-migration.js 2026-11-17-service-request-activity-reads.sql
npm run build
```

Déployer le backend et le backoffice compilé selon la procédure habituelle,
puis redémarrer le backend. La migration crée uniquement les accusés de lecture,
sans modifier les demandes, interventions ni historiques métier existants.

## Vérifications

`npm run test:service-requests` inclut les contrôles d’accès et de lecture
des notifications. La compilation Vite et le lint des fichiers modifiés passent.
Le flux, la lecture individuelle et « Tout marquer lu » ont également été
vérifiés sur MySQL local dans une transaction ensuite annulée. Un test navigateur
avec données simulées couvre l’affichage ordinateur/mobile, un nouveau compte
rendu, le compteur et l’appel audio. Les erreurs TypeScript globales du projet
restent à traiter séparément.
