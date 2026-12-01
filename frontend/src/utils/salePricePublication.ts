export type SalePublicationChoice={product_id:number;ecom_published:boolean;expected_ecom_published:boolean};
export function salePublicationChoices(rows:Array<{product_id:number;ecom_published:boolean}>,drafts:Record<number,boolean>):SalePublicationChoice[]{
  const byProduct=new Map(rows.map(row=>[row.product_id,row]));
  return [...byProduct.values()].filter(row=>drafts[row.product_id]!==undefined&&drafts[row.product_id]!==row.ecom_published)
    .map(row=>({product_id:row.product_id,ecom_published:drafts[row.product_id],expected_ecom_published:row.ecom_published}));
}
