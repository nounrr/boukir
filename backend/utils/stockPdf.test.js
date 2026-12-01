import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDocDefinition } from './stockPdf.js';

test('stock PDF keeps unreviewed variants and hides their validated siblings', () => {
  const table = buildDocDefinition([{
    id: 2, designation: 'Parent validé', name_validation_filter: true, name_validation_correct: true,
    variants: [{ id: 21, variant_name: 'Déjà correcte', name_validation_correct: true },
      { id: 22, variant_name: 'À contrôler', name_validation_correct: false }],
  }]).content[0].table;
  assert.equal(table.body.length, 2);
  const content = JSON.stringify(table.body);
  assert.match(content, /À contrôler/);
  assert.doesNotMatch(content, /Déjà correcte/);
});

test('employee stock PDF omits purchase, cost and wholesale columns, including snapshot prices', () => {
  const products = [{
    id: 1, designation: 'Produit', quantite: 3, prix_achat: 101, cout_revient: 111, prix_gros: 121,
    prix_vente: 151, prix_vente_2: 161,
    snapshot_display: { mode: 'single_positive', latest: { prix_achat: 102 }, data: { cout_revient: 112, prix_gros: 122, prix_vente: 152 } },
    variants: [{ id: 2, variant_name: 'Variante', prix_achat: 103, cout_revient: 113, prix_gros: 123, prix_vente: 153 }],
  }];
  const table = buildDocDefinition(products, { showInternalPrices: false }).content[0].table;
  assert.deepEqual(table.body[0].map((cell) => cell.text), ['Ref', 'Designation', 'Cat.', 'Qte', 'Unite', 'PV', 'PV2', 'PV3', 'Type', 'Snapshot']);
  assert.equal(table.body.length, 3);
  for (const row of table.body) assert.equal(row.length, table.widths.length);
  assert.equal(table.body[1][5].text, '152');
  assert.equal(Number(table.body[1][7].text.replace(',', '.')), 156.17);
  const text = table.body.flat().map((cell) => cell.text);
  for (const price of ['101', '102', '103', '111', '112', '113', '121', '122', '123']) assert.ok(!text.includes(price));
  const managerTable = buildDocDefinition(products, { showInternalPrices: true }).content[0].table;
  assert.equal(managerTable.body[0].length, 13);
  assert.equal(managerTable.body[1][5].text, '102');
});


test('stock PDF uses variant costs for references 3375 and 1863 without snapshots', () => {
 const rows=buildDocDefinition([{
  id:3380,designation:'Collier de serrage',base_unit:'paket 100 pcs',cout_revient:2958,prix_gros:3000,
  variants:[
   {id:224,reference:'3375',variant_name:'3,6 × 200',prix_achat:6,cout_revient:6.12,prix_gros:7},
   {id:225,reference:'1863',variant_name:'4,8 × 500',prix_achat:75,cout_revient:76.5,prix_gros:83},
  ],
 }]).content[0].table.body;
 assert.equal(rows[2][0].text,'3375');assert.equal(rows[2][6].text,'6.12');assert.equal(rows[2][7].text,'7');
 assert.equal(rows[3][0].text,'1863');assert.equal(rows[3][6].text,'76.5');assert.equal(rows[3][7].text,'83');
});
