import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceUnitPrice, previewInvoiceLine } from './gestionFacturesAmounts.ts';

test('invoice preview rounds each HT line then its VAT, matching document cents', () => {
  assert.deepEqual(previewInvoiceLine(1, 1.005, 0, 20), { ht: 1.01, tva: .2 });
  assert.deepEqual(previewInvoiceLine(2.75, 12.3456, 7.5, 20), { ht: 31.4, tva: 6.28 });
  assert.deepEqual(previewInvoiceLine(3, 10, 100, 20), { ht: 0, tva: 0 });
});
test('unfinished or invalid numeric entries do not leak NaN into totals', () => {
  assert.deepEqual(previewInvoiceLine(NaN, 10, 0, 20), { ht: 0, tva: 0 });
  assert.deepEqual(previewInvoiceLine(1, 10, 0, -1), { ht: 0, tva: 0 });
  assert.deepEqual(previewInvoiceLine(1e307, 10, 0, 20), { ht: 0, tva: 0 });
});
test('pack prices follow factor, base-unit convention and sale-only unit overrides', () => {
  const pack = { conversion_factor: 5, is_default: 0 };
  assert.equal(invoiceUnitPrice(12.5, false, pack), 62.5);
  assert.equal(invoiceUnitPrice(8, true, pack), 40);
  assert.equal(invoiceUnitPrice(12.5, false, { ...pack, is_default: 1 }), 12.5);
  assert.equal(invoiceUnitPrice(12.5, false, { ...pack, facteur_isNormal: 0, prix_vente: 59 }), 59);
  assert.equal(invoiceUnitPrice(8, true, { ...pack, facteur_isNormal: 0, prix_vente: 59 }), 40);
});
