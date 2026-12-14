import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db/pool.js';

test('overview, daily details and product statistics retain sales and deduct the same commercial share', async t => {
  t.mock.method(pool, 'query', async sql => {
    if (/SHOW COLUMNS|information_schema/.test(sql)) return [[{ Field: 'acces_statistiques_details' }]];
    if (/^\s*(CREATE|ALTER)/.test(sql)) return [[]];
    if (sql.includes('FROM sortie_items i') && sql.includes('commercial_base_price')) return [[{
      id: 1, product_id: 5, quantity: 2, prix_unitaire: 150, net_total: 300, commercial_base_price: 100,
      commercial_unit_factor: 1, bon_id: 7, date_creation: '2026-12-14', commercial_id: 11,
    }]];
    if (sql.includes('commercial_base_price')) return [[]];
    if (sql.includes('SUM(profitNetBon)') && sql.includes('FROM bons_sortie bs')) return [[{ day: '2026-12-14', ca: 300, profitNet: 100, profitBrut: 100, remises: 0, bonCount: 1 }]];
    const row = { bonType: 'Sortie', bonId: 7, item_id: 1, bonNumero: 'BCL07', product_id: 5, client_id: 101,
      designation: 'Produit', date_creation: '2026-12-14', statut: 'En attente', quantite: 2, prix_unitaire: 150,
      total: 300, cout_revient: 100, remise_montant: 0, productNonCalcule: 0, isNotCalculated: 0 };
    if (sql.includes('AS productNonCalcule') && sql.includes('AS bonType')) return [[row]];
    if (sql.includes("('Comptant' COLLATE") && sql.includes('AS profitBrut')) return [[{ ...row, totalBon: 300, montant_ligne: 300, profit: 100, profitBrut: 100, remise_total: 0 }]];
    if (sql.includes('SELECT id, nom_complet FROM contacts')) return [[{ id: 101, nom_complet: 'Client' }]];
    return [[]];
  });
  const { default: router } = await import('./stats.js');
  const app = express();
  app.use((req, _res, next) => { req.user = { id: 1, role: 'PDG' }; next(); });
  app.use('/stats', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const get = async path => { const r = await fetch(`http://127.0.0.1:${server.address().port}/stats${path}`); assert.equal(r.status, 200); return r.json(); };
  const overview = await get('/chiffre-affaires?filterType=day&date=2026-12-14');
  assert.equal(overview.totalChiffreAffairesSansCharges, 300);
  assert.equal(overview.totalCommercialCommission, 20);
  assert.equal(overview.totalChiffreAffairesAchat, 80);
  const daily = await get('/chiffre-affaires/detail/2026-12-14');
  assert.equal(daily.find(section => section.type === 'CA_NET').totalSansCharges, 300);
  assert.equal(daily.find(section => section.type === 'BENEFICIAIRE').total, 80);
  const details = await get('/details?dateFrom=2026-12-14&dateTo=2026-12-14');
  assert.equal(details.totals.totalMontant, 300);
  assert.equal(details.totals.totalProfit, 80);
});
