import React, { useRef, useState } from 'react';
import { Building2, Upload } from 'lucide-react';
import { type InvoiceCompany, type InvoiceContact, useSaveInvoiceCompanyMutation, useSaveInvoiceContactMutation } from '../../store/api/gestionFacturesApi';
import { ErrorBanner, Label, Modal } from './shared';
import { errorMessage, fieldClass, primaryClass, secondaryClass } from './sharedValues';

const companyFields: { key: keyof Omit<InvoiceCompany, 'id' | 'logo_data_url'>; label: string; required?: boolean; type?: string; max?: number }[] = [
  { key: 'raison_sociale', label: 'Raison sociale', required: true }, { key: 'forme_juridique', label: 'Forme juridique' },
  { key: 'adresse', label: 'Adresse du siège', required: true }, { key: 'ville', label: 'Ville', required: true },
  { key: 'ice', label: 'ICE (15 chiffres)', required: true, max: 15 }, { key: 'if_fiscal', label: 'Identifiant fiscal (IF)', required: true },
  { key: 'taxe_professionnelle', label: 'Taxe professionnelle (TP)', required: true }, { key: 'rc', label: 'Registre de commerce (RC)', required: true },
  { key: 'rc_ville', label: 'Ville du registre de commerce', required: true }, { key: 'capital', label: 'Capital social (DH)' },
  { key: 'cnss', label: 'CNSS' }, { key: 'telephone', label: 'Téléphone', type: 'tel' }, { key: 'email', label: 'E-mail', type: 'email' },
  { key: 'rib', label: 'RIB' }, { key: 'site_web', label: 'Site web' },
];
export function CompanyForm({ company, close, saved }: { company?: InvoiceCompany; close: () => void; saved: (id: number) => void }) {
  const [logo, setLogo] = useState(company?.logo_data_url || ''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [save] = useSaveInvoiceCompanyMutation(), lock = useRef(false);
  const upload = async (file?: File) => {
    if (!file) return;
    setError('');
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 600 * 1024) { setError('Choisissez un logo PNG ou JPEG de 600 Ko maximum.'); return; }
    const reader = new FileReader(); reader.onload = () => setLogo(String(reader.result)); reader.onerror = () => setError('Impossible de lire ce logo.'); reader.readAsDataURL(file);
  };
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); if (lock.current) return;
    const form = new FormData(e.currentTarget), body = Object.fromEntries(companyFields.map(f => [f.key, String(form.get(f.key) || '').trim()])) as Omit<InvoiceCompany, 'id'>;
    if (!/^\d{15}$/.test(body.ice)) { setError('L’ICE doit contenir exactement 15 chiffres.'); return; }
    lock.current = true; setBusy(true); setError('');
    try { const result = await save({ id: company?.id, body: { ...body, logo_data_url: logo } }).unwrap(); saved(result.id); }
    catch (err) { setError(errorMessage(err)); } finally { lock.current = false; setBusy(false); }
  };
  return <Modal title={company ? 'Paramètres de la société' : 'Nouvelle société de facturation'} close={close} busy={busy}><form onSubmit={submit} className="space-y-5"><fieldset disabled={busy} className="space-y-5"><div className="flex items-center gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4"><div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border bg-white">{logo ? <img src={logo} alt="Logo de la société" className="h-full w-full object-contain p-1" /> : <Building2 className="text-slate-400" size={30} />}</div><div><label className={`${secondaryClass} cursor-pointer`}><Upload size={16} /> Choisir le logo<input className="sr-only" type="file" accept="image/png,image/jpeg" onChange={e => { void upload(e.target.files?.[0]); e.target.value = ''; }} /></label><p className="mt-2 text-xs text-slate-600">PNG ou JPEG · 600 Ko maximum</p>{logo && <button type="button" onClick={() => setLogo('')} className="mt-1 text-xs font-medium text-red-700 underline">Retirer le logo</button>}</div></div><div className="grid gap-4 sm:grid-cols-2">{companyFields.map(f => <Label key={f.key} title={f.label} required={f.required}><input name={f.key} className={fieldClass} type={f.type || 'text'} maxLength={f.max || (f.key === 'adresse' ? 1000 : 200)} pattern={f.key === 'ice' ? '[0-9]{15}' : undefined} inputMode={f.key === 'ice' ? 'numeric' : undefined} defaultValue={String(company?.[f.key] || '')} required={f.required} /></Label>)}</div></fieldset><ErrorBanner error={error} /><div className="flex justify-end gap-2 border-t pt-4"><button type="button" disabled={busy} className={secondaryClass} onClick={close}>Annuler</button><button disabled={busy} className={primaryClass}>{busy ? 'Enregistrement…' : 'Enregistrer la société'}</button></div></form></Modal>;
}

export function ContactForm({ companyId, type, contact, close }: { companyId: number; type: 'client' | 'fournisseur'; contact?: InvoiceContact; close: () => void }) {
  const [professional, setProfessional] = useState(contact ? Boolean(Number(contact.professionnel)) : true), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [save] = useSaveInvoiceContactMutation(), lock = useRef(false);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); if (lock.current) return;
    const form = new FormData(e.currentTarget), text = (k: string) => String(form.get(k) || '').trim();
    if (professional && !/^\d{15}$/.test(text('ice'))) { setError('L’ICE du professionnel doit contenir 15 chiffres.'); return; }
    lock.current = true; setBusy(true); setError('');
    try { await save({ companyId, id: contact?.id, body: { type, professionnel: professional, nom: text('nom'), adresse: text('adresse'), ice: text('ice'), if_fiscal: text('if_fiscal'), taxe_professionnelle: text('taxe_professionnelle'), rc: text('rc'), rc_ville: text('rc_ville'), telephone: text('telephone'), email: text('email') } }).unwrap(); close(); }
    catch (err) { setError(errorMessage(err)); } finally { lock.current = false; setBusy(false); }
  };
  return <Modal title={`${contact ? 'Modifier le' : 'Nouveau'} ${type}`} close={close} busy={busy}><form onSubmit={submit} className="space-y-5"><fieldset disabled={busy} className="space-y-4"><p className="text-sm text-slate-600">Ce {type} appartient à l’espace de cette société.</p><Label title="Nom / raison sociale" required><input name="nom" className={fieldClass} defaultValue={contact?.nom} required maxLength={200} /></Label><Label title="Adresse" required><textarea name="adresse" className={fieldClass} defaultValue={contact?.adresse} required maxLength={1000} rows={2} /></Label><label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={professional} onChange={e => setProfessional(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-blue-700" /> Professionnel / entreprise</label><div className="grid gap-4 sm:grid-cols-2"><Label title="ICE (15 chiffres)" required={professional}><input name="ice" className={fieldClass} defaultValue={contact?.ice} required={professional} maxLength={15} pattern="[0-9]{15}" inputMode="numeric" /></Label><Label title="Identifiant fiscal (IF)" required={professional && type === 'fournisseur'}><input name="if_fiscal" required={professional && type === 'fournisseur'} className={fieldClass} defaultValue={contact?.if_fiscal} maxLength={50} /></Label><Label title="Téléphone"><input name="telephone" type="tel" className={fieldClass} defaultValue={contact?.telephone} maxLength={50} /></Label><Label title="E-mail"><input name="email" type="email" className={fieldClass} defaultValue={contact?.email} maxLength={255} /></Label></div></fieldset><ErrorBanner error={error} /><div className="flex justify-end gap-2 border-t pt-4"><button type="button" className={secondaryClass} disabled={busy} onClick={close}>Annuler</button><button className={primaryClass} disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button></div></form></Modal>;
}
