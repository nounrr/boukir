# Bons commerciaux : onglets séparés

La page Bons distingue désormais les documents créés par un commercial dans sept onglets dédiés :

- Bon comptant commercial.
- Bon comptant commercial non payé.
- Bon de charge commercial.
- Charges commerciales non payées.
- Avoir commercial.
- Avoir comptant commercial.
- Avoir de charge commercial.

Ces onglets sont disponibles dans les listes des autres rôles, dont PDG, Manager et ManagerPlus. Les onglets ordinaires correspondants excluent les documents commerciaux. Le compte commercial conserve ses onglets habituels et la restriction à ses propres documents. Les règles existantes du bon commercial BCL sont conservées.

Les filtres sont appliqués dans l’API `/api/bons/paged/:type` avant la pagination et le comptage via `bonOrigin=commercial` ou `bonOrigin=standard`, avec les filtres de paiement, recherche, statut et période existants. Les consommateurs historiques ne transmettant pas ce paramètre conservent leur comportement. L’origine suit le même marqueur que les libellés existants : rôle Commercial de l’employé créateur, y compris un employé supprimé logiquement. Un changement ultérieur de son rôle peut donc modifier cette classification.

La navigation d’édition utilise le type réel du bon et conserve l’onglet de retour. Les onglets de consultation commerciale n’affichent pas le bouton de création ordinaire, qui créerait un bon au nom de l’utilisateur courant. Aucun stock, montant, numéro ou document n’est déplacé ou dupliqué par cette séparation.

Validation : compilation de production réussie, sept tests ciblés réussis et lint sans erreur (avertissements existants dans la page Bons). Les tests couvrent la séparation des origines, les créateurs manquants ou supprimés, le paiement, l’isolation du commercial, les comptes et lignes paginées pour PDG/Manager/ManagerPlus, ainsi que la correspondance entre les nouveaux onglets et les types de stockage. L’API locale a également été contrôlée sur les charges et avoirs du compte commercial de test. Le backend local a été redémarré pour charger le filtre. TypeScript ne signale que les 13 erreurs préexistantes, sans nouveau diagnostic lié à cette modification.

```powershell
node --test backend/routes/bons.commercial.test.js backend/utils/commercialBonOrigin.test.js frontend/src/utils/commercialBonTabs.test.ts
```

Ces modifications sont déployées en production depuis le 16 décembre 2026. Voir le [compte rendu de publication](deploiement-2026-12-16-factures-onglets-commerciaux.md).
