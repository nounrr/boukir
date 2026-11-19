import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { createStockExcelBuffer } from './products.js';

test('stock Excel exports only names without a Correct validation when the filter is enabled', () => {
  const workbook = XLSX.read(createStockExcelBuffer([{
    id: 2, designation: 'Parent validé', name_validation_filter: true, name_validation_correct: true,
    variants: [{ id: 21, variant_name: 'Validée', name_validation_correct: true },
      { id: 22, variant_name: 'À contrôler', name_validation_correct: false }],
  }]), { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets.Stock);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].Variante, 'À contrôler');
});

test('stock Excel uses every snapshot total and falls back only when none exist', () => {
  const buffer = createStockExcelBuffer([
    {
      id: 1,
      categorie: { id: 4, nom: 'Outillage' },
      brand: { id: 7, nom: 'Makita' },
      designation: 'Avec snapshots à zéro',
      quantite: 99,
      prix_vente: 149.5,
      prix_vente_2: 129,
      snapshot_quantite_total: 0,
      variants: [{
        id: 10,
        variant_name: 'Variante snapshot',
        reference: 'V10',
        stock_quantity: 2,
        prix_vente: 175,
        prix_vente_2: 155.25,
        snapshot_quantite_total: 7,
      }],
    },
    {
      id: 2,
      designation: 'Sans snapshot',
      quantite: 12,
      snapshot_quantite_total: null,
      variants: [{
        id: 20,
        variant_name: 'Variante sans snapshot',
        reference: 'V20',
        stock_quantity: 4,
        snapshot_quantite_total: null,
      }],
    },
  ]);

  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets.Stock);
  const headers = XLSX.utils.sheet_to_json(workbook.Sheets.Stock, { header: 1 })[0];

  assert.deepEqual(headers, [
    'Designation',
    'Variante',
    'Categorie',
    'Marque',
    'Reference',
    'Ref variant',
    'Image',
    'Stock',
    'Prix vente',
    'Prix vente 2',
    'Prix vente 3',
    'Est dans un snapshot',
  ]);
  assert.equal(rows[0].Categorie, 'Outillage');
  assert.equal(rows[0].Marque, 'Makita');
  assert.equal(rows[1].Categorie, 'Outillage');
  assert.equal(rows[1].Marque, 'Makita');
  assert.equal(rows[2].Categorie, '');
  assert.equal(rows[2].Marque, '');

  assert.equal(rows[0].Stock, 0);
  assert.equal(rows[0]['Prix vente'], 149.5);
  assert.equal(rows[0]['Prix vente 2'], 129);
  assert.equal(rows[0]['Prix vente 3'], 125.13);
  assert.equal(rows[0]['Est dans un snapshot'], 'Oui');
  assert.equal(rows[1].Stock, 7);
  assert.equal(rows[1]['Prix vente'], 175);
  assert.equal(rows[1]['Prix vente 2'], 155.25);
  assert.equal(rows[1]['Prix vente 3'], 150.5925);
  assert.equal(rows[1]['Est dans un snapshot'], 'Oui');
  assert.equal(rows[2].Stock, 12);
  assert.equal(rows[2]['Est dans un snapshot'], 'Non');
  assert.equal(rows[3].Stock, 4);
  assert.equal(rows[3]['Est dans un snapshot'], 'Non');
});
