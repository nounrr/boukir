# Fond de caisse : erreur API de collation

Correction déployée et vérifiée le 28 novembre 2026. Commit production : `498f06e55f5b8f08b05117bcbf941220e9174cf5`. Release et sauvegarde : `/var/www/releases/fond-caisse-collation-20261128-200745`.

Les modes de paiement de `bons_comptant` utilisent `utf8mb4_0900_ai_ci`, ceux de `paiement_boncomptant_nonpaye` utilisent `utf8mb4_unicode_ci`. La comparaison du résultat de `COALESCE(p.mode_paiement, bc.mode_paiement, 'Espèces')` à `NOT IN ('Virement', 'TPE')` produisait `ER_CANT_AGGREGATE_3COLLATIONS`. L'API des mouvements et celle du détail journalier répondaient HTTP 500 ; les permissions et les entrées fonctionnaient.

La correction applique explicitement `COLLATE utf8mb4_unicode_ci` aux trois comparaisons de ce résultat dans `backend/routes/fond-caisse.js`, pour les calculs partagés, les détails et les mouvements. Aucune migration, aucun changement des montants ni des opérations. Le fichier local a reçu la même correction en préservant ses autres modifications ; la publication s'est basée sur le fichier de production courant.

Validation : reproduction du défaut par SELECT en base de production, même SELECT corrigé exécuté avec succès, contrôles de syntaxe, puis vérifications authentifiées en lecture seule des API après redémarrage de `boukir-backoffic_officiele`. Permissions : 200 ; entrées sur toute la période : 200, 905 lignes ; mouvements : 200, 398 jours ; détail du 28 novembre : 200, 153 lignes. Les deux dernières API répondaient 500 avant le correctif.

État local : `output/fond-caisse-collation-deploy-state.json`. Source précédente : `before.js` dans la release. Retour arrière : restaurer cette source, enregistrer le retour arrière dans Git puis redémarrer le seul service concerné. Le script de publication effectue cette restauration automatiquement si ses contrôles échouent.
