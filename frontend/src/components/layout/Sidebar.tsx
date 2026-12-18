import {useGetEmployeeBonsAccessQuery} from '../../store/api/employeeBonsApi';
import { useGetPurchasePriceReviewAccessQuery } from '../../store/api/purchasePriceReviewsApi';
import { useGetFacturesAccessQuery } from '../../store/api/facturesApi';
import { useGetGestionFacturesAccessQuery } from '../../store/api/gestionFacturesApi';
import { useGetProjetsAccessQuery } from '../../store/api/projetsApi';
import React from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../../hooks/redux';
import { useServiceRequestActivity } from '../../hooks/useServiceRequestActivity';
import { useDeliveryAccessQuery } from '../../store/api/deliveryRunsApi';
import { canManageEmployees, CATEGORY_EXCEL_ROLES } from '../../utils/permissions';
import { canAccessEmployeePage } from '../../utils/employeePagePermissions';
import { canAccessCharges } from '../../utils/chargePermissions';
import { isCommercialPage } from '../../utils/commercialPages';
import { canViewInternalPrices } from '../../utils/internalPrices';
import { useGetMyMaalemReviewPermissionsQuery } from '../../store/api/maalemReviewPermissionsApi';
import { useGetMyAbsencePermissionsQuery } from '../../store/api/absencesApi';
import { useGetMyFondCaissePermissionsQuery } from '../../store/api/fondCaisseApi';
import { useGetMyStatsDetailsPermissionsQuery } from '../../store/api/statsApi';
import { useGetArchivedProductsAccessQuery, useGetSalePriceCorrectionAccessQuery } from '../../store/api/productsApi';
import {
  Users,
  Package,
  Languages,
  FileText,
  Truck,
  CreditCard,
  BarChart3,
  Home,
  Tags,
  Activity,
  Upload,
  Percent,
  ClipboardList,
  Banknote,
  Wallet,
  Archive,
  CalendarClock,
  CalendarX,
  PieChart,
  Award,
  Image,
  Settings,
  ShieldCheck,
  BadgeDollarSign,
  FolderTree,
  Warehouse,
  Camera,
  FileCheck2,
  TrendingDown,
  CircleDollarSign,
  HardHat,
  Wrench,
  Download,
  MessageSquareText,
  ListTodo,
  FolderKanban,
  ImageUp,
  Search,
  X,
  ChevronsLeft,
  ChevronsRight,
  PanelLeftClose,
  Bell,
  Satellite,
} from 'lucide-react';

interface SidebarProps {
  isOpen: boolean;
  tabletCompact?: boolean;
  /** Réduire (icônes seules) / agrandir le menu. */
  onToggle?: () => void;
  /** Masquer complètement le menu. */
  onHide?: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({ isOpen, tabletCompact = false, onToggle, onHide }) => {
  const { unreadCount: serviceUnreadCount } = useServiceRequestActivity();
  const [pageSearch, setPageSearch] = React.useState('');
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const navRef = React.useRef<HTMLElement>(null);
  const pageLinks = () => Array.from(navRef.current?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? []);
  // Flèches haut / bas, Début / Fin : passer d'une page du menu à l'autre au clavier.
  const moveWithArrows = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const links = pageLinks();
    if (!links.length) return;
    event.preventDefault();
    const index = links.indexOf(document.activeElement as HTMLAnchorElement);
    let next = 0;
    if (event.key === 'End') next = links.length - 1;
    else if (event.key === 'ArrowDown') next = index < 0 ? 0 : Math.min(index + 1, links.length - 1);
    else if (event.key === 'ArrowUp') {
      if (index <= 0) { searchInputRef.current?.focus(); return; }
      next = index - 1;
    }
    links[next].focus();
    links[next].scrollIntoView({ block: 'nearest' });
  };
  const { user } = useAuth();
  const { data: factureAccess } = useGetFacturesAccessQuery(undefined, { skip: !user?.role, pollingInterval: 30000, refetchOnFocus: true });
  const { data: gestionFacturesAccess } = useGetGestionFacturesAccessQuery(undefined, { skip: !user?.role, pollingInterval: 30000, refetchOnFocus: true });
  const {data:employeeBonsAccess}=useGetEmployeeBonsAccessQuery(undefined,{skip:!user?.role,refetchOnFocus:true});
  const { data: projetAccess } = useGetProjetsAccessQuery(undefined, { skip: !user?.role, pollingInterval: 30000, refetchOnFocus: true });
  const { data: deliveryAccess } = useDeliveryAccessQuery(undefined, { skip: !user, pollingInterval: 30000, refetchOnFocus: true });
  const isChefChauffeur = user?.role === 'ChefChauffeur';
  const reviewRole = user?.role === 'Manager' || user?.role === 'ManagerPlus';
  const { data: reviewPermissions } = useGetMyMaalemReviewPermissionsQuery(undefined, { skip: !reviewRole });
  const canViewMaalemReviews = user?.role === 'PDG' || reviewPermissions?.view === true;
  const { data: absencePermissions } = useGetMyAbsencePermissionsQuery(undefined, { skip: !user?.role || isChefChauffeur });
  const canManageAbsences = user?.role === 'PDG' || absencePermissions?.gestion === true;
  const canViewAbsenceStats = user?.role === 'PDG' || absencePermissions?.statistiques === true;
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

  // Grouped navigation for desktop sidebar (mobile uses bottom nav)
  const groups: { title: string; items: { name: string; href: string; icon: any; show: boolean }[] }[] = [
    {
      title: 'Général',
      items: [
        { name: 'Tableau de bord', href: '/dashboard', icon: Home, show: !isChefChauffeur },
        { name: 'Profits commerciaux', href: '/profits-commerciaux', icon: BadgeDollarSign, show: ['PDG', 'Commercial'].includes(user?.role || '') },
        { name: 'Notes & tâches PDG', href: '/pdg-board', icon: ListTodo, show: user?.role === 'PDG' },
        { name: 'Projets', href: '/projets', icon: FolderKanban, show: projetAccess?.allowed === true },
        { name: 'Factures', href: '/factures', icon: FileText, show: factureAccess?.allowed === true },
        { name: 'Gestion factures', href: '/gestion-factures', icon: FileText, show: gestionFacturesAccess?.allowed === true },
        { name: 'Mes Informations', href: '/employee/self', icon: Users, show: !isChefChauffeur && ['Employé', 'Commercial'].includes(user?.role || '') },
      ],
    },
    {
      title: 'Tiers',
      items: [
        { name: 'Mes clients', href: '/mes-clients', icon: Users, show: user?.role === 'Commercial' },
        { name: 'Client', href: '/clients', icon: Users, show: !isChefChauffeur && !['Employé', 'Commercial'].includes(user?.role || '') },
        { name: 'Clients e-commerce', href: '/clients-ecommerce', icon: Users, show: user?.role === 'PDG' },
        { name: 'Fournisseur', href: '/fournisseurs', icon: Users, show: !isChefChauffeur && !['Employé', 'Commercial'].includes(user?.role || '') },
        { name: 'Charge', href: '/charges', icon: Users, show: canAccessCharges(user, 'view') },
        { name: 'Charges archivées', href: '/charges/archives', icon: Archive, show: canAccessCharges(user, 'view') },
        { name: 'Garanties', href: '/garanties', icon: ShieldCheck, show: user?.role === 'PDG' },
        { name: 'Contacts Archivés', href: '/contacts-archiver', icon: Archive, show: !isChefChauffeur && !['Employé', 'Commercial'].includes(user?.role || '') },
      ],
    },
    {
      title: 'Catalogue',
      items: [
        { name: 'Stock', href: '/stock', icon: Package, show: !isChefChauffeur },
        { name: 'Stock dépôt 2', href: '/stock-depot-2', icon: Warehouse, show: !isChefChauffeur },
        { name: 'Stock faible rotation', href: '/slow-moving-stock', icon: TrendingDown, show: user?.role === 'PDG' },
        { name: 'Inventaire du stock', href: '/inventaire', icon: ClipboardList, show: !isChefChauffeur && user?.role !== undefined },
        { name: 'Comptage inventaire', href: '/comptage-inventaire', icon: ListTodo, show: !isChefChauffeur && user?.role !== undefined },
        { name: 'Catégories', href: '/categories', icon: Tags, show: !isChefChauffeur },
        { name: 'Catégorie Excel', href: '/category-excel', icon: Upload, show: !!user?.role && CATEGORY_EXCEL_ROLES.includes(user.role) },
        { name: 'Marques', href: '/brands', icon: Award, show: !isChefChauffeur },
        { name: 'Produits archivés', href: '/products/archived', icon: Package, show: canViewArchivedProducts },
      ],
    },
    {
      title: 'Fiches produits',
      items: [
        { name: 'Photos Produits', href: '/product-photos', icon: Camera, show: !isChefChauffeur },
        { name: 'Qualité images', href: '/products/image-enhancement', icon: ImageUp, show: !isChefChauffeur },
        { name: 'Produits Translate', href: '/products/translate', icon: Languages, show: !isChefChauffeur },
        { name: 'Correction noms', href: '/products/name-corrections', icon: FileCheck2, show: !isChefChauffeur },
        { name: 'Correction prix ventes', href: '/products/sale-price-corrections', icon: CircleDollarSign, show: canViewSalePriceCorrections },
        { name: 'Hausses prix d’achat', href: '/products/purchase-price-reviews', icon: BadgeDollarSign, show: canViewPurchaseReviews },
        { name: 'Solver prix achat', href: '/solver-prix-achat', icon: BadgeDollarSign, show: user?.role !== 'Chauffeur' && canViewInternalPrices(user) },
        { name: 'Solver catégorie', href: '/solver-categorie', icon: FolderTree, show: !isChefChauffeur },
      ],
    },
    {
      title: 'Ventes',
      items: [
        { name: 'Bons', href: '/bons', icon: FileText, show: true },
        {name:'Bons employés',href:'/bons-employes',icon:FileText,show:employeeBonsAccess?.allowed===true},
        { name: 'Livraisons', href: '/livraisons', icon: Truck, show: deliveryAccess?.allowed === true },
        { name: 'Stats livraisons', href: '/livraisons/statistiques', icon: BarChart3, show: deliveryAccess?.allowed === true },
        { name: 'Remises', href: '/remises', icon: Percent, show: !isChefChauffeur },
        { name: 'Véhicules', href: '/vehicules', icon: Truck, show: isChefChauffeur || user?.role === 'PDG' || user?.role === 'Manager' || user?.role === 'ManagerPlus' },
        { name: 'GPS', href: '/gps', icon: Satellite, show: isChefChauffeur || user?.role === 'PDG' || user?.role === 'Manager' || user?.role === 'ManagerPlus' },
      ],
    },
    {
      title: 'Trésorerie',
      items: [
        { name: 'Caisse', href: '/caisse', icon: CreditCard, show: !isChefChauffeur },
        { name: 'Fond de caisse', href: '/fond-caisse', icon: Wallet, show: canOpenFondCaisse },
        { name: 'Talons', href: '/talons', icon: ClipboardList, show: !isChefChauffeur && (user?.role === 'PDG' || user?.role === 'ManagerPlus') },
        { name: 'Talon Caisse', href: '/talon-caisse', icon: Wallet, show: !isChefChauffeur && (user?.role === 'PDG' || user?.role === 'ManagerPlus') },
      ],
    },
    {
      title: 'Maalems & Services',
      items: [
        { name: 'Demandes de service', href: '/service-requests', icon: ClipboardList, show: user?.role === 'PDG' || user?.role === 'Manager' || user?.role === 'ManagerPlus' },
        { name: 'Paiements Maalems', href: '/maalem-earnings', icon: Banknote, show: user?.role === 'PDG' || user?.role === 'Manager' || user?.role === 'ManagerPlus' },
        { name: 'Avis Maalem', href: '/maalem-reviews', icon: MessageSquareText, show: canViewMaalemReviews },
        { name: 'Maalems', href: '/maalems', icon: HardHat, show: user?.role === 'PDG' },
        { name: 'Catégories Maalem', href: '/maalem-categories', icon: Tags, show: user?.role === 'PDG' },
        { name: 'Catalogue des services', href: '/services', icon: Wrench, show: user?.role === 'PDG' },
      ],
    },
    {
      title: 'E-commerce',
      items: [
        { name: 'Promo codes', href: '/promo-codes', icon: Percent, show: !isChefChauffeur && (user?.role === 'PDG' || user?.role === 'Manager' || user?.role === 'ManagerPlus') },
        { name: 'Hero Slides', href: '/hero-slides', icon: Image, show: !isChefChauffeur && (user?.role === 'PDG' || user?.role === 'Manager' || user?.role === 'ManagerPlus') },
      ],
    },
    {
      title: 'Ressources humaines',
      items: [
        { name: 'Employés', href: '/employees', icon: Users, show: canManageEmployees(user) },
        { name: 'Employés archivés', href: '/employees/archive', icon: Archive, show: canAccessEmployeePage(user, 'archives') },
        { name: 'Salaires', href: '/salaires', icon: Wallet, show: canAccessEmployeePage(user, 'salary_details') },
        { name: 'Absences', href: '/absences', icon: CalendarX, show: !isChefChauffeur && (canManageAbsences || canViewAbsenceStats) },
        { name: 'Stats absences', href: '/absences/statistiques', icon: PieChart, show: !isChefChauffeur && canViewAbsenceStats },
        { name: "Horaires d'Accès", href: '/employees/permissions?section=schedules', icon: CalendarClock, show: !isChefChauffeur && user?.role === 'PDG' },
        { name: 'Clients commerciaux', href: '/clients-commerciaux', icon: Users, show: user?.role === 'PDG' },
        { name: 'Gestion commerciale', href: '/gestion-commerciale', icon: Users, show: user?.role === 'PDG' },
        { name: 'Autorisations', href: '/employees/permissions', icon: ShieldCheck, show: user?.role === 'PDG' },
      ],
    },
    {
      title: 'Rapports',
      items: [
        { name: 'Rapports', href: '/reports', icon: BarChart3, show: !isChefChauffeur && user?.role === 'PDG' },
        { name: 'Stats détaillées', href: '/reports/details', icon: Activity, show: !isChefChauffeur && (user?.role === 'PDG' || canViewStatsDetails) },
        { name: "Chiffre d'affaires", href: '/chiffre-affaires', icon: BarChart3, show: !isChefChauffeur && user?.role === 'PDG' },
        { name: 'Audit', href: '/audit', icon: Activity, show: !isChefChauffeur && user?.role === 'PDG' },
      ],
    },
    {
      title: 'Outils',
      items: [
        { name: 'Import Excel', href: '/import', icon: Upload, show: !isChefChauffeur && user?.role !== undefined },
        { name: 'Export produits', href: '/export/products', icon: Download, show: !isChefChauffeur && user?.role !== undefined },
        { name: 'Export contacts', href: '/export/contacts', icon: Download, show: !isChefChauffeur && !['Employé', 'Commercial'].includes(user?.role || '') },
        { name: 'Paramètres UI', href: '/settings/ui', icon: Settings, show: !isChefChauffeur && user?.role === 'PDG' },
      ],
    },
  ];

  const normalizeSearch = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const searchWords = isOpen ? normalizeSearch(pageSearch).trim().split(/\s+/).filter(Boolean) : [];
  const visibleGroups = groups.map(group => ({
    ...group,
    items: group.items.filter(item => item.show && (user?.role !== 'Commercial' || isCommercialPage(item.href)) && searchWords.every(word =>
      normalizeSearch(`${item.name} ${group.title}`).includes(word)
    )),
  })).filter(group => group.items.length > 0);

  return (
    <aside
      className={`${tabletCompact ? 'hidden lg:flex' : 'hidden md:flex'} flex-col fixed top-14 left-0 z-30 bg-white border-r border-gray-200 transition-all duration-300 ease-in-out ${
        isOpen ? 'w-64' : 'w-16'
      }`}
      style={{ height: 'calc(100vh - 56px)' }}
    >
      {onToggle && (
        <button
          type="button"
          onClick={onToggle}
          title={isOpen ? 'Réduire le menu' : 'Agrandir le menu'}
          aria-label={isOpen ? 'Réduire le menu' : 'Agrandir le menu'}
          className="absolute -right-3.5 top-5 z-40 flex h-7 w-7 items-center justify-center rounded-full border border-primary-200 bg-white text-primary-600 shadow-md transition hover:scale-110 hover:bg-primary-600 hover:text-white"
        >
          {isOpen ? <ChevronsLeft className="h-4 w-4" /> : <ChevronsRight className="h-4 w-4" />}
        </button>
      )}
      {isOpen && (
        <div className="shrink-0 border-b border-gray-100 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              aria-label="Rechercher une page"
              aria-controls="sidebar-pages"
              placeholder="Rechercher une page…"
              value={pageSearch}
              onChange={event => setPageSearch(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Escape') setPageSearch('');
                // Flèche bas : descendre dans la liste ; Entrée : ouvrir la première page trouvée.
                const links = pageLinks();
                if (event.key === 'ArrowDown' && links.length) {
                  event.preventDefault();
                  links[0].focus();
                }
                if (event.key === 'Enter' && searchWords.length > 0 && links.length) {
                  event.preventDefault();
                  links[0].click();
                }
              }}
              className="w-full rounded-md border border-gray-200 bg-gray-50 py-2 pl-9 pr-9 text-sm text-gray-900 placeholder:text-gray-400 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
            />
            {pageSearch && (
              <button
                type="button"
                aria-label="Effacer la recherche"
                onClick={() => {
                  setPageSearch('');
                  searchInputRef.current?.focus();
                }}
                className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1.5 text-gray-400 hover:bg-gray-200 hover:text-gray-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}
      <nav
        ref={navRef}
        id="sidebar-pages"
        aria-label="Pages du back-office"
        onKeyDown={moveWithArrows}
        className={`min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin] ${isOpen ? 'space-y-4 p-3' : 'space-y-2 px-2 pb-3 pt-12'}`}
      >
        {searchWords.length > 0 && visibleGroups.length === 0 && (
          <p role="status" className="px-2 py-4 text-sm text-gray-500">Aucune page trouvée.</p>
        )}
        {visibleGroups.map((group, groupIndex) => {
          return (
            <div key={group.title} className="space-y-1">
              {!isOpen && groupIndex > 0 && <div className="mx-2 mb-2 h-px bg-gray-200" aria-hidden="true" />}
              {isOpen && (
                <div className="px-2 text-[11px] uppercase tracking-wide text-gray-400 font-semibold">
                  {group.title}
                </div>
              )}
              {group.items.map(item => (
                <NavLink
                  key={item.name}
                  to={item.href}
                  onClick={() => setPageSearch('')}
                  title={!isOpen ? item.name : undefined}
                  className={({ isActive }) =>
                    `relative flex items-center text-sm font-medium rounded-md transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 ${
                      isOpen ? 'px-3 py-2' : 'mx-auto h-10 w-10 justify-center'
                    } ${
                      isActive
                        ? `bg-primary-100 text-primary-700 ${isOpen ? 'border-r-2 border-primary-600' : ''}`
                        : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                    }`
                  }
                >
                  <item.icon className="w-5 h-5 flex-shrink-0" />
                  {isOpen && <span className="ml-3 truncate">{item.name}</span>}
                  {item.href === '/service-requests' && serviceUnreadCount > 0 && <span
                    title={`${serviceUnreadCount} notification(s) de service non lue(s)`}
                    className={`flex shrink-0 items-center gap-1 rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white ${isOpen ? 'ml-auto' : 'absolute right-1 top-0'}`}>
                    {isOpen && <Bell className="h-3 w-3" aria-hidden="true" />}
                    <span>{serviceUnreadCount > 99 ? '99+' : serviceUnreadCount}</span>
                    <span className="sr-only">notifications de service non lues</span>
                  </span>}
                </NavLink>
              ))}
            </div>
          );
        })}
      </nav>
      {onHide && (
        <div className="shrink-0 border-t border-gray-100 p-2">
          <button
            type="button"
            onClick={onHide}
            title="Masquer le menu"
            aria-label="Masquer le menu"
            className={`flex w-full items-center rounded-md px-3 py-2 text-sm font-medium text-gray-500 transition-colors hover:bg-rose-50 hover:text-rose-700 ${isOpen ? 'gap-3' : 'justify-center'}`}
          >
            <PanelLeftClose className="h-5 w-5 flex-shrink-0" />
            {isOpen && <span className="truncate">Masquer le menu</span>}
          </button>
        </div>
      )}
    </aside>
  );
};

export default Sidebar;
