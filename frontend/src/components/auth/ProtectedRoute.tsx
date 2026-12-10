import React from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { canAccessEmployeePage, canReadEmployeeData } from '../../utils/employeePagePermissions';
import type { EmployeePagePermission } from '../../utils/employeePagePermissions';
import { canAccessCharges } from '../../utils/chargePermissions';
import { useAuth } from '../../hooks/redux';
import { isCommercialPage } from '../../utils/commercialPages';
import type { Role } from '../../types';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredRole?: Role;
  requiredRoles?: Role[];
  forbiddenRoles?: Role[];
  employeePermission?: EmployeePagePermission;
  /** Page Charges : PDG ou employé autorisé (Autorisations). */
  chargePermission?: 'view' | 'fixed';
  allowOwnEmployee?: boolean;
}

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ 
  children, 
  requiredRole,
  requiredRoles,
  forbiddenRoles,
  employeePermission,
  chargePermission,
  allowOwnEmployee = false,
}) => {
  const { isAuthenticated, user, passwordChangeRequired } = useAuth();
  const location = useLocation();
  const params = useParams();
  const employeeAllowed = employeePermission && (allowOwnEmployee
    ? canReadEmployeeData(user, employeePermission, Number(params.id))
    : canAccessEmployeePage(user, employeePermission));

  // Si l'utilisateur n'est pas authentifié, rediriger vers la page de login
  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Un Commercial a les mêmes pages qu'un Employé (et garde son espace commercial).
  const effectiveRole = user?.role === 'Commercial' ? 'Employé' : user?.role;
  const chargeAllowed = chargePermission ? canAccessCharges(user, chargePermission) : false;

  // If password change is required, block access to all routes except the change-password page
  if (passwordChangeRequired && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }

  if (user?.role === 'Commercial' && !isCommercialPage(location.pathname)) {
    return <Navigate to="/bons" replace />;
  }

  // ChefChauffeur: allow only Bons + Véhicules (and change-password)
  if (user?.role === 'ChefChauffeur' && !employeeAllowed && !chargeAllowed) {
    const allowed =
      location.pathname === '/bons' ||
      location.pathname === '/factures' ||
      location.pathname === '/bons-employes' || // Accès vérifié par la page et l’API.
      location.pathname === '/projets' || // La page vérifie sa permission dédiée côté serveur.
      location.pathname === '/products/archived' || // Accès vérifié par la page et l'API.
      location.pathname === '/vehicules' ||
      location.pathname === '/gps' ||
      location.pathname.startsWith('/gps/vehicule/') ||
      location.pathname === '/livraisons' ||
      location.pathname === '/livraisons/statistiques' ||
      location.pathname === '/change-password';

    if (!allowed) {
      return <Navigate to="/bons" replace />;
    }
  }

  if (chargePermission && !chargeAllowed) {
    return <div className="p-8 text-center text-red-700">Accès à la page Charges non autorisé.</div>;
  }

  if (employeePermission && !employeeAllowed) {
    return <div className="p-8 text-center text-red-700">Accès aux données des employés non autorisé.</div>;
  }

  // Si le rôle de l'utilisateur est dans les rôles interdits
  if (forbiddenRoles && effectiveRole && forbiddenRoles.includes(effectiveRole as any)) {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
        <div className="sm:mx-auto sm:w-full sm:max-w-md">
          <div className="card text-center">
            <h2 className="text-2xl font-bold text-red-600 mb-4">
              Accès refusé
            </h2>
            <p className="text-gray-600">
              Vous n'avez pas les permissions nécessaires pour accéder à cette page.
            </p>
            <p className="text-sm text-gray-500 mt-2">
              Cette page est interdite pour votre rôle.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Calcul des rôles autorisés (support backward compatibility)
  let allowedRoles: Role[] | null = null;
  if (requiredRoles && requiredRoles.length > 0) {
    allowedRoles = requiredRoles;
  } else if (requiredRole) {
    allowedRoles = [requiredRole];
  }

  // Si des rôles sont requis et que l'utilisateur ne les a pas
  if (allowedRoles && !chargeAllowed && (!user?.role || (!allowedRoles.includes(user.role as any) && !allowedRoles.includes(effectiveRole as any)))) {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
        <div className="sm:mx-auto sm:w-full sm:max-w-md">
          <div className="card text-center">
            <h2 className="text-2xl font-bold text-red-600 mb-4">
              Accès refusé
            </h2>
            <p className="text-gray-600">
              Vous n'avez pas les permissions nécessaires pour accéder à cette page.
            </p>
            <p className="text-sm text-gray-500 mt-2">
              Rôles requis : {allowedRoles.join(', ')}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
};

export default ProtectedRoute;
