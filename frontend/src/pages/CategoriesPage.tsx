import React, { useMemo, useRef, useState } from 'react';
import { Plus, Edit, Trash2, Search, Tags, FolderTree, Sparkles, Download, LayoutGrid } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Category } from '../types';
import {
	useGetCategoriesQuery,
	useDeleteCategoryMutation,
	useGenerateCategoryImageMutation,
	useComposeCategoryImageMutation,
} from '../store/api/categoriesApi';
import { showError, showSuccess, showConfirmation } from '../utils/notifications';
import CategoryFormModal from '../components/CategoryFormModal';
import { toBackendUrl } from '../utils/url';
import { useSelector } from 'react-redux';
import type { RootState } from '../store';
import { CATEGORY_IMAGE_ESTIMATE_USD, categoryImageCostLabel } from '../utils/categoryImageCost';

type ImageBatchProgress = {
	total: number;
	completed: number;
	succeeded: number;
	failed: number;
	costUsd: number;
	estimatedCosts: number;
	failedNames: string[];
};

const CategoriesPage: React.FC = () => {
	const { data: categories = [], isLoading, refetch } = useGetCategoriesQuery();
	const [deleteCategory] = useDeleteCategoryMutation();
	const [generateCategoryImage] = useGenerateCategoryImageMutation();
	const authTokenValue = useSelector((state: RootState) => (state as any).auth?.token);
	const userRole = useSelector((state: RootState) => state.auth.user?.role);
	const canGenerateImage = ['PDG', 'Manager', 'ManagerPlus'].includes(userRole || '');
	const [generatingImageId, setGeneratingImageId] = useState<number | null>(null);
	const [batchRunning, setBatchRunning] = useState(false);
	const batchRunningRef = useRef(false);
	const [batchActiveIds, setBatchActiveIds] = useState<Set<number>>(new Set());
	const [batchProgress, setBatchProgress] = useState<ImageBatchProgress | null>(null);
	// Images composed from our real products and brand logos (no AI, free).
	const [composeCategoryImage] = useComposeCategoryImageMutation();
	const [composingIds, setComposingIds] = useState<Set<number>>(new Set());
	const [composeRunning, setComposeRunning] = useState(false);
	const composeRunningRef = useRef(false);
	const [composeProgress, setComposeProgress] = useState<null | { total: number; completed: number; succeeded: number; skipped: number; failed: number; failedNames: string[] }>(null);

	const [isModalOpen, setIsModalOpen] = useState(false);
	const [editingCategory, setEditingCategory] = useState<Category | null>(null);
	const [search, setSearch] = useState('');
	const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
	const [translating, setTranslating] = useState(false);
	const [exporting, setExporting] = useState(false);
	const [hoverPreview, setHoverPreview] = useState<null | {
		url: string;
		x: number;
		y: number;
		alt: string;
	}>(null);

	const filtered = useMemo(() => {
		const q = search.toLowerCase();
		if (!q) return categories;
		return categories.filter((c) =>
			(c.nom || '').toLowerCase().includes(q) ||
			(c.nom_ar || '').toLowerCase().includes(q) ||
			(c.nom_en || '').toLowerCase().includes(q) ||
			(c.nom_zh || '').toLowerCase().includes(q) ||
			(c.description || '').toLowerCase().includes(q)
		);
	}, [categories, search]);

	const handleAdd = () => {
		setEditingCategory(null);
		setIsModalOpen(true);
	};

	const handleDownloadExcel = async () => {
		if (exporting || categories.length === 0) return;
		setExporting(true);
		try {
			const XLSX = await import('xlsx');
			const names = new Map(categories.map(category => [String(category.id), category.nom]));
			const rows = categories.map(category => ({
				'ID catégorie': category.id,
				'Catégorie': category.nom,
				'ID parent': category.parent_id ?? '',
				'Catégorie parente': category.parent_id == null
					? 'Sans parent'
					: names.get(String(category.parent_id)) ?? 'Parent introuvable',
			}));
			const sheet = XLSX.utils.json_to_sheet(rows);
			sheet['!cols'] = [{ wch: 15 }, { wch: 45 }, { wch: 15 }, { wch: 45 }];
			sheet['!autofilter'] = { ref: sheet['!ref']! };
			const workbook = XLSX.utils.book_new();
			XLSX.utils.book_append_sheet(workbook, sheet, 'Catégories');
			XLSX.writeFile(workbook, `categories-${new Date().toISOString().slice(0, 10)}.xlsx`);
		} catch {
			showError('Impossible de télécharger les catégories en Excel.');
		} finally {
			setExporting(false);
		}
	};

	const getParentName = (parentId: number | null | undefined) => {
		if (!parentId) return '-';
		const parent = categories.find(c => c.id === parentId);
		return parent ? parent.nom : 'Inconnu';
	};

	const handleEdit = (cat: Category) => {
		setEditingCategory(cat);
		setIsModalOpen(true);
	};

	const handleGenerateImage = async (category: Category) => {
		if (generatingImageId !== null || batchRunning) return;
		setGeneratingImageId(category.id);
		try {
			const generated = await generateCategoryImage(category.id).unwrap();
			const sources = generated.ai_image_source_products?.length ?? 0;
			showSuccess(sources > 0
				? `Image créée pour ${category.nom} à partir de ${sources} produit${sources > 1 ? 's' : ''} réel${sources > 1 ? 's' : ''}`
				: `Image créée pour ${category.nom} (aucune photo produit dans cette catégorie : image imaginée)`);
		} catch (error: any) {
			showError(error?.data?.message || error?.message || "Erreur lors de la création de l'image");
		} finally {
			setGeneratingImageId(null);
		}
	};

	const handleGenerateSelectedImages = async () => {
		if (batchRunningRef.current || generatingImageId !== null) return;
		const targets = categories.filter((category) => selectedIds.has(category.id));
		if (targets.length === 0) return;

		batchRunningRef.current = true;
		setBatchRunning(true);
		setBatchProgress({ total: targets.length, completed: 0, succeeded: 0, failed: 0, costUsd: 0, estimatedCosts: 0, failedNames: [] });
		const failedCategories: Category[] = [];
		let nextIndex = 0;

		const worker = async () => {
			while (nextIndex < targets.length) {
				const category = targets[nextIndex++];
				setBatchActiveIds((previous) => new Set(previous).add(category.id));
				try {
					let generated: Category | null = null;
					for (let attempt = 0; attempt < 4; attempt++) {
						try {
							generated = await generateCategoryImage(category.id).unwrap();
							break;
						} catch (error: any) {
							if (error?.status !== 429 || attempt === 3) throw error;
							const seconds = Math.max(1, Math.min(120, Number(error?.data?.retry_after_seconds) || 60));
							await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
						}
					}
					if (!generated) throw new Error('Aucune image retournée');
					const cost = Number(generated.ai_image_cost_usd);
					setBatchProgress((previous) => previous && ({
						...previous,
						completed: previous.completed + 1,
						succeeded: previous.succeeded + 1,
						costUsd: previous.costUsd + (Number.isFinite(cost) ? cost : 0),
						estimatedCosts: previous.estimatedCosts + (Number(generated.ai_image_cost_estimated) === 1 ? 1 : 0),
					}));
				} catch {
					failedCategories.push(category);
					setBatchProgress((previous) => previous && ({
						...previous,
						completed: previous.completed + 1,
						failed: previous.failed + 1,
						failedNames: [...previous.failedNames, category.nom],
					}));
				} finally {
					setBatchActiveIds((previous) => {
						const next = new Set(previous);
						next.delete(category.id);
						return next;
					});
				}
			}
		};

		try {
			await Promise.all(Array.from({ length: Math.min(2, targets.length) }, () => worker()));
			setSelectedIds(new Set(failedCategories.map((category) => category.id)));
			await refetch();
			const completed = targets.length - failedCategories.length;
			if (completed > 0) showSuccess(`${completed} image(s) créée(s) sur ${targets.length}.`);
			if (failedCategories.length > 0) showError(`${failedCategories.length} échec(s) : ${failedCategories.slice(0, 5).map((category) => category.nom).join(', ')}. Les catégories en échec restent sélectionnées.`);
		} finally {
			batchRunningRef.current = false;
			setBatchRunning(false);
			setBatchActiveIds(new Set());
		}
	};

	/** Composes the image of each category from its real products and brands (3 at a time). */
	const runCompose = async (targets: Category[]) => {
		if (composeRunningRef.current || targets.length === 0) return;
		composeRunningRef.current = true;
		setComposeRunning(true);
		setComposeProgress({ total: targets.length, completed: 0, succeeded: 0, skipped: 0, failed: 0, failedNames: [] });
		let next = 0;
		const worker = async () => {
			while (next < targets.length) {
				const category = targets[next++];
				setComposingIds((previous) => new Set(previous).add(category.id));
				try {
					await composeCategoryImage(category.id).unwrap();
					setComposeProgress((p) => p && ({ ...p, completed: p.completed + 1, succeeded: p.succeeded + 1 }));
				} catch (error: any) {
					const noPhoto = error?.status === 422;
					setComposeProgress((p) => p && ({
						...p,
						completed: p.completed + 1,
						skipped: p.skipped + (noPhoto ? 1 : 0),
						failed: p.failed + (noPhoto ? 0 : 1),
						failedNames: noPhoto ? p.failedNames : [...p.failedNames, category.nom],
					}));
				} finally {
					setComposingIds((previous) => {
						const nextIds = new Set(previous);
						nextIds.delete(category.id);
						return nextIds;
					});
				}
			}
		};
		try {
			await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker));
			await refetch();
		} finally {
			composeRunningRef.current = false;
			setComposeRunning(false);
		}
	};

	const handleComposeOne = async (category: Category) => {
		if (composeRunningRef.current || composingIds.size > 0) return;
		setComposingIds(new Set([category.id]));
		try {
			const result = await composeCategoryImage(category.id).unwrap();
			showSuccess(`Image de ${category.nom} créée avec ${result.cover_products ?? 0} produit(s) et ${result.cover_brands ?? 0} marque(s) de la boutique`);
		} catch (error: any) {
			showError(error?.data?.message || error?.message || "Erreur lors de la création de l'image");
		} finally {
			setComposingIds(new Set());
		}
	};

	const handleComposeSelected = () => runCompose(categories.filter((category) => selectedIds.has(category.id)));

	const handleComposeAll = async () => {
		const result = await showConfirmation(
			'Remplacer toutes les images ?',
			`Les ${categories.length} catégories vont recevoir une nouvelle image composée avec leurs vrais produits et leurs marques (sans IA, gratuit). Les catégories sans aucune photo produit gardent leur image. Visible tout de suite sur le site et l'application.`,
			'Oui, tout remplacer',
			'Annuler'
		);
		if (!result.isConfirmed) return;
		await runCompose(categories);
	};

	const handleDelete = async (id: number) => {
		const result = await showConfirmation(
			'Suppression définitive',
			'Voulez-vous vraiment supprimer cette catégorie ? Cette action est irréversible.',
			'Oui, supprimer',
			'Annuler'
		);
		if (!result.isConfirmed) return;
		try {
			await deleteCategory({ id }).unwrap();
			showSuccess('Catégorie supprimée');
		} catch (e: any) {
			showError(e?.data?.message || e?.message || 'Erreur lors de la suppression');
		}
	};

	const filteredIds = useMemo(() => filtered.map((c) => c.id), [filtered]);
	const allFilteredSelected = useMemo(() => {
		if (filteredIds.length === 0) return false;
		for (const id of filteredIds) {
			if (!selectedIds.has(id)) return false;
		}
		return true;
	}, [filteredIds, selectedIds]);

	const toggleSelectAllFiltered = () => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (allFilteredSelected) {
				for (const id of filteredIds) next.delete(id);
				return next;
			}
			for (const id of filteredIds) next.add(id);
			return next;
		});
	};

	const toggleSelected = (id: number) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const parseMaybeJson = async (resp: Response) => {
		const text = await resp.text();
		if (!text) return null;
		const ct = resp.headers.get('content-type') || '';
		const looksJson = ct.toLowerCase().includes('application/json') || /^[\s\r\n]*[\[{]/.test(text);
		if (!looksJson) return text;
		try { return JSON.parse(text); } catch { return text; }
	};

	const handleTranslateSelected = async () => {
		const ids = Array.from(selectedIds);
		if (ids.length === 0) return;

		const result = await showConfirmation(
			"Traduction AI",
			`Traduire ${ids.length} catégorie(s) (AR/EN/ZH) ?`,
			'Traduire',
			'Annuler'
		);
		if (!result.isConfirmed) return;

		setTranslating(true);
		try {
			const headers: Record<string, string> = { 'content-type': 'application/json' };
			if (authTokenValue) headers.authorization = `Bearer ${authTokenValue}`;

			const resp = await fetch('/api/ai/categories/translate', {
				method: 'POST',
				headers,
				body: JSON.stringify({ ids, commit: true, force: false }),
			});

			const data: any = await parseMaybeJson(resp);
			if (!resp.ok) {
				const msg = data?.message || data?.error || (typeof data === 'string' ? data : null) || 'Erreur traduction AI';
				showError(String(msg));
				return;
			}

			const results = Array.isArray(data?.results) ? data.results : [];
			const savedCount = results.filter((r: any) => Array.isArray(r?.actions) && r.actions.includes('saved')).length;
			const errCount = results.filter((r: any) => r?.status === 'error').length;
			showSuccess(`Traduction terminée: ${savedCount} mise(s) à jour${errCount ? `, ${errCount} erreur(s)` : ''}`);

			setSelectedIds(new Set());
			refetch();
		} catch (e: any) {
			showError(e?.message || 'Erreur traduction AI');
		} finally {
			setTranslating(false);
		}
	};

	return (
		<div className="p-6">
			{/* Hover image preview (fixed overlay so it isn't clipped by table overflow) */}
			{hoverPreview?.url && typeof window !== 'undefined' && (() => {
				const maxW = 420;
				const maxH = 320;
				const pad = 16;
				const left = Math.max(
					pad,
					Math.min(hoverPreview.x + 18, window.innerWidth - maxW - pad)
				);
				const top = Math.max(
					pad,
					Math.min(hoverPreview.y + 18, window.innerHeight - maxH - pad)
				);

				return (
					<div
						className="fixed z-[9999] pointer-events-none"
						style={{ left, top, maxWidth: maxW, maxHeight: maxH }}
					>
						<div className="w-fit h-fit max-w-[420px] max-h-[320px] rounded-lg border border-gray-200 bg-white shadow-2xl overflow-hidden p-2">
							<img loading="lazy" decoding="async"
								src={hoverPreview.url}
								alt={hoverPreview.alt}
								className="block max-w-full max-h-[304px] object-contain bg-white"
							/>
						</div>
					</div>
				);
			})()}

			<div className="flex flex-wrap justify-between items-center gap-3 mb-6">
				<div className="flex items-center gap-3">
					<Tags className="text-purple-600" size={28} />
					<h1 className="text-2xl font-bold text-gray-900">Catégories</h1>
				</div>
				<div className="action-toolbar flex flex-wrap gap-2">
					<button
						onClick={handleDownloadExcel}
						disabled={isLoading || exporting || categories.length === 0}
						className="flex items-center gap-2 rounded-md bg-green-700 px-4 py-2 text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:bg-gray-400"
						title="Télécharger toutes les catégories avec leur catégorie parente"
					>
						<Download size={18} /> {exporting ? 'Téléchargement…' : 'Télécharger Excel'}
					</button>
					{canGenerateImage && (
						<button
							onClick={handleComposeSelected}
							disabled={selectedIds.size === 0 || composeRunning || batchRunning}
							className="flex items-center gap-2 rounded-md bg-amber-600 px-4 py-2 text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:bg-gray-400"
							title={selectedIds.size ? 'Image composée avec les vrais produits et marques des catégories sélectionnées (gratuit)' : 'Sélectionnez des catégories'}
						>
							<LayoutGrid size={18} />
							{composeRunning ? `Nos produits ${composeProgress?.completed || 0}/${composeProgress?.total || 0}` : `Nos produits (${selectedIds.size})`}
						</button>
					)}
					{canGenerateImage && (
						<button
							onClick={handleComposeAll}
							disabled={composeRunning || batchRunning || categories.length === 0}
							className="flex items-center gap-2 rounded-md bg-amber-800 px-4 py-2 text-white hover:bg-amber-900 disabled:cursor-not-allowed disabled:bg-gray-400"
							title="Remplacer l'image de toutes les catégories par une image de leurs vrais produits et marques"
						>
							<LayoutGrid size={18} /> Tout remplacer par nos produits
						</button>
					)}
					{canGenerateImage && (
						<button
							onClick={handleGenerateSelectedImages}
							disabled={selectedIds.size === 0 || batchRunning || generatingImageId !== null || translating}
							className="flex items-center gap-2 rounded-md bg-purple-700 px-4 py-2 text-white hover:bg-purple-800 disabled:cursor-not-allowed disabled:bg-gray-400"
							title={selectedIds.size ? `Coût estimé : ${(selectedIds.size * CATEGORY_IMAGE_ESTIMATE_USD).toFixed(3)} USD` : 'Sélectionnez des catégories'}
						>
							<Sparkles size={18} />
							{batchRunning ? `Images ${batchProgress?.completed || 0}/${batchProgress?.total || 0}` : `Images IA (${selectedIds.size})`}
						</button>
					)}
					<button
						onClick={handleTranslateSelected}
						disabled={translating || batchRunning || selectedIds.size === 0}
						className={`flex items-center gap-2 px-4 py-2 rounded-md text-white ${
							translating || batchRunning || selectedIds.size === 0
								? 'bg-gray-400 cursor-not-allowed'
								: 'bg-gray-700 hover:bg-gray-800'
						}`}
						title={selectedIds.size === 0 ? 'Sélectionnez des catégories' : 'Traduire (AI) les catégories sélectionnées'}
					>
						Traduire (AI) {selectedIds.size > 0 ? `(${selectedIds.size})` : ''}
					</button>
					<Link
						to="/category-management"
						className="flex items-center gap-2 bg-purple-600 hover:bg-purple-700 text-white px-4 py-2 rounded-md"
					>
						<FolderTree size={18} /> Organiser les catégories
					</Link>
					<button
						onClick={handleAdd}
						className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-md"
					>
						<Plus size={18} /> Nouvelle catégorie
					</button>
				</div>
			</div>

			<div className="mb-6">
				{canGenerateImage && <p className="mb-3 text-sm text-gray-600">Image IA carrée, qualité moyenne : environ {CATEGORY_IMAGE_ESTIMATE_USD.toFixed(3)} USD par génération{selectedIds.size > 0 ? `, soit environ ${(selectedIds.size * CATEGORY_IMAGE_ESTIMATE_USD).toFixed(3)} USD pour la sélection` : ''}. Chaque image créée est facturée.</p>}
				{composeProgress && (
					<div role="status" className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
						{composeRunning ? 'Images « nos produits » en cours' : 'Images « nos produits » terminées'} : {composeProgress.completed}/{composeProgress.total} traitée(s), {composeProgress.succeeded} remplacée(s), {composeProgress.skipped} sans photo produit (inchangées), {composeProgress.failed} échec(s).
						{composeProgress.failedNames.length > 0 && <span className="block mt-1">À réessayer : {composeProgress.failedNames.join(', ')}.</span>}
					</div>
				)}
				{batchProgress && (
					<div role="status" className="mb-3 rounded-md border border-purple-200 bg-purple-50 px-4 py-3 text-sm text-purple-900">
						{batchRunning ? 'Création en cours' : 'Création terminée'} : {batchProgress.completed}/{batchProgress.total} traitée(s), {batchProgress.succeeded} réussie(s), {batchProgress.failed} échec(s). Coût total des images créées : {batchProgress.costUsd.toFixed(4)} USD{batchProgress.estimatedCosts > 0 ? ` (${batchProgress.estimatedCosts} coût(s) estimé(s))` : ''}.
						{batchProgress.failedNames.length > 0 && <span className="block mt-1">À réessayer : {batchProgress.failedNames.join(', ')}.</span>}
					</div>
				)}
				<div className="relative max-w-md">
					<Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
					<input
						type="text"
						placeholder="Rechercher par nom ou description..."
						value={search}
						onChange={(e) => setSearch(e.target.value)}
						className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
					/>
				</div>
			</div>

<div className="bg-white rounded-lg shadow overflow-hidden">
				<div className="overflow-x-auto">
					<table className="min-w-full divide-y divide-gray-200">
						<thead className="bg-gray-50">
							<tr>
								<th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
									<input
										type="checkbox"
										checked={allFilteredSelected}
										onChange={toggleSelectAllFiltered}
										disabled={batchRunning}
										aria-label="Sélectionner toutes les catégories filtrées"
									/>
								</th>
								<th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Image</th>
								<th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Nom (FR)</th>
								<th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Nom (AR)</th>
								<th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Nom (EN)</th>
								<th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Nom (ZH)</th>
								<th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Parent</th>
								<th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Description</th>
								<th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
							</tr>
						</thead>
						<tbody className="bg-white divide-y divide-gray-200">
											{isLoading && (
												<tr>
											<td colSpan={9} className="px-6 py-4 text-center text-sm text-gray-500">Chargement...</td>
												</tr>
											)}
											{!isLoading && filtered.length === 0 && (
												<tr>
											<td colSpan={9} className="px-6 py-4 text-center text-sm text-gray-500">Aucune catégorie</td>
												</tr>
											)}
											{!isLoading && filtered.length > 0 && (
								filtered.map((c) => (
									<tr key={c.id} className="hover:bg-gray-50">
									<td className="px-6 py-4 whitespace-nowrap">
										<input
											type="checkbox"
											checked={selectedIds.has(c.id)}
											onChange={() => toggleSelected(c.id)}
											disabled={batchRunning}
											aria-label={`Sélectionner catégorie ${c.nom}`}
										/>
									</td>
										<td className="px-6 py-4 whitespace-nowrap">
											{c.image_url ? (
												<div
													className="inline-block"
													onMouseEnter={(e) => {
														setHoverPreview({
															url: toBackendUrl(c.image_url),
															x: e.clientX,
															y: e.clientY,
															alt: String(c.nom ?? 'Image catégorie'),
														});
													}}
													onMouseMove={(e) => {
														setHoverPreview((prev) => {
															if (!prev) return prev;
															const nextUrl = toBackendUrl(c.image_url);
															if (prev.url !== nextUrl) return prev;
															return { ...prev, x: e.clientX, y: e.clientY };
														});
													}}
													onMouseLeave={() => setHoverPreview(null)}
												>
													<img loading="lazy" decoding="async"
														src={toBackendUrl(c.image_url)}
														alt={c.nom}
														className="h-10 w-10 object-cover rounded"
													/>
												</div>
											) : (
												<div className="h-10 w-10 bg-gray-200 rounded" />
											)}
										</td>
										<td className="px-6 py-4 whitespace-nowrap">
											<div className="text-sm font-medium text-gray-900">{c.nom}</div>
											{batchActiveIds.has(c.id) && <div className="text-xs text-purple-700">Création de l'image…</div>}
											{categoryImageCostLabel(c) && <div className="text-xs text-purple-700">{categoryImageCostLabel(c)}</div>}
										</td>
										<td className="px-6 py-4 whitespace-nowrap">
											<div className="text-sm text-gray-700" dir="rtl">{c.nom_ar || '-'}</div>
										</td>
										<td className="px-6 py-4 whitespace-nowrap">
											<div className="text-sm text-gray-700">{c.nom_en || '-'}</div>
										</td>
										<td className="px-6 py-4 whitespace-nowrap">
											<div className="text-sm text-gray-700">{c.nom_zh || '-'}</div>
										</td>
										<td className="px-6 py-4 whitespace-nowrap">
											<div className="text-sm text-gray-500">{getParentName(c.parent_id)}</div>
										</td>
										<td className="px-6 py-4">
											<div className="text-sm text-gray-700">{c.description || '-'}</div>
										</td>
										<td className="px-6 py-4 whitespace-nowrap text-sm font-medium">
											<div className="flex gap-2">
												{canGenerateImage && (
													<button
														onClick={() => handleComposeOne(c)}
														disabled={composeRunning || composingIds.size > 0 || batchRunning}
														className="inline-flex items-center gap-1 text-amber-700 hover:text-amber-900 disabled:opacity-50"
														title="Image composée avec les vrais produits et marques de la catégorie (gratuit)"
													>
														<LayoutGrid size={16} /> {composingIds.has(c.id) ? 'Création…' : 'Nos produits'}
													</button>
												)}
												{canGenerateImage && (
													<button
														onClick={() => handleGenerateImage(c)}
														disabled={generatingImageId !== null || batchRunning}
														className="inline-flex items-center gap-1 text-purple-700 hover:text-purple-900 disabled:opacity-50"
														title={`Générer une image IA (environ ${CATEGORY_IMAGE_ESTIMATE_USD.toFixed(3)} USD)`}
													>
														<Sparkles size={16} /> {generatingImageId === c.id ? 'Création…' : 'Image IA'}
													</button>
												)}
												<button
													onClick={() => handleEdit(c)}
													disabled={generatingImageId === c.id || batchActiveIds.has(c.id)}
													className="text-blue-600 hover:text-blue-900"
													title="Modifier"
												>
													<Edit size={16} />
												</button>
												{!(String(c.nom).toUpperCase() === 'UNCATEGORIZED' || c.id === 1) && (
													<button
														onClick={() => handleDelete(c.id)}
														disabled={generatingImageId === c.id || batchActiveIds.has(c.id)}
														className="text-red-600 hover:text-red-900"
														title="Supprimer"
													>
														<Trash2 size={16} />
													</button>
												)}
											</div>
										</td>
									</tr>
												))
											)}
						</tbody>
					</table>
				</div>
			</div>

			<CategoryFormModal
				isOpen={isModalOpen}
				onClose={() => setIsModalOpen(false)}
				initialValues={editingCategory || undefined}
			onSaved={(cat: Category) => {
					setIsModalOpen(false);
					setEditingCategory(null);
					showSuccess(`Catégorie ${editingCategory ? 'modifiée' : 'créée'}: ${cat.nom}`);
				}}
			/>
		</div>
	);
};

export default CategoriesPage;

