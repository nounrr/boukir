import {useGetEmployeeBonsAccessQuery} from '../../store/api/employeeBonsApi';
import { useGetPurchasePriceReviewAccessQuery } from '../../store/api/purchasePriceReviewsApi';
import { useGetFacturesAccessQuery } from '../../store/api/facturesApi';
import { useGetProjetsAccessQuery } from '../../store/api/projetsApi';
import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Home,
  Package,
  FileText,
  Users,
  BarChart3,
  X,
  DollarSign,
  HardHat,
} from 'lucide-react';
import { useAuth } from '../../hooks/redux';
import { useDeliveryAccessQuery } from '../../store/api/deliveryRunsApi';
import { canManageEmployees, CATEGORY_EXCEL_ROLES } from '../../utils/permissions';
import { canAccessEmployeePage } from '../../utils/employeePagePermissions';
import { canAccessCharges } from '../../utils/chargePermissions';
import { isCommercialPage } from '../../utils/commercialPages';
import { useGetMyMaalemReviewPermissionsQuery } from '../../store/api/maalemReviewPermissionsApi';
import { useGetMyFondCaissePermissionsQuery } from '../../store/api/fondCaisseApi';
import { useGetMyStatsDetailsPermissionsQuery } from '../../store/api/statsApi';
import { useGetArchivedProductsAccessQuery, useGetSalePriceCorrectionAccessQuery } from '../../store/api/productsApi';

// Bottom navigation bar (mobile). Groups pages: one icon per group; tap shows group's pages.
interface MobileBottomNavProps {
  tabletCompact?: boolean;
}

const MobileBottomNav: React.FC<MobileBottomNavProps> = ({ tabletCompact = false }) => {
  const { user } = useAuth();
  const { data: factureAccess } = useGetFacturesAccessQuery(undefined, { skip: !user?.role, pollingInterval: 30000, refetchOnFocus: true });
  const {data:employeeBonsAccess}=useGetEmployeeBonsAccessQuery(undefined,{skip:!user?.role,refetchOnFocus:true});
  const { data: projetAccess } = useGetProjetsAccessQuery(undefined, { skip: !user?.role, pollingInterval: 30000, refetchOnFocus: true });
  const { data: deliveryAccess } = useDeliveryAccessQuery(undefined, { skip: !user, pollingInterval: 30000, refetchOnFocus: true });
  const navigate = useNavigate();
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const isChefChauffeur = user?.role === 'ChefChauffeur';
  const reviewRole = user?.role === 'Manager' || user?.role === 'ManagerPlus';
  const { data: reviewPermissions } = useGetMyMaalemReviewPermissionsQuery(undefined, { skip: !reviewRole });
  const canViewMaalemReviews = user?.role === 'PDG' || reviewPermissions?.view === true;
  const { data: fondCaissePermissions } = useGetMyFondCaissePermissionsQuery(undefined, { skip: !user?.role || isChefChauffeur });
  const canOpenFondCaisse = user?.role === 'PDG' || fondCaissePermissions?.ouverture === true;
  const { data: statsDetailsPermissions } = useGetMyStatsDetailsPermissionsQuery(undefined, { skip: !user?.role || isChefChauffeur });
  const canViewStatsDetails = user?.role === 'PDG' || statsDetailsPermissions?.consultation === true;
  const { data: salePriceCorrectionAccess } = useGetSalePriceCorrectionAccessQuery(undefined, {
    skip: !user?.role || isChefChauffeur,
    refetchOnFocus: true,
  });
  const canViewSalePriceCorrections = user?.role === 'PDG' || salePriceCorrectionAccess?.allowed === true;
  const { data: purchaseReviewAccess } = useGetPurchasePriceReviewAccessQuery(undefined, { skip: !user?.role, refetchOnFocus: true });
  const canViewPurchaseReviews = purchaseReviewAccess?.allowed === true;
  const { data: archivedProductsAccess } = useGetArchivedProductsAccessQuery(undefined, {
    skip: !user?.role,
    pollingInterval: 30000,
    refetchOnFocus: true,
  });
  const canViewArchivedProducts = user?.role === 'PDG' || archivedProductsAccess?.allowed === true;

  const groups = isChefChauffeur ? [
    {
      key: 'ops', label: 'Opérations', icon: FileText,
      items: [
        { name: 'Bons', to: '/bons', show: true },
        {name:'Bons employés',to:'/bons-employes',show:employeeBonsAccess?.allowed===true},
        { name: 'Produits archivés', to: '/products/archived', show: canViewArchivedProducts },
        { name: 'Projets', to: '/projets', show: projetAccess?.allowed === true },
        { name: 'Factures', to: '/factures', show: factureAccess?.allowed === true },
        { name: 'Livraisons', to: '/livraisons', show: deliveryAccess?.allowed === true },
        { name: 'Stats livraisons', to: '/livraisons/statistiques', show: deliveryAccess?.allowed === true },
        { name: 'Véhicules', to: '/vehicules', show: true },
        { name: 'GPS', to: '/gps', show: true },
        { name: 'Employés', to: '/employees', show: canManageEmployees(user) },
        { name: 'Employés archivés', to: '/employees/archive', show: canAccessEmployeePage(user, 'archives') },
        { name: 'Salaires', to: '/salaires', show: canAccessEmployeePage(user, 'salary_details') },
      ],
    },
  ] : [
    {
      key: 'general', label: 'Général', icon: Home,
      items: [
        { name: 'Accueil', to: '/dashboard', show: true },
        { name: 'Notes & tâches PDG', to: '/pdg-board', show: user?.role === 'PDG' },
        { name: 'Projets', to: '/projets', show: projetAccess?.allowed === true },
        { name: 'Factures', to: '/factures', show: factureAccess?.allowed === true },
      ],
    },
    {
      key: 'produits', label: 'Produits', icon: Package,
      items: [
        { name: 'Stock', to: '/stock', show: true },
        { name: 'Inventaire du stock', to: '/inventaire', show: true },
        { name: 'Comptage inventaire', to: '/comptage-inventaire', show: true },
        { name: 'Stock faible rotation', to: '/slow-moving-stock', show: user?.role === 'PDG' },
        { name: 'Photos Produits', to: '/product-photos', show: true },
        { name: 'Qualité images', to: '/products/image-enhancement', show: !isChefChauffeur },
        { name: 'Produits Translate', to: '/products/translate', show: true },
        { name: 'Catégories', to: '/categories', show: true },
        { name: 'Catégorie Excel', to: '/category-excel', show: !!user?.role && CATEGORY_EXCEL_ROLES.includes(user.role) },
        { name: 'Produits archivés', to: '/products/archived', show: canViewArchivedProducts },
        { name: 'Solver prix achat', to: '/solver-prix-achat', show: user?.role === 'PDG' },
        { name: 'Correction prix ventes', to: '/products/sale-price-corrections', show: canViewSalePriceCorrections },
        { name: 'Hausses prix d’achat', to: '/products/purchase-price-reviews', show: canViewPurchaseReviews },
      ],
    },
    {
      key: 'bons', label: 'Bons', icon: FileText,
      items: [
        { name: 'Bons', to: '/bons', show: true },
        {name:'Bons employés',to:'/bons-employes',show:employeeBonsAccess?.allowed===true},
        { name: 'Projets', to: '/projets', show: projetAccess?.allowed === true },
        { name: 'Factures', to: '/factures', show: factureAccess?.allowed === true },
        { name: 'Livraisons', to: '/livraisons', show: deliveryAccess?.allowed === true },
        { name: 'Stats livraisons', to: '/livraisons/statistiques', show: deliveryAccess?.allowed === true },
        { name: 'Véhicules', to: '/vehicules', show: true },
        { name: 'GPS', to: '/gps', show: true },
        { name: 'Remises', to: '/remises', show: true },
      ],
    },
    {
      key: 'caisse', label: 'Caisse', icon: DollarSign,
      items: [
        { name: 'Caisse', to: '/caisse', show: true },
        { name: 'Fond de caisse', to: '/fond-caisse', show: canOpenFondCaisse },
  { name: 'Talons', to: '/talons', show: user?.role === 'PDG' || user?.role === 'Manager' || user?.role === 'ManagerPlus' },
  { name: 'Talon Caisse', to: '/talon-caisse', show: user?.role === 'PDG' || user?.role === 'Manager' || user?.role === 'ManagerPlus' },
      ],
    },
    {
      key: 'rapports', label: 'Rapports', icon: BarChart3,
      items: [
        { name: 'Rapports', to: '/reports', show: user?.role === 'PDG' },
        { name: 'Stats détaillées', to: '/reports/details', show: user?.role === 'PDG' || canViewStatsDetails },
      ],
    },
    {
      key: 'gestion', label: 'Gestion', icon: Users,
      items: [
        { name: 'Employés', to: '/employees', show: canManageEmployees(user) },
        { name: 'Employés archivés', to: '/employees/archive', show: canAccessEmployeePage(user, 'archives') },
        { name: 'Salaires', to: '/salaires', show: canAccessEmployeePage(user, 'salary_details') },
        { name: 'Clients commerciaux', to: '/clients-commerciaux', show: user?.role === 'PDG' },
        { name: 'Profits commerciaux', to: '/profits-commerciaux', show: ['PDG', 'Commercial'].includes(user?.role || '') },
        { name: 'Gestion commerciale', to: '/gestion-commerciale', show: user?.role === 'PDG' },
        { name: 'Autorisations', to: '/employees/permissions', show: user?.role === 'PDG' },
        { name: 'Mes clients', to: '/mes-clients', show: user?.role === 'Commercial' },
        { name: 'Client', to: '/clients', show: !['Employé', 'Commercial'].includes(user?.role || '') },
        { name: 'Clients e-commerce', to: '/clients-ecommerce', show: user?.role === 'PDG' },
        { name: 'Fournisseur', to: '/fournisseurs', show: !['Employé', 'Commercial'].includes(user?.role || '') },
        { name: 'Charge', to: '/charges', show: canAccessCharges(user, 'view') },
        { name: 'Paramètres UI', to: '/settings/ui', show: user?.role === 'PDG' },
      ],
    },
    {
      key: 'maalems', label: 'Maalems', icon: HardHat,
      items: [
        { name: 'Demandes de service', to: '/service-requests', show: user?.role === 'PDG' || user?.role === 'Manager' || user?.role === 'ManagerPlus' },
        { name: 'Paiements Maalems', to: '/maalem-earnings', show: user?.role === 'PDG' || user?.role === 'Manager' || user?.role === 'ManagerPlus' },
        { name: 'Avis Maalem', to: '/maalem-reviews', show: canViewMaalemReviews },
        { name: 'Maalems', to: '/maalems', show: user?.role === 'PDG' },
        { name: 'Catégories Maalem', to: '/maalem-categories', show: user?.role === 'PDG' },
        { name: 'Catalogue des services', to: '/services', show: user?.role === 'PDG' },
      ],
    },
    // Profil retiré du menu (accès via header). Outils supprimé selon demande.
  ];

  // Un compte commercial n'a que ses pages.
  if (user?.role === 'Commercial') groups.forEach(g => g.items.forEach(i => { i.show = i.show && isCommercialPage(i.to); }));
  const visibleGroups = groups.filter(g => g.items.some(i => i.show));

  const handleGroupPress = (g: typeof groups[number]) => {
    const visibleItems = g.items.filter(i => i.show);
    if (visibleItems.length === 1) {
      // Navigate directly if only one page in group
      navigate(visibleItems[0].to);
      return;
    }
    setOpenGroup(prev => prev === g.key ? null : g.key);
  };

  return (
    <>
      {openGroup && (
        <button
          type="button"
          aria-label="Fermer le menu groupe"
          onClick={() => setOpenGroup(null)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setOpenGroup(null); } }}
          className={`fixed inset-0 z-40 ${tabletCompact ? 'lg:hidden' : 'md:hidden'}`}
        >
          <div className="absolute inset-0 bg-black/30" />
          {(() => {
            const g = visibleGroups.find(gr => gr.key === openGroup);
            if (!g) return null;
            const items = g.items.filter(i => i.show);
            return (
              <div className="absolute bottom-20 left-2 right-2 rounded-xl bg-white shadow-xl p-4 max-h-[55vh] overflow-y-auto animate-slide-up border border-gray-200">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-base font-semibold text-gray-800">{g.label}</h3>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setOpenGroup(null); }}
                    className="p-2 rounded-full hover:bg-gray-100 text-gray-500"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  {items.map(o => (
                    <NavLink
                      key={o.name}
                      to={o.to}
                      onClick={(e) => { e.stopPropagation(); setOpenGroup(null); }}
                      className={({ isActive }) => `flex flex-col items-center justify-center rounded-xl p-4 border text-center transition-colors min-h-[80px] ${isActive ? 'bg-primary-50 text-primary-700 border-primary-300' : 'text-gray-600 hover:bg-gray-50 border-gray-200'}`}
                    >
                      {/* try to find icon from groups definitions */}
                      {/* Use group icon as fallback; not storing per-item icon here to keep overlay compact */}
                      <g.icon className="w-7 h-7 mb-2" />
                      <span className="font-medium leading-tight">{o.name}</span>
                    </NavLink>
                  ))}
                </div>
              </div>
            );
          })()}
        </button>
      )}
      <nav className={`fixed ${tabletCompact ? 'lg:hidden' : 'md:hidden'} bottom-0 left-0 right-0 z-50 bg-white border-t shadow-lg flex justify-around items-stretch h-20 px-1 py-1`}>
        {visibleGroups.map(g => {
          const Icon = g.icon;
          const active = openGroup === g.key; // simple active state highlight when open
          return (
            <button
              key={g.key}
              type="button"
              onClick={() => handleGroupPress(g)}
              className={`flex flex-col items-center justify-center flex-1 text-[10px] font-medium transition-colors px-1 py-1 rounded-lg ${active ? 'text-primary-600 bg-primary-50' : 'text-gray-600 hover:text-gray-800 hover:bg-gray-50'}`}
            >
              <Icon className="w-5 h-5 mb-1" />
              <span className="leading-tight text-center">{g.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
};

export default MobileBottomNav;
