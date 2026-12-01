
import React from 'react';
import { BOUKIR_DOCUMENT_LOGO_URL } from '../../../shared/documentBranding.js';
import logo1 from "./logo1.png";
import logoPlaceholder from "./logo-placeholder.svg";
interface CompanyHeaderProps {
  companyType?: 'DIAMOND' | 'MPC';
  projectName?: string;
}

const CompanyHeader: React.FC<CompanyHeaderProps> = ({ 
  companyType = 'DIAMOND',
  projectName,
}) => {
  const logoCurrent = companyType === 'MPC' ? logo1 : BOUKIR_DOCUMENT_LOGO_URL;

  // Définir les informations selon le type de société
  const companyInfo = {
    DIAMOND: {
      name: 'BOUKIR DIAMOND',
      subtitle: 'CONSTRUCTION STORE',
      description: 'Vente de Matériaux de Construction céramique, et de Marbre',
      adresse: 'IKAMAT REDOUAN 1 AZIB HAJ KADDOUR LOCAL 1 ET N2 - TANGER',
      phones: "GSM: 0650812894 - Tél: 0666216657",
      email: "EMAIL: boukir.diamond23@gmail.com",
    },
    MPC: {
      name: 'MPC BOUKIR',
      subtitle: '',
      description: 'Vente de Matériaux de Construction céramique, et de Marbre',
      phones: "GSM: 0650812894 - Tél: 0666216657",
      adresse: 'ALot Awatif N°179 - TANGER',
      email: "EMAIL: boukir.diamond23@gmail.com",
    }
  };

  const currentCompany = companyInfo[companyType];

  if (projectName !== undefined) {
    return (
      <div className="company-document-header flex w-full flex-col justify-center items-center mb-6 border-b-2 border-orange-500 pb-4 text-center">
        <img src={logoCurrent} alt={`Logo ${currentCompany.name}`} className="logo-large object-contain mb-2 mx-auto block" style={{ width: 'auto', height: 94, maxWidth: 112 }} />
        <h1 className="text-xl font-bold text-gray-800 mb-4 text-center whitespace-pre-wrap break-words min-w-0">{projectName}</h1>
      </div>
    );
  }

  return (
    <div className="company-document-header flex w-full flex-col justify-center items-center mb-6 border-b-2 border-orange-500 pb-4 text-center">
      <div className="flex w-full flex-col items-center justify-center gap-2">
        <div className="w-28 h-24 shrink-0 flex items-center justify-center rounded">
            
            <img 
            src={logoCurrent}
            onError={(e) => { e.currentTarget.src = logoPlaceholder; }}
              alt={`Logo ${currentCompany.name}`} 
              className="logo-large object-contain mx-auto block"
              style={{ width: 'auto', height: 94, maxWidth: 112 }}
            />
          
        </div>
        
        <div className="w-full min-w-0 text-center titles">
          <h1 className="text-xl font-bold text-gray-800 mb-1">{currentCompany.name}</h1>
          <h2 className="text-lg font-semibold text-gray-700 mb-1">{currentCompany.subtitle}</h2>
          <p className="text-sm text-gray-600 italic">{currentCompany.description}</p>
          <p className="text-sm text-gray-600 italic">{currentCompany.phones}</p>
          <p className="text-sm text-gray-600 italic">{currentCompany.adresse}</p>
        </div>
      </div>
    </div>
  );
};

export default CompanyHeader;
