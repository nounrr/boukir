const protectedFields=new Set(['cout_revient','cout_revient_pourcentage','prix_gros','prix_gros_pourcentage']);
const pairs:Record<string,string>={cout_revient:'cout_revient_pourcentage',cout_revient_pourcentage:'cout_revient',prix_gros:'prix_gros_pourcentage',prix_gros_pourcentage:'prix_gros',prix_vente:'prix_vente_pourcentage',prix_vente_pourcentage:'prix_vente'};
const allowed=new Set(['prix_achat','prix_vente','prix_vente_pourcentage','prix_vente_2','prix_vente_3',...protectedFields]);
const numeric=(value:unknown)=>Number(String(value??'').replace(',','.'));
const rounded=(value:number,decimals=6)=>String(Number(value.toFixed(decimals)));

export function bulkSnapshotPrices(rows:any[],source:any,field:string,edits:Record<number,any>,canEditCosts:boolean) {
  if(!allowed.has(field)||(!canEditCosts&&protectedFields.has(field)))return edits;
  // PV3 is generated in SQL. Copying it copies PV2, its exact source, instead
  // of attempting to write a generated column or reverse a rounded amount.
  const targetField=field==='prix_vente_3'?'prix_vente_2':field;
  const sourceValue={...source,...edits[source.id]}[targetField];
  if(sourceValue==null||String(sourceValue).trim()==='')return edits;
  const value=numeric(sourceValue);
  if(!Number.isFinite(value)||(!field.includes('pourcentage')&&value<0))return edits;
  const next={...edits};
  for(const row of rows) {
    if(!row?.id)continue;
    const current={...row,...edits[row.id]};
    const pa=numeric(current.prix_achat)||0;
    const updates:Record<string,string>={[targetField]:String(value)};
    if(field==='prix_achat'&&value!==pa) {
      if(value>0) {
        updates.prix_vente_pourcentage=rounded(((numeric(current.prix_vente)||0)/value-1)*100,2);
        if(canEditCosts)for(const price of ['cout_revient','prix_gros'])updates[price]=rounded(value*(1+(numeric(current[price+'_pourcentage'])||0)/100));
      }
    } else if(pairs[field]&&pa>0) {
      updates[pairs[field]]=field.includes('pourcentage')?rounded(pa*(1+value/100)):rounded((value/pa-1)*100,2);
    }
    next[row.id]={...edits[row.id],...updates};
  }
  return next;
}

export function serializeSnapshotPriceValue(field:string,value:unknown) {
  const number=numeric(value)||0;
  return field.endsWith('_pourcentage')?number:Math.max(0,number);
}
