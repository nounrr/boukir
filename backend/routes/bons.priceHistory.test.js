import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import pool from '../db/pool.js';

test('edit price history returns the latest confirmed price before compacting pending rows', async (t) => {
  const row = (id, statut, prix_unitaire) => ({
    id, statut, prix_unitaire, product_id: 10, variant_id: null, unit_id: null,
    client_id: 1, fournisseur_id: 1, quantite: 1,
    date_creation: `2026-11-${String(id).padStart(2, '0')} 10:00:00`,
  });
  let rows = [
    row(20, 'Annulé', 999), row(19, 'Brouillon', 190),
    ...[18, 17, 16, 15, 14].map(id => row(id, 'En attente', id)),
    row(13, 'Validé', 130), row(12, 'Validé', 120),
  ];
  t.mock.method(pool, 'query', async (sql) => {
    assert.match(sql, /SELECT b.id, b.date_creation, b.statut/);
    return [rows];
  });
  const { default: router } = await import('./bons.js');
  const app = express();
  app.use(router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await pool.end();
  });
  const history = async (type, validatedOnly, partyKind = 'client') => {
    const params = new URLSearchParams({ type, contactId: '1', partyKind, validatedOnly: String(validatedOnly) });
    const response = await fetch(`http://127.0.0.1:${server.address().port}/price-history?${params}`);
    assert.equal(response.status, 200);
    return response.json();
  };

  for (const [type, partyKind, fields] of [
    ['Comptant', 'client', ['comptants']],
    ['AvoirComptant', 'client', ['comptants']],
    ['Sortie', 'client', ['sorties', 'comptants']],
    ['Avoir', 'client', ['sorties', 'comptants']],
    ['Sortie', 'supplier', ['sorties']],
    ['Commande', 'supplier', ['commandes']],
    ['AvoirFournisseur', 'supplier', ['commandes', 'avoirsFournisseur']],
  ]) {
    const result = await history(type, true, partyKind);
    for (const field of fields) {
      assert.equal(result[field][0].items[0].prix_unitaire, 130, `${type}/${field}`);
      assert.ok(result[field].every(bon => bon.statut === 'Validé'));
    }
  }
  assert.equal((await history('Comptant', false)).comptants[0].items[0].prix_unitaire, 18);

  rows = [row(21, 'Validé', 210), ...rows];
  assert.equal((await history('Comptant', true)).comptants[0].items[0].prix_unitaire, 210);
  rows = rows.filter(bon => bon.statut !== 'Validé');
  assert.deepEqual((await history('Comptant', true)).comptants, []);
});
