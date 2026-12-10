import React from 'react';
import { ClientsPanel } from './CommercialSpacePage';

// Page « Mes clients » d'un compte Commercial : uniquement ses clients commerciaux,
// création et modification (le serveur les rattache à lui).
const CommercialClientsSelfPage: React.FC = () => <div className="space-y-4"><ClientsPanel /></div>;

export default CommercialClientsSelfPage;
