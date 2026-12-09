import { useAuth } from '../../hooks/redux';
import { Link } from 'react-router-dom';

export default function PagePasswordHelp() {
  const { user } = useAuth();
  if (user?.role !== 'PDG') return <p className="mb-4 text-sm text-gray-600">Saisissez votre mot de passe de connexion au backoffice. Les autorisations de votre compte restent nécessaires pour accéder à cette page.</p>;
  return <p className="mb-4 text-sm text-gray-600">
    Utilisez votre mot de passe d’accès aux pages protégées, distinct du mot de passe du compte.{' '}
    <Link to="/profile" className="font-medium text-blue-600 underline">Définir ou modifier dans Mon profil</Link>.
  </p>;
}
