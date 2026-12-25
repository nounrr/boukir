import React, { useEffect, useRef, useState } from 'react';
import { Formik, Form, Field } from 'formik';
import { Pencil } from 'lucide-react';
import * as Yup from 'yup';
import type { Contact } from '../types';
import { useCreateContactMutation, useUpdateContactMutation } from '../store/api/contactsApi';
import { useCreateContactGroupMutation, useGetContactGroupsQuery } from '../store/api/contactGroupsApi';
import { showSuccess, showError, showConfirmation } from '../utils/notifications';
import { useSelector } from 'react-redux';
import type { RootState } from '../store';

// Schemas de validation dynamiques
const clientSchema = Yup.object({
  plafond_echeance: Yup.number()
    .nullable()
    .transform((value, original) => original === '' || original == null ? null : value)
    .typeError('Montant du plafond échéance invalide')
    .min(0, 'Le plafond échéance ne peut pas être négatif')
    .max(9999999999999.99, 'Le plafond échéance est trop élevé'),
  nom_complet: Yup.string().required('Nom complet requis'),
  telephone: Yup.string().nullable(),
  email: Yup.string().email("Format d'email invalide").nullable(),
  adresse: Yup.string().nullable(),
  ice: Yup.string().nullable(),
  rib: Yup.string().nullable(),
  solde: Yup.number()
    .typeError('Solde invalide')
    .required('Solde requis'), // négatif autorisé désormais
  plafond: Yup.number()
    .nullable()
    .transform((_unused, originalValue) => {
      // Si la valeur originale est une chaîne vide, retourner null
      if (originalValue === '' || originalValue === null || originalValue === undefined) {
        return null;
      }
      // Sinon convertir en nombre (cela accepte 0)
      const numValue = Number(originalValue);
      return isNaN(numValue) ? null : numValue;
    })
    .min(0, 'Le plafond ne peut pas être négatif'),
  montant_garantie: Yup.number()
    .nullable()
    .transform((value, originalValue) => (originalValue === '' ? null : value))
    .min(0, 'Le montant de garantie ne peut pas être négatif'),
  numero_garantie: Yup.string().nullable(),
});

const fournisseurSchema = Yup.object({
  nom_complet: Yup.string().nullable(),
  telephone: Yup.string().nullable(),
  email: Yup.string().email("Format d'email invalide").nullable(),
  adresse: Yup.string().nullable(),
  ice: Yup.string().nullable(),
  rib: Yup.string().nullable(),
  solde: Yup.number()
    .nullable()
    .transform((value, originalValue) => (originalValue === '' ? null : value)), // négatif autorisé
  plafond: Yup.mixed().notRequired().nullable(),
  montant_garantie: Yup.number()
    .nullable()
    .transform((value, originalValue) => (originalValue === '' ? null : value))
    .min(0, 'Le montant de garantie ne peut pas être négatif'),
  numero_garantie: Yup.string().nullable(),
});

interface ContactFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  contactType: 'Client' | 'Fournisseur';
  clientSubTab?: 'all' | 'backoffice' | 'ecommerce' | 'artisan-requests';
  initialValues?: Partial<Contact>;
  onContactAdded?: (contact: Contact) => void;
  defaultIsCharge?: boolean;
  confirmBalanceEdit?: boolean;
}

const ContactForm: React.FC<Omit<ContactFormModalProps, 'isOpen'>> = ({
  onClose,
  contactType,
  initialValues,
  onContactAdded,
  defaultIsCharge = false,
  confirmBalanceEdit = false,
}) => {
  const [createContact] = useCreateContactMutation();
  const [updateContact] = useUpdateContactMutation();
  const { data: contactGroups = [] } = useGetContactGroupsQuery();
  const [createContactGroup] = useCreateContactGroupMutation();
  const currentUser = useSelector((state: RootState) => state.auth.user);
  const isEmployee = currentUser?.role === 'Employé' || currentUser?.role === 'Commercial';
  const [balanceEditConfirmed, setBalanceEditConfirmed] = useState(false);
  const balanceInputRef = useRef<HTMLInputElement>(null);
  const requiresBalanceConfirmation = confirmBalanceEdit && Boolean(initialValues?.id);
  const isBalanceLocked = isEmployee || (requiresBalanceConfirmation && !balanceEditConfirmed);
  const balanceLabel = contactType === 'Client' ? 'Solde à recevoir' : 'Solde à payer';

  useEffect(() => {
    if (balanceEditConfirmed) balanceInputRef.current?.focus();
  }, [balanceEditConfirmed]);

  // En modification, le champ n'existe qu'à la demande : le navigateur ne peut pas le remplir seul.
  const [showPassword, setShowPassword] = useState(!initialValues?.id);

  const confirmBalanceChange = async () => {
    const result = await showConfirmation(
      `Voulez-vous modifier le ${balanceLabel.toLowerCase()} ?`,
      `Modifier le ${balanceLabel.toLowerCase()}`,
      'Oui, modifier',
    );
    if (result.isConfirmed) setBalanceEditConfirmed(true);
  };

  const defaultValues = {
    societe: initialValues?.societe ?? '',
    nom_complet: initialValues?.nom_complet ?? '',
    prenom: initialValues?.prenom ?? '',
    nom: initialValues?.nom ?? '',
    type_compte: initialValues?.type_compte ?? '',
    group_id: (initialValues as any)?.group_id ?? '',
    telephone: initialValues?.telephone ?? '',
    email: initialValues?.email ?? '',
    adresse: initialValues?.adresse ?? '',
    ice: initialValues?.ice ?? '',
    rib: initialValues?.rib ?? '',
    solde: initialValues?.solde ?? 0,
    plafond: initialValues?.plafond ?? (contactType === 'Client' ? 0 : null),
    plafond_echeance: initialValues?.plafond_echeance ?? null,
    montant_garantie: initialValues?.montant_garantie ?? null,
    numero_garantie: initialValues?.numero_garantie ?? '',
    isSolde: Boolean((initialValues as any)?.isSolde ?? (initialValues as any)?.is_solde ?? false),
    is_charge: Boolean((initialValues as any)?.is_charge ?? defaultIsCharge),
    ...initialValues,
    // Toujours vide, donc après initialValues : l'ancien mot de passe ne doit jamais repartir.
    password: '',
  };

  const title = initialValues?.id 
    ? (contactType === 'Client' ? 'Modifier Client' : 'Modifier Fournisseur')
    : (contactType === 'Client' ? 'Nouveau Client' : 'Nouveau Fournisseur');
  const buttonText = initialValues?.id 
    ? (contactType === 'Client' ? 'Modifier Client' : 'Modifier Fournisseur')
    : (contactType === 'Client' ? 'Créer Client' : 'Créer Fournisseur');

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <h3 className="text-lg font-medium text-gray-900 mb-4">{title}</h3>
        <Formik
          initialValues={defaultValues}
          validationSchema={contactType === 'Client' ? clientSchema : fournisseurSchema}
          enableReinitialize={true}
          onSubmit={async (values) => {
            try {
              const actorId = currentUser?.id ?? 1;

              // Préparer les données du contact
              const typeCompte: 'Client' | 'Artisan' | 'Promoteur' | 'Artisan/Promoteur' | 'Fournisseur' | null =
                ['Client', 'Artisan', 'Promoteur', 'Artisan/Promoteur', 'Fournisseur'].includes(values.type_compte || '')
                  ? (values.type_compte as 'Client' | 'Artisan' | 'Promoteur' | 'Artisan/Promoteur' | 'Fournisseur')
                  : null;
              const contactData = {
                // Pour Fournisseur, le nom peut être vide; on envoie une chaîne vide pour rester compatible DB
                nom_complet: (values.nom_complet || '').toString(),
                prenom: values.prenom || '',
                nom: values.nom || '',
                societe: (values as any).societe || '',
                type_compte: typeCompte as Contact['type_compte'],
                password: showPassword && values.password ? values.password : undefined,
                telephone: values.telephone || '',
                email: values.email || '',
                adresse: values.adresse || '',
                ice: values.ice || '',
                rib: values.rib || '',
                type: contactType,
                solde: typeof values.solde === 'number' ? values.solde : (values.solde ? Number(values.solde) : 0),
                montant_garantie: (values.montant_garantie as unknown) === '' || values.montant_garantie == null
                  ? null
                  : Number(values.montant_garantie),
                numero_garantie: values.numero_garantie?.trim() || null,
                is_solde: Boolean((values as any).isSolde),
                is_charge: Boolean((values as any).is_charge),
                group_id: (values as any).group_id === '' || (values as any).group_id == null ? null : Number((values as any).group_id),
                ...(contactType === 'Client' && { 
                  plafond_echeance: values.plafond_echeance == null || String(values.plafond_echeance).trim() === '' ? null : Number(values.plafond_echeance),
                  plafond: values.plafond != null ? Number(values.plafond as any) : undefined 
                })
              };

              let result;
              if (initialValues?.id) {
                // Mise à jour d'un contact existant
                result = await updateContact({
                  id: initialValues.id,
                  updated_by: actorId,
                  ...contactData,
                  solde: isBalanceLocked || (requiresBalanceConfirmation && contactData.solde === Number(defaultValues.solde ?? 0))
                    ? undefined : contactData.solde,
                }).unwrap();
                showSuccess(`${contactType} modifié avec succès!`);
              } else {
                // Création d'un nouveau contact
                result = await createContact({
                  ...contactData,
                  created_by: actorId
                }).unwrap();
                showSuccess(`${contactType} créé avec succès!`);
              }
              
              if (onContactAdded) {
                onContactAdded(result);
              }
              
              onClose();
            } catch (error: any) {
              console.error('Erreur lors de l\'opération sur le contact:', error);
              const msg =
                error?.data?.details?.sqlMessage ||
                error?.data?.details?.message ||
                error?.data?.error ||
                error?.error ||
                error?.message ||
                'Erreur inconnue';
              showError(`Erreur lors de l'${initialValues?.id ? 'modification' : 'ajout'} du ${contactType.toLowerCase()}: ${String(msg)}`);
            }
          }}
        >
          {({ errors, touched, values, setFieldValue, isSubmitting }) => (
            <Form className="space-y-4">
              {/* Checkbox isSolde - en haut (clients seulement) */}
              {contactType === 'Client' && (
                <div className="flex items-center space-x-2">
                  <Field
                    id="isSolde"
                    name="isSolde"
                    type="checkbox"
                    className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
                  />
                  <label htmlFor="isSolde" className="text-sm font-medium text-gray-700">
                    Autoriser les commandes en solde (crédit)
                  </label>
                </div>
              )}

              {/* Checkbox is_charge */}
              <div className="flex items-center space-x-2">
                <input
                  id="is_charge"
                  name="is_charge"
                  type="checkbox"
                  checked={Boolean((values as any).is_charge)}
                  onChange={(e) => setFieldValue('is_charge', e.target.checked)}
                  className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
                />
                <label htmlFor="is_charge" className="text-sm font-medium text-gray-700">
                  Est une charge
                </label>
              </div>

              {/* Nom complet - pleine largeur */}
              <div>
                <label htmlFor="nom_complet" className="block text-sm font-medium text-gray-700 mb-1">
                  {contactType === 'Client' ? 'Nom complet *' : 'Nom complet (optionnel)'}
                </label>
                <Field
                  id="nom_complet"
                  name="nom_complet"
                  type="text"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {errors.nom_complet && touched.nom_complet && (
                  <p className="text-red-500 text-xs mt-1">{errors.nom_complet}</p>
                )}
              </div>

              {/* Prénom et Nom - 2 colonnes */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="prenom" className="block text-sm font-medium text-gray-700 mb-1">
                    Prénom
                  </label>
                  <Field
                    id="prenom"
                    name="prenom"
                    type="text"
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label htmlFor="nom" className="block text-sm font-medium text-gray-700 mb-1">
                    Nom
                  </label>
                  <Field
                    id="nom"
                    name="nom"
                    type="text"
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* Société (nom de l'entreprise) */}
              <div>
                <label htmlFor="societe" className="block text-sm font-medium text-gray-700 mb-1">Société</label>
                <Field
                  id="societe"
                  name="societe"
                  type="text"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Nom de la société"
                />
              </div>

              {/* Groupe */}
              <div>
                <label htmlFor="group_id" className="block text-sm font-medium text-gray-700 mb-1">Groupe</label>
                <div className="flex gap-2">
                  <Field
                    as="select"
                    id="group_id"
                    name="group_id"
                    className="flex-1 px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">Aucun</option>
                    {contactGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </Field>
                  <button
                    type="button"
                    className="px-3 py-2 bg-gray-100 text-gray-700 rounded-md hover:bg-gray-200 border border-gray-300"
                    onClick={async () => {
                      try {
                        const Swal = (await import('sweetalert2')).default;
                        const result = await Swal.fire({
                          title: 'Nouveau groupe',
                          input: 'text',
                          inputPlaceholder: 'Nom du groupe',
                          showCancelButton: true,
                          confirmButtonText: 'Créer',
                          cancelButtonText: 'Annuler',
                          reverseButtons: true,
                          buttonsStyling: false,
                          customClass: {
                            confirmButton: 'px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md',
                            cancelButton: 'px-4 py-2 bg-gray-300 hover:bg-gray-400 text-gray-700 rounded-md',
                          },
                          inputValidator: (value) => {
                            const v = String(value || '').trim();
                            return v ? undefined : 'Nom du groupe requis';
                          },
                        });
                        if (!result.isConfirmed) return;
                        const clean = String(result.value || '').trim();
                        if (!clean) return;
                        const created = await createContactGroup({ name: clean }).unwrap();
                        showSuccess('Groupe créé');
                        setFieldValue('group_id', created.id);
                      } catch (e: any) {
                        showError(e?.data?.error || e?.message || 'Erreur création groupe');
                      }
                    }}
                    title="Créer un nouveau groupe"
                  >
                    + Groupe
                  </button>
                </div>
              </div>

              {/* Type Compte et Demande Artisan */}
              {contactType === 'Client' && (
                <div>
                  <label htmlFor="type_compte" className="block text-sm font-medium text-gray-700 mb-1">
                    Type de compte
                  </label>
                  <Field
                    as="select"
                    id="type_compte"
                    name="type_compte"
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">Sélectionner...</option>
                    <option value="Client">Client</option>
                    <option value="Artisan">Artisan</option>
                    <option value="Promoteur">Promoteur</option>
                    {values.type_compte === 'Artisan/Promoteur' && <option value="Artisan/Promoteur">Artisan/Promoteur (ancien)</option>}
                  </Field>
                </div>
              )}

              {/* Téléphone et Email - 2 colonnes */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="telephone" className="block text-sm font-medium text-gray-700 mb-1">
                    Téléphone
                  </label>
                  <Field
                    id="telephone"
                    name="telephone"
                    type="text"
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Ex: +212 522 123456"
                  />
                  {errors.telephone && touched.telephone && (
                    <p className="text-red-500 text-xs mt-1">{errors.telephone}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-1">
                    Email
                  </label>
                  <Field
                    id="email"
                    name="email"
                    type="email"
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Ex: contact@entreprise.ma"
                  />
                  {errors.email && touched.email && (
                    <p className="text-red-500 text-xs mt-1">{errors.email}</p>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label htmlFor={showPassword ? 'password' : undefined} className="block text-sm font-medium text-gray-700">
                      {initialValues?.id && showPassword ? 'Nouveau mot de passe' : 'Mot de passe'}
                    </label>
                    {initialValues?.id && showPassword && (
                      <button type="button" className="text-xs text-gray-600 underline hover:text-gray-900"
                        onClick={() => { setFieldValue('password', ''); setShowPassword(false); }}>
                        Ne pas changer
                      </button>
                    )}
                  </div>
                  {showPassword ? (
                    <Field
                      id="password"
                      name="password"
                      type="password"
                      autoComplete="new-password"
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="********"
                    />
                  ) : (
                    <button type="button" onClick={() => setShowPassword(true)}
                      className="w-full rounded-md border border-gray-300 px-3 py-2 text-left text-sm text-blue-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500">
                      Changer le mot de passe
                    </button>
                  )}
                </div>
              </div>

              {/* Adresse - pleine largeur */}
              <div>
                <label htmlFor="adresse" className="block text-sm font-medium text-gray-700 mb-1">
                  Adresse
                </label>
                <Field
                  id="adresse"
                  name="adresse"
                  as="textarea"
                  rows="2"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Ex: Avenue Mohammed V, Casablanca"
                />
                {errors.adresse && touched.adresse && (
                  <p className="text-red-500 text-xs mt-1">{errors.adresse}</p>
                )}
              </div>

              {/* ICE et RIB - 2 colonnes */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ice" className="block text-sm font-medium text-gray-700 mb-1">
                    ICE
                  </label>
                  <Field
                    id="ice"
                    name="ice"
                    type="text"
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Ex: ICE123456789"
                  />
                  {errors.ice && touched.ice && (
                    <p className="text-red-500 text-xs mt-1">{errors.ice}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="rib" className="block text-sm font-medium text-gray-700 mb-1">
                    RIB
                  </label>
                  <Field
                    id="rib"
                    name="rib"
                    type="text"
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Ex: RIB123456789012345678901"
                  />
                  {errors.rib && touched.rib && (
                    <p className="text-red-500 text-xs mt-1">{errors.rib}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="montant_garantie" className="block text-sm font-medium text-gray-700 mb-1">
                    Montant de garantie
                  </label>
                  <Field
                    id="montant_garantie"
                    name="montant_garantie"
                    type="number"
                    min="0"
                    step="0.01"
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="0.00"
                  />
                  {errors.montant_garantie && touched.montant_garantie && (
                    <p className="text-red-500 text-xs mt-1">{errors.montant_garantie}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="numero_garantie" className="block text-sm font-medium text-gray-700 mb-1">
                    Numéro / référence de garantie
                  </label>
                  <Field
                    id="numero_garantie"
                    name="numero_garantie"
                    type="text"
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Chèque, virement, etc."
                  />
                  {errors.numero_garantie && touched.numero_garantie && (
                    <p className="text-red-500 text-xs mt-1">{errors.numero_garantie}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Plafond (seulement pour les clients) */}
                {contactType === 'Client' && (
                  <div>
                    <label htmlFor="plafond" className="block text-sm font-medium text-gray-700 mb-1">
                      Plafond
                      {currentUser?.role !== 'PDG' && (
                        <span className="text-xs text-gray-500 ml-1">(Modification réservée au PDG)</span>
                      )}
                    </label>
                    <Field
                      id="plafond"
                      name="plafond"
                      type="number"
                      step="0.01"
                      disabled={currentUser?.role !== 'PDG'}
                      className={`w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                        currentUser?.role !== 'PDG' ? 'bg-gray-100 cursor-not-allowed opacity-60' : ''
                      }`}
                      placeholder="0.00"
                      title={currentUser?.role !== 'PDG' ? 'Seul le PDG peut modifier le plafond' : ''}
                    />
                    {errors.plafond && touched.plafond && (
                      <p className="text-red-500 text-xs mt-1">{errors.plafond}</p>
                    )}
                  </div>
                )}

                {contactType === 'Client' && <div>
                  <label htmlFor="plafond_echeance" className="block text-sm font-medium text-gray-700 mb-1">Plafond échéance (DH)</label>
                  <Field id="plafond_echeance" name="plafond_echeance" type="number" min="0" step="0.01" placeholder="0.00"
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  <p className="mt-1 text-xs text-gray-500">0 fixe le plafond au solde cumulé actuel + chèques échéanciers. Les nouveaux bons sont contrôlés sur cette limite. Vide : aucun plafond échéancier.</p>
                  {errors.plafond_echeance && touched.plafond_echeance && <p className="mt-1 text-xs text-red-500">{errors.plafond_echeance}</p>}
                </div>}

                {/* Solde */}
                <div>
                  <label htmlFor="solde" className="block text-sm font-medium text-gray-700 mb-1">
                    {balanceLabel}{contactType === 'Client' ? ' *' : ' (optionnel)'}
                  </label>
                  <div className="flex gap-2">
                    <Field
                      innerRef={balanceInputRef}
                      id="solde"
                      name="solde"
                      type="number"
                      step="0.01"
                      className={`min-w-0 flex-1 px-3 py-2 border border-gray-300 rounded-md focus:outline-none ${isBalanceLocked ? 'bg-gray-100 cursor-not-allowed' : 'focus:ring-2 focus:ring-blue-500'}`}
                      disabled={isBalanceLocked}
                      placeholder="0.00"
                    />
                    {requiresBalanceConfirmation && !isEmployee && !balanceEditConfirmed && (
                      <button
                        type="button"
                        onClick={confirmBalanceChange}
                        disabled={isSubmitting}
                        aria-label={`Modifier le ${balanceLabel.toLowerCase()}`}
                        title={`Modifier le ${balanceLabel.toLowerCase()}`}
                        className="grid min-h-11 min-w-11 place-items-center rounded-md border border-blue-200 text-blue-700 hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  {errors.solde && touched.solde && (
                    <p className="text-red-500 text-xs mt-1">{errors.solde}</p>
                  )}
                </div>
              </div>

              <div className="flex justify-end space-x-3 mt-6">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-gray-600 border border-gray-300 rounded-md hover:bg-gray-50"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className={`px-4 py-2 text-white rounded-md ${
                    contactType === 'Client' 
                      ? 'bg-blue-600 hover:bg-blue-700' 
                      : 'bg-green-600 hover:bg-green-700'
                  }`}
                >
                  {buttonText}
                </button>
              </div>
            </Form>
          )}
        </Formik>
      </div>
    </div>
  );
};

const ContactFormModal: React.FC<ContactFormModalProps> = ({ isOpen, ...props }) => (
  isOpen ? <ContactForm key={`${props.contactType}:${props.initialValues?.id ?? 'new'}`} {...props} /> : null
);

export default ContactFormModal;
   
