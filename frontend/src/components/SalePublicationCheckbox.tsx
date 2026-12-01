export default function SalePublicationCheckbox({checked,disabled,onChange}:{checked:boolean;disabled?:boolean;onChange:(value:boolean)=>void}){
  return <label className="mt-2 flex items-center gap-2 text-xs font-semibold text-stone-700" title="Publication du produit en e-commerce, commune à ses variantes. Enregistrée avec la validation.">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={event=>onChange(event.target.checked)}
      className="h-4 w-4 rounded border-stone-300 text-emerald-600 focus:ring-emerald-500 disabled:opacity-50" />
    Publier en e-commerce
  </label>;
}
