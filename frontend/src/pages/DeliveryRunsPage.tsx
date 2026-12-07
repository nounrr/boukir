import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock3,
  Plus,
  Truck,
  X,
  Package,
  MapPin,
  Filter,
  Search,
  ShieldCheck,
  CircleAlert,
  RotateCcw,
  Route,
  type LucideIcon,
} from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import SearchableSelect from "../components/SearchableSelect";
import { DeliveryBonLocationList, PrepareBonDestination } from "../components/delivery/DeliveryBonLocations";
import DeliveryRunTracker, { RunTrackingView } from "../components/delivery/DeliveryRunTracker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { showSuccess } from "../utils/notifications";
import {
  useDeliveryAccessQuery,
  useDeliveryResourcesQuery,
  useDeliveryBonsQuery,
  useDeliveryQueueQuery,
  useRemoveDeliveryQueueMutation,
  useDeliveryRunsQuery,
  useStartDeliveryMutation,
  useFinishDeliveryMutation,
  useDeliveryStatsQuery,
  type DeliveryBon,
  type DeliveryRun,
  type DeliveryFilters,
  type DeliveryModeChoice,
} from "../store/api/deliveryRunsApi";
import { DeliveryModeBadge, DeliveryModeFields } from "../components/delivery/DeliveryMode";

const input =
  "w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500";
const button =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 disabled:cursor-not-allowed";
const primary = `${button} !border-blue-600 !bg-blue-600 !text-white hover:!bg-blue-700`;
const panel = "min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm";
const tableClass =
  "w-full text-left text-sm [&_thead]:bg-slate-50 [&_thead]:text-xs [&_thead]:text-slate-500 [&_th]:font-semibold [&_th]:px-4 [&_th]:py-3 [&_td]:px-4 [&_td]:py-4 [&_tbody_tr]:border-t [&_tbody_tr]:border-slate-100 [&_tbody_tr]:transition-colors [&_tbody_tr:hover]:bg-slate-50/80";
const polling = { pollingInterval: 30000, refetchOnFocus: true };
const keyOf = (b: DeliveryBon) => `${b.bon_type}:${b.bon_id}`;
const dateTime = (s: string | null) =>
  s
    ? new Date(s).toLocaleString("fr-FR", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "—";
const duration = (minutes: number | null | undefined) =>
  minutes == null
    ? "—"
    : `${Math.floor(Number(minutes) / 60)} h ${Math.floor(Number(minutes) % 60)
        .toString()
        .padStart(2, "0")}`;
const errorMessage = (error: unknown) => {
  const e = error as {
    data?: { message?: string; error?: string };
    message?: string;
  };
  return (
    e?.data?.message ||
    e?.data?.error ||
    e?.message ||
    "Impossible de réaliser cette opération. Réessayez."
  );
};
function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800"
    >
      {errorMessage(error)}
      {retry && (
        <button className={`${button} ml-3`} onClick={retry}>
          Réessayer
        </button>
      )}
    </div>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-5 py-12 text-center">
      <span className="rounded-xl bg-slate-100 p-3 text-slate-400">
        <Package size={24} />
      </span>
      <p className="max-w-md text-sm leading-6 text-slate-500">{children}</p>
    </div>
  );
}
function Metric({
  label,
  value,
  detail,
  icon: Icon,
  tone = "blue",
}: {
  label: string;
  value: ReactNode;
  detail: string;
  icon: LucideIcon;
  tone?: "blue" | "teal" | "amber" | "slate";
}) {
  const color = {
    blue: "bg-blue-50 text-blue-700",
    teal: "bg-teal-50 text-teal-700",
    amber: "bg-amber-50 text-amber-700",
    slate: "bg-slate-100 text-slate-600",
  }[tone];
  return (
    <div className={`${panel} p-4 sm:p-5`}>
      <div className="flex items-center justify-between gap-2">
        <dt className="text-xs font-medium text-slate-600 sm:text-sm">
          {label}
        </dt>
        <span className={`rounded-lg p-2 ${color}`}>
          <Icon size={18} />
        </span>
      </div>
      <dd className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
        {value}
      </dd>
      <p className="mt-2 text-xs leading-5 text-slate-500">{detail}</p>
    </div>
  );
}
function PageHeader({
  stats = false,
  children,
}: {
  stats?: boolean;
  children: ReactNode;
}) {
  return (
    <header className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
      <div>
        {stats && <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-blue-700">
          <Truck size={15} />
          Opérations · Livraison
        </p>}
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
          {stats ? "Performance des livraisons" : "Livraisons"}
        </h1>
        {stats && <p className="mt-2 text-sm leading-6 text-slate-500">Comprenez les résultats de vos tournées pour améliorer le service.</p>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </header>
  );
}
function Gate({ children }: { children: (pdg: boolean) => ReactNode }) {
  const access = useDeliveryAccessQuery(undefined, polling);
  if (access.isLoading) return <Empty>Vérification de votre accès…</Empty>;
  if (access.isError)
    return <ErrorBox error={access.error} retry={access.refetch} />;
  if (!access.currentData?.allowed)
    return (
      <Empty>
        Accès réservé au PDG et aux employés autorisés. Contactez votre
        responsable.
      </Empty>
    );
  return <>{children(access.currentData.pdg)}</>;
}
function Badge({ status }: { status: string }) {
  const active = status === "in_progress";
  const completed = status === "completed" || status === "delivered";
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold ${active ? "bg-blue-50 text-blue-800" : completed ? "bg-teal-50 text-teal-800" : status === "failed" ? "bg-rose-50 text-rose-800" : "bg-amber-50 text-amber-800"}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {active
        ? "En route"
        : status === "completed"
          ? "Terminée"
          : status === "delivered"
            ? "Livré"
            : status === "failed"
              ? "Non livré"
              : "En attente"}
    </span>
  );
}
function ResourcesFilters({
  value,
  onChange,
}: {
  value: DeliveryFilters;
  onChange: (v: DeliveryFilters) => void;
}) {
  const resources = useDeliveryResourcesQuery(undefined, polling);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="space-y-1 text-sm">
          Du
          <input
            aria-label="Date de départ minimale"
            type="date"
            className={input}
            value={value.from || ""}
            onChange={(e) => onChange({ ...value, from: e.target.value })}
          />
        </label>
        <label className="space-y-1 text-sm">
          Au
          <input
            aria-label="Date de départ maximale"
            type="date"
            className={input}
            value={value.to || ""}
            min={value.from}
            onChange={(e) => onChange({ ...value, to: e.target.value })}
          />
        </label>
        <div className="space-y-1 text-sm">
          <label htmlFor="filter-driver">Chauffeur</label>
          <SearchableSelect
            id="filter-driver"
            minSearchLength={0}
            placeholder="Tous les chauffeurs"
            value={value.chauffeur_id || ""}
            onChange={(v) => onChange({ ...value, chauffeur_id: v })}
            options={[
              { value: "", label: "Tous les chauffeurs" },
              ...(resources.data?.drivers || []).map((d) => ({
                value: String(d.id),
                label: d.nom_complet,
              })),
            ]}
          />
        </div>
        <div className="space-y-1 text-sm">
          <label htmlFor="filter-vehicle">Véhicule</label>
          <SearchableSelect
            id="filter-vehicle"
            minSearchLength={0}
            placeholder="Tous les véhicules"
            value={value.vehicule_id || ""}
            onChange={(v) => onChange({ ...value, vehicule_id: v })}
            options={[
              { value: "", label: "Tous les véhicules" },
              ...(resources.data?.vehicles || []).map((v) => ({
                value: String(v.id),
                label: v.nom,
              })),
            ]}
          />
        </div>
      </div>
      {resources.isError && (
        <ErrorBox error={resources.error} retry={resources.refetch} />
      )}
    </>
  );
}
function NewDelivery({
  initial,
  single = false,
  onClose,
  onStarted,
}: {
  initial: (DeliveryBon & Partial<DeliveryModeChoice>)[];
  single?: boolean;
  onClose: () => void;
  /** The run just started: its map opens at once. */
  onStarted?: (id: number) => void;
}) {
  const [selected, setSelected] = useState(initial);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [driver, setDriver] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [notes, setNotes] = useState("");
  // Mode de livraison choisi par bon (par défaut : livré par nous).
  const [modes, setModes] = useState<Record<string, DeliveryModeChoice>>(() =>
    Object.fromEntries(initial.filter((b) => b.delivery_mode).map((b) => [keyOf(b), {
      delivery_mode: b.delivery_mode!, carrier: b.carrier ?? null,
    }])),
  );
  const [error, setError] = useState<unknown>(null);
  const [start, mutation] = useStartDeliveryMutation();
  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const bons = useDeliveryBonsQuery({ q, type }, { skip: single });
  const resources = useDeliveryResourcesQuery(undefined, polling);
  const toggle = (bon: DeliveryBon) =>
    setSelected((s) =>
      s.some((b) => keyOf(b) === keyOf(bon))
        ? s.filter((b) => keyOf(b) !== keyOf(bon))
        : [...s, bon],
    );
  const availableDriver = resources.data?.drivers.find(
    (d) => String(d.id) === driver && !Number(d.busy),
  );
  const availableVehicle = resources.data?.vehicles.find(
    (v) => String(v.id) === vehicle && !Number(v.busy),
  );
  // Le chauffeur est facultatif : seul un chauffeur choisi mais indisponible bloque.
  const ready =
    selected.length > 0 &&
    selected.length <= 100 &&
    (!driver || availableDriver) &&
    availableVehicle &&
    !mutation.isLoading &&
    !resources.isError &&
    !resources.isLoading;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.isLoading) onClose();
      }}
    >
      <DialogContent
        className="max-h-[92vh] w-[calc(100%_-_1.5rem)] max-w-3xl overflow-y-auto rounded-xl border-slate-200 bg-slate-50 p-4 sm:p-6"
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl text-slate-900">
            <Truck size={22} className="text-blue-600" />
            {single ? `Départ · ${initial[0].numero}` : "Nouvelle livraison"}
          </DialogTitle>
          <DialogDescription>
            {single ? (initial[0].contact_nom || "Sans contact") : "Regroupez les bons et choisissez un véhicule pour démarrer la tournée."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!ready) return;
            setError(null);
            try {
              const started = await start({
                chauffeur_id: driver ? Number(driver) : null,
                vehicule_id: Number(vehicle),
                bons: selected.map(({ bon_id, bon_type }) => ({
                  bon_id,
                  bon_type,
                  ...modes[`${bon_type}:${bon_id}`],
                })),
                notes,
              }).unwrap();
              void showSuccess("Livraison démarrée");
              onClose();
              if (started?.id) onStarted?.(started.id);
            } catch (err) {
              setError(err);
            }
          }}
        >
          {single ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
              <span className="text-sm font-semibold">Mode de livraison</span>
              <DeliveryModeFields label={initial[0].numero} disabled={mutation.isLoading}
                value={modes[keyOf(initial[0])] ?? { delivery_mode: "own", carrier: null }}
                onChange={(value) => setModes({ [keyOf(initial[0])]: value })} />
            </div>
          ) : <fieldset
            disabled={mutation.isLoading}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
          >
            <legend className="px-2 text-sm font-semibold text-blue-800">
              1. Bons à livrer
            </legend>
            <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
              <label className="sr-only" htmlFor="delivery-bon-search">
                Rechercher les bons
              </label>
              <input
                id="delivery-bon-search"
                autoComplete="off"
                className={input}
                placeholder="Numéro, série, client… plusieurs mots possibles"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                aria-label="Type de bon"
                className={input}
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                <option value="">Tous les types</option>
                {bons.data?.types.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </div>
            <div className="rounded-lg border border-blue-100 bg-blue-50/50 p-3">
              <p className="mb-2 text-xs font-semibold text-blue-900">
                Sélection · {selected.length} / 100 bons
              </p>
              {selected.length === 0 && (
                <p className="text-xs text-slate-500">
                  Choisissez un ou plusieurs bons dans les résultats ci-dessous.
                </p>
              )}
              <div
                className="flex flex-wrap gap-2"
                aria-label="Bons sélectionnés"
              >
                {selected.map((b) => (
                  <button
                    key={keyOf(b)}
                    type="button"
                    onClick={() => toggle(b)}
                    className="inline-flex items-center gap-2 rounded border border-blue-200 bg-blue-50 px-2 py-1 text-sm text-blue-900"
                    aria-label={`Retirer ${b.numero} (${b.bon_type})`}
                  >
                    {b.numero} · {b.bon_type}
                    <X size={14} />
                  </button>
                ))}
              </div>
            </div>
            <DeliveryBonLocationList
              bons={selected}
              modes={modes}
              onModeChange={(key, value) => setModes((m) => ({ ...m, [key]: value }))}
            />
            {selected.length > 100 && (
              <p role="alert" className="text-sm text-rose-700">
                Une livraison peut contenir 100 bons maximum. Retirez des bons
                pour continuer.
              </p>
            )}
            <div
              className="max-h-56 overflow-y-auto rounded-md border border-slate-200"
              aria-busy={bons.isFetching}
            >
              {bons.isError ? (
                <ErrorBox error={bons.error} retry={bons.refetch} />
              ) : bons.isFetching ? (
                <Empty>Recherche des bons…</Empty>
              ) : !bons.data?.items.length ? (
                <Empty>Aucun bon disponible pour cette recherche.</Empty>
              ) : (
                bons.data.items.map((b) => (
                  <label
                    key={keyOf(b)}
                    className="flex cursor-pointer items-center gap-3 border-b border-slate-100 px-3 py-3 text-sm last:border-0 hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={selected.some((s) => keyOf(s) === keyOf(b))}
                      onChange={() => toggle(b)}
                      className="rounded border-slate-300"
                    />
                    <span className="min-w-0 flex-1">
                      <strong>{b.numero}</strong>
                      <span className="ml-2 text-slate-500">{b.bon_type}</span>
                      <span className="block truncate text-slate-600">
                        {b.contact_nom || "Sans contact"}
                      </span>
                    </span>
                  </label>
                ))
              )}
            </div>
            <p className="text-xs text-slate-500">
              {selected.length} bon(s) sélectionné(s). Jusqu’à 80 résultats par
              type : précisez la recherche si nécessaire.
            </p>
          </fieldset>}
          <fieldset
            disabled={mutation.isLoading}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
          >
            <legend className="px-2 text-sm font-semibold text-blue-800">
              {single ? "Équipe et véhicule" : "2. Équipe et véhicule"}
            </legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1 text-sm">
                <label htmlFor="delivery-driver">
                  Chauffeur{" "}
                  <span className="text-slate-500">(facultatif)</span>
                </label>
                <SearchableSelect
                  id="delivery-driver"
                  minSearchLength={0}
                  disabled={mutation.isLoading || resources.isLoading}
                  placeholder="Sans chauffeur"
                  value={driver}
                  onChange={setDriver}
                  options={[
                    { value: "", label: "Sans chauffeur" },
                    ...(resources.data?.drivers || []).map((d) => ({
                      value: String(d.id),
                      label: `${d.nom_complet}${Number(d.busy) ? " · En livraison" : ""}`,
                      disabled: Boolean(Number(d.busy)),
                    })),
                  ]}
                />
                {!driver && (
                  <p className="text-xs text-slate-500">
                    La tournée démarre sans chauffeur assigné.
                  </p>
                )}
              </div>
              <div className="space-y-1 text-sm">
                <label htmlFor="delivery-vehicle">Véhicule *</label>
                <SearchableSelect
                  id="delivery-vehicle"
                  minSearchLength={0}
                  disabled={mutation.isLoading || resources.isLoading}
                  placeholder="Rechercher un véhicule"
                  value={vehicle}
                  onChange={setVehicle}
                  options={(resources.data?.vehicles || []).map((v) => ({
                    value: String(v.id),
                    label: `${v.nom}${Number(v.busy) ? " · En livraison" : ""}`,
                    disabled: Boolean(Number(v.busy)),
                  }))}
                />
              </div>
            </div>
            {resources.isError && (
              <ErrorBox error={resources.error} retry={resources.refetch} />
            )}
            {resources.data && !resources.data.vehicles.length && (
              <p className="text-sm text-amber-800">
                Un véhicule doit être créé avant de démarrer une livraison.
              </p>
            )}
            <label className="block space-y-1 text-sm">
              <span>Instructions / notes (facultatif)</span>
              <textarea
                className={input}
                rows={2}
                maxLength={2000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
          </fieldset>
          {error != null && <ErrorBox error={error} />}
          <footer className="sticky -bottom-4 z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 py-4 sm:-bottom-6 sm:-mx-6 sm:px-6">
            <p className="text-xs text-slate-500">
              La date de départ sera enregistrée au démarrage.
            </p>
            <div className="flex gap-2">
              <button
                className={button}
                disabled={mutation.isLoading}
                type="button"
                onClick={onClose}
              >
                Annuler
              </button>
              <button className={primary} disabled={!ready} type="submit">
                <Truck size={16} />
                {mutation.isLoading ? "Démarrage…" : "Démarrer la livraison"}
              </button>
            </div>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function FinishDelivery({
  run,
  onClose,
}: {
  run: DeliveryRun;
  onClose: () => void;
}) {
  const [results, setResults] = useState(
    run.items.map((i) => ({
      queue_id: i.queue_id,
      outcome: "delivered",
      failure_reason: "",
    })),
  );
  const [finish, mutation] = useFinishDeliveryMutation();
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !mutation.isLoading) onClose();
      }}
    >
      <DialogContent
        className="max-h-[92vh] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto rounded-xl border-slate-200 bg-slate-50 p-4 sm:p-6"
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Terminer la livraison #{run.id}</DialogTitle>
          <DialogDescription>
            {run.chauffeur_nom || "Sans chauffeur"} · {run.vehicule_nom}.
            Confirmez le résultat de
            chaque bon au retour.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (mutation.isLoading) return;
            setError(null);
            try {
              await finish({ id: run.id, results }).unwrap();
              void showSuccess("Livraison terminée");
              onClose();
            } catch (err) {
              setError(err);
            }
          }}
        >
          {run.items.map((item, index) => (
            <fieldset
              key={item.queue_id}
              disabled={mutation.isLoading}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
            >
              <legend className="px-1 text-sm font-semibold">
                {item.numero} · {item.bon_type}
              </legend>
              <select
                aria-label={`Résultat de ${item.numero}`}
                className={input}
                value={results[index].outcome}
                onChange={(e) =>
                  setResults((s) =>
                    s.map((r, i) =>
                      i === index
                        ? { ...r, outcome: e.target.value, failure_reason: "" }
                        : r,
                    ),
                  )
                }
              >
                <option value="delivered">Livré</option>
                <option value="failed">Non livré — à reprogrammer</option>
              </select>
              {results[index].outcome === "failed" && (
                <label className="block text-sm">
                  Motif obligatoire
                  <input
                    required
                    maxLength={500}
                    className={`${input} mt-1`}
                    value={results[index].failure_reason}
                    onChange={(e) =>
                      setResults((s) =>
                        s.map((r, i) =>
                          i === index
                            ? { ...r, failure_reason: e.target.value }
                            : r,
                        ),
                      )
                    }
                    placeholder="Client absent, adresse introuvable…"
                  />
                </label>
              )}
            </fieldset>
          ))}
          <p className="text-sm text-slate-600">
            La date de retour sera enregistrée. Les bons non livrés retourneront
            dans la file d’attente.
          </p>
          {error != null && <ErrorBox error={error} />}
          <div className="sticky -bottom-4 z-20 -mx-4 flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-white px-4 py-4 sm:-bottom-6 sm:-mx-6 sm:px-6">
            <button
              className={button}
              type="button"
              disabled={mutation.isLoading}
              onClick={onClose}
            >
              Annuler
            </button>
            <button
              className={primary}
              type="submit"
              disabled={
                mutation.isLoading ||
                results.some(
                  (r) => r.outcome === "failed" && !r.failure_reason.trim(),
                )
              }
            >
              {mutation.isLoading ? "Enregistrement…" : "Confirmer le retour"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RunsPagination({ page, total, loading, onChange }: {
  page: number; total: number; loading: boolean; onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / 30));
  if (pages === 1 && page === 1) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-600">
      <span>{total} tournées · Page {page} sur {pages}</span>
      <div className="flex gap-2">
        <button type="button" className={button} disabled={loading || page <= 1} onClick={() => onChange(page - 1)}>Précédent</button>
        <button type="button" className={button} disabled={loading || page >= pages} onClick={() => onChange(page + 1)}>Suivant</button>
      </div>
    </div>
  );
}

const deliveryTabs = [
  { value: "bons", label: "Bons de livraison", icon: Package },
  { value: "active", label: "Tournées en cours", icon: Route },
  { value: "history", label: "Historique", icon: Clock3 },
] as const;

function Management({ pdg }: { pdg: boolean }) {
  const queue = useDeliveryQueueQuery(undefined, polling);
  const [filters, setFilters] = useState<DeliveryFilters>({});
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState("bons");
  const [activePage, setActivePage] = useState(1);
  const activeRuns = useDeliveryRunsQuery({ page: activePage, status: "in_progress" }, { ...polling, skip: tab !== "active" });
  const history = useDeliveryRunsQuery({ ...filters, page, status: "completed" }, { ...polling, skip: tab !== "history" });
  const activeData = activeRuns.currentData;
  const historyData = history.currentData;
  useEffect(() => {
    if (activeData) setActivePage((p) => Math.min(p, Math.max(1, Math.ceil(activeData.total / 30))));
  }, [activeData]);
  const [remove, removing] = useRemoveDeliveryQueueMutation();
  const [search, setSearch] = useState("");
  const [catalogSearch, setCatalogSearch] = useState("");
  const [boardPage, setBoardPage] = useState(1);
  const [boardTab, setBoardTab] = useState<"ready" | "active">("ready");
  useEffect(() => {
    const timer = window.setTimeout(() => setCatalogSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const catalog = useDeliveryBonsQuery({ q: catalogSearch, type: "" }, { ...polling, skip: tab !== "bons" || boardTab === "active" });
  const [destination, setDestination] = useState<DeliveryBon | null>(null);
  const [single, setSingle] = useState(false);
  const [selected, setSelected] = useState<DeliveryBon[]>([]);
  const [initial, setInitial] = useState<DeliveryBon[] | null>(null);
  const [finishRun, setFinishRun] = useState<DeliveryRun | null>(null);
  const [trackRun, setTrackRun] = useState<DeliveryRun | null>(null);
  // The run shown on the page's live map (the one just started, else the first on the road).
  const [liveRunId, setLiveRunId] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const selectedWaiting = selected.filter((b) =>
    queue.data?.some((q) => keyOf(q) === keyOf(b) && q.status === "waiting"),
  );
  const filteredQueue = (queue.data || []).filter((b) =>
    search
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .every((t) =>
        `${b.numero} ${b.bon_type} ${b.contact_nom || ""}`
          .toLowerCase()
          .includes(t),
      ),
  );
  const queuedByKey = new Map((queue.data ?? []).map((b) => [keyOf(b), b]));
  const waitingMatches = filteredQueue.filter((b) => b.status === "waiting");
  const matchedKeys = new Set(waitingMatches.map(keyOf));
  const rows: DeliveryBon[] = boardTab === "active"
    ? filteredQueue.filter((b) => b.status === "in_progress")
    : [
        ...waitingMatches,
        ...(catalogSearch === search.trim() ? catalog.currentData?.items ?? [] : []).filter((b) => !matchedKeys.has(keyOf(b)) && queuedByKey.get(keyOf(b))?.status !== "in_progress"),
      ];
  const pages = Math.max(1, Math.ceil(rows.length / 10));
  const shownPage = Math.min(boardPage, pages);
  const pageRows = rows.slice((shownPage - 1) * 10, shownPage * 10);
  const visibleWaiting = pageRows.filter((b) => queuedByKey.get(keyOf(b))?.status === "waiting");
  const allVisibleSelected = visibleWaiting.length > 0 && visibleWaiting.every((b) => selectedWaiting.some((s) => keyOf(s) === keyOf(b)));
  const openGroup = () => { setSingle(false); setInitial(selectedWaiting); };
  const activeIds = [...new Set((queue.data ?? []).flatMap((bon) =>
    bon.status === "in_progress" && bon.run_id ? [bon.run_id] : [],
  ))].sort((a, b) => b - a);
  const showRun = (id: number, newRun = false) => {
    // Un bon en route peut appartenir à une tournée au-delà de la première page.
    const index = newRun ? 0 : Math.max(0, activeIds.indexOf(id));
    setActivePage(Math.floor(index / 30) + 1);
    setLiveRunId(id);
    setTab("active");
  };
  const activeRun = activeData?.items.find((run) => run.id === liveRunId) ?? activeData?.items[0];
  return (
    <main className="min-w-0 space-y-6 bg-slate-50/60 p-4 text-slate-900 md:p-6 lg:p-8">
      <PageHeader>
        <Link className={button} to="/livraisons/statistiques">
          <BarChart3 size={16} />
          Statistiques
        </Link>
        <button className={primary} onClick={openGroup}>
          <Plus size={17} />
          Nouvelle livraison
        </button>
      </PageHeader>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Gestion des livraisons" className="grid h-auto w-full grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1.5 sm:inline-flex sm:w-auto">
          {deliveryTabs.map(({ value, label, icon: Icon }) => (
            <TabsTrigger key={value} value={value}
              className="min-h-12 flex-col gap-1 whitespace-normal rounded-lg px-1.5 py-2 text-center text-xs leading-tight data-[state=active]:text-blue-700 sm:min-h-10 sm:flex-row sm:gap-2 sm:px-5 sm:text-sm">
              <Icon size={17} aria-hidden /> {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="bons" className={panel + " mt-4"}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4 sm:p-5">
            <div className="relative w-full sm:max-w-sm">
              <Search size={16} className="pointer-events-none absolute left-3 top-3 text-slate-400" />
              <input aria-label="Rechercher un bon de livraison" className={input + " !pl-9"} placeholder="Rechercher par numéro, type ou contact…" value={search}
                onChange={(e) => { setSearch(e.target.value); setBoardPage(1); }} />
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              Statut
              <select className={input + " !w-auto"} value={boardTab} onChange={(e) => { setBoardTab(e.target.value === "active" ? "active" : "ready"); setBoardPage(1); }}>
                <option value="ready">À livrer</option>
                <option value="active">En route</option>
              </select>
            </label>
          </div>
          {error != null && <ErrorBox error={error} />}
          {boardTab === "ready" && catalog.isError && <ErrorBox error={catalog.error} retry={catalog.refetch} />}
          {queue.isError ? <ErrorBox error={queue.error} retry={queue.refetch} /> : queue.isLoading ? <Empty>Chargement des bons…</Empty> : !rows.length ? (
            <Empty>{boardTab === "ready" && (catalog.isFetching || catalogSearch !== search.trim()) ? "Recherche des bons…" : search.trim() ? "Aucun bon pour cette recherche." : boardTab === "ready" ? "Aucun bon disponible pour la livraison." : "Aucun bon en route."}</Empty>
          ) : (
            <>
              {visibleWaiting.length > 0 && <label className="flex items-center gap-3 bg-slate-50 px-4 py-2 text-xs text-slate-600 sm:px-5">
                <input aria-label="Sélectionner tous les bons en attente affichés" type="checkbox" checked={allVisibleSelected}
                  onChange={(e) => { const checked = e.target.checked; setSelected((old) => {
                    const others = old.filter((b) => !visibleWaiting.some((v) => keyOf(v) === keyOf(b)));
                    return checked ? [...others, ...visibleWaiting] : others;
                  }); }} />
                Sélectionner les bons en attente de cette page
              </label>}
              <ul className="divide-y divide-slate-100">
                {pageRows.map((bon) => {
                  const queued = queuedByKey.get(keyOf(bon));
                  const waiting = queued?.status === "waiting";
                  const checked = selectedWaiting.some((b) => keyOf(b) === keyOf(bon));
                  return (
                    <li key={keyOf(bon)} className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5 ${checked ? "bg-blue-50/60" : ""}`}>
                      <div className="flex w-5 justify-center">
                        {waiting ? <input type="checkbox" aria-label={`Sélectionner ${bon.numero}`} checked={checked} onChange={() => setSelected((old) => checked ? old.filter((b) => keyOf(b) !== keyOf(bon)) : [...old, bon])} />
                          : <Package aria-hidden size={16} className="text-slate-400" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="break-words text-sm font-semibold">{bon.numero}</span>
                        <span className="ml-2 text-xs text-slate-500">{bon.bon_type}</span>
                        <p className="break-words text-sm text-slate-600">{bon.contact_nom || "Sans contact"}</p>
                      </div>
                      {queued && <div className="flex flex-col items-end gap-1">
                        <Badge status={queued.status} />
                        <DeliveryModeBadge mode={queued.delivery_mode} carrier={queued.carrier} />
                        <span className="text-xs text-slate-500">Ajouté le {dateTime(queued.queued_at)}</span>
                      </div>}
                      <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
                        {waiting && <button type="button" disabled={removing.isLoading} aria-label={`Retirer ${bon.numero} de la file`}
                          className="rounded px-2 py-2 text-xs text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                          onClick={async () => { setError(null); try { await remove(queued.id).unwrap(); setSelected((old) => old.filter((b) => keyOf(b) !== keyOf(bon))); } catch (err) { setError(err); } }}>
                          Retirer de la file
                        </button>}
                        {boardTab === "ready" ? (
                          <button type="button" className={primary} aria-label={`Livrer ${bon.numero}`} onClick={() => setDestination(queued ?? bon)}><Truck size={15} /> Livrer</button>
                        ) : queued?.run_id && (
                          <button type="button" className={button} onClick={() => showRun(queued.run_id!)}><MapPin size={15} /> Suivre</button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-xs text-slate-600 sm:px-5">
                <span>{(shownPage - 1) * 10 + 1}–{Math.min(shownPage * 10, rows.length)} sur {rows.length} bons</span>
                {pages > 1 && <div className="flex items-center gap-2">
                  <button type="button" className={button} disabled={shownPage === 1} onClick={() => setBoardPage(shownPage - 1)} aria-label="Page précédente des bons"><ArrowLeft size={15} /></button>
                  <button type="button" className={button} disabled={shownPage === pages} onClick={() => setBoardPage(shownPage + 1)} aria-label="Page suivante des bons"><ArrowRight size={15} /></button>
                </div>}
              </div>
            </>
          )}
          {boardTab === "ready" && selectedWaiting.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 rounded-b-xl bg-blue-50 px-4 py-3">
            <span className="text-sm text-blue-900">{selectedWaiting.length} bon(s) sélectionné(s)</span>
            <div className="flex gap-2"><button type="button" className={button} onClick={() => setSelected([])}>Effacer</button><button type="button" className={primary} onClick={openGroup}>Préparer la livraison <ArrowRight size={15} /></button></div>
          </div>}
        </TabsContent>
        <TabsContent value="active" className={panel + " mt-4"}>
          {activeRuns.isError ? <ErrorBox error={activeRuns.error} retry={activeRuns.refetch} />
            : !activeData ? <Empty>Chargement des tournées…</Empty>
            : !activeRun ? <Empty>Aucune tournée en cours.</Empty> : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4 sm:p-5">
                  <label className="w-full min-w-0 space-y-1 text-sm font-semibold sm:w-auto sm:max-w-full">
                    <span className="block text-xs text-slate-500">Tournée suivie</span>
                    <select className={input} value={activeRun.id} onChange={(e) => setLiveRunId(Number(e.target.value))}>
                      {activeData.items.map((r) => <option value={r.id} key={r.id}>#{r.id} · {r.vehicule_nom} · {r.chauffeur_nom || "Sans chauffeur"}</option>)}
                    </select>
                  </label>
                  <button type="button" className={button} onClick={() => setFinishRun(activeRun)}>
                    <CheckCircle2 size={16} /> Terminer la livraison
                  </button>
                </div>
                <div className="space-y-3 p-4 sm:p-5">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
                    <Badge status={activeRun.status} />
                    <span>Départ le {dateTime(activeRun.started_at)}</span>
                    <span>{duration(Math.max(0, (now - new Date(activeRun.started_at).getTime()) / 60000))} de tournée</span>
                    {activeRun.position && <a className="inline-flex items-center gap-1 font-semibold text-blue-700" target="_blank" rel="noreferrer"
                      title={dateTime(activeRun.position.recorded_at)}
                      href={`https://www.google.com/maps?q=${activeRun.position.latitude},${activeRun.position.longitude}`}>
                      <MapPin size={14} /> Position du véhicule
                      {activeRun.position.vitesse_kmh != null && ` · ${Math.round(activeRun.position.vitesse_kmh)} km/h`}
                    </a>}
                  </div>
                  {activeRun.notes && <p className="whitespace-pre-wrap text-sm text-slate-600">{activeRun.notes}</p>}
                  <RunTrackingView key={activeRun.id} runId={activeRun.id} inProgress mapHeight={420} />
                </div>
              </>
            )}
          {activeData && <RunsPagination page={activePage} total={activeData.total} loading={activeRuns.isFetching} onChange={setActivePage} />}
        </TabsContent>
        <TabsContent value="history" className="mt-4 space-y-4">
          <div className={panel + " space-y-3 p-4"}>
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                <Filter size={14} />
                Filtrer les tournées
              </span>
              <button
                className="text-xs font-medium text-blue-700 hover:underline"
                onClick={() => {
                  setFilters({});
                  setPage(1);
                }}
              >
                Réinitialiser
              </button>
            </div>
            <ResourcesFilters
              value={filters}
              onChange={(v) => {
                setFilters(v);
                setPage(1);
              }}
            />
          </div>
          <div className={panel + " overflow-hidden"}>
            {history.isError ? <ErrorBox error={history.error} retry={history.refetch} />
              : !historyData ? <Empty>Chargement de l’historique…</Empty>
              : !historyData.items.length ? <Empty>Aucune tournée terminée sur cette période.</Empty> : (
                <ul className="divide-y divide-slate-100">
                  {historyData.items.map((r) => (
                    <li key={r.id} className="space-y-3 px-4 py-4 sm:px-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <h2 className="break-words font-semibold">Tournée #{r.id} · {r.vehicule_nom}</h2>
                          <p className="text-sm text-slate-600">{r.chauffeur_nom || "Sans chauffeur"}</p>
                        </div>
                        <button type="button" className={button} aria-label={`Voir le trajet de la tournée #${r.id}`} onClick={() => setTrackRun(r)}>
                          <Route size={15} /> Voir le trajet
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span>Départ le {dateTime(r.started_at)}</span><span>Retour le {dateTime(r.ended_at)}</span>
                        <span>{duration(r.duration_minutes)} de tournée</span>
                      </div>
                      {r.notes && <p className="whitespace-pre-wrap text-sm text-slate-600">{r.notes}</p>}
                      <ul className="space-y-1.5 border-l-2 border-slate-200 pl-3">
                        {r.items.map((b) => (
                          <li key={b.queue_id} className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                            <strong className="text-slate-800">{b.numero}</strong>
                            <span>{b.bon_type}</span>{b.contact_nom && <span>{b.contact_nom}</span>}
                            <DeliveryModeBadge mode={b.delivery_mode} carrier={b.carrier} />
                            {b.outcome && <Badge status={b.outcome} />}
                            {b.failure_reason && <span className="text-rose-700">{b.failure_reason}</span>}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
            {historyData && <RunsPagination page={page} total={historyData.total} loading={history.isFetching} onChange={setPage} />}
          </div>
        </TabsContent>
      </Tabs>
      {pdg && <Link to="/employees/permissions?group=delivery" className={panel + " flex items-center gap-2 p-4 text-sm font-semibold text-indigo-700"}><ShieldCheck size={17} /> Gérer les autorisations de livraison</Link>}
      {destination && <PrepareBonDestination key={keyOf(destination)} bon={destination}
        onClose={() => setDestination(null)}
        onContinue={() => { setSingle(true); setInitial([destination]); setDestination(null); }} />}
      {initial !== null && (
        <NewDelivery
          initial={initial}
          single={single}
          onClose={() => {
            setInitial(null);
          }}
          // The direction sees the truck and the road to the customers as soon as the run starts.
          onStarted={(id) => {
            setSelected((old) => old.filter((b) => !initial.some((item) => keyOf(item) === keyOf(b))));
            showRun(id, true);
          }}
        />
      )}
      {finishRun && (
        <FinishDelivery run={finishRun} onClose={() => setFinishRun(null)} />
      )}
      {trackRun && (
        <DeliveryRunTracker
          runId={trackRun.id}
          inProgress={trackRun.status === "in_progress"}
          onClose={() => setTrackRun(null)}
        />
      )}
    </main>
  );
}
export default function DeliveryRunsPage() {
  return <Gate>{(pdg) => <Management pdg={pdg} />}</Gate>;
}

type GroupMetric = {
  // null = tournées sans chauffeur assigné
  id: number | null;
  name: string;
  runs: number;
  bons: number;
  delivered: number;
  failed: number;
  avg_minutes: number | null;
};
const percent = (delivered: number, failed: number) =>
  Number(delivered) + Number(failed)
    ? `${((100 * Number(delivered)) / (Number(delivered) + Number(failed))).toFixed(1)} %`
    : "—";
function GroupTable({ title, rows }: { title: string; rows: GroupMetric[] }) {
  return (
    <section className={panel + " overflow-hidden"}>
      <div className="flex items-center justify-between gap-3 p-5">
        <h2 className="font-semibold">{title}</h2>
        <span className="text-xs text-slate-500">
          {rows.length} résultat(s)
        </span>
      </div>
      {!rows.length ? (
        <Empty>Aucune donnée sur cette période.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                {[
                  "Nom",
                  "Tournées",
                  "Bons",
                  "Livrés",
                  "Non livrés",
                  "Durée moy.",
                  "Réussite",
                ].map((h) => (
                  <th key={h} className="whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id ?? "unassigned"}>
                  <th className="text-slate-800">{r.name}</th>
                  <td className="tabular-nums">{Number(r.runs)}</td>
                  <td className="tabular-nums">{Number(r.bons)}</td>
                  <td className="font-medium text-teal-700 tabular-nums">
                    {Number(r.delivered)}
                  </td>
                  <td className="text-rose-700 tabular-nums">
                    {Number(r.failed)}
                  </td>
                  <td className="whitespace-nowrap tabular-nums">
                    {duration(r.avg_minutes)}
                  </td>
                  <td className="min-w-[110px]">
                    <span className="text-xs font-semibold tabular-nums">
                      {percent(r.delivered, r.failed)}
                    </span>
                    <div className="mt-1.5 h-1 w-20 rounded bg-slate-100">
                      <div
                        className="h-1 rounded bg-teal-500"
                        style={{
                          width:
                            Number(r.delivered) + Number(r.failed)
                              ? (Number(r.delivered) /
                                  (Number(r.delivered) + Number(r.failed))) *
                                  100 +
                                "%"
                              : "0%",
                        }}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
function Statistics() {
  const monthFilters = (): DeliveryFilters => {
    const now = new Date();
    const month =
      now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
    return {
      from: month + "-01",
      to: month + "-" + String(now.getDate()).padStart(2, "0"),
    };
  };
  const [filters, setFilters] = useState<DeliveryFilters>(monthFilters);
  const query = useDeliveryStatsQuery(filters, polling);
  const data = query.currentData;
  const s = data?.summary;
  const max = Math.max(
    1,
    ...(data?.daily || []).map((d) => Number(d.delivered) + Number(d.failed)),
  );
  return (
    <main className="min-w-0 space-y-6 bg-slate-50/60 p-4 text-slate-900 md:p-6 lg:p-8">
      <PageHeader stats>
        <Link className={button} to="/livraisons">
          <ArrowLeft size={16} />
          Livraisons
        </Link>
      </PageHeader>
      <section className={panel + " space-y-4 p-4 sm:p-5"}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Filter size={16} className="text-blue-600" />
            Période et ressources
          </h2>
          <button
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline"
            onClick={() => setFilters(monthFilters())}
          >
            <RotateCcw size={13} />
            Ce mois-ci
          </button>
        </div>
        <ResourcesFilters value={filters} onChange={setFilters} />
        <p className="border-t border-slate-100 pt-3 text-xs leading-5 text-slate-500">
          Les dates filtrent le départ des tournées. Les durées moyennes
          concernent uniquement les tournées terminées.
        </p>
      </section>
      {query.isError ? (
        <ErrorBox error={query.error} retry={query.refetch} />
      ) : !data && query.isFetching ? (
        <Empty>Calcul des statistiques…</Empty>
      ) : (
        data &&
        s && (
          <>
            <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Metric
                label="Tournées"
                value={Number(s.runs)}
                detail={
                  Number(s.active) +
                  " en cours · " +
                  Number(s.completed) +
                  " terminées"
                }
                icon={Truck}
              />
              <Metric
                label="Taux de réussite"
                value={percent(s.delivered, s.failed)}
                detail="Sur les tentatives avec résultat"
                icon={CheckCircle2}
                tone="teal"
              />
              <Metric
                label="Durée moyenne"
                value={duration(s.avg_minutes)}
                detail="Du départ au retour confirmé"
                icon={Clock3}
                tone="slate"
              />
              <Metric
                label="Bons en attente"
                value={Number(data.waiting)}
                detail="File globale, tous filtres confondus"
                icon={Package}
                tone="amber"
              />
            </dl>
            <div
              className={
                panel +
                " flex flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4 text-sm"
              }
            >
              <span className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-teal-500" />
                <strong className="text-teal-800 tabular-nums">
                  {Number(s.delivered)}
                </strong>
                <span className="text-slate-600">bons livrés</span>
              </span>
              <span className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-rose-400" />
                <strong className="text-rose-800 tabular-nums">
                  {Number(s.failed)}
                </strong>
                <span className="text-slate-600">bons non livrés</span>
              </span>
              <span className="text-xs text-slate-500">
                Réussite = livrés ÷ (livrés + non livrés). Les bons en route
                sont exclus.
              </span>
            </div>
            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
              <section className={panel + " p-4 sm:p-5"}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-semibold">
                      Résultats par jour de départ
                    </h2>
                    <p className="mt-1 text-xs text-slate-500">
                      Nombre de bons, par tentative de livraison
                    </p>
                  </div>
                  <div className="flex gap-3 text-[11px] text-slate-600">
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-sm bg-teal-500" />
                      Livrés
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-sm bg-rose-400" />
                      Non livrés
                    </span>
                  </div>
                </div>
                {!data.daily.length ? (
                  <Empty>Aucune tournée sur cette période.</Empty>
                ) : (
                  <div className="mt-6 max-h-96 space-y-4 overflow-y-auto pr-1">
                    {data.daily.map((d) => (
                      <div
                        key={d.day}
                        className="grid grid-cols-[72px_minmax(0,1fr)_52px] items-center gap-2 text-xs sm:grid-cols-[90px_minmax(0,1fr)_65px] sm:gap-3"
                      >
                        <time
                          className="text-slate-500"
                          dateTime={String(d.day).slice(0, 10)}
                        >
                          {String(d.day)
                            .slice(0, 10)
                            .split("-")
                            .reverse()
                            .slice(0, 2)
                            .join("/")}
                        </time>
                        <div
                          className="flex h-6 overflow-hidden rounded-md bg-slate-100"
                          role="img"
                          aria-label={
                            String(d.day).slice(0, 10) +
                            " : " +
                            Number(d.delivered) +
                            " livrés, " +
                            Number(d.failed) +
                            " non livrés"
                          }
                        >
                          <span
                            className="bg-teal-500"
                            style={{
                              width: (Number(d.delivered) / max) * 100 + "%",
                            }}
                          />
                          <span
                            className="bg-rose-400"
                            style={{
                              width: (Number(d.failed) / max) * 100 + "%",
                            }}
                          />
                        </div>
                        <span className="text-right tabular-nums">
                          <strong className="font-medium text-teal-800">
                            {Number(d.delivered)}
                          </strong>
                          <span className="text-slate-400"> / </span>
                          <span className="text-rose-700">
                            {Number(d.failed)}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
              <section className={panel + " overflow-hidden"}>
                <div className="p-4 sm:p-5">
                  <h2 className="flex items-center gap-2 font-semibold">
                    <CircleAlert size={17} className="text-amber-600" />
                    Motifs de non-livraison
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Les 10 motifs les plus fréquents sur la période
                  </p>
                </div>
                {!data.reasons.length ? (
                  <Empty>Aucun échec enregistré sur cette période.</Empty>
                ) : (
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th>Motif</th>
                        <th className="text-right">Tentatives</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.reasons.map((r, i) => (
                        <tr key={i}>
                          <td className="break-words">
                            <span className="mr-2 text-xs text-slate-400">
                              {String(i + 1).padStart(2, "0")}
                            </span>
                            {r.reason}
                          </td>
                          <td className="text-right font-semibold tabular-nums">
                            {Number(r.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </div>
            <GroupTable title="Performance par chauffeur" rows={data.drivers} />
            <GroupTable title="Performance par véhicule" rows={data.vehicles} />
          </>
        )
      )}
    </main>
  );
}
export function DeliveryStatsPage() {
  return <Gate>{() => <Statistics />}</Gate>;
}
