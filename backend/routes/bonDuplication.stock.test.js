import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db/pool.js';

test('HTTP quote transformations and sale duplications deduct product, variant and lot stock atomically', async t => {
  let statements = [];
  let failStock = false;
  const source = [
    { id: 101, product_id: 1, variant_id: null, unit_id: 3, quantite: 4, prix_unitaire: 10, total: 40, remise_pourcentage: 0, remise_montant: 0 },
    { id: 102, product_id: 2, variant_id: 7, unit_id: 5, quantite: 2, prix_unitaire: 20, total: 40, remise_pourcentage: 0, remise_montant: 0 },
  ];
  const query = async (sql, params = []) => {
    sql = sql.trim();
    statements.push({ sql, params });
    if (sql.startsWith('SELECT * FROM devis WHERE')) return [[{ id: 9, client_id: 8, montant_total: 80 }]];
    if (sql.startsWith('SELECT * FROM devis_items')) return [source];
    if (sql.includes('SELECT id, has_variants')) return [[{ id: 1 }, { id: 2, has_variants: 1, is_obligatoire_variant: 1 }]];
    if (sql.startsWith('SELECT ps.id,ps.product_id')) return [[
      { id: 11, product_id: 1, variant_id: null, quantite: 10 },
      { id: 12, product_id: 2, variant_id: 7, quantite: 10 },
    ]];
    if (sql.startsWith('SELECT') || sql.startsWith('SHOW')) return [[]];
    if (failStock && sql.startsWith('UPDATE product_snapshot')) throw new Error('simulated stock failure');
    return [{ insertId: 50, affectedRows: 1 }];
  };
  const connection = { query, execute: query,
    async beginTransaction() { statements.push({ sql: 'BEGIN' }); },
    async commit() { statements.push({ sql: 'COMMIT' }); },
    async rollback() { statements.push({ sql: 'ROLLBACK' }); }, release() {},
  };
  // All SQL (including comptant schema initialization) is intercepted. No real DB.
  t.mock.method(pool, 'query', query);
  t.mock.method(pool, 'execute', query);
  t.mock.method(pool, 'getConnection', async () => connection);
  const [{ default: devis }, { default: sorties }, { default: comptant }] = await Promise.all([
    import('./devis.js'), import('./sorties.js'), import('./comptant.js'),
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { _currentUserValidated: true, id: 1, role: 'PDG' }; next(); });
  app.use('/devis', devis); app.use('/sorties', sorties); app.use('/comptant', comptant);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await pool.end(); });
  const call = async (path, body) => {
    statements = [];
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const assertStock = () => {
    const product = statements.filter(row => row.sql.startsWith('UPDATE products'));
    const variant = statements.filter(row => row.sql.startsWith('UPDATE product_variants'));
    const lots = statements.filter(row => row.sql.startsWith('UPDATE product_snapshot'));
    assert.equal(product.length, 1); assert.equal(variant.length, 1); assert.equal(lots.length, 1);
    assert.deepEqual(product[0].params.slice(0, 2), [1, -4]);
    assert.deepEqual(variant[0].params.slice(0, 2), [7, -2]);
    assert.deepEqual(lots[0].params, [11, 4, 12, 2, [11, 12]]);
    assert.equal(statements.at(-1).sql, 'COMMIT');
  };
  for (const target of ['sortie', 'comptant']) {
    const result = await call('/devis/9/transform', { target, created_by: 1 });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assertStock();
    const itemTable = target === 'sortie' ? 'sortie_items' : 'comptant_items';
    const inserts = statements.filter(row => row.sql.startsWith(`INSERT INTO ${itemTable}`));
    assert.deepEqual(inserts.map(row => row.params.slice(7)), [[null, 3, 11, 0], [7, 5, 12, 0]]);
  }
  // Sortie and Comptant duplicates use the same create endpoints, regardless of source type.
  for (const target of ['sorties', 'comptant']) {
    const result = await call('/' + target, {
      date_creation: '2026-12-02', created_by: 1, client_id: 8, client_nom: 'Client', montant_total: 80,
      mode_paiement: 'Espèces', statut: 'En attente', allocate_stock_snapshots: true,
      items: source.map(item => ({ ...item, product_snapshot_id: 99 })),
    });
    assert.equal(result.status, 201, `${target}: ${JSON.stringify(result.body)}`);
    assertStock();
  }
  // A quote turned into a purchase gives a pending bon de commande: no stock until it is validated.
  statements.length = 0;
  const purchase = await call('/devis/9/transform', { target: 'commande', fournisseur_id: 8, created_by: 1 });
  assert.equal(purchase.status, 200);
  assert.ok(!statements.some(row => row.sql.startsWith('UPDATE products') || row.sql.startsWith('UPDATE product_variants')), 'pending purchase moves no stock');
  assert.ok(statements.some(row => row.sql.startsWith('UPDATE bons_commande SET stock_applique = 0')));
  failStock = true;
  const failure = await call('/devis/9/transform', { target: 'sortie', created_by: 1 });
  assert.equal(failure.status, 500);
  assert.equal(statements.at(-1).sql, 'ROLLBACK');
  assert.ok(!statements.some(row => row.sql === 'COMMIT'));
});
