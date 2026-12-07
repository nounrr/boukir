import test from 'node:test';
import assert from 'node:assert/strict';
import { stripInternalPrices, hideInternalPricesInApiResponses } from './internalPriceVisibility.js';

test('API cost fields and derived margins are removed recursively', () => {
  const source = {
    products: [{ prix_vente: 150, prix_achat: 100, snapshot_cout_revient: 110 }],
    bon: { items: [{ designation: 'Article', PA: 100, cr: 110, marge: 40 }] },
    totals: { totalAchat: 100, totalVente: 150 },
  };
  assert.deepEqual(stripInternalPrices(source), {
    products: [{ prix_vente: 150 }],
    bon: { items: [{ designation: 'Article' }] },
    totals: { totalVente: 150 },
  });
  assert.equal(source.products[0].prix_achat, 100);
});

test('commercial and wholesale prices remain PDG-only, including internal access and public responses', () => {
  const payload = { prix_achat: 50, prix_vente: 80, prix_commercial: 70, prix_commercial_2: 65, prix_gros: 60,
    variants: [{ prix_commercial: 0, snapshot_prix_gros: 58, prix_gros_pourcentage: 16, previous_wholesale_price: 60, wholesale_percentage: 20, prix_vente: 78 }] };
  const send = user => {
    let received;
    const req = { path: '/api/products', user }, res = { json: value => { received = value; } };
    hideInternalPricesInApiResponses(req, res, () => {});
    res.json(payload);
    return received;
  };
  assert.deepEqual(send({ role: 'PDG' }), payload);
  const visible = { prix_achat: 50, prix_vente: 80, variants: [{ prix_vente: 78 }] };
  assert.deepEqual(send({ role: 'ManagerPlus', acces_prix_internes: 1 }), visible);
  assert.deepEqual(send(undefined), visible);
  assert.deepEqual(send({ role: 'Commercial' }), { prix_vente: 80, variants: [{ prix_vente: 78 }] });
  assert.equal(payload.prix_commercial, 70);
});

test('visibility checks run at response time when optional authentication happens later', () => {
  let received;
  const req = { path: '/api/products' }, res = { json: value => { received = value; } };
  hideInternalPricesInApiResponses(req, res, () => {});
  req.user = { role: 'PDG' };
  res.json({ prix_commercial: 12 });
  assert.deepEqual(received, { prix_commercial: 12 });
});
