const error=message=>Object.assign(new Error(message),{httpStatus:400});
export function normalizeSalePublicationChoices(value) {
  if(value===undefined) return [];
  if(!Array.isArray(value)||value.length>100) throw error('Choix de publication invalides.');
  const byProduct=new Map();
  for(const item of value){
    if(!Number.isSafeInteger(item?.product_id)||item.product_id<=0||typeof item.ecom_published!=='boolean'||typeof item.expected_ecom_published!=='boolean') throw error('Choix de publication invalide.');
    const existing=byProduct.get(item.product_id);
    if(existing&&(existing.ecom_published!==item.ecom_published||existing.expected_ecom_published!==item.expected_ecom_published)) throw error('Choix de publication contradictoires pour un produit.');
    byProduct.set(item.product_id,item);
  }
  return [...byProduct.values()];
}
export function assertPublicationTargets(choices,productIds){
  const allowed=new Set(productIds.map(Number));
  if(choices.some(choice=>!allowed.has(choice.product_id))) throw error('La publication doit concerner un produit de la correction.');
}
export async function applySalePublicationChoices(db,choices,userId){
  for(const choice of [...choices].sort((a,b)=>a.product_id-b.product_id)){
    const [[product]]=await db.query('SELECT ecom_published FROM products WHERE id=? AND COALESCE(is_deleted,0)=0 FOR UPDATE',[choice.product_id]);
    if(!product) throw Object.assign(new Error('Produit introuvable.'),{httpStatus:404});
    if(Boolean(Number(product.ecom_published))!==choice.expected_ecom_published) throw Object.assign(new Error('La publication e-commerce a changé. Actualisez la page avant de valider.'),{httpStatus:409});
    await db.query('UPDATE products SET ecom_published=?,updated_by=?,updated_at=NOW() WHERE id=?',[choice.ecom_published?1:0,userId,choice.product_id]);
  }
}
