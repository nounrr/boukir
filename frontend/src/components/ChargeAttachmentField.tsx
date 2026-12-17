import React, { useRef } from 'react';
import { Camera, FileUp, Paperclip, X } from 'lucide-react';
import { useUploadChargeDocumentMutation } from '../store/api/uploadApi';
import { toBackendUrl } from '../utils/url';
import { showError } from '../utils/notifications';

// Pièce jointe d'un bon de charge : prendre une photo (téléphone) ou importer une image / un PDF.
const ChargeAttachmentField: React.FC<{ value: string | null | undefined; onChange: (value: string | null) => void; disabled?: boolean }> = ({ value, onChange, disabled }) => {
  const [upload, { isLoading }] = useUploadChargeDocumentMutation();
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const send = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { showError('Fichier trop lourd (10 Mo maximum).'); return; }
    try { onChange((await upload(file).unwrap()).fileUrl); }
    catch (error: any) { showError(error?.data?.message || 'Envoi du fichier impossible. Utilisez une image JPG, PNG, WEBP ou un PDF.'); }
  };
  const isPdf = Boolean(value && value.toLowerCase().endsWith('.pdf'));
  const button = 'inline-flex items-center gap-2 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50';
  return (
    <div className="rounded-md border border-gray-200 bg-gray-50 p-3">
      <p className="mb-2 text-sm font-medium text-gray-700">Pièce jointe (reçu, facture)</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={disabled || isLoading} onClick={() => cameraRef.current?.click()}><Camera size={16} />Prendre une photo</button>
        <button type="button" className={button} disabled={disabled || isLoading} onClick={() => fileRef.current?.click()}><FileUp size={16} />Importer image ou PDF</button>
        {isLoading && <span className="text-sm text-gray-500">Envoi…</span>}
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={send} />
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={send} />
      </div>
      {value && (
        <div className="mt-3 flex items-center gap-3">
          {isPdf
            ? <a href={toBackendUrl(value)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-blue-700 underline"><Paperclip size={14} />Ouvrir le PDF</a>
            : <a href={toBackendUrl(value)} target="_blank" rel="noreferrer"><img src={toBackendUrl(value)} alt="Pièce jointe du bon de charge" className="h-20 w-20 rounded border border-gray-200 object-cover" /></a>}
          <button type="button" disabled={disabled} onClick={() => onChange(null)} className="inline-flex items-center gap-1 text-sm text-red-600 hover:underline"><X size={14} />Retirer</button>
        </div>
      )}
    </div>
  );
};

export default ChargeAttachmentField;
