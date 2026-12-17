import CommercialProfitAlertBell from '../CommercialProfitAlertBell';
import EcommerceOrderNotificationBell from '../EcommerceOrderNotificationBell';
import React from 'react';
import { useAppDispatch, useAuth } from '../../hooks/redux';
import { logout } from '../../store/slices/authSlice';
import logoGold from '../logo-gold.png';
import { 
  LogOut, 
  User, 
  Crown,
  Menu,
  X,
  Shield,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { showConfirmation, showSuccess } from '../../utils/notifications';
import NotificationBell from '../NotificationBell';
import CashRegisterBell from '../CashRegisterBell';
import PwaInstallButton from '../PwaInstallButton';
import ThemeToggle from '../ThemeToggle';
import ServiceRequestNotificationBell from '../ServiceRequestNotificationBell';

interface HeaderProps {
  onToggleSidebar: () => void;
  sidebarOpen: boolean;
  manualAccessCheck?: () => void; // Fonction optionnelle pour vérification manuelle d'accès
}

const Header: React.FC<HeaderProps> = ({ onToggleSidebar, sidebarOpen, manualAccessCheck }) => {
  const dispatch = useAppDispatch();
  const { user } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    const result = await showConfirmation(
      'Vous devrez vous reconnecter pour accéder à l\'application.',
      'Êtes-vous sûr de vouloir vous déconnecter ?',
      'Oui, se déconnecter',
      'Annuler'
    );
    
    if (result.isConfirmed) {
      dispatch(logout());
      showSuccess('Déconnexion réussie');
    }
  };

  return (
    <header className="navbar fixed top-0 left-0 right-0 z-40 px-3 md:px-4 py-2 bg-white shadow-sm border-b">
      <div className="flex items-center justify-between w-full">
        {/* Bouton toggle sidebar + titre */}
        <div className="flex items-center space-x-2 md:space-x-4">
          <button
            onClick={onToggleSidebar}
            className="p-2 rounded-md text-gray-600 hover:text-gray-900 hover:bg-gray-100 transition-colors"
          >
            {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          {/* Le logo et le titre ramènent au tableau de bord (aux bons pour le chef chauffeur). */}
          <button
            type="button"
            onClick={() => navigate(user?.role === 'ChefChauffeur' ? '/bons' : '/dashboard')}
            title="Aller au tableau de bord"
            aria-label="Aller au tableau de bord"
            className="flex items-center gap-2 rounded-md p-1 transition-opacity hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 md:gap-4"
          >
            {/* Le logo doré se lit sur fond clair comme sur fond sombre. */}
            <img src={logoGold} alt="Boukir Diamond" className="h-10 w-auto object-contain" />
            <span className="hidden text-lg font-semibold text-gray-900 sm:inline md:text-xl">Gestion Commerciale</span>
          </button>
        </div>

        {/* Informations utilisateur - Version mobile optimisée */}
        <div className="flex items-center space-x-2 md:space-x-4">
          <PwaInstallButton />
          <ThemeToggle />
          <ServiceRequestNotificationBell />
          <EcommerceOrderNotificationBell />
          <CommercialProfitAlertBell />
          {/* Version mobile compacte */}
          <div className="sm:hidden flex items-center space-x-1">
            <CashRegisterBell />
            <button
              type="button"
              onClick={() => navigate('/profile')}
              className="flex items-center space-x-1 p-2 rounded-md hover:bg-gray-100 transition-colors"
            >
              {user?.role === 'PDG' ? (
                <Crown className="w-4 h-4 text-yellow-600" />
              ) : user?.role === 'ManagerPlus' ? (
                <Crown className="w-4 h-4 text-blue-600" />
              ) : (
                <User className="w-4 h-4 text-gray-600" />
              )}
              <div className="text-left">
                <div className="text-xs font-medium text-gray-900 truncate max-w-[80px]">
                  {user?.nom_complet?.split(' ')[0]}
                </div>
                <div className="text-xs text-primary-600">
                  {user?.role}
                </div>
              </div>
            </button>
            <button
              onClick={handleLogout}
              className="p-2 text-gray-600 hover:text-red-600 hover:bg-gray-100 rounded-md transition-colors"
              title="Déconnexion"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>

          {/* Version desktop complète */}
          <div className="hidden sm:flex items-center space-x-4">
            <div className="flex items-center space-x-4">
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => navigate('/profile')}
                  className="flex items-center space-x-1 group"
                >
                  {user?.role === 'PDG' ? (
                    <Crown className="w-4 h-4 text-yellow-600" />
                  ) : user?.role === 'ManagerPlus' ? (
                    <Crown className="w-4 h-4 text-blue-600" />
                  ) : (
                    <User className="w-4 h-4 text-gray-600 group-hover:text-primary-600" />
                  )}
                  <span className="text-sm font-medium text-gray-700 group-hover:text-primary-600">
                    {user?.nom_complet}
                  </span>
                </button>
                <span className="text-xs px-2 py-1 bg-primary-100 text-primary-800 rounded-full">
                  {user?.role}
                </span>
              </div>

              {/* Notification Bell */}
              <CashRegisterBell />
              <NotificationBell />

              {/* Bouton de vérification d'accès manuelle */}
              {manualAccessCheck && (
                <button
                  onClick={manualAccessCheck}
                  className="p-2 text-gray-600 hover:text-blue-600 hover:bg-blue-50 rounded-md transition-colors"
                  title="Vérifier l'accès horaire"
                >
                  <Shield className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              onClick={handleLogout}
              className="flex items-center space-x-1 px-3 py-2 text-sm text-gray-600 hover:text-red-600 hover:bg-gray-100 rounded-md transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>Déconnexion</span>
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};

export default Header;
