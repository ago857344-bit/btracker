<svelte:window on:keydown={handleKey} />
<svelte:head><title>Settings · BTracker</title></svelte:head>

<script lang="ts">
	import { fade, fly } from 'svelte/transition';
	import { browser } from '$app/environment';
	import { goto } from '$app/navigation';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import Modal from '$lib/components/ui/Modal.svelte';
	import {
		tracker, updateTracker, replaceTracker, celebration, triggerToast, targetsModalOpen, flushSave,
		setProfileName, setExamDate, setWeeklyGoalHours, setStreakGoalHours, applyStudyFlowMode,
		updateCoachingProfile, triggerAscend,
		captureRecoverySnapshot, restoreRecoverySnapshot, getRecoverySnapshotMeta, clearRecoverySnapshot,
		exportQuestionsToCsv, exportTestsToCsv,
		type RecoverySnapshotMeta
	} from '$lib/stores/tracker';
	import { COACHING_PRESETS, DEFAULT_BT_NAME, coachingTypeOf } from '$lib/state/coaching';
	import { createInitialTrackerState, getWidgetsForStudyFlow } from '$lib/state/defaults';
	import { createDashboardDoc } from '$lib/dashboard/doc';
	import { normalizeState } from '$lib/services/hydrate';
	import { mergeImportedProgress } from '$lib/state/legacy-progress';
	import { importLegacyCode } from '$lib/state/legacy-code';
	import { parseImportedProgress } from '$lib/services/progressImport';
	import { longDateKey, todayKey } from '$lib/state/dates';
	import { onDestroy, onMount } from 'svelte';
	import { THEME_PRESETS, presetOf, isDarkTheme, syncThemeWallpaper, isBuiltinWallpaper, resolveLiveWallpaper, resolveEcoMode, resolveCursorHalo, isMobileDevice, wallpaperCss, isVideoWallpaper, getActiveWallpaper } from '$lib/state/themes';
	import { isBloatedWallpaper } from '$lib/utils/storage';
	import { startThemePreview } from '$lib/stores/themePreview';
	import { tierEloOf, canAscend } from '$lib/state/gamification';
	import { eloTier } from '$lib/state/weekly';
	import { celebrateConfetti } from '$lib/utils/confetti';
	import { unlockCtx } from '$lib/stores/cosmetics';
	
	import { itemOf, reqMet, reqLabel, reqStatus, reqProgress, AURORA_REQ, type UnlockCtx } from '$lib/state/cosmetics';
	import { COSMETIC_SLOTS, type Slot } from '$lib/state/cosmetics';

	import type { ThemeId, TrackerState, StateSnapshot, DashboardLayout, StudyFlowMode, CoachingType } from '$lib/types/tracker';
	import { takeSnapshot, listSnapshots, restoreSnapshot, deleteSnapshot } from '$lib/services/persistence';
	import CosmeticsModal from '$lib/components/cosmetics/CosmeticsModal.svelte';
	import DashboardPreviewModal from '$lib/components/dashboard/DashboardPreviewModal.svelte';
	import WorkspaceBuilderModal from '$lib/components/workspace/WorkspaceBuilderModal.svelte';
	import WorkspaceGallery from '$lib/components/workspace/WorkspaceGallery.svelte';
	import WorkspaceShareModal from '$lib/components/workspace/WorkspaceShareModal.svelte';
	import { ALL_NAV_HREFS } from '$lib/state/nav';
	import { sanitizeHiddenNav } from '$lib/state/sidebar';
	import { applyCustomWorkspace, initialWorkspaceDraft, type ApplyWorkspaceResult, type WorkspaceDraft } from '$lib/state/workspace';
	import { decodeWorkspaceTemplate } from '$lib/utils/workspaceTemplates';
	import { analyzeWallpaperLuminance } from '$lib/utils/wallpaperContrast';
	import { sidebarResizeMode } from '$lib/stores/sidebar';
	import FocusPetCompanion from '$lib/components/focus/FocusPetCompanion.svelte';
	import { createSectionViewHelper } from '$lib/state/sections';
	import { currentUser } from '$lib/stores/auth';
	import { fetchLeaderboard, updateLeaderboardProfile } from '$lib/services/leaderboard';
	import { sanitizeDisplayName } from '$lib/state/leaderboard';

	let lbHandle = '';
	let galleryRef: WorkspaceGallery | undefined;
	let publishModalOpen = false;
	let publishDraft: WorkspaceDraft = initialWorkspaceDraft();

	function handleOpenPublishGallery() {
		publishDraft = initialWorkspaceDraft($tracker.ui);
		publishModalOpen = true;
	}

	function applyGalleryTemplate(title: string, draft: WorkspaceDraft, openBuilder = false) {
		const previous = initialWorkspaceDraft($tracker.ui);
		updateTracker((s) => {
			applyCustomWorkspace(s, draft, { replaceDashboard: true });
		});
		void flushSave();
		triggerToast({
			text: `Applied workspace "${title}"`,
			actionLabel: 'Undo',
			onAction: () => {
				updateTracker((s) => {
					applyCustomWorkspace(s, previous, { replaceDashboard: true });
				});
				void flushSave();
			}
		});
		if (openBuilder) {
			workspaceBuilderOpen = true;
		}
	}
	let lbVisible = true;
	let lbSaving = false;
	let lbLoadedUid: string | null = null;
	$: lbCleanHandle = sanitizeDisplayName(lbHandle);

	async function loadLeaderboardPrivacy(uid: string) {
		const res = await fetchLeaderboard('overall', 'week', 'score');
		if ($currentUser?.id !== uid) return;
		if (res.data?.me) {
			lbHandle = res.data.me.display_name || '';
			lbVisible = res.data.me.show_on_leaderboard ?? true;
		}
	}

	async function toggleLeaderboardVisible(checked: boolean) {
		lbVisible = checked;
		if (!$currentUser) return;
		lbSaving = true;
		const res = await updateLeaderboardProfile({ showOnLeaderboard: checked });
		lbSaving = false;
		if (res.ok) {
			celebration.set(checked ? 'Visible on the public leaderboard.' : 'Ghost Mode enabled — hidden from leaderboard.');
		} else if (res.error) {
			lbVisible = !checked;
			celebration.set(res.error);
		}
	}

	async function saveLeaderboardHandle() {
		const cleaned = sanitizeDisplayName(lbHandle);
		if (!$currentUser || cleaned.length < 2 || lbSaving) {
			if ($currentUser && cleaned.length < 2) {
				celebration.set('Handle must have at least 2 letters or numbers.');
			}
			return;
		}
		lbSaving = true;
		const res = await updateLeaderboardProfile({ displayName: cleaned });
		lbSaving = false;
		if (res.ok) {
			lbHandle = res.profile?.display_name ?? cleaned;
			celebration.set(`Leaderboard handle updated to "${lbHandle}".`);
		} else if (res.error) {
			celebration.set(res.error);
		}
	}

	$: if (browser) {
		const uid = $currentUser?.id ?? null;
		if (uid && uid !== lbLoadedUid) {
			lbLoadedUid = uid;
			void loadLeaderboardPrivacy(uid);
		} else if (!uid && lbLoadedUid !== null) {
			lbLoadedUid = null;
			lbHandle = '';
			lbVisible = true;
		}
	}

	$: sec = createSectionViewHelper($tracker.ui, '/settings');

	const ACCENTS = ['#6d5dfc', '#e0455a', '#d99a2b', '#2f9e6e', '#2b8ba6', '#8b7bff', '#ff5c8a', '#b44df0'];
	const THEMES = THEME_PRESETS;

	let cosmeticsModalOpen = false;
	let layoutPreviewOpen = false;
	let previewLayout: DashboardLayout = 'default';
	let workspaceBuilderOpen = false;
	$: hiddenNavCount = sanitizeHiddenNav($tracker.ui?.hiddenNav).length;
	$: visibleNavCount = ALL_NAV_HREFS.length - hiddenNavCount;

	function handleWorkspaceSaved(
		event: CustomEvent<{ draft: WorkspaceDraft; result: ApplyWorkspaceResult }>
	) {
		const { draft, result } = event.detail;
		celebration.set(
			`Custom workspace saved — ${result.visibleCount} sidebar pages and ${draft.widgets.length} widget${draft.widgets.length === 1 ? '' : 's'}.`
		);
	}

	function openLayoutPreview(layout: DashboardLayout) {
		previewLayout = layout;
		layoutPreviewOpen = true;
	}

	const LAYOUT_OPTIONS: Array<{ id: DashboardLayout; label: string; desc: string }> = [
		{
			id: 'default',
			label: 'Default',
			desc: 'Balanced 3-column classic dashboard with full widget coverage.'
		},
		{
			id: 'minimalist',
			label: 'Minimalist',
			desc: 'Flat & inline, borderless 2-column flow with thin 1px dividers.'
		},
		{
			id: 'focus',
			label: 'Focus',
			desc: '70/30 asymmetric split prioritizing timer & active tasks.'
		},
		{
			id: 'compact',
			label: 'Pocket Flow',
			desc: 'Mobile-first glanceable dashboard with segmented tabs, ring KPIs, and thumb-friendly dock.'
		}
	];

	function setLayout(layout: DashboardLayout) {
		updateTracker((s) => {
			s.ui.dashboardLayout = layout;
			s.ui.workspaceUpdatedAt = Date.now();
			s.onboarded = true;
		});
		const label = layout === 'compact' ? 'Pocket Flow' : layout.charAt(0).toUpperCase() + layout.slice(1);
		celebration.set(`Switched dashboard layout to ${label}.`);
	}

	function ensureBentoDoc(s: TrackerState) {
		if (!s.ui.widgets || s.ui.widgets.length === 0) {
			s.ui.widgets = getWidgetsForStudyFlow(s.ui.studyFlowMode || 'all-features');
		}
		if (!s.ui.dashboard) {
			s.ui.dashboard = createDashboardDoc(s.ui.widgets);
		}
	}

	function customizePremadeLayout(layout: DashboardLayout) {
		updateTracker((s) => {
			s.ui.dashboardLayout = layout;
			s.ui.workspaceUpdatedAt = Date.now();
			s.onboarded = true;
			if (layout === 'default') ensureBentoDoc(s);
		});
		void goto('/?customize=1');
	}

	function startCustomHomeLayout() {
		updateTracker((s) => {
			s.ui.dashboardLayout = 'custom';
			s.ui.workspaceUpdatedAt = Date.now();
			s.onboarded = true;
			ensureBentoDoc(s);
		});
		void goto('/?customize=1');
	}

	const STUDY_FLOW_OPTIONS: Array<{
		id: StudyFlowMode;
		emoji: string;
		title: string;
		badge: string;
		desc: string;
	}> = [
		{
			id: 'focus-log',
			emoji: '🧘',
			title: 'Deep Work & Study Tracker',
			badge: 'Minimalist',
			desc: 'Clean focus timers, question logging, and distraction-free study flow without clutter.'
		},
		{
			id: 'planner-routine',
			emoji: '📅',
			title: 'Routine & Schedule Master',
			badge: 'Discipline',
			desc: 'Master coaching timetable periods, balance homework backlogs, and auto-plan daily routines.'
		},
		{
			id: 'revision-mocks',
			emoji: '🎯',
			title: 'Revision & Mock Optimizer',
			badge: 'Score Booster',
			desc: 'Never forget concepts again. Active recall flashcards, spaced repetition decay, and mock test analysis.'
		},
		{
			id: 'all-features',
			emoji: '⚡',
			title: 'Complete Command Center',
			badge: 'Power User',
			desc: 'Unlock every weapon: Planning, Focus, Revision, Flashcards, Mocks, Question Log, and AI Mentor.'
		}
	];

	function setStudyFlow(mode: StudyFlowMode) {
		applyStudyFlowMode(mode);
		celebration.set(`Switched to ${STUDY_FLOW_OPTIONS.find((o) => o.id === mode)?.title}! Bento widgets updated.`);
	}

	
	let devKeys = '';
	function handleKey(e: KeyboardEvent) {
		if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
		devKeys += e.key;
		if (devKeys.length > 20) devKeys = devKeys.slice(-20);
		if (devKeys.toLowerCase().includes('unlockall')) {
			devKeys = '';
			updateTracker(s => { s.ui.devMode = !s.ui.devMode; });
			celebration.set($tracker.ui.devMode ? 'Developer Mode activated! All cosmetics unlocked.' : 'Developer Mode disabled.');
		} else if (devKeys.toLowerCase().includes('targets') || devKeys.toLowerCase().includes('target')) {
			devKeys = '';
			targetsModalOpen.set(true);
			celebration.set('🎯 Opening JEE Target Setup Wizard…');
		}
	}

	let nameDraft = $tracker.meta?.name ?? '';

	let coachingTypeDraft: CoachingType = coachingTypeOf($tracker);
	let coachingNameDraft = $tracker.coaching_name ?? '';
	let coachingDirty = false;

	$: if (!coachingDirty) {
		coachingTypeDraft = coachingTypeOf($tracker);
		coachingNameDraft = $tracker.coaching_name ?? '';
	}

	function chooseCoaching(type: CoachingType) {
		coachingTypeDraft = type;
		if (type === 'BT') {
			coachingNameDraft = DEFAULT_BT_NAME;
		} else if (!coachingNameDraft.trim() || coachingNameDraft.trim() === DEFAULT_BT_NAME) {
			coachingNameDraft = COACHING_PRESETS[0];
		}
		coachingDirty = true;
	}

	function pickCoachingPreset(name: string) {
		coachingTypeDraft = 'GENERIC';
		coachingNameDraft = name;
		coachingDirty = true;
	}

	function saveCoachingProfile() {
		updateCoachingProfile(coachingTypeDraft, coachingNameDraft);
		coachingDirty = false;
		celebration.set(
			coachingTypeDraft === 'BT'
				? 'Study Log switched to BT native modules.'
				: `Study Log switched to ${coachingNameDraft.trim() || 'Universal'}.`
		);
	}

	$: currentTierElo = Math.round(tierEloOf($tracker.gamification));
	$: currentTier = eloTier(currentTierElo);
	$: stars = $tracker.gamification?.prestige?.count ?? 0;
	$: canAscendNow = canAscend($tracker.gamification) || !!$unlockCtx.devMode;
	let ascendModalOpen = false;

	function handleAscend() {
		const ok = triggerAscend();
		ascendModalOpen = false;
		if (ok) {
			celebrateConfetti({ count: 120, colors: ['#ff6b6b', '#ffd43b', '#69db7c', '#4dabf7', '#b197fc', '#ffffff'] });
			celebration.set(`✨ Ascended to Prestige ★${stars + 1}! Celestial Prestige theme & cosmetics unlocked!`);
		}
	}

	let previewModalOpen = false;
	let selectedLockedTheme: any = null;

	function handleThemeClick(t: any) {
		if (canUseTheme(t.id, $unlockCtx)) {
			setTheme(t.id);
		} else {
			selectedLockedTheme = t;
			previewModalOpen = true;
		}
	}

	function startPreview() {
		if (!selectedLockedTheme) return;
		startThemePreview(selectedLockedTheme, 60);
		previewModalOpen = false;
	}


	function canUseTheme(themeId: string, ctx: UnlockCtx) {
		return reqMet(presetOf(themeId).unlock, ctx);
	}

	$: equipped = $tracker.ui.cosmetics ?? {};
	function equip(slot: Slot, id: string | undefined) {
		const item = itemOf(slot, id);
		if (item && !reqMet(item.unlock, $unlockCtx)) {
			celebration.set(`${item.label} locked — needs ${reqLabel(item.unlock!)}.`);
			return;
		}
		updateTracker((s) => {
			const next = { ...s.ui.cosmetics };
			if (id === undefined) delete next[slot];
			else next[slot] = id;
			s.ui.cosmetics = next;
			if (slot === 'wallpaper') syncThemeWallpaper(s);
		});
	}
	function setAurora(on: boolean) {
		updateTracker((s) => { s.ui.cosmetics = { ...s.ui.cosmetics, aurora: on }; });
	}

	let confirmClear = false;


	const WALLPAPER_SYNC_LIMIT = 500_000;

	function loadWallpaperImage(src: string): Promise<HTMLImageElement> {
		return new Promise((resolve, reject) => {
			const img = new Image();
			img.onload = () => resolve(img);
			img.onerror = () => reject(new Error('Could not decode image'));
			img.src = src;
		});
	}

	function encodeWallpaper(img: HTMLImageElement, maxWidth: number, maxHeight: number, quality: number): string {
		const scale = Math.min(1, maxWidth / img.width, maxHeight / img.height);
		const width = Math.max(1, Math.round(img.width * scale));
		const height = Math.max(1, Math.round(img.height * scale));
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		try {
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('Canvas is unavailable');
			ctx.drawImage(img, 0, 0, width, height);
			return canvas.toDataURL('image/jpeg', quality);
		} finally {
			canvas.width = 0;
			canvas.height = 0;
		}
	}

	async function compressWallpaper(file: File): Promise<string> {
		const data = await new Promise<string>((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result || ''));
			reader.onerror = () => reject(reader.error ?? new Error('Could not read image'));
			reader.readAsDataURL(file);
		});
		const img = await loadWallpaperImage(data);
		const mobile = isMobileDevice();
		const maxWidth = mobile ? 1280 : 1920;
		const maxHeight = mobile ? 720 : 1080;

		let compressed = encodeWallpaper(img, maxWidth, maxHeight, 0.82);
		if (compressed.length > 480_000) {
			compressed = encodeWallpaper(img, maxWidth, maxHeight, 0.70);
		}
		// Last resort: shrink dimensions so cloud sync never silently drops it.
		if (isBloatedWallpaper(compressed)) {
			compressed = encodeWallpaper(img, Math.round(maxWidth * 0.7), Math.round(maxHeight * 0.7), 0.70);
		}
		if (isBloatedWallpaper(compressed)) {
			throw new Error(`Wallpaper still exceeds the ${WALLPAPER_SYNC_LIMIT / 1000}KB sync limit`);
		}
		return compressed;
	}

	async function handleWallpaperUpload(e: Event & { currentTarget: EventTarget & HTMLInputElement }) {
		const file = e.currentTarget.files?.[0];
		if (!file) return;
		
		if (file.type.startsWith('video/')) {
			if (file.size > 25 * 1024 * 1024) {
				celebration.set('⚠️ Live wallpaper video must be under 25MB.');
				return;
			}
			const reader = new FileReader();
			reader.onload = (event) => {
				const data = event.target?.result as string;
				updateTracker(s => { 
					s.ui.wallpaper = data; 
					s.ui.liveWallpaper = true;
					s.ui.ecoMode = false;
					if (s.ui.cosmetics?.wallpaper) delete s.ui.cosmetics.wallpaper;
					if (!s.ui.wallpaperHistory) s.ui.wallpaperHistory = [];
					if (!s.ui.wallpaperHistory.includes(data)) {
						s.ui.wallpaperHistory = [data, ...s.ui.wallpaperHistory].slice(0, 10);
					}
					syncThemeWallpaper(s);
				});
				celebration.set('Live wallpaper applied!');
			};
			reader.readAsDataURL(file);
			return;
		}

		try {
			const compressed = await compressWallpaper(file);
			updateTracker(s => { 
				s.ui.wallpaper = compressed; 
				s.ui.liveWallpaper = false;
				if (s.ui.cosmetics?.wallpaper) delete s.ui.cosmetics.wallpaper;
				if (!s.ui.wallpaperHistory) s.ui.wallpaperHistory = [];
				if (!s.ui.wallpaperHistory.includes(compressed)) {
					s.ui.wallpaperHistory = [compressed, ...s.ui.wallpaperHistory].slice(0, 10);
				}
				syncThemeWallpaper(s);
			});
			celebration.set('Custom wallpaper saved & ready for cloud sync');
		} catch (err) {
			console.warn('Wallpaper compression failed:', err);
			celebration.set('Could not compress that wallpaper. Try a smaller image.');
		}
	}


	$: if (typeof document !== 'undefined' && $tracker.meta?.name && $tracker.meta.name !== nameDraft.trim() && document.activeElement?.tagName !== 'INPUT') nameDraft = $tracker.meta.name;

	function commitName() { setProfileName(nameDraft.trim()); }
	function setTheme(id: ThemeId) {
		const preset = presetOf(id);
		updateTracker((s) => {
			s.theme = id;
			s.ui.accent = preset.accent;
			if (s.ui.cosmetics?.wallpaper) {
				delete s.ui.cosmetics.wallpaper;
			}
			s.ui.wallpaper = preset.wallpaper ? ('builtin:' + id) : null;
			s.ui.liveWallpaper = Boolean(preset.wallpaper?.endsWith('.mp4'));
			s.ui.ecoMode = false;
			syncThemeWallpaper(s);
		});
	}
	function setAccent(color: string) { updateTracker((s) => { s.ui.accent = color; }); }
	function setWallpaper(url: string | null) {
		const cleanUrl = url?.trim() || null;
		updateTracker(s => {
			if (!cleanUrl || cleanUrl === 'none') {
				s.ui.wallpaper = null;
				s.ui.liveWallpaper = false;
				if (s.ui.cosmetics?.wallpaper) delete s.ui.cosmetics.wallpaper;
				syncThemeWallpaper(s);
			} else {
				const isVid = isVideoWallpaper(cleanUrl);
				s.ui.wallpaper = cleanUrl;
				s.ui.liveWallpaper = isVid;
				s.ui.ecoMode = false;
				if (s.ui.cosmetics?.wallpaper) delete s.ui.cosmetics.wallpaper;
				if (!cleanUrl.startsWith('data:')) {
					if (!s.ui.wallpaperHistory) s.ui.wallpaperHistory = [];
					if (!s.ui.wallpaperHistory.includes(cleanUrl)) {
						s.ui.wallpaperHistory = [cleanUrl, ...s.ui.wallpaperHistory].slice(0, 10);
					}
				}
				syncThemeWallpaper(s);
			}
		});
		if (cleanUrl) {
			const isVid = isVideoWallpaper(cleanUrl);
			celebration.set(isVid ? 'Live video wallpaper applied!' : 'Wallpaper applied!');
		} else {
			celebration.set('Custom wallpaper cleared. Theme default active.');
		}
	}
	
	function removeWallpaperFromHistory(url: string) {
		updateTracker(s => {
			if (s.ui.wallpaperHistory) {
				s.ui.wallpaperHistory = s.ui.wallpaperHistory.filter(u => u !== url);
			}
			if (s.ui.wallpaper === url) {
				s.ui.wallpaper = null;
				s.ui.liveWallpaper = false;
				syncThemeWallpaper(s);
			}
		});
	}
	
	let urlDraft = '';
	$: if (typeof document !== 'undefined' && $tracker.ui.wallpaper && !isBuiltinWallpaper($tracker.ui.wallpaper) && !$tracker.ui.wallpaper.startsWith('data:')) {
		urlDraft = $tracker.ui.wallpaper;
	}

	$: activeWallpaperUrl = getActiveWallpaper($tracker.theme, $tracker.ui.wallpaper);
	$: activeIsVideo = isVideoWallpaper(activeWallpaperUrl);
	$: currentGlassStrength = $tracker.ui.glassStrength ?? 45;


	let analysisTimer: ReturnType<typeof setTimeout>;
	onDestroy(() => {
		clearTimeout(analysisTimer);
	});
	function analyzeWallpaper(url: string | null) {
		if (!url || isBuiltinWallpaper(url)) return;
		clearTimeout(analysisTimer);
		analysisTimer = setTimeout(async () => {
			try {
				const res = await analyzeWallpaperLuminance(url);
				const currentIsDark = isDarkTheme($tracker.theme);
				if (!res.isBright && !currentIsDark) {
					setTheme('dark');
					celebration.set('Auto-switched to Dark Theme for dark wallpaper!');
				} else if (res.isBright && currentIsDark) {
					setTheme('light');
					celebration.set('Auto-switched to Light Theme for light wallpaper!');
				}
			} catch (e) {
				console.error('Wallpaper analysis failed:', e);
			}
		}, 600);
	}

	$: if (browser && $tracker.ui.wallpaper) {
		analyzeWallpaper($tracker.ui.wallpaper);
	}


	function exportData() {
		const blob = new Blob([JSON.stringify($tracker, null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `btracker-backup-${todayKey()}.json`;
		a.click();
		URL.revokeObjectURL(url);
		celebration.set('Backup exported!');
	}

	function downloadFile(content: string, filename: string, mime: string) {
		const blob = new Blob([content], { type: `${mime};charset=utf-8` });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = filename;
		a.click();
		URL.revokeObjectURL(url);
	}

	function exportPracticeCsv() {
		downloadFile(exportQuestionsToCsv(), `btracker-questions-${todayKey()}.csv`, 'text/csv');
		celebration.set('Practice log exported as CSV!');
	}

	function exportTestsCsv() {
		downloadFile(exportTestsToCsv(), `btracker-tests-${todayKey()}.csv`, 'text/csv');
		celebration.set('BTest results exported as CSV!');
	}

	function importData(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		const reader = new FileReader();
		reader.onload = async () => {
			input.value = '';
			let parsed: any;
			try {
				parsed = JSON.parse(String(reader.result));
			} catch {
				celebration.set('Invalid JSON file format');
				return;
			}

			if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
				celebration.set('Backup file does not contain valid tracker data');
				return;
			}

			// Ensure all core array collections are strictly initialized as arrays
			parsed.todos = Array.isArray(parsed.todos) ? parsed.todos : [];
			parsed.h = Array.isArray(parsed.h) ? parsed.h : [];
			parsed.hd = Array.isArray(parsed.hd) ? parsed.hd : [];
			parsed.log = Array.isArray(parsed.log) ? parsed.log : [];
			parsed.sess = Array.isArray(parsed.sess) ? parsed.sess : [];
			parsed.mocks = Array.isArray(parsed.mocks) ? parsed.mocks : [];
			parsed.flashcards = Array.isArray(parsed.flashcards) ? parsed.flashcards : [];
			parsed.gt = Array.isArray(parsed.gt) ? parsed.gt : [];
			parsed.lib = Array.isArray(parsed.lib) ? parsed.lib : [];
			parsed.dl = Array.isArray(parsed.dl) ? parsed.dl : [];
			parsed.customReminders = Array.isArray(parsed.customReminders) ? parsed.customReminders : [];
			parsed.customFormulas = Array.isArray(parsed.customFormulas) ? parsed.customFormulas : [];
			parsed.mistakes = Array.isArray(parsed.mistakes) ? parsed.mistakes : [];
			parsed.meta ??= {};
			parsed.ui ??= {};

			try {
				await takeSnapshot($tracker, undefined, 'Pre-Import Backup');
				await captureRecoverySnapshot('Before importing a JSON backup');
				await Promise.all([loadSnapshots(), loadRecoveryMeta()]);
				replaceTracker(normalizeState({ ...createInitialTrackerState(), ...(parsed as Partial<TrackerState>) }));
				celebration.set('Backup restored! (Safety snapshot created)');
			} catch (err) {
				console.warn('Backup import failed:', err);
				celebration.set('Invalid backup file');
			}
		};
		reader.onerror = () => { input.value = ''; celebration.set('Could not read that file'); };
		reader.readAsText(file);
	}

	let snapshots: Omit<StateSnapshot, 'state'>[] = [];
	let snapshotLoading = false;
	let restoreConfirmSnap: Omit<StateSnapshot, 'state'> | null = null;

	let recoveryMeta: RecoverySnapshotMeta | null = null;
	let recoveryLoading = false;

	async function loadRecoveryMeta() {
		if (browser) recoveryMeta = await getRecoverySnapshotMeta();
	}

	async function handleRestoreRecovery() {
		recoveryLoading = true;
		try {
			const restored = await restoreRecoverySnapshot();
			celebration.set(restored ? 'Previous snapshot restored!' : 'No recovery snapshot found');
			await Promise.all([loadRecoveryMeta(), loadSnapshots()]);
		} finally {
			recoveryLoading = false;
		}
	}

	async function handleDismissRecovery() {
		await clearRecoverySnapshot();
		await loadRecoveryMeta();
		celebration.set('Recovery snapshot cleared');
	}

	async function loadSnapshots() {
		if (browser) snapshots = await listSnapshots();
	}

	async function handleCreateSnapshot() {
		snapshotLoading = true;
		try {
			await takeSnapshot($tracker, undefined, 'Manual');
			await loadSnapshots();
			celebration.set('Local Snapshot saved successfully!');
		} finally {
			snapshotLoading = false;
		}
	}

	async function handleRestoreSnapshot(snap: Omit<StateSnapshot, 'state'>) {
		const restored = await restoreSnapshot(snap.id);
		if (restored) {
			try {
				await takeSnapshot($tracker, undefined, 'Pre-Restore Backup');
				await loadSnapshots();
			} catch (e) {
				console.warn('Safety snapshot failed before restore:', e);
			}
			replaceTracker(normalizeState(restored));
			restoreConfirmSnap = null;
			celebration.set(`Restored snapshot from ${snap.label}!`);
		}
	}

	async function handleDeleteSnapshot(id: string) {
		await deleteSnapshot(id);
		await loadSnapshots();
	}

	// The color value is applied after mount only: Svelte hydration strips SSR value
	// attributes, and stripping one from a color input makes the browser sanitize the
	// empty default (invalid for type="color") and log a warning.
	let accentPickerReady = false;

	onMount(() => {
		void loadSnapshots();
		void loadRecoveryMeta();
		accentPickerReady = true;

		// Support direct shareable workspace links: /settings?workspace=BTWS1-...
		const params = new URLSearchParams(window.location.search);
		const rawTpl = params.get('workspace');
		if (rawTpl) {
			const res = decodeWorkspaceTemplate(rawTpl);
			if (res.ok) {
				updateTracker((s) => {
					applyCustomWorkspace(s, res.draft, { replaceDashboard: true });
				});
				celebration.set(res.name ? `Applied shared template "${res.name}"!` : 'Applied shared workspace template!');
			} else {
				celebration.set(res.error);
			}
			params.delete('workspace');
			const clean = params.toString();
			window.history.replaceState({}, '', `${window.location.pathname}${clean ? `?${clean}` : ''}`);
		}
	});

	let legacyCode = '';
	let legacyError = '';

	async function loadCodeFile(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		legacyError = '';
		try {
			legacyCode = await file.text();
		} catch {
			input.value = '';
			legacyError = 'Could not read that file — pick it again, or paste the code instead.';
			return;
		}
		input.value = '';
		if (!legacyCode.trim()) {
			legacyError = 'That file is empty — pick the .txt the old tracker downloaded.';
			return;
		}
		importCode();
	}

	async function importCode() {
		legacyError = '';
		try {
			const input = legacyCode.trim();
			// Saved .txt files can carry wrapper text or NUL bytes (UTF-16 re-saves),
			// so find the "JEE-" marker instead of trusting the first characters.
			const compact = input.replaceAll(/[\s\u0000]+/g, '');
			const jeeAt = compact.startsWith('{') ? -1 : compact.indexOf('JEE-');
			let next: TrackerState;
			if (jeeAt >= 0) {
				// Old save codes predate the library, todos, reflections, sessions and
				// profile — keep whatever this app already holds in those sections.
				next = {
					...importLegacyCode(compact.slice(jeeAt)),
					ui: $tracker.ui, meta: $tracker.meta, lib: $tracker.lib,
					gt: $tracker.gt, todos: $tracker.todos, deletedTodos: $tracker.deletedTodos, chapterGrids: $tracker.chapterGrids, refl: $tracker.refl, sess: $tracker.sess
				};
			} else {
				next = mergeImportedProgress(parseImportedProgress<Partial<TrackerState>>(input), $tracker);
			}
			await takeSnapshot($tracker, undefined, 'Pre-Import Backup');
			await captureRecoverySnapshot('Before importing old tracker progress');
			await Promise.all([loadSnapshots(), loadRecoveryMeta()]);
			replaceTracker(normalizeState(next));
			legacyCode = '';
			celebration.set('Progress imported from old tracker! (Safety snapshot created)');
		} catch (error) {
			legacyError = error instanceof Error ? error.message : 'Import failed.';
		}
	}

	async function clearAll() {
		try {
			await takeSnapshot($tracker, undefined, 'Pre-Reset Backup');
			await captureRecoverySnapshot('Before clearing all data');
			await Promise.all([loadSnapshots(), loadRecoveryMeta()]);
		} catch (e) {
			console.warn('Safety snapshot failed before clearAll:', e);
		}
		replaceTracker(createInitialTrackerState());
		confirmClear = false;
		celebration.set('All data cleared (Safety snapshot created)');
	}
</script>

<section class="settings">
	<header class="page-header">
		<div class="page-header-copy">
			<p class="page-eyebrow">Preferences &amp; Engine</p>
			<h1 class="page-title">Settings</h1>
			<p class="page-subtitle">Configure your profile, theme appearance, study flow, and data backups.</p>
		</div>
	</header>

	<div class="panels">
	<div class="settings-col">
		{#if sec.has('settings-profile')}
		<!-- 1. Profile -->
		<div class="panel" style:order={sec.orderOf('settings-profile')}>
			<h2><NavIcon name="settings" size={15} /> Profile</h2>
			<label class="field">
				<span>USERNAME</span>
				<input type="text" placeholder="Your name" bind:value={nameDraft} on:blur={commitName} />
			</label>
			<label class="field">
				<span>TARGET EXAM DATE</span>
				<input type="date" value={$tracker.meta.exam ?? ''} on:change={(e) => setExamDate(e.currentTarget.value || null)} />
			</label>
			{#if $tracker.meta.exam}
				<p class="hint">Countdown target: {longDateKey($tracker.meta.exam)} · exam at 09:00 AM.</p>
			{/if}
			<div class="row">
				<label class="field">
					<span>WEEKLY GOAL (H)</span>
					<input type="number" min="1" max="500" value={$tracker.meta.weekGoalH} on:change={(e) => setWeeklyGoalHours(Number(e.currentTarget.value))} />
				</label>
				<label class="field">
					<span>STREAK GOAL (H/DAY)</span>
					<input type="number" min="1" max="24" value={$tracker.meta.streakGoalH} on:change={(e) => setStreakGoalHours(Number(e.currentTarget.value))} />
				</label>
			</div>
			<div style="margin-top: 1.1rem; padding-top: 1rem; border-top: 1px solid var(--border-subtle); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.75rem;">
				<div>
					<b style="display: block; font-size: 0.88rem; color: var(--text-primary);">JEE Target Setup Wizard</b>
					<small style="color: var(--text-secondary); font-size: 0.74rem;">Re-run the full targets questionnaire (or type dev key: <code>targets</code>)</small>
				</div>
				<button type="button" class="btn accent" style="padding: 0.5rem 1rem; font-size: 0.8rem;" on:click={() => targetsModalOpen.set(true)}>
					<NavIcon name="target" size={14} /> Open Targets
				</button>
			</div>
		</div>
		{/if}

		{#if sec.has('settings-coaching')}
		<!-- 1b. Coaching Profile -->
		<div class="panel" style:order={sec.orderOf('settings-coaching')}>
			<h2><NavIcon name="library" size={15} /> Coaching Profile</h2>
			<p class="hint" style="margin-top: -.55rem;">Choose which Study Log you use. BT unlocks native module sync; every other institute gets the universal log.</p>

			<div class="coach-choice-grid">
				<button type="button" class="coach-choice" class:on={coachingTypeDraft === 'BT'} on:click={() => chooseCoaching('BT')}>
					<div class="coach-choice-head">
						<span class="coach-dot bt">BT</span>
						<span class="coach-tag">Native Module Sync</span>
					</div>
					<b>Bakliwal Tutorials</b>
					<small>Module → chapter → exercise with question-level tracking.</small>
				</button>
				<button type="button" class="coach-choice" class:on={coachingTypeDraft === 'GENERIC'} on:click={() => chooseCoaching('GENERIC')}>
					<div class="coach-choice-head">
						<span class="coach-dot generic">U</span>
						<span class="coach-tag subtle">Universal</span>
					</div>
					<b>Other institute / self-study</b>
					<small>Log modules, DPPs, PYQs, books and tests by chapter.</small>
				</button>
			</div>

			{#if coachingTypeDraft === 'GENERIC'}
				<div class="coach-presets">
					{#each COACHING_PRESETS as preset}
						<button type="button" class="coach-preset" class:on={coachingNameDraft === preset} on:click={() => pickCoachingPreset(preset)}>
							{preset}
						</button>
					{/each}
				</div>
				<label class="field" style="margin-top: .8rem;">
					<span>INSTITUTE NAME</span>
					<input
						type="text"
						bind:value={coachingNameDraft}
						on:input={() => (coachingDirty = true)}
						placeholder="e.g. Allen, Resonance, Self-Study"
					/>
				</label>
			{/if}

			<button type="button" class="btn accent" style="margin-top: .4rem;" disabled={!coachingDirty} on:click={saveCoachingProfile}>
				<NavIcon name="save" size={14} /> Save Coaching Profile
			</button>
		</div>
		{/if}

		{#if sec.has('settings-appearance')}
		<!-- 2. Appearance -->
		<div class="panel" style:order={sec.orderOf('settings-appearance')}>
			<h2><NavIcon name="palette" size={15} /> Appearance</h2>
			
			<div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.5rem;">
				<p class="label" style="margin: 0;">ACCENT COLOR</p>
				<span style="font-size: 0.75rem; font-weight: 700; color: var(--accent); background: color-mix(in srgb, var(--accent) 15%, transparent); padding: 0.2rem 0.6rem; border-radius: 99px;">Preview</span>
			</div>
			<div class="swatches">
				{#each ACCENTS as color, i (i)}
					<button type="button" class="swatch" class:on={$tracker.ui.accent === color} style="background: {color}" aria-label="Accent {color}" on:click={() => setAccent(color)}></button>
				{/each}
				<label class="swatch custom" title="Custom color">
					<input type="color" value={accentPickerReady ? (/^#[0-9a-f]{6}$/i.test($tracker.ui.accent || '') ? $tracker.ui.accent : '#6d5dfc') : undefined} on:input={(e) => setAccent(e.currentTarget.value)} />
				</label>
			</div>

			<div class="theme-header-row">
				<p class="label" style="margin: 0;">THEME</p>
				<button type="button" class="btn-theme-gear" id="cosmetics" title="Cosmetics Loadout" on:click={() => (cosmeticsModalOpen = true)}>
					<NavIcon name="sparkles" size={13} />
					<span>Customize Loadout</span>
				</button>
			</div>
			<div class="themes">
				{#each THEMES as t, i (i)}
					{@const usable = canUseTheme(t.id, $unlockCtx)}
					<button type="button"
						class="theme {usable ? '' : 'locked'} {t.unlock && usable ? 'tier-unlocked' : ''}"
						class:on={$tracker.theme === t.id}
						on:click={() => handleThemeClick(t)}>
						<span class="theme-top">
							{#if !usable}<NavIcon name="lock" size={14} />
							{:else if t.unlock}<NavIcon name="sparkles" size={14} />
							{:else}<NavIcon name={t.dark ? 'moon' : 'sun'} size={14} />{/if}
							{t.label}
						</span>
						{#if t.unlock && !usable}
							<span class="unlock-track"><i style="width: {Math.round(reqProgress(t.unlock, $unlockCtx) * 100)}%"></i></span>
							<small class="unlock-copy">{reqStatus(t.unlock, $unlockCtx)}{t.unlock.kind === 'subject' ? ` · ${t.unlock.sub === 'P' ? 'Physics' : t.unlock.sub === 'C' ? 'Chemistry' : 'Maths'}` : ''}</small>
						{/if}
					</button>
				{/each}
			</div>

			<div class="prestige-chamber">
				<div class="prestige-head">
					<div class="prestige-title-group">
						<span class="prestige-eyebrow">COMPETITIVE PRESTIGE LADDER</span>
						<div class="prestige-stars-row">
							<span class="prestige-star-badge">
								★ {stars > 0 ? (stars > 3 ? `Prestige ${stars}` : '★'.repeat(stars)) : 'Prestige Level 0'}
							</span>
							{#if stars > 0}
								<small class="ascension-count-pill">{stars} Ascension{stars > 1 ? 's' : ''} Achieved</small>
							{/if}
						</div>
					</div>
					{#if canAscendNow}
						<button type="button" class="btn-ascend glowing" on:click={() => (ascendModalOpen = true)}>
							<NavIcon name="sparkles" size={13} />
							<span>Ascend Now ★</span>
						</button>
					{/if}
				</div>

				<p class="prestige-desc">
					Reach <strong>God Tier (1,600+ Elo)</strong> to Ascend. Ascending awards a permanent Prestige Star (★), locks in your peak rating forever, permanently unlocks the <em>Celestial Prestige</em> theme &amp; cosmetics, and resets the seasonal ladder back to Bronze so you can climb again.
				</p>

				<div class="prestige-caution-box">
					<span class="caution-icon"><NavIcon name="alert" size={14} /></span>
					<div class="caution-copy">
						<b>Caution: Seasonal Rating Reset</b>
						<small>Ascending resets your seasonal ladder rating back to 300 Elo (Bronze) to begin climbing for your next star. Your 1,600+ peak Elo and God Mode remain unlocked forever.</small>
					</div>
				</div>

				<div class="prestige-progress-wrap">
					<div class="prestige-progress-bar">
						<div class="prestige-progress-fill" style="width: {Math.min(100, (currentTierElo / 1600) * 100)}%"></div>
					</div>
					<div class="prestige-progress-labels">
						<span>Current: <strong>{currentTierElo} Elo</strong> ({currentTier.name})</span>
						<span>Ascension Gate: <strong>1,600 Elo</strong> (God Tier)</span>
					</div>
				</div>

				{#if canAscendNow}
					<div class="ascend-ready-banner">
						<span>✨ You have reached God Tier ({currentTierElo} Elo)! Ready to Ascend to Prestige ★{stars + 1}?</span>
					</div>
				{/if}
			</div>

			<label class="check">
				<input type="checkbox" class="ios-switch" checked={$tracker.ui.reducedMotion} on:change={(e) => { const v = e.currentTarget.checked; updateTracker((s) => { s.ui.reducedMotion = v; }); }} />
				<span>Reduce motion</span>
				<small>Tones down transitions and animations.</small>
			</label>
		</div>
		{/if}

		{#if sec.has('settings-wallpaper')}
		<!-- 3. Wallpaper & Glass -->
		<div class="panel" style:order={sec.orderOf('settings-wallpaper')}>
			<h2><NavIcon name="tv" size={15} /> Wallpaper & Glass</h2>

			<p class="muted">Add a background image URL, or upload one from your computer. Works best with abstract or aesthetic backgrounds.</p>

			<label class="check" style="margin-bottom: 0.75rem;">
				<input
					type="checkbox"
					class="ios-switch"
					checked={resolveLiveWallpaper($tracker.ui.liveWallpaper)}
					on:change={(e) => {
						const checked = e.currentTarget.checked;
						updateTracker((s) => {
							s.ui.liveWallpaper = checked;
							if (checked) s.ui.ecoMode = false;
							syncThemeWallpaper(s);
						});
						celebration.set(checked ? 'Live wallpapers enabled.' : 'Live wallpapers disabled (lightweight mode).');
					}}
				/>
				<span>
					<strong>Live Video Wallpapers</strong><br/>
					Enable dynamic animated video wallpapers. Default: On. Turn this off to keep the app lightweight on slower devices or mobile data.
				</span>
			</label>

			<label class="check" style="margin-bottom: 0.75rem;">
				<input
					type="checkbox"
					class="ios-switch"
					checked={resolveEcoMode($tracker.ui.ecoMode)}
					on:change={(e) => {
						const checked = e.currentTarget.checked;
						updateTracker((s) => { s.ui.ecoMode = checked; });
						celebration.set(checked ? 'Eco Mode active (Battery saver & smooth 60fps).' : 'Eco Mode disabled (Full effects).');
					}}
				/>
				<span>
					<strong>Eco Mode (Battery Saver)</strong><br/>
					Pauses aurora drift and heavy glass blurs for peak speed and battery efficiency. Default: Off.
				</span>
			</label>

			<label class="check" style="margin-bottom: 1.1rem;">
				<input
					type="checkbox"
					class="ios-switch"
					checked={resolveCursorHalo($tracker.ui.cursorHalo)}
					on:change={(e) => {
						const checked = e.currentTarget.checked;
						updateTracker((s) => {
							s.ui.cursorHalo = checked;
							s.ui.workspaceUpdatedAt = Date.now();
						});
						void flushSave();
						celebration.set(checked ? 'Cursor halo glow enabled across widgets and pages.' : 'Cursor halo glow turned off.');
					}}
				/>
				<span>
					<strong>Cursor Halo Glow</strong><br/>
					Soft accent halo that follows your cursor across widgets, cards, and pages on desktop. Default: Off.
				</span>
			</label>

			<label class="check" style="margin-bottom: 1.1rem;">
				<input
					type="checkbox"
					class="ios-switch"
					checked={Boolean($tracker.ui.followOsTheme)}
					on:change={(e) => {
						const checked = e.currentTarget.checked;
						updateTracker((s) => {
							s.ui.followOsTheme = checked;
							if (checked && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
								const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
								if (isDarkTheme(s.theme) !== prefersDark) {
									s.theme = prefersDark ? 'dark' : 'light';
								}
							}
							s.ui.workspaceUpdatedAt = Date.now();
						});
						void flushSave();
						celebration.set(checked ? 'Theme now follows OS dark/light mode.' : 'OS theme sync turned off.');
					}}
				/>
				<span>
					<strong>Follow OS Dark/Light Mode</strong><br/>
					Automatically switches between light and dark themes when macOS, Windows, or mobile appearance changes. Default: Off.
				</span>
			</label>
			
			<!-- Live Wallpaper & Glass Real-time Preview -->
			<div class="wallpaper-live-preview-box">
				<div class="preview-media-layer">
					{#if activeWallpaperUrl}
						{#if activeIsVideo}
							<video class="preview-media" src={activeWallpaperUrl} autoplay loop muted playsinline></video>
						{:else}
							<div class="preview-media static-preview" style="background: {wallpaperCss(activeWallpaperUrl)}; background-size: cover; background-position: center;"></div>
						{/if}
					{:else}
						<div class="preview-media default-theme-preview" style="background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 15%, #0d0c15) 0%, #08070d 100%);"></div>
					{/if}
				</div>
				<div class="preview-glass-card" style="background: color-mix(in srgb, var(--surface-panel, #121020), transparent {100 - currentGlassStrength}%); backdrop-filter: blur({Math.max(0, (currentGlassStrength / 45) * 16)}px); -webkit-backdrop-filter: blur({Math.max(0, (currentGlassStrength / 45) * 16)}px);">
					<div class="preview-glass-header">
						<span class="preview-glass-dot" style="background: var(--accent);"></span>
						<b>Live Glass Preview ({currentGlassStrength}%)</b>
					</div>
					<div class="preview-glass-badges">
						{#if activeIsVideo}
							<span class="preview-badge live"><NavIcon name="play" size={11} /> Live Video</span>
						{:else if activeWallpaperUrl}
							<span class="preview-badge static"><NavIcon name="layers" size={11} /> Custom Static</span>
						{:else}
							<span class="preview-badge default">Theme Default</span>
						{/if}
					</div>
				</div>
			</div>

			<div class="wallpaper-input-row">
				<input
					type="url"
					placeholder="https://example.com/wallpaper.jpg or .mp4"
					class="input"
					style="margin-bottom: 0; flex: 1;"
					bind:value={urlDraft}
					on:keydown={(e) => {
						if (e.key === 'Enter') {
							e.preventDefault();
							if (urlDraft.trim()) setWallpaper(urlDraft.trim());
						}
					}}
				/>
				{#if urlDraft.trim() && urlDraft.trim() !== ($tracker.ui.wallpaper || '')}
					<button
						type="button"
						class="btn solid wp-action-btn"
						on:click={() => setWallpaper(urlDraft.trim())}
					>
						Apply
					</button>
				{/if}
				<label class="btn solid wp-action-btn" style="white-space: nowrap; cursor: pointer; flex-shrink: 0; display: flex; align-items: center; gap: 0.4rem;">
					<NavIcon name="plus" size={15} /> Upload
					<input type="file" accept="image/*, video/mp4, video/webm" style="display: none;" on:change={handleWallpaperUpload} />
				</label>
				{#if $tracker.ui.wallpaper && !isBuiltinWallpaper($tracker.ui.wallpaper)}
					<button
						type="button"
						class="btn ghost danger"
						style="padding: 0 .6rem;"
						title="Clear custom wallpaper"
						aria-label="Remove wallpaper"
						on:click={() => { setWallpaper(null); urlDraft = ''; }}
					>
						<NavIcon name="trash" size={15} />
					</button>
				{/if}
			</div>

			{#if $tracker.ui.wallpaperHistory && $tracker.ui.wallpaperHistory.length > 0}
				<div class="wallpaper-history-wrap">
					<div class="wallpaper-history-header">
						<span class="label" style="margin: 0;">SAVED WALLPAPERS</span>
						<span class="muted" style="font-size: 0.72rem;">{$tracker.ui.wallpaperHistory.length} in history</span>
					</div>
					<div class="wallpaper-history">
						{#each $tracker.ui.wallpaperHistory as wp, i (i)}
							{@const isVideo = isVideoWallpaper(wp)}
							<div
								class="hist-item"
								class:active={$tracker.ui.wallpaper === wp}
								on:click={() => setWallpaper(wp)}
								on:keydown={(e) => e.key === 'Enter' && setWallpaper(wp)}
								tabindex="0"
								role="button"
								title="Click to apply wallpaper"
							>
								{#if isVideo}
									<video class="thumb video-thumb" src={wp} muted loop autoplay playsinline></video>
									<span class="hist-badge-pill"><NavIcon name="play" size={9} /></span>
								{:else}
									<div class="thumb" style="background-image: {wallpaperCss(wp)}; background-size: cover; background-position: center;"></div>
								{/if}
								<button
									type="button"
									class="del-btn"
									title="Remove from history"
									on:click|stopPropagation={() => removeWallpaperFromHistory(wp)}
								>
									<NavIcon name="x" size={10} />
								</button>
							</div>
						{/each}
					</div>
				</div>
			{/if}

			<div style="margin-top: 1.2rem;">
				<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.4rem;">
					<p class="label" style="margin: 0;">GLASS STRENGTH</p>
					<span style="font-size: 0.75rem; color: var(--text-secondary); font-weight: 700;">{$tracker.ui.glassStrength ?? 45}%</span>
				</div>
				<input 
					type="range" 
					class="ios-range"
					aria-label="Glass strength"
					min="0" 
					max="100" 
					value={($tracker.ui.glassStrength ?? 45)} 
					on:input={(e) => {
						const val = parseInt(e.currentTarget.value);
						updateTracker(s => { s.ui.glassStrength = val; });
					}}
					style="width: 100%; --range-fill: {$tracker.ui.glassStrength ?? 45}%;"
				/>
				<p class="muted" style="margin-top: 0.3rem;">0% is fully solid; 100% is maximum glass.</p>
			</div>

			<!-- Apple VisionOS / Smoked Acrylic Lighting (Phase 2) -->
			<div class="vision-feature-card" style="margin-top: 1.25rem;">
				<div class="vision-feature-head">
					<span class="vision-pill">PHASE 2 ACTIVE</span>
					<p class="label" style="margin: 0; display: inline-flex; align-items: center; gap: 0.35rem;">
						✨ Apple VisionOS Smoked Glass & Specular Glow
					</p>
				</div>
				<p class="muted" style="margin: 0.35rem 0 0; font-size: 0.76rem; line-height: 1.5;">
					Multi-layer smoked acrylic with precision chamfered inner bevels and real-time interactive cursor beam tracking across cards.
				</p>
			</div>
		</div>
		{/if}
	</div>

	<div class="settings-col">
		{#if sec.has('settings-study-flow')}
		<!-- Study Flow & Experience Mode -->
		<div class="panel" style:order={sec.orderOf('settings-study-flow')}>
			<h2><NavIcon name="target" size={15} /> Study Flow &amp; Feature Experience</h2>
			<p class="muted">Tailor BTracker to your study priority. Adapts your sidebar, phone bottom bar, and home bento widgets automatically.</p>
			<div class="study-flow-settings-grid">
				{#each STUDY_FLOW_OPTIONS as opt (opt.id)}
					<div
						role="button"
						tabindex="0"
						class="flow-setting-card"
						class:on={($tracker.ui?.studyFlowMode || 'all-features') === opt.id}
						on:click={() => setStudyFlow(opt.id)}
						on:keydown={(e) => {
							if (e.key === 'Enter' || e.key === ' ') {
								e.preventDefault();
								setStudyFlow(opt.id);
							}
						}}
					>
						<div class="flow-card-head">
							<span class="flow-emoji">{opt.emoji}</span>
							<div class="flow-meta">
								<div class="flow-title-row">
									<span class="flow-name">{opt.title}</span>
									<span class="flow-badge" class:active-badge={($tracker.ui?.studyFlowMode || 'all-features') === opt.id}>{opt.badge}</span>
								</div>
								<p class="flow-desc">{opt.desc}</p>
							</div>
						</div>
						<div class="flow-card-foot">
							{#if ($tracker.ui?.studyFlowMode || 'all-features') === opt.id}
								<span class="active-tag"><NavIcon name="check" size={12} /> Active Experience</span>
							{:else}
								<span class="switch-tag">Switch Mode →</span>
							{/if}
						</div>
					</div>
				{/each}
			</div>

			<div
				class="flow-setting-card custom-workspace-card"
				class:on={$tracker.ui?.studyFlowMode === 'custom'}
				style="margin-top: 0.75rem;"
			>
				<div class="flow-card-head">
					<span class="flow-emoji">🧩</span>
					<div class="flow-meta">
						<div class="flow-title-row">
							<span class="flow-name">Build Your Own Workspace</span>
							<span class="flow-badge" class:active-badge={$tracker.ui?.studyFlowMode === 'custom'}>Custom</span>
						</div>
						<p class="flow-desc">
							Skip the presets. Pick exactly which pages live in your sidebar, arrange their order, and choose the widgets on your home canvas — then refine everything in Bento Studio.
						</p>
					</div>
				</div>
				<div class="flow-card-foot custom-workspace-foot">
					{#if $tracker.ui?.studyFlowMode === 'custom'}
						<span class="active-tag"><NavIcon name="check" size={12} /> Custom Workspace Active</span>
					{:else}
						<span class="flow-desc">Make BTracker fit the way you actually study.</span>
					{/if}
					<button
						type="button"
						class="btn accent workspace-open-btn"
						on:click={() => (workspaceBuilderOpen = true)}
					>
						<NavIcon name="sliders" size={13} />
						<span>{$tracker.ui?.studyFlowMode === 'custom' ? 'Edit Workspace' : 'Open Workspace Builder'}</span>
					</button>
				</div>
			</div>
		</div>
		{/if}

		<!-- Notion-style Workspace Gallery (lives inside Settings only) -->
		<WorkspaceGallery
			bind:this={galleryRef}
			on:apply={(e) => applyGalleryTemplate(e.detail.template.title, e.detail.draft, false)}
			on:customize={(e) => applyGalleryTemplate(e.detail.template.title, e.detail.draft, true)}
			on:publish={handleOpenPublishGallery}
		/>

		{#if sec.has('settings-dashboard-layout')}
		<!-- 4. Dashboard Layout -->
		<div class="panel" style:order={sec.orderOf('settings-dashboard-layout')}>
			<h2><NavIcon name="grid" size={15} /> Dashboard Layout</h2>
			<p class="muted">Choose your preferred workspace structure. Switches instantaneously without disrupting active timers or tasks.</p>
			<div class="layout-grid">
				{#each LAYOUT_OPTIONS as opt (opt.id)}
					<div
						role="button"
						tabindex="0"
						class="layout-card"
						class:on={($tracker.ui?.dashboardLayout || 'default') === opt.id}
						on:click={() => setLayout(opt.id)}
						on:keydown={(e) => {
							if (e.key === 'Enter' || e.key === ' ') {
								e.preventDefault();
								setLayout(opt.id);
							}
						}}
					>
						<div class="layout-wireframe wireframe-{opt.id}">
							{#if opt.id === 'default'}
								<div class="wf-col wf-col-main"></div>
								<div class="wf-col wf-col-side"></div>
							{:else if opt.id === 'minimalist'}
								<div class="wf-topbar"></div>
								<div class="wf-row">
									<div class="wf-cell"></div>
									<div class="wf-cell"></div>
								</div>
								<div class="wf-bottombar"></div>
							{:else if opt.id === 'focus'}
								<div class="wf-row wf-focus-row">
									<div class="wf-hero"></div>
									<div class="wf-rail">
										<div></div>
										<div></div>
									</div>
								</div>
							{/if}
						</div>
						<div class="layout-card-info">
							<div class="layout-card-title">
								<span class="layout-name">{opt.label}</span>
								{#if ($tracker.ui?.dashboardLayout || 'default') === opt.id}
									<span class="layout-active-badge">Active</span>
								{/if}
							</div>
							<p class="layout-desc">{opt.desc}</p>
							<div class="layout-card-actions">
								<button
									type="button"
									class="btn-card-preview"
									title="Live Preview of {opt.label} Layout"
									on:click|stopPropagation={() => openLayoutPreview(opt.id)}
								>
									<NavIcon name="tv" size={12} />
									<span>Preview</span>
								</button>
								<button
									type="button"
									class="btn-card-customize"
									title="Customize {opt.label} Layout"
									on:click|stopPropagation={() => customizePremadeLayout(opt.id)}
								>
									<NavIcon name="sliders" size={12} />
									<span>Customize</span>
								</button>
							</div>
						</div>
					</div>
				{/each}
			</div>

			<div
				class="sidebar-edit-card custom-layout-card"
				class:on={$tracker.ui?.dashboardLayout === 'custom'}
				style="margin-top: 1rem;"
			>
				<div class="sidebar-edit-row">
					<div class="sidebar-edit-copy">
						<div class="custom-layout-title-row">
							<b>Custom Home Layout</b>
							{#if $tracker.ui?.dashboardLayout === 'custom'}
								<span class="layout-active-badge">Active</span>
							{/if}
						</div>
						<small>Design your own workspace: choose sidebar pages, sidebar count, and the exact widgets on your home canvas — or fine-tune a blank Bento board.</small>
					</div>
					<div class="sidebar-edit-actions">
						{#if $tracker.ui?.dashboardLayout !== 'custom' && $tracker.ui?.dashboard?.customized}
							<button
								type="button"
								class="btn"
								on:click={() => setLayout('custom')}
							>
								Use Custom
							</button>
						{/if}
						<button
							type="button"
							class="btn accent"
							on:click={() => (workspaceBuilderOpen = true)}
						>
							<NavIcon name="sliders" size={13} />
							<span>Workspace Builder</span>
						</button>
						<button
							type="button"
							class="btn"
							style="display: inline-flex; align-items: center; gap: 0.4rem;"
							on:click={startCustomHomeLayout}
						>
							<NavIcon name="edit" size={13} />
							<span>{$tracker.ui?.dashboardLayout === 'custom' ? 'Open Bento Editor' : 'Customize Home Layout'}</span>
						</button>
					</div>
				</div>
			</div>
		</div>
		{/if}

		<!-- 4b. Sidebar & Navigation -->
		<div class="panel" style:order={sec.orderOf('settings-workspace')}>
			<h2><NavIcon name="sliders" size={15} /> Sidebar &amp; Navigation</h2>
			<p class="muted only-desktop">Click <strong>Edit size</strong>, then drag the sidebar's right edge (or use ← →). Drag any menu item up or down to reorder. Changes apply instantly.</p>
			<p class="muted only-mobile">Sidebar resizing and drag-to-reorder are desktop features. The resets below work everywhere.</p>
			<div class="sidebar-edit-card">
				<div class="sidebar-edit-row">
					<div class="sidebar-edit-copy">
						<b>Sidebar pages</b>
						<small>
							{visibleNavCount} of {ALL_NAV_HREFS.length} pages shown{hiddenNavCount ? ` · ${hiddenNavCount} hidden` : ' · all visible'}
						</small>
					</div>
					<div class="sidebar-edit-actions">
						<button
							type="button"
							class="btn"
							on:click={() => (workspaceBuilderOpen = true)}
						>Customize pages</button>
						<button
							type="button"
							class="btn"
							disabled={!hiddenNavCount}
							on:click={() => updateTracker(s => { delete s.ui.hiddenNav; })}
						>Show all</button>
					</div>
				</div>
				<div class="sidebar-edit-row">
					<div class="sidebar-edit-copy">
						<b>Sidebar width</b>
						<small class="only-desktop">
							{$tracker.ui?.sidebarWidth ? `Custom — ${$tracker.ui.sidebarWidth}px` : 'Auto — responsive 250–300px'}
							{$sidebarResizeMode ? '· drag the highlighted edge' : '· not editable until you click Edit size'}
						</small>
						<small class="only-mobile">
							{$tracker.ui?.sidebarWidth ? `Custom — ${$tracker.ui.sidebarWidth}px` : 'Auto — responsive 250–300px'}
							· editable on desktop
						</small>
					</div>
					<div class="sidebar-edit-actions">
						<button
							type="button"
							class="btn edit-size-btn"
							class:active={$sidebarResizeMode}
							aria-pressed={$sidebarResizeMode}
							disabled={$tracker.ui.sidebarCollapsed ?? false}
							on:click={() => sidebarResizeMode.update((v) => !v)}
						>{$sidebarResizeMode ? 'Done' : 'Edit size'}</button>
						<button
							type="button"
							class="btn"
							disabled={!$tracker.ui?.sidebarWidth}
							on:click={() => { sidebarResizeMode.set(false); updateTracker(s => { delete s.ui.sidebarWidth; }); }}
						>Reset</button>
					</div>
				</div>
				<div class="sidebar-edit-row">
					<div class="sidebar-edit-copy">
						<b>Menu order</b>
						<small class="only-desktop">
							{$tracker.ui?.navOrder?.length ? 'Custom order saved' : 'Default order'}
							· drag nav items in the sidebar to reorder
						</small>
						<small class="only-mobile">
							{$tracker.ui?.navOrder?.length ? 'Custom order saved' : 'Default order'}
							· reorderable on desktop
						</small>
					</div>
					<div class="sidebar-edit-actions">
						<button
							type="button"
							class="btn"
							disabled={!$tracker.ui?.navOrder?.length}
							on:click={() => updateTracker(s => { delete s.ui.navOrder; })}
						>Reset</button>
					</div>
				</div>
			</div>
			<label class="check" style="margin-top: 1rem;">
				<input
					type="checkbox"
					class="ios-switch"
					checked={$tracker.ui.sidebarCollapsed ?? false}
					on:change={(e) => updateTracker(s => { s.ui.sidebarCollapsed = e.currentTarget.checked; })}
				/>
				<span><strong>Collapse sidebar to icon rail</strong><br/>Remembers your choice and syncs across devices. Toggle anytime with the chevron on the sidebar.</span>
			</label>
		</div>

		{#if sec.has('settings-feedback')}
		<!-- 5. Feedback & Feel -->
		<div class="panel" style:order={sec.orderOf('settings-feedback')}>
			<h2><NavIcon name="bolt" size={15} /> Feedback & Feel</h2>
			<p class="sub">Native app interactions and feedback.</p>
			<label class="check">
				<input type="checkbox" class="ios-switch" checked={$tracker.ui.haptics ?? true} on:change={(e) => updateTracker(s => { s.ui.haptics = e.currentTarget.checked; })} />
				<span><strong>Haptic Feedback</strong><br/>Physical vibrations on mobile devices</span>
			</label>
			<label class="check">
				<input type="checkbox" class="ios-switch" checked={$tracker.ui.sounds ?? true} on:change={(e) => updateTracker(s => { s.ui.sounds = e.currentTarget.checked; })} />
				<span><strong>Micro-Sounds</strong><br/>Subtle UI audio pops and clicks</span>
			</label>
		</div>
		{/if}

		<!-- 5b. Leaderboard & Privacy -->
		<div class="panel" style:order={sec.orderOf('settings-feedback') + 0.5}>
			<h2><NavIcon name="trophy" size={15} /> Leaderboard &amp; Privacy</h2>
			<p class="sub">Opt-in by default with server-verified focus hours and healthy 10h/day caps. Turn off anytime for Ghost Mode.</p>
			<label class="check" style="margin-bottom: 0.75rem;">
				<input
					type="checkbox"
					class="ios-switch"
					checked={lbVisible}
					disabled={!$currentUser || lbSaving}
					on:change={(e) => toggleLeaderboardVisible(e.currentTarget.checked)}
				/>
				<span>
					<strong>Show on Leaderboard</strong><br/>
					{#if $currentUser}
						Display your handle and verified rankings on Overall and P/C/M boards.
					{:else}
						Sign in to appear on the leaderboard and track verified focus hours.
					{/if}
				</span>
			</label>
			{#if $currentUser}
				<div style="display:flex; gap:0.5rem; align-items:center; flex-wrap:wrap; margin-bottom:0.5rem;">
					<input
						type="text"
						bind:value={lbHandle}
						maxlength="28"
						placeholder="Public handle (e.g. Aarav_P)"
						aria-label="Leaderboard display name"
						style="flex:1 1 180px; min-width:0;"
					/>
					<button
						type="button"
						class="btn ghost"
						disabled={lbSaving || lbCleanHandle.length < 2}
						on:click={saveLeaderboardHandle}
					>
						Save handle
					</button>
				</div>
			{/if}
			<a href="/leaderboard" class="btn ghost" style="display:inline-flex; align-items:center; gap:0.4rem; margin-top:0.25rem;">
				<NavIcon name="trophy" size={14} />
				<span>Open Leaderboard</span>
			</a>
		</div>

		{#if sec.has('settings-pet')}
		<!-- 6. Focus Gamification: Evolvable Tamagotchi Companion -->
		<div class="panel" style:order={sec.orderOf('settings-pet')}>
			<h2><NavIcon name="brain" size={15} /> Evolvable Focus Companion (Tamagotchi)</h2>
			<p class="muted">Your companion evolves through 5 cosmic forms (Spark → Proto-Star → Pulsar → Quasar → Supernova) as you feed it focus hours. Its aura mutates based on the subject you study most this week, and it sleeps if you go 24 hours without studying.</p>
			
			<div class="pet-settings-card">
				<div class="pet-preview-stage">
					<FocusPetCompanion size="large" showStats={true} />
				</div>

				<div class="pet-form-picker">
					<span class="picker-label font-mono">CHOOSE BASE ESSENCE:</span>
					<div class="cos-grid">
						<button type="button" class="cos" class:on={($tracker.settings?.focusPet || 'orb') === 'orb'} on:click={() => updateTracker(s => { s.settings = s.settings || {}; s.settings.focusPet = 'orb'; })}>
							<span>Orb</span>
						</button>
						<button type="button" class="cos" class:on={$tracker.settings?.focusPet === 'crystal'} on:click={() => updateTracker(s => { s.settings = s.settings || {}; s.settings.focusPet = 'crystal'; })}>
							<span>Crystal</span>
						</button>
						<button type="button" class="cos" class:on={$tracker.settings?.focusPet === 'flame'} on:click={() => updateTracker(s => { s.settings = s.settings || {}; s.settings.focusPet = 'flame'; })}>
							<span>Flame</span>
						</button>
					</div>
				</div>
			</div>
		</div>
		{/if}

		{#if sec.has('settings-data')}
		<!-- 8. Data & Local Snapshot Vault -->
		<div class="panel" style:order={sec.orderOf('settings-data')}>
			<h2><NavIcon name="shield" size={15} /> Data</h2>
			<p class="muted">Everything lives locally in your browser (IndexedDB). Backups are plain JSON files.</p>
			<div class="data-actions">
				<button type="button" class="btn" on:click={exportData}><NavIcon name="download" size={14} /> Export backup</button>
				<div class="data-csv-row">
					<button type="button" class="btn" on:click={exportPracticeCsv}><NavIcon name="download" size={14} /> Export Practice Logs (CSV)</button>
					<button type="button" class="btn" on:click={exportTestsCsv}><NavIcon name="download" size={14} /> Export BTest Results (CSV)</button>
				</div>
				<label class="btn"><NavIcon name="save" size={14} /> Import backup<input type="file" accept="application/json,.json" hidden on:change={importData} /></label>
				<button type="button" class="btn danger" on:click={() => (confirmClear = true)}><NavIcon name="trash" size={14} /> Clear all data</button>
			</div>

			{#if recoveryMeta}
				<div class="recovery-row">
					<div class="recovery-copy">
						<span class="recovery-label font-mono">PREVIOUS SNAPSHOT</span>
						<small class="muted">
							{recoveryMeta.reason} · {new Date(recoveryMeta.timestamp).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
						</small>
					</div>
					<div class="recovery-actions">
						<button type="button" class="btn" disabled={recoveryLoading} on:click={handleRestoreRecovery}>
							<NavIcon name="history" size={14} /> {recoveryLoading ? 'Restoring...' : 'Restore Previous Snapshot'}
						</button>
						<button type="button" class="btn subtle" on:click={handleDismissRecovery}>Dismiss</button>
					</div>
				</div>
			{/if}

			<!-- Local Snapshot Vault -->
			<div class="snapshot-vault">
				<div class="vault-head">
					<div>
						<p class="label" style="margin: 0; display: flex; align-items: center; gap: 0.35rem;">
							<NavIcon name="shield" size={12} /> LOCAL SNAPSHOT VAULT
						</p>
						<p class="muted" style="margin: 0.2rem 0 0; font-size: 0.74rem;">
							Rolling restore points stored safely in IndexedDB.
						</p>
					</div>
					<button type="button" class="btn-snap-create" disabled={snapshotLoading} on:click={handleCreateSnapshot}>
						<NavIcon name="plus" size={12} /> {snapshotLoading ? 'Saving...' : 'New Snapshot'}
					</button>
				</div>

				{#if snapshots.length === 0}
					<div class="snap-empty">
						<span>No snapshots saved yet. Auto-snapshots are taken every 30 mins while studying.</span>
					</div>
				{:else}
					<div class="snap-list">
						{#each snapshots as snap (snap.id)}
							<div class="snap-row">
								<div class="snap-info">
									<div class="snap-top">
										<b>{snap.label}</b>
										<span class="snap-tag {snap.reason === 'Manual' ? 'manual' : 'auto'}">{snap.reason}</span>
									</div>
									<div class="snap-sub">
										<span>🎯 {snap.questionCount} Questions</span>
										{#if snap.testCount > 0}<span>• 📝 {snap.testCount} tests</span>{/if}
									</div>
								</div>
								<div class="snap-btns">
									<button type="button" class="btn-snap-restore" on:click={() => (restoreConfirmSnap = snap)}>
										<NavIcon name="history" size={12} /> Restore
									</button>
									<button type="button" class="btn-snap-del" title="Delete snapshot" on:click={() => handleDeleteSnapshot(snap.id)}>
										<NavIcon name="trash" size={12} />
									</button>
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>

			<p class="label legacy-label">IMPORT FROM OLD TRACKER</p>
			<p class="muted">Paste the export code from the old site (or open the .txt file it downloaded), then import. Matching sections — syllabus progress, homework, tests, notes, goals — replace the current ones; your profile, to-dos, reflections and sessions stay untouched.</p>
			<textarea
				class="code-area"
				rows="4"
				placeholder="Paste the old tracker's export code here…"
				bind:value={legacyCode}
				on:input={() => (legacyError = '')}
			></textarea>
			{#if legacyError}<p class="warn legacy-error">{legacyError}</p>{/if}
			<div class="legacy-actions">
				<label class="btn"><NavIcon name="save" size={14} /> Open a .txt file<input type="file" accept=".txt,text/plain" hidden on:change={loadCodeFile} /></label>
				<button type="button" class="btn accent" on:click={importCode}><NavIcon name="download" size={14} /> Import code</button>
			</div>
		</div>
		{/if}
	</div>
	</div>
</section>

<CosmeticsModal bind:open={cosmeticsModalOpen} />

<DashboardPreviewModal
	bind:open={layoutPreviewOpen}
	layout={previewLayout}
	on:select={(e: CustomEvent<DashboardLayout>) => setLayout(e.detail)}
/>

<WorkspaceBuilderModal bind:open={workspaceBuilderOpen} on:saved={handleWorkspaceSaved} />
<WorkspaceShareModal
	bind:open={publishModalOpen}
	draft={publishDraft}
	initialTab="publish"
	on:published={(e) => {
		galleryRef?.addPublishedTemplate(e.detail);
		celebration.set(`Published "${e.detail.title}" to Workspace Gallery!`);
	}}
	on:import={(e) => {
		applyGalleryTemplate(e.detail.name || 'Imported Template', e.detail.draft, false);
	}}
/>

<Modal bind:open={confirmClear} title="CLEAR ALL DATA?" width="420px">
	<p class="warn">This permanently deletes every session, task, goal, revision plan and test record from this browser. Export a backup first if you might want it later.</p>
	<svelte:fragment slot="footer">
		<button type="button" class="btn" on:click={() => (confirmClear = false)}>Cancel</button>
		<button type="button" class="btn danger" on:click={clearAll}>Delete everything</button>
	</svelte:fragment>
</Modal>

{#if restoreConfirmSnap}
	<Modal open={true} title="RESTORE LOCAL SNAPSHOT" width="440px" on:close={() => (restoreConfirmSnap = null)}>
		<p class="warn">Are you sure you want to restore to snapshot from <b>{restoreConfirmSnap.label}</b>?</p>
		<p class="muted" style="margin-top: 0.4rem;">This will load {restoreConfirmSnap.questionCount} questions and {restoreConfirmSnap.testCount} tests recorded at that point in time.</p>
		<svelte:fragment slot="footer">
			<button type="button" class="btn" on:click={() => (restoreConfirmSnap = null)}>Cancel</button>
			<button type="button" class="btn accent" on:click={() => restoreConfirmSnap && handleRestoreSnapshot(restoreConfirmSnap)}>Restore Now</button>
		</svelte:fragment>
	</Modal>
{/if}


<Modal bind:open={ascendModalOpen} title="ASCEND TO PRESTIGE ★" width="450px">
	<div style="text-align: center; padding: 0.6rem 0;">
		<div style="font-size: 2.8rem; line-height: 1; margin-bottom: 0.5rem; color: #ffd700; text-shadow: 0 0 18px rgba(255, 215, 0, 0.65);">★</div>
		<h3 style="margin: 0 0 0.4rem; font-size: 1.15rem; color: var(--text-primary);">Ascend to Prestige Level {stars + 1}</h3>
		<p style="color: var(--text-secondary); font-size: 0.8rem; line-height: 1.45; margin-bottom: 0.85rem;">
			Ascending awards you a permanent <strong>Prestige Star (★)</strong> and permanently unlocks the <strong>Celestial Prestige Theme</strong>, <strong>Celestial Prism FX</strong>, <strong>Orbit Timer Skin</strong>, and <strong>Ascended Titles</strong>.
		</p>
		
		<div class="modal-caution-card">
			<div class="modal-caution-header">
				<span class="warn-badge"><NavIcon name="alert" size={13} /></span>
				<b>IMPORTANT CAUTION: SEASONAL ELO RESET</b>
			</div>
			<p class="modal-caution-text">
				Your seasonal rating will <strong>immediately reset to 300 Elo (Bronze)</strong> to begin your climb toward Prestige ★{stars + 2}.
			</p>
			<ul class="modal-caution-checklist">
				<li><span class="chk-good">✓</span> <span><strong>God Mode Kept Forever:</strong> Your peak {Math.max(currentTierElo, $tracker.gamification?.peak?.tierElo ?? 0)} Elo is permanently recorded. You will never lose God Mode.</span></li>
				<li><span class="chk-good">✓</span> <span><strong>Prestige Star Earned:</strong> +1 star permanently shown in your profile and shareable report cards.</span></li>
				<li><span class="chk-warn">⚠️</span> <span><strong>Active Ladder Resets:</strong> Your live dashboard badge will start back at Bronze (300 Elo) for the new climb.</span></li>
			</ul>
		</div>
	</div>
	<svelte:fragment slot="footer">
		<button type="button" class="btn" on:click={() => (ascendModalOpen = false)}>Cancel</button>
		<button type="button" class="btn accent" on:click={handleAscend}>I Understand, Ascend ★</button>
	</svelte:fragment>
</Modal>

<Modal bind:open={previewModalOpen} title="THEME LOCKED" width="420px">
	{#if selectedLockedTheme}
		<div class="locked-theme-modal-body">
			<div class="locked-icon-bubble" style="--t-accent: {selectedLockedTheme.accent}">
				<NavIcon name="lock" size={30} />
			</div>
			<h3 class="locked-theme-name">{selectedLockedTheme.label}</h3>
			<p class="locked-theme-blurb">{selectedLockedTheme.blurb}</p>

			<div class="locked-req-card">
				<div class="locked-req-header">
					<span class="locked-req-badge">UNLOCK REQUIREMENT</span>
					<b>{selectedLockedTheme.unlock ? reqLabel(selectedLockedTheme.unlock) : 'Special Achievement'}</b>
				</div>
				<div class="locked-req-status-row">
					<span>{selectedLockedTheme.unlock ? `Your progress: ${reqStatus(selectedLockedTheme.unlock, $unlockCtx)}` : ''}</span>
				</div>
				{#if selectedLockedTheme.unlock}
					<div class="locked-req-bar">
						<div class="locked-req-fill" style="width: {Math.round(reqProgress(selectedLockedTheme.unlock, $unlockCtx) * 100)}%; background: {selectedLockedTheme.accent};"></div>
					</div>
				{/if}
			</div>

			{#if selectedLockedTheme.wallpaper}
				{@const isVideo = isVideoWallpaper(selectedLockedTheme.wallpaper)}
				<div class="locked-wp-preview-card">
					{#if isVideo}
						<video class="locked-wp-video" src={selectedLockedTheme.wallpaper} autoplay loop muted playsinline></video>
						<span class="locked-wp-pill video-pill">
							<span class="pill-dot"></span> Live Video Wallpaper
						</span>
					{:else}
						<div class="locked-wp-static" style="background: {wallpaperCss(selectedLockedTheme.wallpaper)}; background-size: cover; background-position: center;"></div>
						<span class="locked-wp-pill static-pill">Exclusive Background</span>
					{/if}
					<div class="locked-accent-indicator" style="background: {selectedLockedTheme.accent};" title="Theme Accent"></div>
				</div>
			{/if}

			<div class="locked-preview-banner-box">
				<span class="sparkle-icon"><NavIcon name="sparkles" size={18} /></span>
				<div class="sparkle-text">
					<b>Test Drive for 60 Seconds</b>
					<span>Experience this theme &amp; wallpaper across the entire app before unlocking.</span>
				</div>
			</div>
		</div>
	{/if}
	<svelte:fragment slot="footer">
		<button type="button" class="btn ghost" on:click={() => previewModalOpen = false}>Close</button>
		<button type="button" class="btn solid btn-start-preview" style="--btn: {selectedLockedTheme?.accent || 'var(--accent)'}" on:click={startPreview}>
			<NavIcon name="play" size={14} /> Preview for 60s
		</button>
	</svelte:fragment>
</Modal>

<style>
	.settings { display: grid; gap: 1.2rem; }
	header h1 { margin: 0; font-size: 1.5rem; font-weight: 800; letter-spacing: -.04em; }
	header p { margin: .3rem 0 0; color: var(--text-secondary); font-size: .64rem; font-weight: 800; letter-spacing: .14em; }

	.panels { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 1.2rem; align-items: start; }
	.settings-col { display: flex; flex-direction: column; gap: 1.2rem; }
	.panel {
		padding: 1.3rem 1.4rem;
		border: 1px solid var(--vision-bevel-border, var(--border-subtle));
		border-radius: 20px;
		background: var(--vision-glass-bg, var(--surface-panel));
		backdrop-filter: var(--vision-glass-blur, blur(20px));
		-webkit-backdrop-filter: var(--vision-glass-blur, blur(20px));
		box-shadow: var(--shadow-card), var(--vision-bevel-inner);
	}
	.panel h2 { display: flex; align-items: center; gap: .5rem; margin: 0 0 1.1rem; font-size: .95rem; font-weight: 800; letter-spacing: -.02em; }
	.panel h2 :global(svg) { color: var(--accent); }

	.vision-feature-card {
		padding: 0.85rem 1rem;
		border-radius: 14px;
		background: color-mix(in srgb, var(--accent) 8%, var(--surface-subtle));
		border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--border-subtle));
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
	}
	.vision-feature-head {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.vision-pill {
		font-size: 0.64rem;
		font-weight: 800;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		padding: 2px 7px;
		border-radius: 6px;
		background: var(--accent);
		color: var(--accent-contrast, #ffffff);
		box-shadow: 0 0 10px color-mix(in srgb, var(--accent) 50%, transparent);
	}

	.field { display: grid; gap: .35rem; margin-bottom: .9rem; }
	.field span, .label { color: var(--text-secondary); font-size: .62rem; font-weight: 800; letter-spacing: .09em; }
	.label { display: block; margin: 0 0 .5rem; }
	.field input { padding: .65rem .85rem; border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--surface-subtle); color: var(--text-primary); font-size: .85rem; box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.05); transition: border-color 0.18s var(--ease-ios-spring), box-shadow 0.18s var(--ease-ios-spring); }
	.field input:focus {
		/* The theme's global input rule outranks scoped box-shadow/border, so the iOS focus ring is drawn with outline. */
		outline: 3px solid color-mix(in srgb, var(--accent) 28%, transparent);
		outline-offset: 1px;
		border-color: color-mix(in srgb, var(--accent) 55%, transparent);
	}


	.row { display: grid; grid-template-columns: 1fr 1fr; gap: .7rem; }
	.hint { margin: -.4rem 0 .9rem; color: var(--text-secondary); font-size: .72rem; }

	.coach-choice-grid { display: grid; grid-template-columns: 1fr 1fr; gap: .65rem; margin-bottom: 1rem; }
	.coach-choice { display: flex; flex-direction: column; gap: .3rem; padding: .85rem .9rem; border: 1px solid var(--border-subtle); border-radius: 14px; background: var(--surface-subtle); color: var(--text-primary); text-align: left; cursor: pointer; font-family: inherit; transition: all 0.18s var(--ease-ios-spring); }
	.coach-choice:hover { border-color: var(--accent); transform: translateY(-1px); }
	.coach-choice.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, var(--surface-panel)); box-shadow: 0 0 0 1px var(--accent); }
	.coach-choice-head { display: flex; align-items: center; justify-content: space-between; gap: .4rem; margin-bottom: .2rem; }
	.coach-dot { width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; font-size: .68rem; font-weight: 850; color: #fff; }
	.coach-dot.bt { background: linear-gradient(135deg, #6366f1, var(--accent)); }
	.coach-dot.generic { background: linear-gradient(135deg, #0f172a, #475569); }
	.coach-tag { font-size: .56rem; font-weight: 800; text-transform: uppercase; letter-spacing: .04em; padding: .14rem .45rem; border-radius: 99px; background: color-mix(in srgb, var(--accent) 15%, transparent); color: var(--accent); border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent); white-space: nowrap; }
	.coach-tag.subtle { background: var(--surface-panel); color: var(--text-secondary); border-color: var(--border-subtle); }
	.coach-choice b { font-size: .82rem; letter-spacing: -.01em; }
	.coach-choice small { font-size: .68rem; line-height: 1.35; color: var(--text-secondary); }
	.coach-presets { display: flex; flex-wrap: wrap; gap: .4rem; }
	.coach-preset { padding: .35rem .7rem; border-radius: 99px; border: 1px solid var(--border-subtle); background: var(--surface-subtle); color: var(--text-secondary); font-size: .74rem; font-weight: 650; cursor: pointer; font-family: inherit; transition: all 0.15s ease; }
	.coach-preset:hover { border-color: var(--accent); color: var(--text-primary); }
	.coach-preset.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent); }
	@media (max-width: 640px) { .coach-choice-grid { grid-template-columns: 1fr; } }

	.swatches { display: flex; gap: .5rem; flex-wrap: wrap; margin-bottom: 1.1rem; }
	.swatch { width: 40px; height: 40px; border: 2px solid transparent; border-radius: 99px; box-shadow: 0 2px 8px rgb(10 8 26 / 20%); transition: transform 0.2s var(--ease-ios-spring); }
	.swatch:active { transform: scale(0.92); }
	.swatch.on { border-color: var(--text-primary); transform: scale(1.12); }
	.swatch.custom { position: relative; display: grid; place-items: center; background: conic-gradient(#e0455a, #d99a2b, #2f9e6e, #2b8ba6, #6d5dfc, #e0455a); overflow: hidden; }
	.swatch.custom input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
	.themes { display: flex; gap: .45rem; flex-wrap: wrap; margin-bottom: 1rem; }
	.input { width: 100%; padding: .7rem; border-radius: 12px; border: 1px solid var(--border-subtle); background: var(--surface-subtle); color: var(--text-primary); font-size: .85rem; margin-bottom: 1rem; box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.05); }
	.theme { display: inline-flex; flex-wrap: wrap; align-items: center; gap: .4rem; padding: .55rem .95rem; border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--surface-panel); color: var(--text-secondary); font-size: .76rem; font-weight: 650; text-align: left; transition: all 0.2s var(--ease-ios-spring); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); cursor: pointer; -webkit-tap-highlight-color: transparent; }
	.theme:active { transform: scale(0.97); }
	.theme.on { color: var(--accent-contrast, #fff); border-color: var(--accent); background: var(--accent); box-shadow: 0 4px 12px color-mix(in srgb, var(--accent), transparent 50%), inset 0 1px 0 rgba(255, 255, 255, 0.25); }
	.theme-top { display: inline-flex; align-items: center; gap: .4rem; }
	.tier-unlocked { border-color: color-mix(in srgb, var(--accent), transparent 85%); box-shadow: 0 0 10px color-mix(in srgb, var(--accent), transparent 78%); }
	.unlock-track { flex-basis: 100%; height: 4px; margin-top: .3rem; border-radius: 99px; background: color-mix(in srgb, var(--text-primary), transparent 88%); overflow: hidden; }
	.unlock-track i { display: block; height: 100%; border-radius: 99px; background: var(--accent); transition: width .3s ease; }
	.unlock-copy { flex-basis: 100%; margin-top: .1rem; font-size: .6rem; font-weight: 750; letter-spacing: .05em; color: var(--text-secondary); }

	.check { display: grid; grid-template-columns: 1fr auto; gap: .2rem .9rem; align-items: center; min-height: 44px; padding: .3rem 0; font-size: .84rem; }
	.check > span { grid-column: 1; grid-row: 1; min-width: 0; }
	.check input { grid-column: 2; grid-row: 1; justify-self: end; }
	.check small { grid-column: 1; grid-row: 2; color: var(--text-secondary); font-size: .7rem; }

	.ios-range { -webkit-appearance: none; appearance: none; width: 100%; height: 30px; margin: 0; background: transparent; cursor: pointer; }
	.ios-range::-webkit-slider-runnable-track {
		height: 4px; border-radius: 4px;
		background: linear-gradient(to right, var(--accent) 0 var(--range-fill, 45%), rgba(120, 120, 128, 0.24) var(--range-fill, 45%) 100%);
	}
	.ios-range::-webkit-slider-thumb {
		-webkit-appearance: none; appearance: none;
		width: 26px; height: 26px; margin-top: -11px; border: none; border-radius: 50%;
		background: #fff;
		box-shadow: 0 3px 8px rgba(0, 0, 0, 0.18), 0 1px 1px rgba(0, 0, 0, 0.14), inset 0 0 0 0.5px rgba(0, 0, 0, 0.04);
		transition: transform 0.15s var(--ease-ios);
	}
	.ios-range:active::-webkit-slider-thumb { transform: scale(1.12); }
	.ios-range:focus-visible { outline: none; }
	.ios-range:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 25%, transparent), 0 3px 8px rgba(0, 0, 0, 0.18); }
	.ios-range::-moz-range-track { height: 4px; border-radius: 4px; background: rgba(120, 120, 128, 0.24); }
	.ios-range::-moz-range-progress { height: 4px; border-radius: 4px; background: var(--accent); }
	.ios-range::-moz-range-thumb {
		width: 26px; height: 26px; border: none; border-radius: 50%;
		background: #fff;
		box-shadow: 0 3px 8px rgba(0, 0, 0, 0.18), 0 1px 1px rgba(0, 0, 0, 0.14);
	}

	.muted { margin: 0 0 1rem; color: var(--text-secondary); font-size: .78rem; line-height: 1.55; }
	.data-actions { display: grid; gap: .55rem; margin-bottom: 1.2rem; }
	.data-csv-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .55rem; }
	@media (max-width: 560px) { .data-csv-row { grid-template-columns: 1fr; } }
	.btn { display: inline-flex; align-items: center; justify-content: center; gap: .45rem; padding: .65rem 1rem; border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--surface-panel); color: var(--text-primary); font-size: .82rem; font-weight: 650; cursor: pointer; transition: all 0.18s var(--ease-ios-spring); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05); -webkit-tap-highlight-color: transparent; }
	.btn:hover { border-color: var(--accent); color: var(--accent); }
	.btn:active { transform: scale(0.965); }
	.btn.danger:hover { border-color: var(--danger, #e0455a); color: var(--danger, #e0455a); }
	.btn.accent { border-color: var(--accent); background: var(--accent); color: var(--accent-contrast, #fff); box-shadow: 0 3px 10px color-mix(in srgb, var(--accent), transparent 55%), inset 0 1px 0 rgba(255, 255, 255, 0.25); }
	.btn.accent:hover { color: var(--accent-contrast, #fff); filter: brightness(1.08); }
	.warn { margin: 0; color: var(--text-secondary); font-size: .84rem; line-height: 1.6; }

	.legacy-label { margin: 0 0 .5rem; padding-top: 1.1rem; border-top: 1px solid var(--border-subtle); }
	.code-area { width: 100%; box-sizing: border-box; margin: 0 0 .7rem; padding: .65rem .75rem; border: 1px solid var(--border-subtle); border-radius: 11px; background: var(--surface-subtle); color: var(--text-primary); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .74rem; line-height: 1.5; resize: vertical; }
	.code-area:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
	.legacy-error { margin: -.2rem 0 .7rem; color: var(--danger, #e0455a); font-size: .76rem; }
	.legacy-actions { display: grid; grid-template-columns: 1fr 1fr; gap: .55rem; }

	/* Wallpaper Live Preview Card */
	.wallpaper-live-preview-box {
		position: relative;
		height: 124px;
		border-radius: 14px;
		overflow: hidden;
		margin-bottom: 1.1rem;
		border: 1px solid var(--border-subtle);
		box-shadow: 0 4px 18px rgba(0, 0, 0, 0.25);
	}
	.preview-media-layer {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		z-index: 1;
	}
	.preview-media {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.preview-glass-card {
		position: absolute;
		inset: 10px;
		z-index: 2;
		border-radius: 10px;
		border: 1px solid var(--vision-bevel-border, var(--border-subtle));
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: 0.65rem 0.85rem;
		box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
		transition: background 0.15s ease, backdrop-filter 0.15s ease;
	}
	.preview-glass-header {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		font-size: 0.78rem;
		color: var(--text-primary);
	}
	.preview-glass-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		box-shadow: 0 0 8px var(--accent);
	}
	.preview-glass-badges {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}
	.preview-badge {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.2rem 0.5rem;
		border-radius: 99px;
		font-size: 0.68rem;
		font-weight: 750;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.preview-badge.live {
		background: rgba(0, 229, 255, 0.18);
		color: #00e5ff;
		border: 1px solid rgba(0, 229, 255, 0.35);
	}
	.preview-badge.static {
		background: rgba(255, 255, 255, 0.15);
		color: var(--text-primary);
		border: 1px solid var(--border-subtle);
	}
	.preview-badge.default {
		background: color-mix(in srgb, var(--accent) 15%, transparent);
		color: var(--accent);
		border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
	}

	.wallpaper-input-row {
		display: flex;
		gap: 0.5rem;
		margin-bottom: 1rem;
		align-items: center;
	}
	.wp-action-btn {
		white-space: nowrap;
		flex-shrink: 0;
	}

	.wallpaper-history-wrap {
		margin-bottom: 0.8rem;
	}
	.wallpaper-history-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 0.4rem;
	}
	.wallpaper-history {
		display: flex;
		gap: 8px;
		overflow-x: auto;
		padding-bottom: 8px;
		scrollbar-width: thin;
	}
	.hist-item {
		position: relative;
		width: 80px;
		height: 52px;
		flex-shrink: 0;
		border-radius: 8px;
		overflow: hidden;
		cursor: pointer;
		border: 2px solid transparent;
		transition: all 0.2s ease;
	}
	.hist-item.active {
		border-color: var(--accent);
		transform: scale(1.04);
		box-shadow: 0 0 10px color-mix(in srgb, var(--accent) 40%, transparent);
	}
	.hist-item .thumb {
		width: 100%;
		height: 100%;
		background-size: cover;
		background-position: center;
		opacity: 0.7;
		transition: opacity 0.2s ease;
	}
	.hist-item .video-thumb {
		object-fit: cover;
	}
	.hist-item:hover .thumb,
	.hist-item.active .thumb {
		opacity: 1;
	}
	.hist-badge-pill {
		position: absolute;
		bottom: 3px;
		left: 3px;
		background: rgba(0, 0, 0, 0.7);
		color: #00e5ff;
		padding: 2px 4px;
		border-radius: 4px;
		display: flex;
		align-items: center;
		pointer-events: none;
	}
	.hist-item .del-btn {
		position: absolute;
		top: 3px;
		right: 3px;
		background: rgba(0, 0, 0, 0.75);
		color: var(--accent-contrast, #fff);
		border: none;
		border-radius: 4px;
		padding: 3px;
		cursor: pointer;
		opacity: 0;
		transition: opacity 0.2s ease, background 0.15s ease;
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.hist-item:hover .del-btn {
		opacity: 1;
	}
	.hist-item .del-btn:hover {
		background: var(--danger, #e0455a);
	}

	/* Locked Theme Modal Details */
	.locked-theme-modal-body {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		padding: 0.5rem 0.25rem 0.75rem;
		gap: 0.6rem;
	}
	.locked-icon-bubble {
		width: 58px;
		height: 58px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		color: var(--t-accent, var(--accent));
		background: color-mix(in srgb, var(--t-accent, var(--accent)) 15%, transparent);
		border: 1px solid color-mix(in srgb, var(--t-accent, var(--accent)) 30%, transparent);
		box-shadow: 0 0 20px color-mix(in srgb, var(--t-accent, var(--accent)) 25%, transparent);
	}
	.locked-theme-name {
		margin: 0;
		font-size: 1.25rem;
		font-weight: 800;
		color: var(--text-primary);
		letter-spacing: -0.02em;
	}
	.locked-theme-blurb {
		margin: 0;
		font-size: 0.82rem;
		color: var(--text-secondary);
		line-height: 1.4;
		max-width: 320px;
	}
	.locked-req-card {
		width: 100%;
		background: var(--surface-subtle);
		border: 1px solid var(--border-subtle);
		border-radius: 12px;
		padding: 0.7rem 0.85rem;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		text-align: left;
		box-sizing: border-box;
	}
	.locked-req-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.76rem;
		color: var(--text-primary);
	}
	.locked-req-badge {
		font-size: 0.65rem;
		font-weight: 800;
		color: var(--text-secondary);
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}
	.locked-req-status-row {
		font-size: 0.74rem;
		color: var(--text-secondary);
	}
	.locked-req-bar {
		height: 6px;
		background: color-mix(in srgb, var(--text-primary), transparent 88%);
		border-radius: 99px;
		overflow: hidden;
		margin-top: 0.2rem;
	}
	.locked-req-fill {
		height: 100%;
		border-radius: 99px;
		transition: width 0.3s ease;
	}
	.locked-wp-preview-card {
		position: relative;
		width: 100%;
		height: 110px;
		border-radius: 12px;
		overflow: hidden;
		border: 1px solid var(--border-subtle);
		box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
		box-sizing: border-box;
	}
	.locked-wp-video {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.locked-wp-static {
		width: 100%;
		height: 100%;
	}
	.locked-wp-pill {
		position: absolute;
		top: 8px;
		left: 8px;
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.25rem 0.55rem;
		border-radius: 99px;
		font-size: 0.68rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		backdrop-filter: blur(12px);
		-webkit-backdrop-filter: blur(12px);
	}
	.locked-wp-pill.video-pill {
		background: rgba(0, 0, 0, 0.7);
		color: #00e5ff;
		border: 1px solid rgba(0, 229, 255, 0.35);
	}
	.locked-wp-pill.static-pill {
		background: rgba(0, 0, 0, 0.7);
		color: #fff;
		border: 1px solid rgba(255, 255, 255, 0.2);
	}
	.pill-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: #00e5ff;
		box-shadow: 0 0 6px #00e5ff;
	}
	.locked-accent-indicator {
		position: absolute;
		bottom: 8px;
		right: 8px;
		width: 20px;
		height: 20px;
		border-radius: 50%;
		border: 2px solid #fff;
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
	}
	.locked-preview-banner-box {
		width: 100%;
		display: flex;
		align-items: center;
		gap: 0.7rem;
		padding: 0.65rem 0.8rem;
		background: color-mix(in srgb, var(--accent) 10%, var(--surface-subtle));
		border: 1px solid color-mix(in srgb, var(--accent) 25%, transparent);
		border-radius: 12px;
		text-align: left;
		box-sizing: border-box;
	}
	.sparkle-icon {
		color: var(--accent);
		display: grid;
		place-items: center;
		flex-shrink: 0;
	}
	.sparkle-text {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}
	.sparkle-text b {
		font-size: 0.8rem;
		color: var(--text-primary);
	}
	.sparkle-text span {
		font-size: 0.72rem;
		color: var(--text-secondary);
		line-height: 1.35;
	}
	.btn-start-preview {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}

	.theme.locked { opacity: 0.72; cursor: not-allowed; border-style: dashed; }



	.cos-grid { display: flex; flex-wrap: wrap; gap: 0.5rem; }
	.cos { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.4rem 0.8rem 0.4rem 0.4rem; border: 1px solid var(--border-subtle); border-radius: 99px; background: var(--surface-subtle); color: var(--text-primary); font-size: 0.75rem; font-weight: 700; cursor: pointer; transition: all 0.2s; }
	.cos:hover:not(.locked) { border-color: var(--text-secondary); }
	.cos.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 15%, var(--surface-subtle)); }
	.cos.locked { opacity: 0.6; cursor: not-allowed; background: var(--surface-panel); border-style: dashed; }
	.cos span { display: inline-flex; align-items: center; gap: 0.3rem; }

	.snapshot-vault { margin: 1.1rem 0 1.2rem; padding: 0.95rem 1rem; border-radius: 14px; background: var(--surface-subtle); border: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 0.75rem; }
	.recovery-row { margin-top: 0.85rem; padding: 0.7rem 0.85rem; border-radius: 12px; border: 1px dashed color-mix(in srgb, var(--accent) 45%, var(--border-subtle)); background: color-mix(in srgb, var(--accent) 6%, var(--surface-subtle)); display: flex; align-items: center; justify-content: space-between; gap: 0.85rem; flex-wrap: wrap; }
	.recovery-copy { display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
	.recovery-label { font-size: 0.62rem; letter-spacing: 0.08em; font-weight: 800; color: var(--accent); }
	.recovery-copy small { font-size: 0.74rem; }
	.recovery-actions { display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap; }
	.btn.subtle { background: transparent; border-color: transparent; color: var(--text-secondary); }
	.btn.subtle:hover { color: var(--text-primary); border-color: var(--border-subtle); }
	.vault-head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; }
	.btn-snap-create { display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.38rem 0.75rem; border-radius: 8px; border: none; background: var(--accent); color: var(--accent-contrast, white); font-size: 0.75rem; font-weight: 750; cursor: pointer; }
	.btn-snap-create:disabled { opacity: 0.6; cursor: wait; }
	.snap-empty { font-size: 0.76rem; color: var(--text-secondary); padding: 0.4rem 0; }
	.snap-list { display: flex; flex-direction: column; gap: 0.45rem; max-height: 220px; overflow-y: auto; }
	.snap-row { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.5rem 0.75rem; border-radius: 9px; background: var(--surface-panel); border: 1px solid var(--border-subtle); }
	.snap-top { display: flex; align-items: center; gap: 0.45rem; }
	.snap-top b { font-size: 0.78rem; color: var(--text-primary); }
	.snap-tag { font-size: 0.62rem; font-weight: 800; padding: 0.1rem 0.4rem; border-radius: 4px; text-transform: uppercase; }
	.snap-tag.manual { background: color-mix(in srgb, var(--accent) 20%, transparent); color: var(--accent); }
	.snap-tag.auto { background: color-mix(in srgb, #10b981 20%, transparent); color: #10b981; }
	.snap-sub { display: flex; align-items: center; gap: 0.4rem; font-size: 0.7rem; color: var(--text-secondary); margin-top: 0.1rem; }
	.snap-btns { display: flex; align-items: center; gap: 0.35rem; }
	.btn-snap-restore { display: inline-flex; align-items: center; gap: 0.3rem; padding: 0.3rem 0.65rem; border-radius: 6px; border: 1px solid var(--border-subtle); background: var(--surface-subtle); color: var(--text-primary); font-size: 0.72rem; font-weight: 700; cursor: pointer; }
	.btn-snap-restore:hover { border-color: var(--accent); color: var(--accent); }
	.btn-snap-del { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 6px; border: 1px solid var(--border-subtle); background: transparent; color: var(--text-secondary); cursor: pointer; }
	.btn-snap-del:hover { color: var(--danger, #e0455a); border-color: var(--danger, #e0455a); }

	.theme-header-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin: 1.1rem 0 0.5rem;
	}
	.btn-theme-gear {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.35rem 0.75rem;
		border-radius: 99px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--accent) 10%, var(--surface-subtle));
		color: var(--accent);
		font-size: 0.75rem;
		font-weight: 750;
		cursor: pointer;
		transition: all 0.2s var(--ease-ios-spring);
	}
	.btn-theme-gear:hover {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 20%, var(--surface-subtle));
		transform: translateY(-1px);
	}
	.btn-theme-gear:active {
		transform: scale(0.96);
	}

	/* Study Flow Settings Grid */
	.study-flow-settings-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
		gap: 0.75rem;
		margin-bottom: 0.5rem;
	}

	.flow-setting-card {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		gap: 0.65rem;
		padding: 0.95rem;
		border-radius: 14px;
		border: 1.5px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-subtle) 65%, transparent);
		cursor: pointer;
		transition: all 0.2s cubic-bezier(0.32, 0.72, 0, 1);
		text-align: left;
	}

	.flow-setting-card:hover {
		border-color: color-mix(in srgb, var(--accent) 50%, var(--border-subtle));
		background: color-mix(in srgb, var(--surface-panel) 90%, transparent);
		transform: translateY(-2px);
		box-shadow: 0 10px 24px -6px rgba(0, 0, 0, 0.16);
	}

	.flow-setting-card.on {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 8%, var(--surface-panel));
		box-shadow: 0 0 0 1px var(--accent), 0 12px 28px -6px color-mix(in srgb, var(--accent) 24%, transparent);
	}

	.custom-workspace-card {
		cursor: default;
	}
	.custom-workspace-card:hover {
		transform: none;
	}
	.custom-workspace-foot {
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.workspace-open-btn {
		padding: 0.45rem 0.85rem;
		font-size: 0.74rem;
		border-radius: 10px;
	}

	.flow-card-head {
		display: flex;
		align-items: flex-start;
		gap: 0.7rem;
	}

	.flow-emoji {
		font-size: 1.55rem;
		line-height: 1;
		flex: 0 0 auto;
		padding: 0.3rem;
		border-radius: 10px;
		background: color-mix(in srgb, var(--surface-panel) 90%, transparent);
		border: 1px solid var(--border-subtle);
	}

	.flow-meta {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		flex: 1;
		min-width: 0;
	}

	.flow-title-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
	}

	.flow-name {
		font-size: 0.88rem;
		font-weight: 800;
		color: var(--text-primary);
		letter-spacing: -0.015em;
	}

	.flow-badge {
		font-size: 0.58rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		padding: 0.12rem 0.45rem;
		border-radius: 99px;
		background: var(--surface-subtle);
		color: var(--text-secondary);
		border: 1px solid var(--border-subtle);
	}

	.flow-badge.active-badge {
		background: var(--accent);
		color: var(--accent-contrast, #ffffff);
		border-color: var(--accent);
	}

	.flow-desc {
		font-size: 0.73rem;
		line-height: 1.4;
		color: var(--text-secondary);
		margin: 0;
	}

	.flow-card-foot {
		display: flex;
		justify-content: flex-end;
		padding-top: 0.25rem;
		border-top: 1px solid color-mix(in srgb, var(--border-subtle) 60%, transparent);
	}

	.active-tag {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.68rem;
		font-weight: 800;
		color: var(--accent);
	}

	.switch-tag {
		font-size: 0.68rem;
		font-weight: 700;
		color: var(--text-secondary);
		transition: color 0.15s;
	}

	.flow-setting-card:hover .switch-tag {
		color: var(--accent);
	}

	/* Dashboard Layout Options */
	.layout-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 0.75rem;
		margin-bottom: 0.5rem;
	}
	@media (max-width: 768px) {
		.layout-grid {
			grid-template-columns: 1fr;
		}
	}
	.layout-card {
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
		padding: 0.85rem;
		border-radius: 14px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		cursor: pointer;
		text-align: left;
		transition: all 0.2s var(--ease-ios-spring);
		position: relative;
	}
	.layout-card:hover {
		border-color: var(--text-secondary);
		transform: translateY(-1px);
	}
	.layout-card.on {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 10%, var(--surface-subtle));
		box-shadow: 0 0 0 1px var(--accent), 0 4px 14px color-mix(in srgb, var(--accent) 20%, transparent);
	}
	.layout-wireframe {
		width: 100%;
		height: 60px;
		border-radius: 8px;
		background: var(--surface-panel);
		border: 1px solid var(--border-subtle);
		padding: 6px;
		display: flex;
		flex-direction: column;
		gap: 4px;
		box-sizing: border-box;
		overflow: hidden;
	}
	/* Default wireframe */
	.wireframe-default {
		display: flex;
		flex-direction: row;
		gap: 4px;
	}
	.wf-col-main {
		flex: 2;
		background: color-mix(in srgb, var(--accent) 30%, var(--surface-subtle));
		border-radius: 4px;
	}
	.wf-col-side {
		flex: 1;
		background: var(--surface-subtle);
		border-radius: 4px;
	}
	/* Minimalist wireframe */
	.wireframe-minimalist {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.wf-topbar {
		height: 10px;
		background: color-mix(in srgb, var(--accent) 40%, var(--surface-subtle));
		border-radius: 3px;
	}
	.wireframe-minimalist .wf-row {
		display: flex;
		gap: 4px;
		flex: 1;
	}
	.wireframe-minimalist .wf-cell {
		flex: 1;
		background: var(--surface-subtle);
		border-radius: 3px;
	}
	.wf-bottombar {
		height: 8px;
		background: var(--surface-subtle);
		border-radius: 2px;
	}
	/* Focus wireframe */
	.wf-focus-row {
		display: flex;
		gap: 4px;
		height: 100%;
	}
	.wf-hero {
		flex: 7;
		background: color-mix(in srgb, var(--accent) 45%, var(--surface-subtle));
		border-radius: 4px;
	}
	.wf-rail {
		flex: 3;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}
	.wf-rail div {
		flex: 1;
		background: var(--surface-subtle);
		border-radius: 3px;
	}
	.layout-card-info {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.layout-card-title {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.layout-name {
		font-size: 0.82rem;
		font-weight: 750;
		color: var(--text-primary);
	}
	.layout-active-badge {
		font-size: 0.62rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		padding: 2px 6px;
		border-radius: 99px;
		background: var(--accent);
		color: var(--accent-contrast, #ffffff);
	}
	.layout-desc {
		margin: 0;
		font-size: 0.72rem;
		line-height: 1.35;
		color: var(--text-secondary);
	}
	.layout-card-actions {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.45rem;
		margin-top: 0.45rem;
	}
	.btn-card-preview,
	.btn-card-customize {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.32rem;
		padding: 0.36rem 0.6rem;
		border-radius: 8px;
		border: 1px solid var(--border-subtle);
		font-size: 0.72rem;
		font-weight: 750;
		cursor: pointer;
		transition: all 0.16s ease;
		font-family: inherit;
		width: 100%;
	}
	.btn-card-preview {
		background: color-mix(in srgb, var(--accent) 8%, var(--surface-panel));
		color: var(--accent);
	}
	.btn-card-preview:hover {
		background: color-mix(in srgb, var(--accent) 18%, var(--surface-panel));
		border-color: var(--accent);
		transform: translateY(-1px);
	}
	.btn-card-customize {
		background: var(--surface-panel);
		color: var(--text-primary);
	}
	.btn-card-customize:hover {
		background: color-mix(in srgb, var(--accent) 12%, var(--surface-panel));
		border-color: var(--accent);
		color: var(--accent);
		transform: translateY(-1px);
	}
	.btn-card-preview:active,
	.btn-card-customize:active {
		transform: scale(0.97);
	}
	.custom-layout-card {
		transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
	}
	.custom-layout-card.on {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 10%, var(--surface-subtle));
		box-shadow: 0 0 0 1px var(--accent), 0 4px 14px color-mix(in srgb, var(--accent) 20%, transparent);
	}
	.custom-layout-title-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	/* Sidebar & Navigation controls */
	.sidebar-edit-card {
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
		padding: 0.85rem 1rem;
		border-radius: 14px;
		background: var(--surface-subtle);
		border: 1px solid var(--border-subtle);
	}
	.sidebar-edit-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.75rem;
	}
	.sidebar-edit-copy { display: flex; flex-direction: column; gap: 0.12rem; flex: 1 1 180px; min-width: 0; }
	.sidebar-edit-copy b { font-size: 0.82rem; color: var(--text-primary); }
	.sidebar-edit-copy small { font-size: 0.7rem; color: var(--text-secondary); line-height: 1.4; }
	.sidebar-edit-actions { display: flex; align-items: center; gap: 0.35rem; flex-shrink: 0; }
	.sidebar-edit-row .btn { padding: 0.4rem 0.8rem; font-size: 0.74rem; flex-shrink: 0; }
	.btn.edit-size-btn.active {
		border-color: var(--accent);
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 12%, transparent);
	}
	.only-mobile { display: none; }
	@media (max-width: 768px) {
		.edit-size-btn { display: none; }
		.only-desktop { display: none; }
		.only-mobile { display: block; }
	}
	.btn:disabled { opacity: 0.45; cursor: default; }
	.btn:disabled:hover { border-color: var(--border-subtle); color: var(--text-primary); }

	.pet-settings-card {
		display: flex;
		align-items: center;
		justify-content: space-around;
		gap: 1.5rem;
		padding: 1.25rem 1.4rem;
		border-radius: 16px;
		background: var(--surface-subtle);
		border: 1px solid var(--border-subtle);
		flex-wrap: wrap;
	}

	.pet-preview-stage {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
	}

	.pet-form-picker {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		flex: 1;
		min-width: 220px;
	}

	.picker-label {
		font-size: 0.64rem;
		font-weight: 800;
		color: var(--text-secondary);
		letter-spacing: 0.05em;
	}

	.prestige-chamber {
		margin-top: 1rem;
		margin-bottom: 1.15rem;
		padding: 1rem 1.1rem;
		border-radius: 14px;
		background: color-mix(in srgb, var(--accent) 7%, var(--surface-subtle));
		border: 1px solid color-mix(in srgb, var(--accent) 26%, var(--border-subtle));
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
	}
	.prestige-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	.prestige-title-group {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.prestige-eyebrow {
		font-size: 0.62rem;
		font-weight: 800;
		letter-spacing: 0.1em;
		color: var(--text-secondary);
	}
	.prestige-stars-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.prestige-star-badge {
		font-size: 0.92rem;
		font-weight: 850;
		color: #ffd700;
		letter-spacing: 0.02em;
	}
	.ascension-count-pill {
		font-size: 0.68rem;
		font-weight: 700;
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 15%, transparent);
		padding: 0.15rem 0.55rem;
		border-radius: 99px;
	}
	.btn-ascend {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.45rem 0.95rem;
		border-radius: 99px;
		background: linear-gradient(135deg, #ffd700, #ff8787, #b197fc);
		color: #1a0f02;
		font-weight: 800;
		font-size: 0.78rem;
		border: none;
		cursor: pointer;
		box-shadow: 0 4px 16px rgba(255, 215, 0, 0.35);
		transition: transform 0.18s var(--ease-ios-spring), box-shadow 0.2s ease;
	}
	.btn-ascend:hover {
		transform: translateY(-1px) scale(1.03);
		box-shadow: 0 6px 22px rgba(255, 215, 0, 0.5);
	}
	.btn-ascend:active {
		transform: scale(0.96);
	}
	.prestige-desc {
		margin: 0;
		font-size: 0.76rem;
		color: var(--text-secondary);
		line-height: 1.45;
	}
	.prestige-progress-wrap {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}
	.prestige-progress-bar {
		height: 6px;
		border-radius: 99px;
		background: color-mix(in srgb, var(--text-primary) 12%, transparent);
		overflow: hidden;
	}
	.prestige-progress-fill {
		height: 100%;
		border-radius: 99px;
		background: linear-gradient(90deg, var(--accent), #ffd700);
		transition: width 0.4s ease;
	}
	.prestige-progress-labels {
		display: flex;
		justify-content: space-between;
		font-size: 0.7rem;
		color: var(--text-secondary);
	}
	.ascend-ready-banner {
		padding: 0.5rem 0.75rem;
		border-radius: 10px;
		background: color-mix(in srgb, #ffd700 15%, transparent);
		border: 1px solid color-mix(in srgb, #ffd700 35%, transparent);
		font-size: 0.76rem;
		color: var(--text-primary);
		font-weight: 650;
	}

	.prestige-caution-box {
		display: flex;
		align-items: flex-start;
		gap: 0.55rem;
		padding: 0.65rem 0.8rem;
		border-radius: 10px;
		background: color-mix(in srgb, #f59f00 10%, var(--surface-subtle));
		border: 1px solid color-mix(in srgb, #f59f00 32%, var(--border-subtle));
		margin-top: 0.15rem;
	}
	.prestige-caution-box :global(.caution-icon) {
		color: #f59f00;
		flex-shrink: 0;
		margin-top: 1px;
	}
	.prestige-caution-box .caution-copy {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}
	.prestige-caution-box .caution-copy b {
		font-size: 0.72rem;
		color: #f59f00;
		font-weight: 800;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	.prestige-caution-box .caution-copy small {
		font-size: 0.7rem;
		color: var(--text-secondary);
		line-height: 1.35;
	}

	.modal-caution-card {
		text-align: left;
		background: color-mix(in srgb, #f59f00 8%, var(--surface-subtle));
		border: 1.5px solid color-mix(in srgb, #f59f00 36%, var(--border-subtle));
		border-radius: 14px;
		padding: 0.85rem 1rem;
		box-shadow: 0 4px 18px rgba(0, 0, 0, 0.08);
	}
	.modal-caution-header {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		color: #f59f00;
		font-size: 0.75rem;
		font-weight: 850;
		letter-spacing: 0.04em;
		margin-bottom: 0.35rem;
	}
	.modal-caution-header .warn-badge {
		display: grid;
		place-items: center;
		color: #f59f00;
	}
	.modal-caution-text {
		font-size: 0.78rem;
		color: var(--text-primary);
		line-height: 1.45;
		margin: 0 0 0.55rem;
	}
	.modal-caution-checklist {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.modal-caution-checklist li {
		display: flex;
		align-items: flex-start;
		gap: 0.45rem;
		font-size: 0.72rem;
		line-height: 1.35;
		color: var(--text-secondary);
	}
	.modal-caution-checklist .chk-good {
		color: var(--success, #42b883);
		font-weight: 900;
		flex-shrink: 0;
	}
	.modal-caution-checklist .chk-warn {
		flex-shrink: 0;
		font-size: 0.76rem;
	}

	@media (max-width: 768px) {
		.panel {
			padding: 1.15rem 1rem;
		}
		.theme-header-row {
			flex-wrap: wrap;
			gap: 0.5rem;
		}
		.vault-head {
			flex-direction: column;
			align-items: flex-start;
			gap: 0.5rem;
		}
		.btn-snap-create {
			width: 100%;
			justify-content: center;
		}
	}

	@media (max-width: 480px) {
		.row {
			grid-template-columns: 1fr;
		}
		.snap-row {
			flex-direction: column;
			align-items: flex-start;
			gap: 0.5rem;
		}
		.snap-btns {
			width: 100%;
			justify-content: flex-end;
		}
	}
</style>
