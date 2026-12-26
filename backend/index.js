import commercialProfitsRouter from './routes/commercialProfits.js';
import { ensureCommercialSalesSchema } from './utils/commercialSales.js';
import commercialSpaceRouter from './routes/commercialSpace.js';
import { enforceCommercialAccess } from './middleware/commercialAccess.js';
import commercialManagementRouter from './routes/commercialManagement.js';
import { ensureCommercialManagementSchema } from './utils/commercialManagement.js';
import { ensureCommercialPriceSchema } from './utils/commercialPrices.js';
import { enforceOperationPermissions } from './utils/operationPermissions.js';
import { startVisualSearchIndexWorker } from './workers/visualSearchIndexWorker.js';
import { ensureVisualSearchSchema } from './utils/visualSearch.js';
import ecommerceOrderNotificationsRouter from './routes/ecommerce/orderNotifications.js';
import {ensureBonFreeLinesSchema,prepareBonFreeLines,bonFreeLineResponses} from './utils/bonFreeLines.js';
import employeeBonsRouter from './routes/employeeBons.js';
import {ensureEmployeeBonsSchema} from './utils/employeeBons.js';
import { ensurePurchasePriceReviewSchema } from './db/ensurePurchasePriceReviewSchema.js';
import { ensureProductSnapshotIndexes } from './db/ensureProductSnapshotIndexes.js';
import purchasePriceReviewsRouter from './routes/purchasePriceReviews.js';
import { ensureClientTaoufikSchema } from './db/ensureClientTaoufikSchema.js';
import facturesRouter from './routes/factures.js';
import { invoiceWorkspace, resolveInvoiceSession } from './routes/invoiceWorkspace.js';
import gestionFacturesRouter from './routes/gestionFactures.js';
import { ensureFactureSchema } from './utils/factures.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';
import { createServer } from 'http';
import bcrypt from 'bcryptjs';

import { initializeSocketServer } from './socket/socketServer.js';

import pool, { requestContext } from './db/pool.js';
import { getJwtSecret, requireRole, verifyCurrentUserWithSchedule, verifyToken } from './middleware/auth.js';
import { hideInternalPricesInApiResponses } from './middleware/internalPriceVisibility.js';
import { canViewInternalPrices } from './utils/internalPricePermissions.js';
import { enforceWeeklyPasswordChange } from './middleware/passwordPolicy.js';
import { notifyCashRegisterChanges } from './middleware/cashRegisterRealtime.js';
import { notifyStaffChanges } from './middleware/staffRealtime.js';
import staffPushTokensRouter from './routes/staffPushTokens.js';
import { sessionAllowsPath, verifySession } from './middleware/loginSecurity.js';

import employeesRouter from './routes/employees.js';
import authRouter from './routes/auth.js';
import usersRouter from './routes/users.js';
import userVerificationRouter from './routes/userVerification.js';
import pushTokensRouter from './routes/pushTokens.js';
import myDeliveriesRouter from './routes/myDeliveries.js';

import categoriesRouter from './routes/categories.js';
import brandsRouter from './routes/brands.js';
import maalemCategoriesRouter, { publicMaalemCategoriesRouter } from './routes/maalemCategories.js';
import maalemProfilesRouter, { adminMaalemProfilesRouter } from './routes/maalemProfiles.js';
import servicesRouter, { publicServicesRouter } from './routes/services.js';
import maalemAccessRouter from './routes/maalemAccess.js';
import serviceRequestsRouter from './routes/serviceRequests.js';
import serviceRequestReviewsRouter from './routes/serviceRequestReviews.js';
import reviewInvitationsRouter from './routes/reviewInvitations.js';
import adminServiceRequestsRouter from './routes/adminServiceRequests.js';
import adminMaalemReviewsRouter from './routes/adminMaalemReviews.js';
import maalemMissionsRouter, { adminServiceInterventionsRouter } from './routes/serviceInterventions.js';
import { adminMaalemEarningsRouter, clientServicePaymentRouter, maalemEarningsRouter } from './routes/servicePayments.js';
import { ensureServicePaymentSchema } from './utils/servicePayments.js';
import publicMaalemsRouter from './routes/publicMaalems.js';
import { startReviewInvitationWorker } from './workers/reviewInvitationWorker.js';
import productsRouter from './routes/products.js';
import ecommerceProductsRouter from './routes/ecommerce/products.js';
import ecommerceSearchRouter from './routes/ecommerce/search.js';
import ecommerceChatRouter from './routes/ecommerce/chat.js';
import ecommerceCartRouter from './routes/ecommerce/cart.js';
import ecommerceWishlistRouter from './routes/ecommerce/wishlist.js';
import ecommerceClientOfferRouter from './routes/ecommerce/clientOffer.js';
import ecommerceOrdersRouter, {
  ensureEcommerceSnapshotAllocationsTable,
} from './routes/ecommerce/orders.js';
import ecommercePromoRouter from './routes/ecommerce/promo.js';
import ecommercePickupLocationsRouter from './routes/ecommerce/pickupLocations.js';
import nominatimRouter from './routes/nominatim.js';
import ecommerceCmiPaymentsRouter, { cmiGatewayRouter } from './routes/ecommerce/cmiPayments.js';
import promoCodesRouter from './routes/promoCodes.js';
import heroSlidesRouter from './routes/heroSlides.js';
import heroSlidesAdminRouter from './routes/heroSlidesAdmin.js';
import contactsRouter from './routes/contacts.js';
import contactGroupsRouter from './routes/contactGroups.js';
import contactCommentsRouter from './routes/contactComments.js';
import vehiculesRouter from './routes/vehicules.js';

// Documents
import bonsRouter from './routes/bons.js';
import commandesRouter from './routes/commandes.js';
import sortiesRouter from './routes/sorties.js';
import comptantRouter from './routes/comptant.js';
import chargesRouter from './routes/charges.js';
import devisRouter from './routes/devis.js';
import avoirsClientRouter from './routes/avoirs_client.js';
import avoirsFournisseurRouter from './routes/avoirs_fournisseur.js';
import avoirsComptantRouter from './routes/avoirs_comptant.js';
import avoirsEcommerceRouter from './routes/avoirs_ecommerce.js';
import bonsVehiculeRouter from './routes/bons_vehicule.js';
import fixedChargesRouter from './routes/charges_fixes.js';

import paymentsRouter from './routes/payments.js';
import uploadRouter from './routes/upload.js';
import paymentPhoneCapturesRouter from './routes/paymentPhoneCaptures.js';
import uploadsRouter from './routes/uploads.js';
import productPhotosRouter from './routes/productPhotos.js';
import productImageEnhancementRouter from './routes/productImageEnhancement.js';
import productNameCorrectionsRouter from './routes/productNameCorrections.js';

import importProuctsRouter from './routes/importProducts.js';
import importContactsRouter from './routes/importContacts.js';

import remisesRouter from './routes/remises.js';
import talonsRouter from './routes/talons.js';
import documentsRouter from './routes/documents.js';
import employeSalairesRouter from './routes/employe_salaires.js';
import absencesRouter from './routes/absences.js';
import { auditRequestId } from './utils/modificationSource.js';
import inventoryCountingRouter, { inventoryCountPublicRouter } from './routes/inventoryCounting.js';
import pointageRouter, { wdlinkCallbackRouter } from './routes/pointage.js';
import pdgBoardRouter from './routes/pdgBoard.js';
import projetsRouter from './routes/projets.js';
import oldTalonsCaisseRouter from './routes/old-talons-caisse.js';
import fondCaisseRouter from './routes/fond-caisse.js';

import auditRouter from './routes/audit.js';
import bonLinksRouter from './routes/bon_links.js';

import accessSchedulesRouter from './routes/accessSchedules.js';
import accessSchedulesDetailedRouter from './routes/accessSchedulesDetailed.js';

import livraisonsRouter from './routes/livraisons.js';
import deliveryRunsRouter from './routes/deliveryRuns.js';
import deliveryTrackingPublicRouter from './routes/deliveryTrackingPublic.js';
import notificationsRouter from './routes/notifications.js';
import gestionAssistantRouter from './routes/gestionAssistant.js';
import vehiculePositionsRouter from './routes/vehiculePositions.js';
import { startGpsSync } from './utils/gpsSync.js';
import aiRouter from './routes/ai.js';
import inventoryRouter from './routes/inventory.js';
import statsRouter from './routes/stats.js';
import pagePermissionsRouter from './routes/page-permissions.js';
import calcRouter from './routes/calc.js';
import uiSettingsRouter from './routes/uiSettings.js';
import pricePurchaseSolverRouter from './routes/pricePurchaseSolver.js';
import categorySolverRouter from './routes/categorySolver.js';
import categoryExcelRouter from './routes/categoryExcel.js';
import stockDepotRouter from './routes/stockDepot.js';
import slowMovingStockRouter from './routes/slowMovingStock.js';

import {
  ensureContactsBloqueColumn,
  ensureContactsRemiseBalance,
  ensureBonsRemiseTargetColumns,
  ensureEcommerceOrderItemsRemiseColumns,
  ensureEcommerceOrdersRemiseColumns,
  ensureProductRemiseColumns,
} from './utils/ensureRemiseSchema.js';
import { ensureCategoryColumns } from './utils/ensureCategorySchema.js';
import { ensureMaalemServiceTranslationColumns } from './utils/ensureMaalemServiceTranslations.js';
import { ensurePricePrecisionColumns } from './utils/ensurePricePrecisionSchema.js';
import { ensureUniteSpecialColumns } from './utils/ensureUniteSpecialSchema.js';
import { ensureUiSettingsTable } from './utils/uiSettings.js';
import { ensureAccessScheduleTables } from './middleware/accessSchedule.js';
import { ensureAbsenceSchema } from './utils/absences.js';
import { ensureFondCaissePermissionSchema } from './utils/fondCaissePermissions.js';
import { ensureNotificationSchema } from './utils/ensureNotificationSchema.js';
import { ensureStatsDetailsPermissionSchema } from './utils/statsDetailsPermissions.js';
import { ensureSalePriceCorrectionPermissionSchema } from './utils/salePriceCorrectionPermissions.js';
import { ensurePdgBoardSchema } from './db/ensurePdgBoardSchema.js';
import { ensureProjetsSchema } from './db/ensureProjetsSchema.js';
import { ensurePaymentModesAndSaisieSchema } from './db/ensurePaymentModesAndSaisieSchema.js';
import { ensureClientEcheancierSchema } from './db/ensureClientEcheancierSchema.js';
import { ensureContactArchiveSchema, startContactArchiveWorker } from './utils/contactArchive.js';
import { ensureBonContactNumberSchema } from './utils/bonContactNumbers.js';
import { getAllowedCorsOrigins, isCorsOriginAllowed } from './utils/corsOrigins.js';
import { enforceServicePricingResponse } from './utils/servicePricing.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env') });

// Never start with a predictable JWT signing key. This is checked at boot so
// every HTTP and Socket.IO path has the same safe configuration.
getJwtSecret();

async function ensureSchemas() {
  await ensureVisualSearchSchema(pool);
  await ensureBonFreeLinesSchema();
  await ensureEmployeeBonsSchema();
  await ensureCategoryColumns();
  await ensureProductRemiseColumns();
  await ensureContactsRemiseBalance();
  await ensureContactsBloqueColumn();
  await ensureClientTaoufikSchema();
  await ensurePurchasePriceReviewSchema();
  await ensureBonsRemiseTargetColumns();
  await ensureEcommerceOrdersRemiseColumns();
  await ensureEcommerceOrderItemsRemiseColumns();
  await ensureUniteSpecialColumns();
  await ensurePricePrecisionColumns();
  await ensureUiSettingsTable();
  await ensureAccessScheduleTables();
  await ensureAbsenceSchema();
  await ensureFondCaissePermissionSchema();
  await ensureNotificationSchema();
  await ensureStatsDetailsPermissionSchema();
  await ensureSalePriceCorrectionPermissionSchema();
  await ensurePdgBoardSchema();
  await ensureProjetsSchema();
  await ensureCommercialManagementSchema();
  await ensureCommercialSalesSchema();
  await ensureCommercialPriceSchema();
  await ensureFactureSchema();
  await ensurePaymentModesAndSaisieSchema();
  await ensureClientEcheancierSchema();
  await ensureContactArchiveSchema();
  await ensureBonContactNumberSchema();
  await ensureEcommerceSnapshotAllocationsTable(pool);
  await ensureMaalemServiceTranslationColumns(pool);
  await ensureServicePaymentSchema(pool);
  await ensureProductSnapshotIndexes(pool);
}

const app = express();

const allowedCorsOrigins = getAllowedCorsOrigins();

const corsOptions = {
  origin(origin, callback) {
    if (isCorsOriginAllowed(origin, allowedCorsOrigins)) return callback(null, true);
    const error = new Error('Origine non autorisée par CORS');
    error.status = 403;
    return callback(error);
  },
  credentials: true,
};
app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
// Retours de la plateforme Chaabi Payment / CMI (callback serveur + redirections navigateur depuis le
// domaine CMI) : montés avant CORS et l'authentification, sécurisés par la vérification du HASH.
app.use(
  '/api/ecommerce/payments/cmi',
  express.urlencoded({ extended: false, limit: '1mb' }),
  cmiGatewayRouter
);
// Wdlink authenticates with its dedicated callback secret, before JWT/logging.
app.use('/api/pointage/wdlink/callback', wdlinkCallbackRouter);
app.use(cors(corsOptions));
// Handle preflight requests for all routes
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
// Last server-side guard: a service product and all of its nested variants or
// snapshots must always leave the API with zero purchase/cost values.
app.use(enforceServicePricingResponse);

// Contexte par requête pour l'audit (userId + requestId)
app.use((req, _res, next) => {
  requestContext.run(
    {
      // Never accept an identity from a client-controlled header. Protected
      // requests replace this with the verified JWT identity below; guests
      // are intentionally recorded with a null employee id.
      userId: (req.user && req.user.id) || null,
      requestId: auditRequestId(req.headers),
    },
    () => next()
  );
});

// Storefront counting has its own employee login and session-scoped token.
app.use('/api/inventory-count/public', inventoryCountPublicRouter);

// Optional authentication middleware (for public routes that benefit from auth data)
const optionalAuth = (req, res, next) => {
  if (req.user?._currentUserValidated) return next();
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return next(); // No token, continue without user
  }

  try {
    const decoded = verifySession(token, getJwtSecret());
    if (decoded.type_compte == null) return next();
    req.user = decoded;

    // Update context if available
    const store = requestContext.getStore();
    if (store && decoded?.id) {
      store.userId = decoded.id;
    }
  } catch (err) {
    // Invalid token, but don't fail - just continue without user
    console.log('Optional auth: Invalid token, continuing without user');
  }

  next();
};

// Auth global (sauf endpoints publics) + sync userId après vérification
const PUBLIC_PATHS = new Set([
  '/api/health',
  '/api/auth/login',
  '/api/auth/register',

  // E-commerce users authentication (public)
  '/api/users/auth/login',
  '/api/users/auth/register',
  '/api/users/auth/activate',
  '/api/users/auth/google',
  '/api/users/auth/facebook',
  '/api/users/auth/register/start',
  '/api/users/auth/register/provider/start',
  '/api/users/auth/register/confirm',
  '/api/users/auth/code/resend',
  '/api/users/auth/password/forgot',
  '/api/users/auth/password/forgot/send',
  '/api/users/auth/password/reset',

  // Route de test WhatsApp sans token (peut être retirée en production)
]);

// E-commerce public routes (no authentication required)
const ECOMMERCE_PUBLIC_PREFIXES = [
  '/api/ecommerce/products',
  '/api/ecommerce/search',
  '/api/ecommerce/chat',
  '/api/ecommerce/promo',
  '/api/ecommerce/pickup-locations',
  '/api/ecommerce/payments/cmi',
];

// Public read-only resources (no token required for GET)
app.post('/api/facturation/verify', resolveInvoiceSession);

const PUBLIC_READONLY_PREFIXES = [
  '/api/categories',
  '/api/brands',
  '/api/maalem-categories/active',
  '/api/services',
  '/api/maalems',
  '/api/hero-slides',
];

app.use((req, res, next) => {
  // Debug logging
  if (req.path.includes('ecommerce')) {
    console.log('🔍 Ecommerce request:', {
      path: req.path,
      url: req.url,
      originalUrl: req.originalUrl,
      prefixes: ECOMMERCE_PUBLIC_PREFIXES,
      matches: ECOMMERCE_PUBLIC_PREFIXES.some(prefix => req.path.startsWith(prefix))
    });
  }

  if (/^\/api\/(?:auth|users\/auth|facturation)(?:\/|$)/i.test(req.path)) {
    res.set('Cache-Control', 'no-store');
  }
  if (PUBLIC_PATHS.has(req.path)) return next();

  // Autoriser l'accès public aux fichiers statiques uploadés
  if (req.path.startsWith('/uploads/')) return next();
  if (
    (req.method === 'GET' && /^\/api\/payment-phone-captures\/public\/[A-Za-z0-9_-]{43}$/.test(req.path))
    || (req.method === 'POST' && /^\/api\/payment-phone-captures\/public\/[A-Za-z0-9_-]{43}\/image$/.test(req.path))
  ) return next();
  // Suivi de livraison du client (lien signé, une seule livraison, seulement pendant la tournée)
  if (req.method === 'GET' && /^\/api\/delivery-tracking\/public\/[A-Za-z0-9_-]{1,64}$/.test(req.path)) return next();
  // Hero slides are public (homepage)
  if (req.path.startsWith('/api/hero-slides')) return next();

  // Autoriser l'accès public aux endpoints e-commerce
  if (ECOMMERCE_PUBLIC_PREFIXES.some(prefix => req.path.startsWith(prefix))) return next();

  // E-commerce orders: allow guest quote + guest checkout (POST only)
  // Other /api/ecommerce/orders/* endpoints remain protected by verifyToken.
  if (
    req.method === 'POST' &&
    (req.path === '/api/ecommerce/orders/quote' || req.path === '/api/ecommerce/orders')
  ) {
    return next();
  }

  // Autoriser l'accès public en lecture seule (GET) pour certaines ressources
  if (req.method === 'GET' && PUBLIC_READONLY_PREFIXES.some(prefix => req.path.startsWith(prefix))) {
    return next();
  }

  verifyCurrentUserWithSchedule(req, res, () => {
    if (!sessionAllowsPath(req.user, req.path)) {
      return res.status(403).json({ message: 'Accès refusé' });
    }
    const store = requestContext.getStore();
    if (store && req.user?.id) {
      store.userId = req.user.id;
    }
    next();
  });
});

// Block access until password is changed (weekly Monday policy)
app.use(enforceCommercialAccess);
app.use(hideInternalPricesInApiResponses);
app.use(prepareBonFreeLines);
app.use(bonFreeLineResponses);
app.use(enforceWeeklyPasswordChange);

app.use(morgan('dev', {
  // A capture token is a short-lived bearer credential. Never copy it into
  // access logs even though only its SHA-256 hash is persisted in MySQL.
  skip: (req) => req.path.startsWith('/api/payment-phone-captures/public/') || req.path.startsWith('/api/delivery-tracking/public/'),
}));

// Broadcast a lightweight signal after successful mutations that may affect
// the fond de caisse. Connected PDG clients then reload the canonical day view.
app.use(notifyCashRegisterChanges);
// Les applications de l'équipe se rechargent seules après chaque changement, et les actions importantes sont notifiées.
app.use(notifyStaffChanges);

// Personnel documents and payment proofs are private. Catalogue assets and
// bon PDFs remain publicly served by the generic static mount below.
app.use('/uploads/employee_docs', verifyCurrentUserWithSchedule, enforceWeeklyPasswordChange, requireRole('PDG'), express.static(path.join(__dirname, 'uploads', 'employee_docs'), { fallthrough: false }));
app.use('/uploads/payments', verifyCurrentUserWithSchedule, enforceCommercialAccess, enforceWeeklyPasswordChange, express.static(path.join(__dirname, 'uploads', 'payments'), { fallthrough: false }));
app.use('/uploads/inventory', verifyCurrentUserWithSchedule, enforceCommercialAccess, enforceWeeklyPasswordChange, (req, res, next) => (
  canViewInternalPrices(req.user) ? next() : res.status(403).json({ message: 'Accès aux prix internes non autorisé.' })
));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Healthcheck
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'bpukir-backend', ts: new Date().toISOString() });
});
app.use('/api/ai', aiRouter);

// DB connectivity check
app.get('/api/db/ping', requireRole('PDG'), async (_req, res) => {
  try {
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.query('SELECT 1 AS ok');
      res.json({ ok: true, db: rows[0] });
    } finally {
      conn.release();
    }
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err?.message || 'DB error',
      code: err?.code,
      errno: err?.errno,
      sqlState: err?.sqlState,
      fatal: err?.fatal,
    });
  }
});

// DB info (no secrets)
app.get('/api/db/info', requireRole('PDG'), (_req, res) => {
  res.json({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    database: process.env.DB_NAME,
  });
});

// Routes
app.use(enforceOperationPermissions);
app.use('/api/commercial-space', commercialSpaceRouter);
app.use('/api/employees', employeesRouter);
app.use('/api/auth', authRouter);
app.use('/api/staff', staffPushTokensRouter); // team phones' push tokens
app.use('/api/users/auth', pushTokensRouter); // customer phones' push tokens
app.use('/api/users/auth', myDeliveriesRouter); // the customer's bons on their way (site floating truck, app)
app.use('/api/users/auth', userVerificationRouter); // codes by e-mail / SMS: sign-up, forgotten password
app.use('/api/users/auth', usersRouter); // E-commerce users authentication

app.use('/api/categories', categoriesRouter);
app.use('/api/brands', brandsRouter);
app.use('/api/maalem-categories', publicMaalemCategoriesRouter);
app.use('/api/admin/maalem-categories', maalemCategoriesRouter);
app.use('/api/services', publicServicesRouter);
app.use('/api/admin/services', servicesRouter);
app.use('/api/maalem-profiles', maalemProfilesRouter);
app.use('/api/admin/maalem-profiles', adminMaalemProfilesRouter);
app.use('/api/maalem-access', maalemAccessRouter);
app.use('/api/service-requests', serviceRequestsRouter);
app.use('/api/service-requests', clientServicePaymentRouter);
app.use('/api/service-requests', serviceRequestReviewsRouter);
app.use('/api/review-invitations', reviewInvitationsRouter);
app.use('/api/admin/service-requests', adminServiceRequestsRouter);
app.use('/api/admin/maalem-reviews', adminMaalemReviewsRouter);
app.use('/api/maalem-missions', maalemEarningsRouter);
app.use('/api/maalem-missions', maalemMissionsRouter);
app.use('/api/admin/maalem-earnings', adminMaalemEarningsRouter);
app.use('/api/admin/service-interventions', adminServiceInterventionsRouter);
app.use('/api/maalems', publicMaalemsRouter);
app.use('/api/commercial-profits', commercialProfitsRouter);
app.use('/api/products', productsRouter);
app.use('/api/ecommerce/products', optionalAuth, ecommerceProductsRouter); // E-commerce public products (with optional auth)
app.use('/api/ecommerce/search', optionalAuth, ecommerceSearchRouter); // E-commerce public search (with optional auth)
app.use('/api/ecommerce/chat', optionalAuth, ecommerceChatRouter); // Assistant de la boutique (OpenAI, public, limité par IP)
app.use('/api/ecommerce/promo', optionalAuth, ecommercePromoRouter); // E-commerce promo validation (public)
app.use('/api/ecommerce/pickup-locations', optionalAuth, ecommercePickupLocationsRouter); // E-commerce pickup locations (public)
app.use('/api/nominatim', nominatimRouter); // Address search / reverse geocoding for the website's and the app's map pickers (public)
app.use('/api/ecommerce/cart', ecommerceCartRouter); // E-commerce cart (requires auth)
app.use('/api/ecommerce/wishlist', ecommerceWishlistRouter); // E-commerce wishlist (requires auth)
app.use('/api/ecommerce/client-offer', ecommerceClientOfferRouter); // Progression du client vers le prix 2 (requires auth)
app.use('/api/ecommerce/order-notifications', ecommerceOrderNotificationsRouter);
app.use('/api/ecommerce/orders', optionalAuth, ecommerceOrdersRouter); // E-commerce orders (supports guest checkout)
app.use('/api/ecommerce/payments/cmi', optionalAuth, ecommerceCmiPaymentsRouter); // Paiement carte CMI (propriétaire ou jeton)

// E-commerce homepage hero slides
app.use('/api/hero-slides', optionalAuth, heroSlidesRouter); // Public (with optional auth)
app.use('/api/admin/hero-slides', heroSlidesAdminRouter); // Backoffice management (protected)
// Backoffice promo codes management (protected, non-ecommerce namespace)
app.use('/api/promo-codes', promoCodesRouter);
app.use('/api/contacts', contactsRouter);
app.use('/api/contact-groups', contactGroupsRouter);
app.use('/api/contact-comments', contactCommentsRouter);
app.use('/api/vehicules', vehiculesRouter);

// Documents séparés
app.use('/api/bons', bonsRouter);
app.use('/api/commandes', commandesRouter);
app.use('/api/purchase-price-reviews', purchasePriceReviewsRouter);
app.use('/api/sorties', sortiesRouter);
app.use('/api/comptant', comptantRouter);
app.use('/api/charges', chargesRouter);
app.use('/api/charges-fixes', fixedChargesRouter);
app.use('/api/devis', devisRouter);
app.use('/api/avoirs_client', avoirsClientRouter);
app.use('/api/avoirs_fournisseur', avoirsFournisseurRouter);
app.use('/api/avoirs_comptant', avoirsComptantRouter);
app.use('/api/avoirs_ecommerce', avoirsEcommerceRouter);
app.use('/api/bons_vehicule', bonsVehiculeRouter);

app.use('/api/payments', paymentsRouter);
app.use('/api/upload', uploadRouter);
app.use('/api/payment-phone-captures', paymentPhoneCapturesRouter);
app.use('/api/delivery-tracking/public', deliveryTrackingPublicRouter); // avant les routeurs montés sur /api qui exigent un token
app.use('/api/uploads', uploadsRouter);
app.use('/api/product-photos', productPhotosRouter);
app.use('/api/product-image-enhancement', productImageEnhancementRouter);
app.use('/api/product-name-corrections', productNameCorrectionsRouter);

app.use('/api/import/products-excel', importProuctsRouter);
app.use('/api/import/contacts-excel', importContactsRouter);

app.use('/api/remises', remisesRouter);
app.use('/api/talons', talonsRouter);
app.use('/api/old-talons-caisse', oldTalonsCaisseRouter);
app.use('/api/fond-caisse', fondCaisseRouter);

app.use('/api/documents', documentsRouter);
app.use('/api', employeSalairesRouter);
app.use('/api/employee-bons',employeeBonsRouter);
app.use('/api/absences', absencesRouter);
app.use('/api/pointage', pointageRouter);
app.use('/api/pdg-board', pdgBoardRouter);
app.use('/api/projets', projetsRouter);
app.use('/api/commercial-management', commercialManagementRouter);
app.use('/api/factures', facturesRouter);
app.get('/api/facturation/access', invoiceWorkspace);
app.post('/api/facturation/session', invoiceWorkspace);
app.post('/api/facturation/verify', invoiceWorkspace);
app.use('/api/gestion-factures', gestionFacturesRouter);

app.use('/api/audit', auditRouter);
app.use('/api/bon-links', bonLinksRouter);

app.use('/api/access-schedules', accessSchedulesRouter);
app.use('/api/access-schedules', accessSchedulesDetailedRouter);

app.use('/api/livraisons', livraisonsRouter);
app.use('/api/delivery-runs', deliveryRunsRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/gestion-assistant', gestionAssistantRouter); // Assistant de gestion de la direction (PDG, ManagerPlus)
app.use('/api/vehicule-positions', vehiculePositionsRouter); // Suivi GPS des véhicules (boîtiers AlloGPS et téléphones des chauffeurs)
app.use('/api/inventory', inventoryRouter);
app.use('/api/inventory-count', inventoryCountingRouter);
app.use('/api/stats', statsRouter);
app.use('/api/page-permissions', pagePermissionsRouter);
app.use('/api/calc', calcRouter);
app.use('/api/ui-settings', uiSettingsRouter);
app.use('/api/price-purchase-solver', pricePurchaseSolverRouter);
app.use('/api/category-solver', categorySolverRouter);
app.use('/api/category-excel', categoryExcelRouter);
app.use('/api/stock-depot', stockDepotRouter);
app.use('/api/slow-moving-stock', slowMovingStockRouter);

// 404
app.use((req, res) => {
  res.status(404).json({ message: 'Not Found', path: req.path });
});

// Error handler
app.use((err, _req, res, _next) => {
  console.error('Unhandled error:', err);
  const status = err.status || 500;
  const isProd = process.env.NODE_ENV === 'production';
  const payload = {
    message: err?.message || 'Internal Server Error',
  };
  if (err?.errors && typeof err.errors === 'object') payload.errors = err.errors;
  if (typeof err?.publicCode === 'string' && err.publicCode) payload.error_type = err.publicCode;
  if (!isProd) {
    payload.code = err?.code;
    payload.errno = err?.errno;
    payload.sqlState = err?.sqlState;
    payload.stack = err?.stack;
  }
  res.status(status).json(payload);
});

// Ensure DB and tables exist at startup
async function ensureDb() {
  console.log('\n🚀 Initializing database connection...\n');
  const connection = await pool.getConnection();
  connection.release();
  console.log('✓ Database connection successful\n');
}

// Optional: migrate any plaintext passwords to bcrypt at startup (best-effort)
async function migratePasswords() {
  const connection = await pool.getConnection();
  try {
    const [rows] = await connection.query('SELECT id, password FROM employees');
    for (const r of rows) {
      const pwd = r.password || '';
      // bcrypt hashes start with $2a$ or $2b$ or $2y$
      if (!/^\$2[aby]\$/.test(pwd)) {
        const hashed = await bcrypt.hash(pwd, 10);
        await connection.query('UPDATE employees SET password = ? WHERE id = ?', [hashed, r.id]);
      }
    }
  } finally {
    connection.release();
  }
}

const PORT = process.env.PORT || 3001;

// Create HTTP server (required for Socket.IO)
const httpServer = createServer(app);

// Initialize Socket.IO
initializeSocketServer(httpServer);

ensureDb()
  .then(() => ensureSchemas())
  .then(() => migratePasswords())
  .then(() => {
    httpServer.listen(PORT, () => {
      console.log(`\n✅ API listening on http://localhost:${PORT}`);
      console.log(`✅ Socket.IO ready on ws://localhost:${PORT}\n`);
      startReviewInvitationWorker();
      startVisualSearchIndexWorker();
      startContactArchiveWorker();
      startGpsSync(); // Boîtiers AlloGPS
    });
  })
  .catch((err) => {
    console.error('\n❌ Failed to initialize database:', err);
    process.exit(1);
  });
