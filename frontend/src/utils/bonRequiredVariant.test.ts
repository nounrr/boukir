import test from 'node:test';
import assert from 'node:assert/strict';
import { selectRequiredBonVariant } from './bonRequiredVariant.ts';

const first={id:10,variant_name:'Rouge',reference:'R10',prix_achat:50,cout_revient:51,prix_gros:57.5,prix_vente:70,prix_vente_2:65,image_url:'/red.jpg'};
const second={...first,id:11,variant_name:'Bleu',prix_achat:100};
const parent={id:1,designation:'Peinture',isObligatoireVariant:true,prix_achat:500,prix_vente:700,variants:[first,second]};
test('required product selects first variant and supplies its own prices and metadata',()=>{
  const selection=selectRequiredBonVariant(parent);
  assert.equal(selection.variant,first);assert.equal(selection.product.id,1);
  assert.equal(selection.product.variant_id,10);assert.equal(selection.product.variant_name,'Rouge');
  assert.equal(selection.product.prix_achat,50);assert.equal(selection.product.cout_revient,51);
  assert.equal(selection.product.prix_vente,70);assert.equal(selection.product.variant_image_url,'/red.jpg');
});
test('selecting an explicit variant or its snapshot retains that selection',()=>{
  assert.equal(selectRequiredBonVariant(parent,second).variant,second);
  const snapshot={...parent,variant_id:11,snapshot_id:90};
  assert.equal(selectRequiredBonVariant(snapshot).product,snapshot);
  assert.equal(selectRequiredBonVariant(snapshot).variant,second);
});
test('automatic variant never retains the parent snapshot or merged lot identifiers',()=>{
  const selection=selectRequiredBonVariant({...parent,snapshot_id:99,_isMerged:true,_mergedSnapshots:[{snapshot_id:99}],snapshot_quantite:6},null,parent);
  assert.equal(selection.product.snapshot_id,null);assert.equal(selection.product._isMerged,false);
  assert.equal(selection.product._mergedSnapshots,undefined);assert.equal(selection.product.snapshot_quantite,null);
});
test('optional products remain unselected and archived variants are skipped',()=>{
  for(const flag of [false,0,'0',undefined])assert.equal(selectRequiredBonVariant({...parent,isObligatoireVariant:flag}).variant,null);
  assert.equal(selectRequiredBonVariant({...parent,variants:[{...first,is_deleted:1},second]}).variant,second);
  assert.equal(selectRequiredBonVariant({...parent,variants:[]}).variant,null);
  assert.equal(selectRequiredBonVariant({...parent,isObligatoireVariant:undefined,is_obligatoire_variant:1}).variant,first);
});
