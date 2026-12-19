import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createCommercialManagementRouter } from './commercialManagement.js';
import { createCommercialSpaceRouter } from './commercialSpace.js';

test('product handovers use separate quantities and are visible only to the assigned commercial', async t => {
  let state = { bons: [], items: [] };
  let draft;
  const query = async (sql, values = [], data = state) => {
    if (sql.startsWith('SHOW COLUMNS')) return [[{ Type: "enum('PDG','Commercial')" }]];
    if (sql.startsWith('CREATE TABLE')) return [[]];
    if (sql.includes('FROM products p')) return [[{ id: 5, designation: 'Peinture', has_variants: 1, is_obligatoire_variant: 1 }]];
    if (sql.includes('FROM product_variants')) return [[{ id: 9, product_id: 5, variant_name: 'Blanc' }]];
    if (sql.includes('FROM product_units')) return [[{ id: 12, product_id: 5, unit_name: 'Bidon', is_default: 1, conversion_factor: 1 }]];
    if (sql.includes('FROM employees WHERE id =')) return [values[0] === 11 || values[0] === 12 ? [{ id: values[0] }] : []];
    if (sql.startsWith('INSERT INTO commercial_mises_disposition')) {
      const [commercial_id, date_remise, note, created_by] = values;
      const id = data.bons.length + 1;
      data.bons.push({ id, commercial_id, date_remise, note, created_by, commercial_nom: 'Commercial ' + commercial_id });
      return [{ insertId: id }];
    }
    if (sql.startsWith('INSERT INTO commercial_mise_disposition_items')) {
      const [remise_id, product_id, variant_id, unit_id, designation, variant_name, unit_name, quantite] = values;
      data.items.push({ id: data.items.length + 1, remise_id, product_id, variant_id, unit_id, designation, variant_name, unit_name, quantite });
      return [{ affectedRows: 1 }];
    }
    if (sql.includes('FROM commercial_mises_disposition b')) {
      const field = sql.includes('WHERE b.commercial_id = ?') ? 'commercial_id' : sql.includes('WHERE b.id = ?') ? 'id' : null;
      return [data.bons.filter(bon => !field || bon[field] === values[0]).map(({ created_by, ...bon }) => bon)];
    }
    if (sql.includes('FROM commercial_mise_disposition_items')) return [data.items.filter(item => values[0].includes(item.remise_id))];
    assert.fail('Unexpected query on an unrelated table: ' + sql);
  };
  const db = {
    query,
    getConnection: async () => ({
      beginTransaction: async () => { draft = structuredClone(state); },
      query: (sql, values) => query(sql, values, draft),
      commit: async () => { state = draft; },
      rollback: async () => { draft = null; },
      release() {},
    }),
  };
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.user = { id: Number(req.headers['x-user'] || 99), role: req.headers['x-role'] || 'PDG' };
    next();
  });
  app.use('/management', createCommercialManagementRouter(db));
  app.use('/space', createCommercialSpaceRouter(db));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (path, method = 'GET', body, headers = {}) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const management = '/management/mises-a-disposition';
  const space = '/space/mises-a-disposition';
  const commercial = { 'x-role': 'Commercial', 'x-user': '11' };
  const valid = { commercial_id: 11, date_remise: '2026-12-19', items: [{ product_id: 5, variant_id: 9, unit_id: 12, quantite: 2.75, prix_unitaire: 999 }] };
  assert.equal((await call(management, 'POST', valid, commercial)).status, 403);
  const catalog = await (await call(management + '/catalog')).json();
  assert.equal(catalog.products[0].designation, 'Peinture');
  assert.equal(Object.hasOwn(catalog.products[0], 'prix_unitaire'), false);
  assert.equal((await call(management, 'POST', { ...valid, commercial_id: 13 })).status, 400);
  assert.equal((await call(management, 'POST', { ...valid, items: [{ product_id: 5, quantite: 1 }] })).status, 400);
  assert.equal((await call(management, 'POST', { ...valid, date_remise: '2026-02-30' })).status, 400);
  assert.equal(state.bons.length, 0);
  const response = await call(management, 'POST', { ...valid, montant_total: 5000 });
  assert.equal(response.status, 201);
  const first = await response.json();
  assert.equal(first.numero, 'BMD-000001');
  assert.deepEqual(first.items[0], {
    id: 1, product_id: 5, variant_id: 9, unit_id: 12, designation: 'Peinture',
    variant_name: 'Blanc', unit_name: 'Bidon', quantite: 2.75,
  });
  assert.equal(Object.hasOwn(first, 'montant_total'), false);
  assert.equal((await call(management, 'POST', { ...valid, commercial_id: 12 })).status, 201);
  assert.equal((await (await call(management)).json()).length, 2);
  const own = await (await call(space + '?commercial_id=12', 'GET', undefined, commercial)).json();
  assert.deepEqual(own.map(bon => bon.commercial_id), [11]);
  assert.equal((await call(space, 'POST', valid, commercial)).status, 404);
});
