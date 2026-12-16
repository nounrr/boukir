import React, { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import { initializeAuth, logout, refreshUser } from './store/slices/authSlice';
import { setPasswordChangeRequired } from './store/slices/authSlice';
import { useAppDispatch, useAuth } from './hooks/redux';
import { useValidateTokenQuery } from './store/api/authApi';
import { useAccessScheduleMonitor } from './hooks/useAccessScheduleMonitor';
import { useSocketConnection } from './hooks/useSocketConnection';
import { useGlobalTableDragScroll } from './hooks/useGlobalTableDragScroll';
import { canViewInternalPrices } from './utils/internalPrices';
import { CATEGORY_EXCEL_ROLES } from './utils/permissions';

// Composants
import LoginPage from './components/auth/LoginPage';
import ProtectedRoute from './components/auth/ProtectedRoute';
import Layout from './components/layout/Layout';
import { AccessWarningPopup } from './components/AccessWarningPopup';

// Pages
// Toutes les pages de route sont chargées à la demande : un import statique ici
// les ferait entrer dans le bundle principal, qui doit être téléchargé et parsé
// avant l'affichage de n'importe quelle page (xlsx/jspdf/recharts inclus).
const CommercialClientsPage = React.lazy(() => import('./pages/CommercialClientsPage'));
const CommercialSpacePage = React.lazy(() => import('./pages/CommercialSpacePage'));
const CommercialProfitsPage = React.lazy(() => import('./pages/CommercialProfitsPage'));
const CommercialManagementPage = React.lazy(() => import('./pages/CommercialManagementPage'));
const CommercialClientsSelfPage = React.lazy(() => import('./pages/CommercialClientsSelfPage'));
const DashboardPage = React.lazy(() => import('./pages/DashboardPage'));
const EmployeePage = React.lazy(() => import('./pages/EmployeePage'));
const PointageSettingsPage = React.lazy(() => import('./pages/PointageSettingsPage'));
const PagePermissionsPage = React.lazy(() => import('./pages/PagePermissionsPage'));
const EmployeeSelfPage = React.lazy(() => import('./pages/EmployeeSelfPage'));
const EmployeeArchivePage = React.lazy(() => import('./pages/EmployeeArchivePage'));
const EmployeeDocumentsPage = React.lazy(() => import('./pages/EmployeeDocumentsPage'));
const StockDepot2Page = React.lazy(() => import('./pages/StockDepot2Page'));
const ClientPage = React.lazy(() => import('./pages/ClientPage'));
const EcommerceClientsPage = React.lazy(() => import('./pages/EcommerceClientsPage'));
const ClientDetailPage = React.lazy(() => import('./pages/ClientPage').then(m => ({ default: m.ClientDetailPage })));
const FournisseurPage = React.lazy(() => import('./pages/FournisseurPage'));
const FournisseurDetailPage = React.lazy(() => import('./pages/FournisseurPage').then(m => ({ default: m.FournisseurDetailPage })));
const ChargePage = React.lazy(() => import('./pages/ChargePage'));
const ChargeDetailPage = React.lazy(() => import('./pages/ChargePage').then(m => ({ default: m.ChargeDetailPage })));
const ArchivedChargesPage = React.lazy(() => import('./pages/ChargePage').then(m => ({ default: m.ArchivedChargesPage })));
const GarantiesPage = React.lazy(() => import('./pages/GarantiesPage'));
const BonCreatePage = React.lazy(() => import('./pages/BonCreatePage'));
const VehiculesPage = React.lazy(() => import('./pages/VehiculesPage'));
const GpsPage = React.lazy(() => import('./pages/GpsPage'));
const VehicleGpsPage = React.lazy(() => import('./pages/VehicleGpsPage'));
const FondCaissePage = React.lazy(() => import('./pages/FondCaissePage'));
const FondCaisseDetailPage = React.lazy(() => import('./pages/FondCaisseDetailPage'));
const CategoriesPage = React.lazy(() => import('./pages/CategoriesPage'));
const CategoryExcelPage = React.lazy(() => import('./pages/CategoryExcelPage'));
const CategoryManagementPage = React.lazy(() => import('./pages/CategoryManagementPage'));
const BrandsPage = React.lazy(() => import('./pages/BrandsPage'));
const MaalemCategoriesPage = React.lazy(() => import('./pages/MaalemCategoriesPage'));
const MaalemsPage = React.lazy(() => import('./pages/MaalemsPage'));
const ServicesPage = React.lazy(() => import('./pages/ServicesPage'));
const ServiceRequestsPage = React.lazy(() => import('./pages/ServiceRequestsPage'));
const ServiceRequestDetailPage = React.lazy(() => import('./pages/ServiceRequestsPage').then((module) => ({ default: module.ServiceRequestDetailPage })));
const MaalemReviewsPage = React.lazy(() => import('./pages/MaalemReviewsPage'));
const MaalemEarningsPage = React.lazy(() => import('./pages/MaalemEarningsPage'));
const StatsDetailPage = React.lazy(() => import('./pages/StatsDetailPage'));
const ExcelUploadPage = React.lazy(() => import('./pages/ImportExcelTabs'));
const ExportProducts = React.lazy(() => import('./pages/ExportProducts'));
const ExportContacts = React.lazy(() => import('./pages/ExportContacts'));
const PromoCodesPage = React.lazy(() => import('./pages/PromoCodesPage'));
const HeroSlidesPage = React.lazy(() => import('./pages/HeroSlidesPage'));
const TalonsPage = React.lazy(() => import('./pages/TalonsPage'));
const TalonCaissePage = React.lazy(() => import('./pages/TalonCaissePage'));
const ArchivedProductsPage = React.lazy(() => import('./pages/ArchivedProductsPage'));
const ProfilePage = React.lazy(() => import('./pages/ProfilePage'));
const EmployeeSalariesPage = React.lazy(() => import('./pages/EmployeeSalariesPage'));
const SalairesPage = React.lazy(() => import('./pages/SalairesPage'));
const AbsencesPage = React.lazy(() => import('./pages/AbsencesPage'));
const AbsenceStatsPage = React.lazy(() => import('./pages/AbsenceStatsPage'));
const AuditPage = React.lazy(() => import('./pages/AuditPage'));
const AccessSchedulePage = React.lazy(() => import('./pages/AccessSchedulePage'));
const MultiDayAccessSchedulePage = React.lazy(() => import('./pages/MultiDayAccessSchedulePage'));
const ChiffreAffairesPage = React.lazy(() => import('./pages/ChiffreAffairesPage'));
const ChiffreAffairesDetailPage = React.lazy(() => import('./pages/ChiffreAffairesDetailPage'));
const WhatsAppTestPage = React.lazy(() => import('./pages/WhatsAppTestPage'));
const ChangePasswordPage = React.lazy(() => import('./pages/ChangePasswordPage'));
const ProductNameCorrectionsPage = React.lazy(() => import('./pages/ProductNameCorrectionsPage'));
const UiSettingsPage = React.lazy(() => import('./pages/UiSettingsPage'));
const PdgBoardPage = React.lazy(() => import('./pages/PdgBoardPage'));
const FacturesPage = React.lazy(() => import('./pages/FacturesPage'));
const GestionFacturesPage = React.lazy(() => import('./pages/GestionFacturesPage'));
const ProjetsPage = React.lazy(() => import('./pages/ProjetsPage'));
const SolverPrixAchatPage = React.lazy(() => import('./pages/SolverPrixAchatPage'));
const SolverCategoriePage = React.lazy(() => import('./pages/SolverCategoriePage'));
const SalePriceCorrectionsPage = React.lazy(() => import('./pages/SalePriceCorrectionsPage'));
const PurchasePriceReviewsPage = React.lazy(() => import('./pages/PurchasePriceReviewsPage'));

// Les pages les plus volumineuses sont chargées uniquement lorsqu'elles sont ouvertes.
const StockPage = React.lazy(() => import('./pages/StockPage'));
const SlowMovingStockPage = React.lazy(() => import('./pages/SlowMovingStockPage'));
const BonsPage = React.lazy(() => import('./pages/BonsPage'));
const DeliveryRunsPage = React.lazy(() => import('./pages/DeliveryRunsPage'));
const DeliveryStatsPage = React.lazy(() => import('./pages/DeliveryRunsPage').then(m => ({ default: m.DeliveryStatsPage })));
const CaissePage = React.lazy(() => import('./pages/CaissePage'));
const ReportsPage = React.lazy(() => import('./pages/ReportsPage'));
const InventoryPage = React.lazy(() => import('./pages/InventoryPage'));
const InventoryCountingPage = React.lazy(() => import('./pages/InventoryCountingPage'));
const ProductsTranslatePage = React.lazy(() => import('./pages/ProductsTranslatePage'));
const ProductPhotoStudioPage = React.lazy(() => import('./pages/ProductPhotoStudioPage'));
const ImageEnhancementPage = React.lazy(() => import('./pages/ImageEnhancementPage'));
const PaymentPhoneCapturePage = React.lazy(() => import('./pages/PaymentPhoneCapturePage'));
const EmployeeBonsPage = React.lazy(() => import('./pages/EmployeeBonsPage'));
const DeliveryTrackingPage = React.lazy(() => import('./pages/DeliveryTrackingPage'));
const RemisesPage = React.lazy(() => import('./pages/RemisesPage'));

const ManualAccessCheckContext = React.createContext<(() => void) | undefined>(undefined);

// Composant Layout avec accès aux fonctions de monitoring
const LayoutWithAccessCheck: React.FC<{ children: React.ReactNode; tabletCompact?: boolean }> = ({ children, tabletCompact }) => {
  const manualAccessCheck = React.useContext(ManualAccessCheckContext);
  return <Layout manualAccessCheck={manualAccessCheck} tabletCompact={tabletCompact}>{children}</Layout>;
};

// Composant pour initialiser l'app
function ContactPageRedirect({ to }: { to: string }) {
  const { id } = useParams();
  const { search, hash, state } = useLocation();
  const pathname = id ? `${to}/${encodeURIComponent(id)}` : to;
  return <Navigate to={{ pathname, search, hash }} state={state} replace />;
}

const AppContent: React.FC = () => {
  const dispatch = useAppDispatch();
  const { isAuthenticated, user, passwordChangeRequired } = useAuth();

  // Initialize Socket.IO connection for PDG users
  useSocketConnection();

  // Monitoring des horaires d'accès avec popup d'avertissement
  const { 
    showWarning, 
    timeRemaining,
    warningMessage,
    onWarningClose, 
    onWarningConfirm,
    manualAccessCheck
  } = useAccessScheduleMonitor();

  useEffect(() => {
    dispatch(initializeAuth());
  }, [dispatch]);

  // Validate token with backend when authenticated; if invalid, logout
  const { currentData: meData, isError: tokenInvalid } = useValidateTokenQuery(undefined, {
    skip: !isAuthenticated,
    refetchOnMountOrArgChange: true,
    refetchOnFocus: true,
    pollingInterval: 60_000,
  });
  useEffect(() => {
    if (meData) dispatch(refreshUser(meData));
  }, [meData, dispatch]);
  useEffect(() => {
    if (tokenInvalid && isAuthenticated) {
      dispatch(logout());
    }
  }, [tokenInvalid, isAuthenticated, dispatch]);

  // Sync weekly password policy from backend
  useEffect(() => {
    if (!isAuthenticated) return;
    if (typeof meData?.password_change_required === 'boolean') {
      dispatch(setPasswordChangeRequired(meData.password_change_required));
    }
  }, [isAuthenticated, meData, dispatch]);

  return (
    <ManualAccessCheckContext.Provider value={manualAccessCheck}>
      <Router>
        <React.Suspense fallback={<div className="min-h-screen flex items-center justify-center text-gray-600">Chargement…</div>}>
          <Routes>
<Route path="/bons-employes" element={<ProtectedRoute><LayoutWithAccessCheck><EmployeeBonsPage /></LayoutWithAccessCheck></ProtectedRoute>} />
          <Route path="/payment-phone-capture/:token" element={<PaymentPhoneCapturePage />} />
          <Route path="/suivi-livraison/:token" element={<DeliveryTrackingPage />} />
          {/* Route de login */}
          <Route 
            path="/login" 
            element={
              isAuthenticated
                ? <Navigate to={passwordChangeRequired ? '/change-password' : user?.role === 'ChefChauffeur' ? '/bons' : '/dashboard'} replace />
                : <LoginPage />
            } 
          />

          <Route
            path="/change-password"
            element={
              <ProtectedRoute>
                {meData ? <ChangePasswordPage /> : (
                  <div role="status" className="grid min-h-screen place-items-center text-gray-600">Vérification de la session…</div>
                )}
              </ProtectedRoute>
            }
          />
          
          {/* Routes protégées */}
        <Route path="/espace-commercial" element={<ProtectedRoute requiredRoles={['Commercial']}><CommercialSpacePage /></ProtectedRoute>} />
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <DashboardPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/employees"
          element={
            <ProtectedRoute employeePermission="view">
              <LayoutWithAccessCheck>
                <EmployeePage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/employees/pointage-settings"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck><PointageSettingsPage /></LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/employee/self"
          element={
            <ProtectedRoute requiredRoles={['Employé']}>
              <LayoutWithAccessCheck>
                <EmployeeSelfPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/employees/archive"
          element={
            <ProtectedRoute employeePermission="archives">
              <LayoutWithAccessCheck>
                <EmployeeArchivePage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/employees/:id/documents"
          element={
            <ProtectedRoute employeePermission="documents" allowOwnEmployee>
              <LayoutWithAccessCheck>
                <EmployeeDocumentsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/employees/:id/salaries"
          element={
            <ProtectedRoute employeePermission="salaries" allowOwnEmployee>
              <LayoutWithAccessCheck>
                <EmployeeSalariesPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/salaires"
          element={
            <ProtectedRoute employeePermission="salary_details">
              <LayoutWithAccessCheck>
                <SalairesPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        {/* Absences : la page vérifie elle-même les droits accordés par le PDG. */}
        <Route
          path="/absences"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <AbsencesPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/absences/statistiques"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <AbsenceStatsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/access-schedules"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck>
                <AccessSchedulePage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/access-schedules-multi"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <MultiDayAccessSchedulePage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/stock"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <StockPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route path="/clients-commerciaux" element={<ProtectedRoute requiredRoles={['PDG']}><LayoutWithAccessCheck><CommercialClientsPage /></LayoutWithAccessCheck></ProtectedRoute>} />
        <Route path="/mes-clients" element={<ProtectedRoute requiredRoles={['Commercial']}><LayoutWithAccessCheck><CommercialClientsSelfPage /></LayoutWithAccessCheck></ProtectedRoute>} />
        <Route path="/profits-commerciaux" element={<ProtectedRoute requiredRoles={['PDG', 'Commercial']}><LayoutWithAccessCheck><CommercialProfitsPage /></LayoutWithAccessCheck></ProtectedRoute>} />
        <Route path="/gestion-commerciale" element={<ProtectedRoute requiredRoles={['PDG']}><LayoutWithAccessCheck><CommercialManagementPage /></LayoutWithAccessCheck></ProtectedRoute>} />
        <Route path="/employees/page-permissions" element={<Navigate to="/employees/permissions" replace />} />
        <Route
          path="/employees/permissions"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck>
                <PagePermissionsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/employees/client-collaboration-permissions"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck>
                <Navigate to="/employees/permissions?group=clients" replace />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/slow-moving-stock"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck tabletCompact>
                <SlowMovingStockPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/stock-faible-rotation"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <Navigate to="/slow-moving-stock" replace />
            </ProtectedRoute>
          }
        />

        <Route
          path="/stock-depot-2"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <StockDepot2Page />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/products/translate"
          element={
            <ProtectedRoute requiredRoles={['PDG', 'Manager', 'ManagerPlus']}>
              <LayoutWithAccessCheck>
                <ProductsTranslatePage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/product-photos"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <ProductPhotoStudioPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/products/image-enhancement"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <ImageEnhancementPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/products/name-corrections"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <ProductNameCorrectionsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route path="/clients-ecommerce" element={
          <ProtectedRoute requiredRole="PDG">
            <LayoutWithAccessCheck>
              <EcommerceClientsPage />
            </LayoutWithAccessCheck>
          </ProtectedRoute>
        } />
        <Route path="/clients" element={
          <ProtectedRoute forbiddenRoles={['Employé', 'Commercial']}>
            <LayoutWithAccessCheck>
              <ClientPage />
            </LayoutWithAccessCheck>
          </ProtectedRoute>
        } />
        <Route path="/clients/:id" element={
          <ProtectedRoute forbiddenRoles={['Employé', 'Commercial']}>
            <LayoutWithAccessCheck>
              <ClientDetailPage />
            </LayoutWithAccessCheck>
          </ProtectedRoute>
        } />
        <Route path="/fournisseurs" element={
          <ProtectedRoute forbiddenRoles={['Employé', 'Commercial']}>
            <LayoutWithAccessCheck>
              <FournisseurPage />
            </LayoutWithAccessCheck>
          </ProtectedRoute>
        } />
        <Route path="/fournisseurs/:id" element={
          <ProtectedRoute forbiddenRoles={['Employé', 'Commercial']}>
            <LayoutWithAccessCheck>
              <FournisseurDetailPage />
            </LayoutWithAccessCheck>
          </ProtectedRoute>
        } />
        <Route path="/charges" element={
          <ProtectedRoute requiredRoles={['PDG']} chargePermission="view">
            <LayoutWithAccessCheck>
              <ChargePage />
            </LayoutWithAccessCheck>
          </ProtectedRoute>
        } />
        <Route path="/charges/archives" element={
          <ProtectedRoute requiredRoles={['PDG']} chargePermission="view">
            <LayoutWithAccessCheck>
              <ArchivedChargesPage />
            </LayoutWithAccessCheck>
          </ProtectedRoute>
        } />
        <Route path="/charges/:id" element={
          <ProtectedRoute requiredRoles={['PDG']} chargePermission="view">
            <LayoutWithAccessCheck>
              <ChargeDetailPage />
            </LayoutWithAccessCheck>
          </ProtectedRoute>
        } />

        <Route path="/clients-copy/:id?" element={<ContactPageRedirect to="/clients" />} />
        <Route path="/fournisseurs-copy/:id?" element={<ContactPageRedirect to="/fournisseurs" />} />
        <Route path="/charges-copy/:id?" element={<ContactPageRedirect to="/charges" />} />

        <Route
          path="/garanties"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck>
                <GarantiesPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route path="/contacts-archiver" element={<Navigate to="/clients?tab=archives" replace />} />

        <Route
          path="/bons"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <BonsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route path="/livraisons" element={<ProtectedRoute><LayoutWithAccessCheck><DeliveryRunsPage /></LayoutWithAccessCheck></ProtectedRoute>} />
        <Route path="/livraisons/statistiques" element={<ProtectedRoute><LayoutWithAccessCheck><DeliveryStatsPage /></LayoutWithAccessCheck></ProtectedRoute>} />

        {/* Page dédiée à la création d'un bon/avoir (sortie du modal pour éviter le lag) */}
        <Route
          path="/bons/create/:type"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <BonCreatePage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/bons/edit/:type/:id"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <BonCreatePage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/categories"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <CategoriesPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/category-excel"
          element={
            <ProtectedRoute requiredRoles={CATEGORY_EXCEL_ROLES}>
              <LayoutWithAccessCheck>
                <CategoryExcelPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/category-management"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <CategoryManagementPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/brands"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <BrandsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/maalems"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck>
                <MaalemsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/maalem-categories"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck>
                <MaalemCategoriesPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/services"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck>
                <ServicesPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/employees/maalem-review-permissions"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck><Navigate to="/employees/permissions?group=maalem_reviews" replace /></LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/service-requests"
          element={
            <ProtectedRoute requiredRoles={['PDG', 'Manager', 'ManagerPlus']}>
              <LayoutWithAccessCheck><ServiceRequestsPage /></LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/service-requests/:id"
          element={
            <ProtectedRoute requiredRoles={['PDG', 'Manager', 'ManagerPlus']}>
              <LayoutWithAccessCheck><ServiceRequestDetailPage /></LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/maalem-earnings"
          element={
            <ProtectedRoute requiredRoles={['PDG', 'Manager', 'ManagerPlus']}>
              <LayoutWithAccessCheck><MaalemEarningsPage /></LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/maalem-reviews"
          element={
            <ProtectedRoute requiredRoles={['PDG', 'Manager', 'ManagerPlus']}>
              <LayoutWithAccessCheck><MaalemReviewsPage /></LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/vehicules"
          element={
            <ProtectedRoute requiredRoles={['PDG','Manager','ManagerPlus','ChefChauffeur']}>
              <LayoutWithAccessCheck>
                <VehiculesPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/gps"
          element={
            <ProtectedRoute requiredRoles={['PDG','Manager','ManagerPlus','ChefChauffeur']}>
              <LayoutWithAccessCheck>
                <GpsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/gps/vehicule/:id"
          element={
            <ProtectedRoute requiredRoles={['PDG','Manager','ManagerPlus','ChefChauffeur']}>
              <LayoutWithAccessCheck>
                <VehicleGpsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/talons"
          element={
            <ProtectedRoute requiredRoles={['PDG','Manager','ManagerPlus']}>
              <LayoutWithAccessCheck>
                <TalonsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/talon-caisse"
          element={
            <ProtectedRoute requiredRoles={['PDG','Manager','ManagerPlus']}>
              <LayoutWithAccessCheck>
                <TalonCaissePage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/caisse"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <CaissePage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/settings/ui"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck>
                <UiSettingsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/employees/internal-price-permissions"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck>
                <Navigate to="/employees/permissions?group=internal_prices" replace />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/pdg-board"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck><PdgBoardPage /></LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route path="/factures" element={<ProtectedRoute><LayoutWithAccessCheck><FacturesPage /></LayoutWithAccessCheck></ProtectedRoute>} />
        <Route path="/gestion-factures" element={<ProtectedRoute><LayoutWithAccessCheck><GestionFacturesPage /></LayoutWithAccessCheck></ProtectedRoute>} />
        <Route
          path="/projets"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck><ProjetsPage /></LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/fond-caisse"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <FondCaissePage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/fond-caisse/:date"
          element={
            <ProtectedRoute requiredRoles={['PDG']}>
              <LayoutWithAccessCheck>
                <FondCaisseDetailPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />


        <Route
          path="/reports"
          element={
            <ProtectedRoute forbiddenRoles={['ManagerPlus']}>
              <LayoutWithAccessCheck>
                <ReportsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/chiffre-affaires"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <ChiffreAffairesPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/chiffre-affaires/detail/:date"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <ChiffreAffairesDetailPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/inventaire"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <InventoryPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/comptage-inventaire"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <InventoryCountingPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/whatsapp-test"
          element={
            <ProtectedRoute requiredRoles={['PDG']}> {/* restreint si besoin */}
              <LayoutWithAccessCheck>
                <WhatsAppTestPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

          <Route
            path="/promo-codes"
            element={
              <ProtectedRoute requiredRoles={["PDG", "Manager", "ManagerPlus"]}>
                <LayoutWithAccessCheck>
                  <PromoCodesPage />
                </LayoutWithAccessCheck>
              </ProtectedRoute>
            }
          />

          {/* Backward-compatible alias */}
          <Route
            path="/coupons"
            element={<Navigate to="/promo-codes" replace />}
          />

          <Route
            path="/hero-slides"
            element={
              <ProtectedRoute requiredRoles={["PDG", "Manager", "ManagerPlus"]}>
                <LayoutWithAccessCheck>
                  <HeroSlidesPage />
                </LayoutWithAccessCheck>
              </ProtectedRoute>
            }
          />

        <Route
          path="/remises"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <RemisesPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/reports/details"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <StatsDetailPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/import"
          element={
            <ProtectedRoute requiredRoles={['PDG', 'Manager', 'ManagerPlus']}>
              <LayoutWithAccessCheck>
                <ExcelUploadPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/export/products"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <ExportProducts />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/export/contacts"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <ExportContacts />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/products/archived"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <ArchivedProductsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/solver-prix-achat"
          element={
            <ProtectedRoute requiredRoles={['PDG','Manager','ManagerPlus','ChefChauffeur']}>
              <LayoutWithAccessCheck>
                {canViewInternalPrices(user) ? <SolverPrixAchatPage /> : <Navigate to="/" replace />}
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/solver-categorie"
          element={
            <ProtectedRoute requiredRoles={['PDG','Manager','ManagerPlus','Employé']}>
              <LayoutWithAccessCheck>
                <SolverCategoriePage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/products/purchase-price-reviews"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <PurchasePriceReviewsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/products/sale-price-corrections"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <SalePriceCorrectionsPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/audit"
          element={
            <ProtectedRoute requiredRole="PDG">
              <LayoutWithAccessCheck>
                <AuditPage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        <Route
          path="/profile"
          element={
            <ProtectedRoute>
              <LayoutWithAccessCheck>
                <ProfilePage />
              </LayoutWithAccessCheck>
            </ProtectedRoute>
          }
        />

        {/* Route par défaut */}
        <Route
          path="/"
          element={<Navigate to="/dashboard" replace />}
        />

        {/* Route 404 */}
        <Route
          path="*"
          element={
            <div className="min-h-screen bg-gray-50 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
              <div className="sm:mx-auto sm:w-full sm:max-w-md">
                <div className="bg-white rounded-lg shadow p-6 text-center">
                  <h2 className="text-2xl font-bold text-gray-900 mb-4">
                    Page non trouvée
                  </h2>
                  <p className="text-gray-600">
                    La page que vous cherchez n'existe pas.
                  </p>
                </div>
              </div>
            </div>
          }
        />
          </Routes>
        </React.Suspense>
    </Router>
    
    {/* Popup d'avertissement d'expiration d'accès */}
    {showWarning && (
      <AccessWarningPopup
        isOpen={showWarning}
        message={warningMessage || "Votre session va expirer à cause des horaires d'accès configurés."}
        timeRemaining={timeRemaining}
        onConfirm={onWarningConfirm}
        onExtend={onWarningClose}
      />
    )}
    </ManualAccessCheckContext.Provider>
  );
};

function App() {
  // Glisser à la souris pour faire défiler horizontalement tous les tableaux, sur toutes les pages.
  useGlobalTableDragScroll();
  return <AppContent />;
}

export default App;
