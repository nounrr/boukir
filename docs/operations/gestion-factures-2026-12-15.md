# Gestion factures — 15 décembre 2026

Le nouveau menu **Gestion factures** (`/gestion-factures`) est distinct de l’archivage existant **Factures** (`/factures`).

Publié en production le 16 décembre 2026 : [compte rendu de publication](deploiement-2026-12-16-factures-onglets-commerciaux.md).

## Utilisation

1. Créer une société avec son logo PNG/JPEG, sa raison sociale, son adresse, sa ville, son ICE, son IF, sa taxe professionnelle et son registre de commerce avec sa ville. Les coordonnées, la forme juridique, le capital, la CNSS, le RIB et le site web sont également disponibles.
2. Ouvrir son espace et renseigner séparément ses clients et ses fournisseurs. Les carnets sont propres à la société. Les tiers professionnels ont un ICE ; les fournisseurs professionnels renseignent aussi leur IF et leur TP.
3. Créer une facture d’achat, une facture de vente, un avoir d’achat, un avoir de vente, un bon de livraison ou un devis. Sélectionner les articles du catalogue existant, leurs variantes et leurs unités, puis saisir une **référence imprimée** par ligne. Cette référence est indépendante de l’identifiant du catalogue.
4. Enregistrer le brouillon, contrôler le PDF et valider explicitement. Le numéro définitif est attribué à la validation, dans une série continue par société, type et année. Un document validé est figé. Pour corriger un mouvement, utiliser un avoir ou une annulation ; seule la suppression des brouillons est possible.
5. Consulter les statistiques filtrées par dates et les montants mensuels dans l’espace société. Les avoirs validés sont déduits des ventes/achats nets. Les brouillons et documents annulés ne constituent pas des achats ou ventes validés.

## Stock

Le stock est celui du backoffice, partagé entre les sociétés. Les quantités du catalogue, des variantes et des lots sont mises à jour ensemble dans une transaction SQL.

| Type | Effet à la validation | Effet à l’annulation |
| --- | --- | --- |
| Facture d’achat | Ajout | Retrait |
| Facture de vente | Retrait | Ajout |
| Avoir d’achat | Retrait | Ajout |
| Avoir de vente | Ajout | Retrait |
| Bon de livraison | Aucun | Aucun |
| Devis | Aucun | Aucun |

Les brouillons ne déplacent aucun stock. Les services et articles non stockables ne déplacent pas de quantité. La conversion d’unité est figée à la validation ; un avoir reprend celle de sa facture d’origine. Un comptage physique ultérieur absorbe le mouvement historique : son annulation ne modifie pas le stock compté. Les prix saisis sur les documents ne remplacent pas les prix du catalogue.

Un avoir doit reprendre une facture validée de la même société et du même tiers. Le serveur vérifie les produits, variantes, unités, prix, remises, TVA, quantités cumulées et montants cumulés. Une livraison ou un devis peut être repris dans une facture de vente ; la livraison et le devis ne déplacent jamais de stock. Une seule facture non annulée peut être rattachée à une même origine. Les documents rattachés doivent être annulés ou supprimés avant l’annulation de leur origine.

## PDF et données

Le PDF A4 comprend l’identité et le logo de la société, le tiers, les références imprimées manuelles, les quantités, unités, prix HT, remises, TVA, totaux, conditions, observations et mentions fiscales. Les pages longues sont paginées avec en-têtes et pieds de page répétés. Les brouillons et annulations sont signalés. Les coordonnées de société et de tiers sont figées dans le document validé ; une modification ultérieure du carnet ne réécrit pas ses PDF.

Les champs fiscaux ont été examinés à partir de l’article 145 du [CGI 2026 publié par le ministère des Finances](https://www.finances.gov.ma/Publication/dgi/2025/CGI-2026-FR.pdf). Les taux de TVA et les motifs d’exonération sont saisis selon l’opération.

Un exemple synthétique de 80 lignes a été généré et contrôlé : cinq pages A4, références manuelles, caractères arabes, en-têtes/pieds répétés et totaux HT 1 000 DH, TVA 200 DH, TTC 1 200 DH. Les PDF et aperçus sont dans `output/gestion-factures-qa-artifacts/`. L’évaluation visuelle finale des écrans ordinateur, tablette et mobile est passée après correction du défilement du tableau à 375 px. La saisie réelle `12,` et `20.` a été vérifiée dans le formulaire, ainsi que l’enregistrement d’un avoir partiel.

## Accès et installation

Le PDG dispose de l’accès. Pour un autre employé, le PDG accorde **Gestion factures → Gérer la facturation des sociétés** dans les autorisations centrales. Cette permission (`employees.acces_gestion_factures`) est distincte de l’archivage des factures et contrôlée à chaque requête. Les comptes clients/fournisseurs et commerciaux n’accèdent pas au module.

L’API est `/api/gestion-factures`. Son initialisation additive crée les tables `gf_societes`, `gf_contacts`, `gf_documents`, `gf_document_items`, `gf_sequences` et `gf_stock_events`, ainsi que la permission employé, avant toute transaction métier. Les données et soldes des anciens contacts et bons restent dans leurs tables existantes. La nouvelle facturation dispose de ses statistiques propres.

## Vérifications

La suite dédiée utilise une base MySQL temporaire sur loopback, sans recopier de données métier, puis supprime cette base. Elle couvre l’isolation des sociétés et types de tiers, les droits accordés/révoqués, les images de logo, les instantanés d’identité, les mouvements et annulations des quatre types comptables, les unités, variantes, services, avoirs partiels, répétitions/concurrence de validation, conversions depuis une livraison et comptages ultérieurs. Une erreur injectée après les écritures de stock confirme le rollback des quantités, de la numérotation et de l’état du document.

Commande PowerShell locale :

```powershell
$env:RUN_GF_DB_TESTS='1'
node --test backend/utils/gestionFactures.test.js backend/routes/gestionFactures.db.test.js backend/routes/factures.test.js backend/routes/page-permissions.test.js frontend/src/utils/gestionFacturesAmounts.test.ts
```

Cette suite est explicitement limitée à `127.0.0.1:3307` et aux bases temporaires `boukir_gf_test_<horodatage>`. Les identifiants proviennent de l’environnement local. Aucun déploiement de ce nouveau module n’est réalisé par ces tests.

Résultat : compilation de production réussie, 11 tests serveur/autorisations/archivage et 3 tests des montants/prix d’unités réussis, lint ciblé sans erreur ni avertissement. Le contrôle TypeScript global signale encore 13 erreurs préexistantes dans les catégories, l’inventaire, le formulaire produit, le GPS et la page Bons ; aucun diagnostic dans les nouveaux fichiers. Le serveur QA est arrêté et ses bases temporaires supprimées ; les PDF de contrôle sont conservés.
