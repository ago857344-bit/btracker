<script lang="ts">
	import '../app.css';
	import { browser, dev } from '$app/environment';
	import { goto, beforeNavigate, afterNavigate } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import { page } from '$app/stores';
	import { injectAnalytics } from '@vercel/analytics/sveltekit';
	
	injectAnalytics({
		mode: dev ? 'development' : 'production',
		// The /welcome hero embeds the app with ?preview=1; keep those from counting as visits.
		beforeSend: (event) => (new URL(event.url).searchParams.get('preview') === '1' ? null : event)
	});

	import AppSidebar from '$lib/components/AppSidebar.svelte';
	import MobileBottomNav from '$lib/components/MobileBottomNav.svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import GlobalOverlays from '$lib/components/GlobalOverlays.svelte';
	import AccountMenu from '$lib/components/AccountMenu.svelte';
	import StreakButton from '$lib/components/StreakButton.svelte';
	import TriRingsButton from '$lib/components/ui/TriRingsButton.svelte';
	import QuickActionsButton from '$lib/components/ui/QuickActionsButton.svelte';
	import PwaBanner from '$lib/components/PwaBanner.svelte';
	import AppErrorFallback from '$lib/components/AppErrorFallback.svelte';
	import { installErrorReporter } from '$lib/services/errorReporter';
	import { hydrateTracker } from '$lib/services/hydrate';
	import { startSync } from '$lib/services/sync';
	import { THEME_PRESETS, isDarkTheme, wallpaperCss, resolveLiveWallpaper, resolveEcoMode, resolveCursorHalo, isMobileDevice, isBuiltinWallpaper, EXTRA_WALLPAPERS, getActiveWallpaper, isVideoWallpaper } from '$lib/state/themes';
	import { authReady, authConfigured, currentUser, hasSkippedLogin, sessionResolved, syncStatus } from '$lib/stores/auth';
	import { saveStatus, tracker, updateTracker, formulaVaultOpen, formulaDrillOpen, formulaDrillSubject, openFormulaDrill, testDaySheetOpen, targetsModalOpen, autoCheckStreakFreeze, feynmanDuckOpen, wrappedStoryOpen, aiToolkitOpen, commandPaletteOpen, startDayRolloverWatch, quickLogOpen, openQuickLog, closeQuickLog, studySessionOpen, openStudySession, closeStudySession, zenMode, toggleZenMode, shortcutsModalOpen } from '$lib/stores/tracker';
	import { todayKey } from '$lib/state/dates';
	import { setAppBadgeCount, acquireWakeLock, watchSystemColorScheme, pickThemeForColorScheme } from '$lib/utils/os';
	import { loadout } from '$lib/stores/cosmetics';
	import { sidebarDragWidth } from '$lib/stores/sidebar';
	import { clampSidebarWidth, SIDEBAR_COLLAPSED_WIDTH } from '$lib/state/sidebar';
	import { themePreview } from '$lib/stores/themePreview';
	import { globalTimer, timerSession, primaryTimerAction, addFiveMinutes, startFocusSession } from '$lib/stores/timerState';
	import { pipIslandOpen } from '$lib/stores/pip';
	import SmartStudyNotification from '$lib/components/notifications/SmartStudyNotification.svelte';
	import { recordFeatureVisit } from '$lib/services/discovery';
	import type { UiPreferences } from '$lib/types/tracker';
	import { sampleVideoFrame, analyzeWallpaperLuminance, clearWallpaperContrast, activeWallpaperColors } from '$lib/utils/wallpaperContrast';
	import { getLandingTheme, applyLandingTheme } from '$lib/utils/landingTheme';
	import SectionPinnedWidgets from '$lib/components/workspace/SectionPinnedWidgets.svelte';
	import { getSectionDefinition } from '$lib/state/sections';

	let mobileOpen = false;
	let smartNotifOpen = false;
	let aiMentorReady = true;
	let lastTrackedPath = '';
	let AIOmentorComponent: any = null;
	let aiMentorLoadStarted = false;
	let commandPaletteMounted = false;
	let dynamicIslandMounted = false;
	let pipIslandMounted = false;

	$: if ($commandPaletteOpen) commandPaletteMounted = true;
	$: isTimerActive = Boolean($globalTimer.running || $globalTimer.sessionStarted);
	$: cutoutStyle = $tracker?.ui?.cutoutStyle || 'auto';
	$: if ($page.url.pathname !== '/focus' && cutoutStyle !== 'pip' && !$pipIslandOpen && (isTimerActive || cutoutStyle === 'island')) {
		dynamicIslandMounted = true;
	}
	$: if ($pipIslandOpen || (cutoutStyle === 'pip' && isTimerActive)) {
		pipIslandMounted = true;
	}

	$: if (browser && !isPreview && !isAuthRoute && !aiMentorLoadStarted) {
		aiMentorLoadStarted = true;
		const loadMentor = () => {
			import('$lib/components/ui/AIOmentor.svelte').then((module) => {
				AIOmentorComponent = module.default;
			});
		};
		if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
			(window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback(loadMentor, { timeout: 600 });
		} else {
			setTimeout(loadMentor, 250);
		}
	}

	$: if (browser && $page?.url?.pathname && $page.url.pathname !== lastTrackedPath) {
		lastTrackedPath = $page.url.pathname;
		const segment = $page.url.pathname.replace(/^\//, '').split('/')[0] || 'home';
		recordFeatureVisit(segment);
	}
	let gPending = false;
	let gTimer: any = null;

	// Sidebar state lives in tracker.ui so it persists across reloads and syncs across devices.
	$: collapsed = $tracker.ui?.sidebarCollapsed ?? false;
	$: persistedSidebarWidth = $tracker.ui?.sidebarWidth != null ? clampSidebarWidth($tracker.ui.sidebarWidth) : null;
	$: sidebarWidth = collapsed ? SIDEBAR_COLLAPSED_WIDTH : ($sidebarDragWidth ?? persistedSidebarWidth ?? null);

	let touchStartX = 0;
	let touchStartY = 0;
	let touchStartTime = 0;
	let touchStartScrollY = 0;
	let isTrackingSwipe = false;
	const mainRoutes = ['/', '/log', '/focus', '/revise', '/plan', '/tests', '/dump', '/todo', '/settings'];

	function handleTouchStart(e: TouchEvent) {
		// Only enable global route swipe on small mobile screens (<= 768px).
		// iPads, tablets, and desktops have sidebar/topbar navigation where swiping
		// across viewport content conflicts with vertical scrolling, selection, and tables.
		if (typeof window !== 'undefined' && window.innerWidth > 768) {
			isTrackingSwipe = false;
			return;
		}

		// Reject multi-touch (e.g. 2-finger scroll or palm contact)
		if (e.touches.length !== 1) {
			isTrackingSwipe = false;
			return;
		}

		const target = (e.target instanceof Element ? e.target : (e.target as Node)?.parentElement) as HTMLElement | null;
		if (target?.closest('input, textarea, select, [contenteditable="true"], .slider, [role="slider"], .table-container, .heatmap-scroll, .matrix-scroll, table, pre, code, .canvas-container, .chart-container, button, a')) {
			isTrackingSwipe = false;
			return;
		}

		isTrackingSwipe = true;
		touchStartX = e.touches[0].clientX;
		touchStartY = e.touches[0].clientY;
		touchStartTime = Date.now();
		touchStartScrollY = typeof window !== 'undefined' ? window.scrollY : 0;
	}

	function handleTouchMove(e: TouchEvent) {
		if (!isTrackingSwipe || e.touches.length !== 1) {
			isTrackingSwipe = false;
			return;
		}

		const currentX = e.touches[0].clientX;
		const currentY = e.touches[0].clientY;
		const dy = Math.abs(currentY - touchStartY);
		const dx = Math.abs(currentX - touchStartX);

		// If user moves vertically (> 20px) or vertical movement exceeds horizontal, it is a scroll, NOT a swipe
		if (dy > 20 || (dy > 10 && dy > dx)) {
			isTrackingSwipe = false;
			return;
		}

		// If the page has scrolled vertically, abort swipe
		if (typeof window !== 'undefined' && Math.abs(window.scrollY - touchStartScrollY) > 6) {
			isTrackingSwipe = false;
		}
	}

	function handleTouchCancel() {
		isTrackingSwipe = false;
		touchStartX = 0;
		touchStartY = 0;
		touchStartTime = 0;
	}

	function handleTouchEnd(e: TouchEvent) {
		if (!isTrackingSwipe) return;
		isTrackingSwipe = false;

		if (mobileOpen) return;
		if (typeof document !== 'undefined' && (document.body.dataset.sheetOpen || document.body.dataset.deepWork || document.querySelector('.modal-backdrop, .gm-backdrop, .island-scrim, .vault-drawer, .vault-backdrop, .overlay'))) return;

		// Reject multi-touch release
		if (e.changedTouches.length !== 1) return;

		// Must be a deliberate, quick flick gesture (between 60ms and 350ms)
		const duration = Date.now() - touchStartTime;
		if (duration < 60 || duration > 350) return;

		// Page must not have scrolled vertically
		if (typeof window !== 'undefined' && Math.abs(window.scrollY - touchStartScrollY) > 6) return;

		const touchEndX = e.changedTouches[0].clientX;
		const touchEndY = e.changedTouches[0].clientY;

		const diffX = touchEndX - touchStartX;
		const diffY = touchEndY - touchStartY;

		// Require unambiguous horizontal movement: >= 85px, at least 2.5x greater than vertical, vertical < 35px
		if (Math.abs(diffX) > 85 && Math.abs(diffX) > Math.abs(diffY) * 2.5 && Math.abs(diffY) < 35) {
			let target = (e.target instanceof Element ? e.target : (e.target as Node)?.parentElement) as HTMLElement | null;
			if (target?.closest('input, textarea, select, [contenteditable="true"], .slider, [role="slider"], .table-container, .heatmap-scroll, .matrix-scroll, table, pre, code, .canvas-container, .chart-container')) return;
			let isScrollable = false;
			while (target && target !== e.currentTarget) {
				if (target.classList && target.classList.contains('flashcard')) {
					isScrollable = true;
					break;
				}
				const style = window.getComputedStyle(target);
				if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
					if (target.scrollWidth > target.clientWidth) {
						isScrollable = true;
						break;
					}
				}
				target = target.parentElement;
			}

			if (isScrollable) return;

			const currentIdx = mainRoutes.indexOf($page.url.pathname);
			if (currentIdx === -1) return;

			if (diffX < 0) {
				if (currentIdx < mainRoutes.length - 1) void goto(mainRoutes[currentIdx + 1]);
			} else {
				if (currentIdx > 0) void goto(mainRoutes[currentIdx - 1]);
			}
		}
	}


	let pointerRaf: number | null = null;
	let scrollRaf: number | null = null;
	let lastTiltedEl: HTMLElement | null = null;
	let lastSpecularCard: HTMLElement | null = null;
	let cachedCardEl: HTMLElement | null = null;
	let cachedCardRect: DOMRect | null = null;

	function invalidateCardRectCache() {
		cachedCardEl = null;
		cachedCardRect = null;
	}

	function clearCardHoverEffects() {
		if (typeof document !== 'undefined') {
			document.documentElement.style.removeProperty('--halo-x');
			document.documentElement.style.removeProperty('--halo-y');
		}
		if (lastTiltedEl) {
			lastTiltedEl.style.removeProperty('--tilt-x');
			lastTiltedEl.style.removeProperty('--tilt-y');
			lastTiltedEl.style.removeProperty('--card-lift');
			lastTiltedEl = null;
		}
		if (lastSpecularCard) {
			lastSpecularCard.style.removeProperty('--mouse-x');
			lastSpecularCard.style.removeProperty('--mouse-y');
			lastSpecularCard = null;
		}
		invalidateCardRectCache();
	}

	const HALO_CARD_SELECTOR =
		'.widget, .bento-block, .bento-card, .specular-card, .panel, .card, .r-card, .test-card, .dump-card, .single-test-card, .trend-chart-card, .diagnostics-card, .mistake-card, .stat-card, .todo-progress-card, .ch-card, .manual-card, .totalcard';

	function handleGlobalPointerMove(e: PointerEvent) {
		if (e.pointerType === 'touch' || isMobile) return;
		if (pointerRaf) return;
		pointerRaf = requestAnimationFrame(() => {
			pointerRaf = null;

			const root = document.documentElement;
			if (root.hasAttribute('data-reduced-motion') || root.hasAttribute('data-eco')) {
				clearCardHoverEffects();
				return;
			}

			const haloEnabled = root.getAttribute('data-cursor-halo') === 'true';
			if (haloEnabled) {
				root.style.setProperty('--halo-x', `${e.clientX.toFixed(1)}px`);
				root.style.setProperty('--halo-y', `${e.clientY.toFixed(1)}px`);
			} else {
				root.style.removeProperty('--halo-x');
				root.style.removeProperty('--halo-y');
			}

			const el = e.target as HTMLElement | null;
			// Popups, modals, dialogs, drawers, shell bars, and menus NEVER tilt or capture main-shell specular
			if (!el || el.closest('.modal-card, .modal-backdrop, [role="dialog"], .menu, .drawer, .goals-drawer, .no-tilt, .topbar, aside, .bottom-nav')) {
				if (lastTiltedEl) {
					lastTiltedEl.style.removeProperty('--tilt-x');
					lastTiltedEl.style.removeProperty('--tilt-y');
					lastTiltedEl.style.removeProperty('--card-lift');
					lastTiltedEl = null;
				}
				if (lastSpecularCard) {
					lastSpecularCard.style.removeProperty('--mouse-x');
					lastSpecularCard.style.removeProperty('--mouse-y');
					lastSpecularCard = null;
				}
				invalidateCardRectCache();
				return;
			}

			// Specular cursor halo & 3D widget focus tracking across widgets & cards site-wide
			const card = el.closest?.(HALO_CARD_SELECTOR) as HTMLElement | null;
			if (lastSpecularCard && lastSpecularCard !== card) {
				lastSpecularCard.style.removeProperty('--mouse-x');
				lastSpecularCard.style.removeProperty('--mouse-y');
				invalidateCardRectCache();
			}
			lastSpecularCard = card;

			if (card) {
				if (cachedCardEl !== card || !cachedCardRect) {
					cachedCardEl = card;
					cachedCardRect = card.getBoundingClientRect();
				}
				const rect = cachedCardRect;
				const mouseX = e.clientX - rect.left;
				const mouseY = e.clientY - rect.top;
				if (haloEnabled) {
					card.style.setProperty('--mouse-x', `${mouseX.toFixed(1)}px`);
					card.style.setProperty('--mouse-y', `${mouseY.toFixed(1)}px`);
				} else {
					card.style.removeProperty('--mouse-x');
					card.style.removeProperty('--mouse-y');
				}

				// Subtle 3D tilt on non-editing desktop widgets (Home & pinned section widgets)
				if (
					card.matches('.widget, .bento-card, .bento-block:not(.is-editing):not(.is-dragging):not(.is-resizing)') &&
					!card.closest('.no-tilt, [role="dialog"]')
				) {
					if (lastTiltedEl && lastTiltedEl !== card) {
						lastTiltedEl.style.removeProperty('--tilt-x');
						lastTiltedEl.style.removeProperty('--tilt-y');
						lastTiltedEl.style.removeProperty('--card-lift');
					}
					lastTiltedEl = card;

					const centerX = rect.width / 2;
					const centerY = rect.height / 2;
					const deltaX = Math.max(-1, Math.min(1, (mouseX - centerX) / (centerX || 1)));
					const deltaY = Math.max(-1, Math.min(1, (mouseY - centerY) / (centerY || 1)));
					const maxTilt = 1.8;
					const tiltX = -deltaY * maxTilt;
					const tiltY = deltaX * maxTilt;
					card.style.setProperty('--tilt-x', `${tiltX.toFixed(2)}deg`);
					card.style.setProperty('--tilt-y', `${tiltY.toFixed(2)}deg`);
					card.style.setProperty('--card-lift', '-2px');
				} else if (lastTiltedEl) {
					lastTiltedEl.style.removeProperty('--tilt-x');
					lastTiltedEl.style.removeProperty('--tilt-y');
					lastTiltedEl.style.removeProperty('--card-lift');
					lastTiltedEl = null;
				}
			} else if (lastTiltedEl) {
				lastTiltedEl.style.removeProperty('--tilt-x');
				lastTiltedEl.style.removeProperty('--tilt-y');
				lastTiltedEl.style.removeProperty('--card-lift');
				lastTiltedEl = null;
			}
		});
	}

	function handleGlobalPointerOut(e: PointerEvent) {
		if (!e.relatedTarget) {
			clearCardHoverEffects();
		}
	}

	function handleGlobalPointerDown(e: Event) {
		if (!mobileOpen) return;
		const target = e.target as HTMLElement | null;
		if (target?.closest('aside') || target?.closest('.mobile-menu') || target?.closest('.scrim')) return;
		mobileOpen = false;
	}

	let isPageScrolled = false;
	function handleWindowScroll() {
		invalidateCardRectCache();
		if (scrollRaf) return;
		scrollRaf = requestAnimationFrame(() => {
			scrollRaf = null;
			if (typeof window !== 'undefined') {
				const scrolled = window.scrollY > 14;
				if (isPageScrolled !== scrolled) {
					isPageScrolled = scrolled;
				}
			}
		});
	}

	beforeNavigate(() => {
		if (mobileOpen) {
			mobileOpen = false;
		}
	});

	afterNavigate(({ to }) => {
		if (isPreview && to?.url && window.parent !== window) {
			window.parent.postMessage({ type: 'btracker-preview-navigated', path: to.url.pathname }, window.location.origin);
		}
	});

	const titles: Record<string, string> = {
		'/': 'Home', '/home': 'Home', '/log': 'Question Log', '/review': 'Review', '/plan': 'Plan', '/focus': 'Focus', '/todo': 'To Do', '/revise': 'Revise',
		'/dump': 'Study Dump', '/tests': 'Tests', '/stats': 'Stats', '/leaderboard': 'Leaderboard', '/reminders': 'Reminders', '/settings': 'Settings'
	};
	$: isPreview = $page.url.searchParams.get('preview') === '1';
	$: isHudView = $page.url.searchParams.get('view') === 'compact-hud';
	$: isAuthRoute = $page.url.pathname === '/login' || $page.url.pathname.startsWith('/auth/');
	$: isPublicLanding = !isPreview && $page.url.pathname === '/' && $authConfigured && !$currentUser && !$hasSkippedLogin;
	$: isMarketingLanding =
		$page.url.pathname === '/landing' ||
		$page.url.pathname === '/welcome' ||
		$page.url.pathname === '/download' ||
		$page.url.pathname === '/guides' ||
		$page.url.pathname.startsWith('/guides/') ||
		$page.url.pathname === '/goals' ||
		$page.url.pathname.startsWith('/goals/') ||
		$page.url.pathname === '/playbooks' ||
		$page.url.pathname.startsWith('/playbooks/') ||
		$page.url.pathname === '/stages' ||
		$page.url.pathname === '/system' ||
		$page.url.pathname === '/faq';
	// The marketing skin flag is read by site.css; clear it when app chrome returns.
	function syncLandingTheme(pathname: string) {
		const root = document.documentElement;
		const themed =
			pathname === '/welcome' ||
			pathname === '/landing' ||
			pathname === '/system' ||
			pathname === '/stages' ||
			pathname === '/playbooks' ||
			pathname.startsWith('/playbooks/') ||
			pathname === '/faq';
		if (!themed) {
			root.removeAttribute('data-landing-theme');
		} else if (pathname === '/landing') {
			applyLandingTheme('dark');
		} else if (pathname === '/welcome') {
			applyLandingTheme('light');
		} else {
			root.setAttribute('data-landing-theme', getLandingTheme());
		}
	}
	$: if (browser && $page?.url?.pathname) syncLandingTheme($page.url.pathname);

	$: currentTitle = $page.url.pathname === '/log' && $tracker.coaching_type === 'GENERIC'
		? 'Study Log'
		: titles[$page.url.pathname] ?? 'BTracker';
	$: saveLabel = $saveStatus === 'saving' ? 'Saving' : $saveStatus === 'error' ? 'Save failed' : 'Saved';
	$: if (browser && !isHudView && $authReady && $sessionResolved) {
		const hasAuth = $authConfigured;
		if (hasAuth) {
			if (isAuthRoute && $currentUser) void goto('/home', { replaceState: true });
			else if (($page.url.pathname === '/welcome' || $page.url.pathname === '/landing') && $currentUser && $page.url.searchParams.get('landing') !== 'true') void goto('/home', { replaceState: true });
			else if (!isAuthRoute && !isPublicLanding && !isMarketingLanding && !isPreview && !$currentUser && !$hasSkippedLogin) void goto('/login', { replaceState: true });
		} else {
			// No auth configured, allow access to all routes
			if (isAuthRoute) void goto('/', { replaceState: true });
		}
	}

	function applyTheme(state: { theme: string; ui: UiPreferences }) {
		const root = document.documentElement;
		root.setAttribute('data-theme', state.theme);
		if (!$themePreview.active) {
			try { localStorage.setItem('btracker_theme', state.theme); } catch {}
		}
		const accent = state.ui?.accent || '#6d5dfc';
		root.style.setProperty('--accent', accent);
		root.style.setProperty('--accent-strong', `color-mix(in srgb, ${accent}, black 14%)`);
		root.style.setProperty('--accent-soft', `color-mix(in srgb, ${accent}, transparent ${isDarkTheme(state.theme) ? '82%' : '88%'})`);
		function getAccentContrast(accent: string, theme: string): string {
			const isBrightTheme = theme === 'god-mode' || theme === 'catalyst' || theme === 'initiate' || theme === 'aurora' || theme === 'celestial';
			if (isBrightTheme) return '#070602';
			if (accent && accent.startsWith('#') && (accent.length === 7 || accent.length === 4)) {
				let r = 0, g = 0, b = 0;
				if (accent.length === 7) {
					r = parseInt(accent.slice(1, 3), 16);
					g = parseInt(accent.slice(3, 5), 16);
					b = parseInt(accent.slice(5, 7), 16);
				} else {
					r = parseInt(accent[1] + accent[1], 16);
					g = parseInt(accent[2] + accent[2], 16);
					b = parseInt(accent[3] + accent[3], 16);
				}
				const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
				if (lum > 0.45) return '#070602';
			}
			return '#ffffff';
		}

		root.style.setProperty('--accent-contrast', getAccentContrast(accent, state.theme));

		const themeDef = THEME_PRESETS.find(t => t.id === state.theme);
		if (themeDef && themeDef.confetti) {
			root.style.setProperty('--aurora-1', themeDef.confetti[0] || accent);
			root.style.setProperty('--aurora-2', themeDef.confetti[1] || '#69db7c');
			root.style.setProperty('--aurora-3', themeDef.confetti[2] || '#b197fc');
		} else {
			root.style.setProperty('--aurora-1', accent);
			root.style.setProperty('--aurora-2', '#69db7c');
			root.style.setProperty('--aurora-3', '#b197fc');
		}

		const effectiveWallpaper = isFirstTimeOrUnauth ? null : getActiveWallpaper(state.theme, state.ui.wallpaper);
		const eco = resolveEcoMode(state.ui.ecoMode);
		
		if (effectiveWallpaper) {
			root.setAttribute('data-wallpaper', 'true');
			if (isVideoWallpaper(effectiveWallpaper) && !eco) {
				root.setAttribute('data-live-wallpaper', 'true');
			} else {
				root.removeAttribute('data-live-wallpaper');
			}
			root.style.setProperty('--user-wallpaper', wallpaperCss(effectiveWallpaper));
		} else {
			root.removeAttribute('data-wallpaper');
			root.removeAttribute('data-live-wallpaper');
			root.style.removeProperty('--user-wallpaper');
		}

		// Inject dynamic glass opacity based on user preference
		const opacity = state.ui.glassStrength ?? 45;
		const t = 100 - opacity;
		const st = Math.min(100, t + 7);
		const blurVal = Math.max(0, (opacity / 45) * 20); // 0 at 0%, 20px at 45%
		const filterStr = opacity === 0 ? 'none' : `blur(${blurVal}px) saturate(180%)`;
		root.style.setProperty('--glass-filter', filterStr);
		if (opacity === 0) {
			root.setAttribute('data-clear-glass', 'true');
			root.style.setProperty('--surface-panel', 'transparent');
			root.style.setProperty('--surface-subtle', 'transparent');
			root.style.setProperty('--surface-panel-ai', 'transparent');
		} else {
			root.removeAttribute('data-clear-glass');
			if (isDarkTheme(state.theme)) {
				// Use theme-specific base colour so panels match the theme palette rather than generic near-black
				const DARK_THEME_BASES: Record<string, string> = {
					aurora: '#040e1d', initiate: '#040a10', 'god-mode': '#0e0c04', catalyst: '#050e06',
					celestial: '#0a0618', challenger: '#100502', quantum: '#04051a', axiom: '#100408',
					obsidian: '#141320', quizlet: '#0c1128', green: '#061210', red: '#120408'
				};
				const base = DARK_THEME_BASES[state.theme] ?? '#0a0a10';
				root.style.setProperty('--surface-panel', `color-mix(in srgb, ${base}, transparent ${t}%)`);
				root.style.setProperty('--surface-panel-ai', `color-mix(in srgb, ${base}, transparent ${Math.min(t, 15)}%)`);
				root.style.setProperty('--surface-subtle', `color-mix(in srgb, ${base}, transparent ${st}%)`);
			} else {
				root.style.setProperty('--surface-panel', `color-mix(in srgb, #ffffff, transparent ${t}%)`);
				root.style.setProperty('--surface-panel-ai', `color-mix(in srgb, #ffffff, transparent ${Math.min(t, 15)}%)`);
				root.style.setProperty('--surface-subtle', `color-mix(in srgb, #ffffff, transparent ${st}%)`);
			}
		}
		
		if (state.ui.reducedMotion) {
			root.setAttribute('data-reduced-motion', 'true');
		} else {
			root.removeAttribute('data-reduced-motion');
		}

		if (eco) {
			root.setAttribute('data-eco', 'true');
		} else {
			root.removeAttribute('data-eco');
		}

		if (resolveCursorHalo(state.ui.cursorHalo) && !eco && !state.ui.reducedMotion && !isFirstTimeOrUnauth) {
			root.setAttribute('data-cursor-halo', 'true');
		} else {
			root.removeAttribute('data-cursor-halo');
		}

		// Bento Studio liquid-glass primitive. Every optical tier derives from this
		// single 0–1 value in CSS, so glassStrength: 0 and eco mode stay legible and
		// media queries (hover: none, reduced transparency) can override cleanly.
		const lgStrength = Math.min(100, Math.max(0, Number(state.ui.glassStrength ?? 45))) / 100;
		root.style.setProperty('--lg-strength', lgStrength.toFixed(3));
		if (lgStrength <= 0.005) root.setAttribute('data-lg-solid', 'true');
		else root.removeAttribute('data-lg-solid');
		root.removeAttribute('data-ambient-shader');
	}

	let lastThemeSig = '';
	let lastFxAttr = '';
	let lastWpMode = '';
	let lastAnalyzedWallpaper: string | null = null;
	let lastThemeColorMeta = '';

	$: isFirstTimeOrUnauth = isAuthRoute || isMarketingLanding || isPreview;
	$: previewTheme = $themePreview.active ? $themePreview.theme : null;
	$: effectiveTheme = isPreview ? 'light' : (isFirstTimeOrUnauth ? 'light' : (previewTheme?.id ?? ($tracker.theme || 'dark')));
	// Preview is a pure visual override — persisted appearance is never mutated.
	$: effectiveUi = previewTheme
		? {
			...$tracker.ui,
			accent: previewTheme.accent,
			wallpaper: previewTheme.wallpaper ? `builtin:${previewTheme.id}` : ($tracker.ui.wallpaper ?? null),
			liveWallpaper: previewTheme.wallpaper ? isVideoWallpaper(previewTheme.wallpaper) : $tracker.ui.liveWallpaper,
			ecoMode: previewTheme.wallpaper ? false : $tracker.ui.ecoMode
		}
		: $tracker.ui;
	$: if (browser && !isHudView) {
		const targetUi = isPreview ? { ...effectiveUi, accent: '#6d5dfc', wallpaper: null } : effectiveUi;
		const sig = [
			effectiveTheme,
			targetUi?.accent ?? '',
			targetUi?.wallpaper ?? '',
			String(targetUi?.liveWallpaper ?? ''),
			String(targetUi?.ecoMode ?? ''),
			String(targetUi?.cursorHalo ?? false),
			String(targetUi?.glassStrength ?? 45),
			String(targetUi?.reducedMotion ?? false),
			String(isFirstTimeOrUnauth),
			String(isPreview)
		].join('|');
		if (sig !== lastThemeSig) {
			lastThemeSig = sig;
			applyTheme({ theme: effectiveTheme, ui: targetUi });
			if (isPreview) {
				document.documentElement.setAttribute('data-fx', 'none');
			}
		}
	}

	let isMobile = false;

	// /?preview=1 renders the real app inside the marketing preview iframe. Only the
	// whitelisted page links navigate; nothing else is focusable or saved.
	const PREVIEW_ROUTES = new Set(['/', '/home', '/log', '/review', '/plan', '/tests', '/dump', '/todo', '/focus', '/revise', '/stats', '/leaderboard', '/reminders', '/settings']);
	function handlePreviewMessage(event: MessageEvent) {
		if (!isPreview || event.origin !== window.location.origin || event.source !== window.parent) return;
		const data = event.data as { type?: string; path?: string } | null;
		if (!data || data.type !== 'btracker-preview-nav') return;
		if (typeof data.path !== 'string' || !PREVIEW_ROUTES.has(data.path)) return;
		if (data.path === $page.url.pathname) return;
		void goto(`${data.path}?preview=1`, { replaceState: true }).then(() => {
			window.parent.postMessage({ type: 'btracker-preview-navigated', path: data.path }, window.location.origin);
		});
	}

	let stopDayRolloverWatch: (() => void) | undefined;
	let stopTauriBridge: (() => void) | undefined;
	let tauriBridgeDisposed = false;

	async function connectTauriBridge() {
		try {
			const { listen, emit } = await import('@tauri-apps/api/event');
			if (tauriBridgeDisposed) return;

			const unlisteners = await Promise.all([
				listen('tray-start-focus', () => startFocusSession(25)),
				listen('tray-toggle-timer', () => primaryTimerAction()),
				listen('tray-quick-log', () => openQuickLog()),
				listen('tray-formula-drill', () => openFormulaDrill('all')),
				listen<string>('global-hotkey', (event) => {
					if (event.payload === 'toggle-timer') primaryTimerAction();
				}),
				// Controls tapped on the floating HUD are forwarded here so the main
				// window stays the single owner of the timer session.
				listen<string>('hud-timer-action', (event) => {
					if (event.payload === 'toggle') primaryTimerAction();
					else if (event.payload === 'add-five') addFiveMinutes();
				}),
				listen('hud-ready', () => {
					void emit('timer-sync', $timerSession);
				})
			]);

			let lastSignature = '';
			const unsubscribe = timerSession.subscribe((s) => {
				const signature = [s.tab, s.running, s.dialTime, s.subject ?? '', s.focusChapter, s.swChapter, s.remaining, s.elapsed].join('|');
				if (signature === lastSignature) return;
				lastSignature = signature;
				void emit('timer-sync', s);
			});

			stopTauriBridge = () => {
				unlisteners.forEach((unlisten) => unlisten());
				unsubscribe();
			};
			if (tauriBridgeDisposed) stopTauriBridge();
		} catch (error) {
			console.warn('Tauri desktop bridge unavailable:', error);
		}
	}

	onMount(() => {
		const stopErrorReporter = installErrorReporter();
		if (isHudView) {
			document.documentElement.classList.add('tauri-hud');
			return () => {
				document.documentElement.classList.remove('tauri-hud');
				stopErrorReporter();
			};
		}
		if (isPreview) {
			document.documentElement.classList.add('btracker-preview');
			document.documentElement.setAttribute('data-fx', 'none');
			document.documentElement.removeAttribute('data-wallpaper');
			sessionResolved.set(true);
			void hydrateTracker();
			window.addEventListener('message', handlePreviewMessage);
			void tick().then(() => {
				if (window.parent !== window) {
					window.parent.postMessage({ type: 'btracker-preview-ready', path: $page.url.pathname }, window.location.origin);
				}
			});
		} else {
			void hydrateTracker().then(() => {
				startSync();
				autoCheckStreakFreeze();
				// Only after hydration: writing before the disk read lands could persist defaults.
				stopDayRolloverWatch = startDayRolloverWatch();
			});
		}
		isMobile = isMobileDevice();
		if (!isPreview && '__TAURI_INTERNALS__' in window) {
			void connectTauriBridge();
		}
		const onResize = () => {
			isMobile = isMobileDevice();
			invalidateCardRectCache();
		};
		window.addEventListener('resize', onResize, { passive: true });
		window.addEventListener('scroll', handleWindowScroll, { passive: true });
		const stopFx = loadout.subscribe((l) => {
			const nextFx = isPreview ? 'none' : l.fx;
			if (nextFx !== lastFxAttr) {
				lastFxAttr = nextFx;
				document.documentElement.setAttribute('data-fx', nextFx);
			}
		});
		const stopOsScheme = watchSystemColorScheme((prefersDark) => {
			if (isPreview || !$tracker.ui.followOsTheme) return;
			if (isDarkTheme($tracker.theme) === prefersDark) return;
			let memLight: string | null = null;
			let memDark: string | null = null;
			try {
				memLight = localStorage.getItem('btracker_os_light_theme');
				memDark = localStorage.getItem('btracker_os_dark_theme');
			} catch {}
			const nextTheme = pickThemeForColorScheme(prefersDark, memLight, memDark);
			const validTheme = THEME_PRESETS.find((t) => t.id === nextTheme)?.id ?? (prefersDark ? 'dark' : 'light');
			updateTracker((s) => {
				s.theme = validTheme;
			});
		});
		let releaseFocusWake: (() => void) | undefined;
		const stopWakeWatch = timerSession.subscribe((s) => {
			if (s.running && !isPreview) {
				if (!releaseFocusWake) releaseFocusWake = acquireWakeLock('focus-timer');
			} else if (releaseFocusWake) {
				releaseFocusWake();
				releaseFocusWake = undefined;
			}
		});
		if (!isPreview) {
			aiMentorReady = true;
		}
		const unlockVideo = () => {
			if (bgVideo && bgVideo.paused && activeVideoUrl) {
				bgVideo.muted = true;
				bgVideo.play().catch(() => {});
			}
		};
		window.addEventListener('click', unlockVideo, { passive: true });
		window.addEventListener('touchstart', unlockVideo, { passive: true });
		return () => {
			tauriBridgeDisposed = true;
			stopTauriBridge?.();
			window.removeEventListener('resize', onResize);
			window.removeEventListener('scroll', handleWindowScroll);
			window.removeEventListener('click', unlockVideo);
			window.removeEventListener('touchstart', unlockVideo);
			window.removeEventListener('message', handlePreviewMessage);
			stopDayRolloverWatch?.();
			document.documentElement.classList.remove('btracker-preview');
			if (pointerRaf) cancelAnimationFrame(pointerRaf);
			if (scrollRaf) cancelAnimationFrame(scrollRaf);
			stopFx();
			stopOsScheme();
			stopWakeWatch();
			releaseFocusWake?.();
			sheetCleanupTimers.forEach((id) => clearTimeout(id));
			sheetCleanupTimers = [];
			clearTimeout(gTimer);
			stopErrorReporter();
		};
	});
	$: if (browser && !isPreview && $tracker.theme) {
		try {
			localStorage.setItem(
				isDarkTheme($tracker.theme) ? 'btracker_os_dark_theme' : 'btracker_os_light_theme',
				$tracker.theme
			);
		} catch {}
	}

	$: if (browser && !isPreview && $page.url.searchParams.get('drill') === '1') {
		openFormulaDrill('all');
		void goto($page.url.pathname, { replaceState: true, noScroll: true });
	}

	let lastAppBadge = -1;
	$: if (browser && !isPreview) {
		const today = todayKey();
		const now = Date.now();
		const dueRevs = Object.values($tracker.rev?.chapters ?? {}).filter(
			(ch) => ch?.nextRevisionDate && ch.nextRevisionDate <= today
		).length;
		const dueCards = ($tracker.flashcards ?? []).filter(
			(c) => typeof c.nextReviewAt === 'number' && c.nextReviewAt <= now
		).length;
		const totalDue = dueRevs + dueCards;
		if (totalDue !== lastAppBadge) {
			lastAppBadge = totalDue;
			void setAppBadgeCount(totalDue);
		}
	}

	$: currentThemePreset = THEME_PRESETS.find(t => t.id === effectiveTheme);
	$: currentWallpaperStr = isFirstTimeOrUnauth ? null : getActiveWallpaper(effectiveTheme, effectiveUi.wallpaper);
	$: isVideoWp = Boolean(currentWallpaperStr && isVideoWallpaper(currentWallpaperStr));
	$: activeVideoUrl = (isVideoWp && effectiveUi.ecoMode !== true) ? encodeURI(currentWallpaperStr!) : null;

	$: if (typeof document !== 'undefined') {
		const nextMode = activeVideoUrl ? 'live' : currentWallpaperStr ? 'static' : 'none';
		if (nextMode !== lastWpMode) {
			lastWpMode = nextMode;
			if (nextMode === 'live') {
				document.documentElement.setAttribute('data-live-wallpaper', 'true');
				document.documentElement.setAttribute('data-wallpaper', 'true');
			} else if (nextMode === 'static') {
				document.documentElement.removeAttribute('data-live-wallpaper');
				document.documentElement.setAttribute('data-wallpaper', 'true');
			} else {
				document.documentElement.removeAttribute('data-live-wallpaper');
				document.documentElement.removeAttribute('data-wallpaper');
			}
		}
	}

	let bgVideo: HTMLVideoElement;
	let lastLoadedVideoUrl: string | null = null;
	$: if (!activeVideoUrl) {
		lastLoadedVideoUrl = null;
	} else if (bgVideo && activeVideoUrl !== lastLoadedVideoUrl) {
		lastLoadedVideoUrl = activeVideoUrl;
		bgVideo.muted = true;
		bgVideo.defaultMuted = true;
		bgVideo.playsInline = true;
		bgVideo.load();
		bgVideo.play().catch(() => {});
	}

	$: if (browser) {
		const nextRaw = (currentWallpaperStr && !activeVideoUrl)
			? (currentWallpaperStr.startsWith('url(')
				? currentWallpaperStr.slice(4, -1).replace(/["']/g, '')
				: currentWallpaperStr)
			: null;
		if (nextRaw !== lastAnalyzedWallpaper) {
			lastAnalyzedWallpaper = nextRaw;
			if (nextRaw) {
				analyzeWallpaperLuminance(nextRaw);
			} else {
				clearWallpaperContrast();
			}
		}
	}

	$: showOnboarding = !isPreview && (((!isAuthRoute && $authReady && $syncStatus !== 'pulling' && !!$currentUser && !$tracker.onboarded)) || $targetsModalOpen);

	$: anyOverlayOpen = Boolean($shortcutsModalOpen || $formulaVaultOpen || $formulaDrillOpen || $testDaySheetOpen || $feynmanDuckOpen || $wrappedStoryOpen || $aiToolkitOpen || $commandPaletteOpen || $targetsModalOpen || $quickLogOpen || $studySessionOpen);

	let sheetCleanupTimers: ReturnType<typeof setTimeout>[] = [];
	$: if (typeof document !== 'undefined') {
		sheetCleanupTimers.forEach((id) => clearTimeout(id));
		sheetCleanupTimers = [];
		if (anyOverlayOpen) {
			document.body.dataset.sheetOpen = 'true';
		} else if (document.body.dataset.sheetOpen) {
			const clean = () => {
				if (!anyOverlayOpen && !document.querySelector('.modal-backdrop, .gm-backdrop, .vault-backdrop, .overlay, .island-scrim')) {
					delete document.body.dataset.sheetOpen;
				}
			};
			clean();
			sheetCleanupTimers = [setTimeout(clean, 60), setTimeout(clean, 220)];
		}
	}

	$: defaultThemeColor = isDarkTheme(effectiveTheme) ? '#11101b' : '#f7f7fb';
	$: hasActiveWallpaper = Boolean((currentWallpaperStr || activeVideoUrl) && !isFirstTimeOrUnauth);
	$: themeColorMeta = (hasActiveWallpaper && $activeWallpaperColors.bottomHex)
		? $activeWallpaperColors.bottomHex
		: defaultThemeColor;

	$: if (browser && themeColorMeta && themeColorMeta !== lastThemeColorMeta) {
		lastThemeColorMeta = themeColorMeta;
		const metaThemeTags = document.querySelectorAll('meta[name="theme-color"]');
		metaThemeTags.forEach((tag) => tag.setAttribute('content', themeColorMeta));
	}
</script>

<svelte:head>
	<meta name="theme-color" content={themeColorMeta} />
	{#if isMarketingLanding}
		<link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
		<link rel="preload" href="/fonts/plus-jakarta-sans-latin.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
	{/if}
	<!-- Video wallpapers stream on demand; browsers reject preload hints for `as="video"`. -->
</svelte:head>

<svg
	class="lg-refraction-defs"
	aria-hidden="true"
	focusable="false"
	width="0"
	height="0"
	style="position:absolute;width:0;height:0;overflow:hidden;pointer-events:none"
>
	<defs>
		<filter id="lg-edge-lens" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
			<feTurbulence type="fractalNoise" baseFrequency="0.012 0.02" numOctaves="1" seed="7" result="lg-noise" />
			<feGaussianBlur in="lg-noise" stdDeviation="1.1" result="lg-soft-noise" />
			<feDisplacementMap
				in="SourceGraphic"
				in2="lg-soft-noise"
				scale="4"
				xChannelSelector="R"
				yChannelSelector="G"
			/>
		</filter>
	</defs>
</svg>

<svelte:window
	on:pointerdown={handleGlobalPointerDown}
	on:touchstart={handleGlobalPointerDown}
	on:pointermove={handleGlobalPointerMove}
	on:pointerout={handleGlobalPointerOut}
	on:keydown={(event) => {
		if (event.defaultPrevented || $wrappedStoryOpen || isHudView) return;
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
			event.preventDefault();
			commandPaletteOpen.update((v) => !v);
			return;
		}
		const target = event.target as HTMLElement | null;
		const tag = target?.tagName?.toLowerCase();
		const isEditable = target?.isContentEditable || tag === 'input' || tag === 'textarea' || tag === 'select';
		if (isEditable) return;
		const isInteractive = Boolean(target?.closest('button, a, summary, [role="button"], [role="link"], [role="tab"], [role="switch"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="option"]'));

		if (event.key === 'Escape') {
			mobileOpen = false;
			shortcutsModalOpen.set(false);
			if ($zenMode) zenMode.set(false);
			closeQuickLog();
			closeStudySession();
			return;
		}

		if ((event.metaKey || event.ctrlKey) && (event.key === 'l' || event.key === 'L')) {
			event.preventDefault();
			openQuickLog();
			return;
		}

		if (!event.ctrlKey && !event.metaKey && !event.altKey) {
			const low = event.key.toLowerCase();

			if (gPending) {
				gPending = false;
				clearTimeout(gTimer);
				if (low === 'h') { event.preventDefault(); goto('/'); return; }
				if (low === 'l') { event.preventDefault(); goto('/log'); return; }
				if (low === 'f') { event.preventDefault(); goto('/focus'); return; }
				if (low === 'r') { event.preventDefault(); goto('/revise'); return; }
				if (low === 'p') { event.preventDefault(); goto('/plan'); return; }
				if (low === 't') { event.preventDefault(); goto('/tests'); return; }
				if (low === 'd') { event.preventDefault(); goto('/dump'); return; }
				if (low === 's') { event.preventDefault(); goto('/stats'); return; }
			}

			if (low === 'g') {
				event.preventDefault();
				gPending = true;
				clearTimeout(gTimer);
				gTimer = setTimeout(() => { gPending = false; }, 1200);
				return;
			}

			if (low === 'z') {
				event.preventDefault();
				toggleZenMode();
				return;
			}
			if (low === 's') {
				event.preventDefault();
				openStudySession();
				return;
			}
			if (low === 'l') {
				event.preventDefault();
				openQuickLog();
				return;
			}

			if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
				event.preventDefault();
				shortcutsModalOpen.update((v: boolean) => !v);
				return;
			} else if (low === 'f') {
				event.preventDefault();
				formulaVaultOpen.update((v) => !v);
				return;
			} else if (event.key === ' ') {
				if (isInteractive) return;
				event.preventDefault();
				$globalTimer.toggle();
				return;
			} else if (event.key === '+' || event.key === '=') {
				event.preventDefault();
				$globalTimer.addFive();
				return;
			} else if (event.key === '1') {
				goto('/');
			} else if (event.key === '2') {
				goto('/log');
			} else if (event.key === '3') {
				goto('/focus');
			} else if (event.key === '4') {
				goto('/todo');
			} else if (event.key === '5') {
				goto('/settings');
			}
		}
	}}
/>

{#if isHudView || isAuthRoute || isPublicLanding || isMarketingLanding}
	<slot />
{:else}
	{#if activeVideoUrl}
		{#key activeVideoUrl}
			<video
				bind:this={bgVideo}
				src={activeVideoUrl}
				autoplay
				loop
				muted
				playsinline
				preload="auto"
				class="live-wallpaper-bg"
				on:loadedmetadata={(e) => {
					e.currentTarget.muted = true;
					e.currentTarget.defaultMuted = true;
					e.currentTarget.play().catch(() => {});
				}}
				on:loadeddata={(e) => {
					e.currentTarget.muted = true;
					e.currentTarget.defaultMuted = true;
					e.currentTarget.play().catch(() => {});
					sampleVideoFrame(e.currentTarget);
				}}
				on:canplay={(e) => {
					e.currentTarget.muted = true;
					e.currentTarget.play().catch(() => {});
				}}
				on:ended={(e) => {
					e.currentTarget.currentTime = 0;
					e.currentTarget.play().catch(() => {});
				}}
				on:error={(e) => {
					console.warn('[LiveWallpaper] Video decode/load error:', e);
				}}
			>
				<source src={activeVideoUrl} type="video/mp4" />
			</video>
		{/key}
	{/if}
	{#if activeVideoUrl || currentWallpaperStr}
		<div class="wallpaper-adaptive-scrim" aria-hidden="true"></div>
	{/if}
	{@const themeIsCustom = THEME_PRESETS.find(t => t.id === effectiveTheme)?.unlock != null}
	<div
		class:sidebar-collapsed={collapsed}
		class:sidebar-resizing={$sidebarDragWidth !== null}
		class:aurora-on={$loadout.aurora || themeIsCustom}
		class:zen-mode={$zenMode}
		style:--sidebar-w={$zenMode ? '0px' : (sidebarWidth ? `${sidebarWidth}px` : undefined)}
		class="app-shell"
	>
		{#if ($loadout.aurora || themeIsCustom) && !activeVideoUrl}<div class="aurora" aria-hidden="true"><i></i><i></i><i></i></div>{/if}
		{#if resolveCursorHalo(effectiveUi?.cursorHalo) && !isPreview}<div class="site-cursor-halo" aria-hidden="true"></div>{/if}
		{#if mobileOpen}<button type="button" class="scrim" on:click={() => (mobileOpen = false)} on:keydown={(e) => e.key === 'Escape' && (mobileOpen = false)} aria-label="Close navigation"></button>{/if}
		<AppSidebar {collapsed} bind:mobileOpen />
		<div class="app-main">
			<header class="topbar" class:scrolled={isPageScrolled}>
				<div class="page-heading">
					<button class="mobile-menu" type="button" aria-label="Open navigation" on:click={() => mobileOpen = true}><NavIcon name="menu" size={21} /></button>
					<div><p class="breadcrumb">BTracker <span>/</span> {currentTitle}</p><h2>{currentTitle}</h2></div>
				</div>
				<div class="topbar-center">
					{#if $zenMode}
						<button type="button" class="zen-exit-pill" on:click={() => zenMode.set(false)} title="Exit Zen Mode (Press Z or Esc)">
							<NavIcon name="bolt" size={13} />
							<span>Zen Tunnel Vision · Exit (Z)</span>
						</button>
					{:else}
						<button
							type="button"
							class="topbar-search-pill"
							on:click={() => commandPaletteOpen.set(true)}
							aria-label="Open command palette"
						>
							<NavIcon name="search" size={14} />
							<span class="search-hint">Search syllabus, log, or run a command...</span>
							<kbd>⌘K</kbd>
						</button>
					{/if}
				</div>
				<div class="topbar-actions">
					<div class="telemetry-capsule">
						<span class:error={$saveStatus === 'error'} class="save-state"><i></i>{saveLabel}</span>
						<span class="capsule-sep" aria-hidden="true"></span>
						<button
							type="button"
							class="topbar-notif-btn"
							class:active={smartNotifOpen}
							on:click={() => (smartNotifOpen = !smartNotifOpen)}
							title="Smart Study Nudge (AI Recall Assistant)"
						>
							<NavIcon name="sparkles" size={13} />
						</button>
						<span class="capsule-sep" aria-hidden="true"></span>
						<StreakButton />
						<span class="capsule-sep" aria-hidden="true"></span>
						<TriRingsButton />
					</div>
					<button type="button" class="quick-add" on:click={openQuickLog} title="Rapid Question Log (Press L or ⌘L)">
						<NavIcon name="plus" size={16} /><span>+ Log</span>
					</button>
					<QuickActionsButton />
					<AccountMenu />
				</div>
			</header>
			<main on:touchstart={handleTouchStart} on:touchmove={handleTouchMove} on:touchend={handleTouchEnd} on:touchcancel={handleTouchCancel}>
				{#key $page.url.pathname}
					<div in:fly={{ y: $tracker.ui?.reducedMotion ? 0 : 8, duration: $tracker.ui?.reducedMotion ? 0 : 140, delay: 0, opacity: 1 }} style="height: 100%;">
						<svelte:boundary>
							{@const activeSecHref = $page.url.pathname}
							{@const hasEditableSection = Boolean(getSectionDefinition(activeSecHref)) && $page.url.searchParams.get('view') !== 'compact-hud'}
							{#if hasEditableSection}
								<SectionPinnedWidgets href={activeSecHref} position="top" />
							{/if}
							<slot />
							{#if hasEditableSection}
								<SectionPinnedWidgets href={activeSecHref} position="bottom" />
							{/if}
							{#snippet failed(error, reset)}
								<AppErrorFallback {error} onRetry={reset} />
							{/snippet}
						</svelte:boundary>
					</div>
				{/key}
			</main>
		</div>

		<MobileBottomNav />
		{#if !isPreview}
			<GlobalOverlays />
		{/if}
		{#if dynamicIslandMounted}
			{#await import('$lib/components/ui/DynamicIsland.svelte') then { default: DynamicIsland }}
				<DynamicIsland />
			{/await}
		{/if}
		{#if pipIslandMounted}
			{#await import('$lib/components/ui/PipFloatingIsland.svelte') then { default: PipFloatingIsland }}
				<PipFloatingIsland />
			{/await}
		{/if}
		{#if !isPreview && !isAuthRoute && AIOmentorComponent}
			<svelte:component this={AIOmentorComponent} />
		{/if}
		{#if $formulaVaultOpen}
			{#await import('$lib/components/FormulaVault.svelte') then { default: FormulaVault }}
				<FormulaVault bind:open={$formulaVaultOpen} />
			{/await}
		{/if}
		{#if $testDaySheetOpen}
			{#await import('$lib/components/tests/TestDaySheetModal.svelte') then { default: TestDaySheetModal }}
				<TestDaySheetModal bind:open={$testDaySheetOpen} />
			{/await}
		{/if}
		{#if !isPreview}
			<PwaBanner />
		{/if}

		{#if commandPaletteMounted}
			{#await import('$lib/components/ui/CommandPalette.svelte') then { default: CommandPalette }}
				<CommandPalette />
			{/await}
		{/if}
		<SmartStudyNotification bind:open={smartNotifOpen} />
		{#if $quickLogOpen}
			{#await import('$lib/components/log/QuickLogModal.svelte') then { default: QuickLogModal }}
				<QuickLogModal />
			{/await}
		{/if}
		{#if $studySessionOpen}
			{#await import('$lib/components/study/StudySessionModal.svelte') then { default: StudySessionModal }}
				<StudySessionModal />
			{/await}
		{/if}
		{#if $feynmanDuckOpen}
			{#await import('$lib/components/feynman/FeynmanDuckModal.svelte') then { default: FeynmanDuckModal }}
				<FeynmanDuckModal />
			{/await}
		{/if}
		{#if $shortcutsModalOpen}
			{#await import('$lib/components/ui/HotkeyCheatsheetModal.svelte') then { default: HotkeyCheatsheetModal }}
				<HotkeyCheatsheetModal bind:open={$shortcutsModalOpen} />
			{/await}
		{/if}
		{#if showOnboarding}
			{#await import('$lib/components/Onboarding.svelte') then { default: Onboarding }}
				<Onboarding />
			{/await}
		{/if}
	</div>

	{#if $wrappedStoryOpen}
		{#await import('$lib/components/stats/BTrackerWrappedModal.svelte') then { default: BTrackerWrappedModal }}
			<BTrackerWrappedModal bind:open={$wrappedStoryOpen} />
		{/await}
	{/if}
	{#if $aiToolkitOpen}
		{#await import('$lib/components/ai/AiToolkitModal.svelte') then { default: AiToolkitModal }}
			<AiToolkitModal bind:open={$aiToolkitOpen} />
		{/await}
	{/if}
	{#if $formulaDrillOpen}
		{#await import('$lib/components/study/FormulaDrillModal.svelte') then { default: FormulaDrillModal }}
			<FormulaDrillModal bind:open={$formulaDrillOpen} initialSubject={$formulaDrillSubject} />
		{/await}
	{/if}
{/if}

<style>
	.app-shell { --sidebar-w: clamp(250px, 22vw, 300px); position: relative; z-index: 1; min-height: 100vh; padding-left: var(--sidebar-w); background: transparent; transition: padding-left .24s ease; }
	.app-shell.sidebar-collapsed { --sidebar-w: 76px; }
	.app-shell.sidebar-resizing { transition: none; }
	/* Isolation keeps the z-index:-1 aurora above the shell background but below its content. */
	.app-shell.aurora-on { isolation: isolate; }
	.aurora { position: fixed; inset: 0; z-index: -1; overflow: hidden; pointer-events: none; opacity: .55; contain: strict; }
	.aurora i { position: absolute; width: 78vmax; height: 46vmax; border-radius: 50%; mix-blend-mode: screen; will-change: transform; animation: aurora-drift 26s ease-in-out infinite alternate; }
	.aurora i:nth-child(1) { top: -18vmax; left: -12vmax; background: radial-gradient(closest-side, color-mix(in srgb, var(--aurora-1), transparent 68%) 0%, color-mix(in srgb, var(--aurora-1), transparent 86%) 45%, transparent 74%); }
	.aurora i:nth-child(2) { top: -10vmax; right: -20vmax; background: radial-gradient(closest-side, color-mix(in srgb, var(--aurora-2), transparent 74%) 0%, color-mix(in srgb, var(--aurora-2), transparent 90%) 45%, transparent 74%); animation-duration: 32s; animation-delay: -9s; }
	.aurora i:nth-child(3) { bottom: -24vmax; left: 16vw; background: radial-gradient(closest-side, color-mix(in srgb, var(--aurora-3), transparent 74%) 0%, color-mix(in srgb, var(--aurora-3), transparent 90%) 45%, transparent 74%); animation-duration: 38s; animation-delay: -17s; }
	:global(:root[data-theme='light']) .aurora i, :global(:root[data-theme='notion']) .aurora i, :global(:root[data-theme='duolingo']) .aurora i, :global(:root[data-theme='anki']) .aurora i { mix-blend-mode: multiply; opacity: .5; }
	@keyframes aurora-drift {
		0% { transform: translate3d(0, 0, 0) rotate(0deg) scale(1); }
		50% { transform: translate3d(6vw, 4vh, 0) rotate(8deg) scale(1.12); }
		100% { transform: translate3d(-4vw, 8vh, 0) rotate(-6deg) scale(.94); }
	}
	:global(:root[data-reduced-motion='true']) .aurora i { animation: none; }
	@media (prefers-reduced-motion: reduce) { .aurora i { animation: none; } }
	.site-cursor-halo {
		position: fixed;
		inset: 0;
		z-index: 0;
		pointer-events: none;
		opacity: 0;
		background: radial-gradient(
			520px circle at var(--halo-x, -999px) var(--halo-y, -999px),
			color-mix(in srgb, var(--accent) 10%, transparent),
			transparent 68%
		);
		transition: opacity 0.22s ease;
	}
	:global(:root[data-cursor-halo='true']) .site-cursor-halo {
		opacity: 1;
	}
	:global(:root[data-eco='true']) .site-cursor-halo,
	:global(:root[data-reduced-motion='true']) .site-cursor-halo {
		display: none;
	}
	@media (hover: none), (prefers-reduced-motion: reduce) {
		.site-cursor-halo { display: none; }
	}
	.app-main { min-height: 100vh; }
	.topbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		min-height: 76px;
		padding: 1.05rem clamp(1rem, 2.5vw, 2.8rem);
		position: sticky;
		top: 0;
		z-index: 30;
		transition: min-height 0.26s var(--ease-spring, cubic-bezier(0.16, 1, 0.3, 1)), padding 0.26s var(--ease-spring, cubic-bezier(0.16, 1, 0.3, 1)), background 0.26s ease, border-color 0.26s ease, box-shadow 0.26s ease;
	}
	.topbar.scrolled {
		min-height: 62px;
		padding-top: 0.75rem;
		padding-bottom: 0.75rem;
		background: var(--glass-bg, var(--surface-3));
		backdrop-filter: blur(28px) saturate(190%);
		-webkit-backdrop-filter: blur(28px) saturate(190%);
		border-bottom: 1px solid var(--border-subtle);
		box-shadow: 0 8px 32px -8px rgba(0, 0, 0, 0.22), inset 0 -1px 0 var(--border-subtle), inset 0 1px 0 rgba(255, 255, 255, 0.08);
	}
	.page-heading, .topbar-actions { display: flex; align-items: center; flex-shrink: 0; }
	.page-heading { gap: .85rem; min-width: max-content; }
	.breadcrumb { margin: 0 0 .2rem; color: var(--text-secondary); font-size: .72rem; font-weight: 650; }
	.breadcrumb span { margin: 0 .26rem; color: color-mix(in srgb, var(--text-secondary), transparent 45%); }
	h2 { margin: 0; font-size: 1.15rem; line-height: 1.1; letter-spacing: -.035em; font-weight: 800; color: var(--text-primary); white-space: nowrap; }
	
	:global(:root[data-wallpaper='true']:not([data-wallpaper-luminance='bright'])) .topbar:not(.scrolled) .breadcrumb,
	:global(:root[data-live-wallpaper='true']) .topbar:not(.scrolled) .breadcrumb {
		color: rgba(255, 255, 255, 0.85) !important;
		text-shadow: 0 1px 3px rgba(0, 0, 0, 0.55) !important;
	}
	:global(:root[data-wallpaper='true']:not([data-wallpaper-luminance='bright'])) .topbar:not(.scrolled) .breadcrumb span,
	:global(:root[data-live-wallpaper='true']) .topbar:not(.scrolled) .breadcrumb span {
		color: rgba(255, 255, 255, 0.45) !important;
	}
	:global(:root[data-wallpaper='true']:not([data-wallpaper-luminance='bright'])) .topbar:not(.scrolled) h2,
	:global(:root[data-live-wallpaper='true']) .topbar:not(.scrolled) h2 {
		color: #ffffff !important;
		text-shadow: 0 1px 3px rgba(0, 0, 0, 0.55) !important;
	}
	.topbar-center {
		display: flex;
		align-items: center;
		justify-content: center;
		flex: 1;
		min-width: 0;
		padding: 0 1rem;
		position: relative;
	}
	.topbar-search-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		height: 36px;
		padding: 0 0.85rem;
		border-radius: 999px;
		background: var(--surface-2);
		border: 1px solid var(--border-subtle);
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 2px 8px rgba(0, 0, 0, 0.04);
		color: var(--text-secondary);
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
		transition: border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease, transform 0.2s var(--ease-spring, cubic-bezier(0.16, 1, 0.3, 1));
		width: min(320px, 100%);
		min-width: 0;
		overflow: hidden;
		max-width: 100%;
		box-sizing: border-box;
	}
	.topbar-search-pill:hover {
		border-color: var(--accent);
		color: var(--text-primary);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 15%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.12);
	}
	.topbar-search-pill:active {
		transform: scale(0.98);
	}
	.zen-exit-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		height: 34px;
		padding: 0 0.95rem;
		border-radius: 999px;
		background: #111827;
		border: 1px solid rgba(245, 158, 11, 0.4);
		color: #fbbf24;
		font-size: 0.76rem;
		font-weight: 700;
		cursor: pointer;
		box-shadow: 0 0 16px rgba(245, 158, 11, 0.25);
		transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.2s ease, box-shadow 0.2s ease;
		animation: pulseGlow 3s infinite alternate;
	}
	.zen-exit-pill:hover {
		transform: scale(1.02);
		border-color: #f59e0b;
		box-shadow: 0 0 22px rgba(245, 158, 11, 0.4);
	}
	@keyframes pulseGlow {
		from { box-shadow: 0 0 12px rgba(245, 158, 11, 0.2); }
		to { box-shadow: 0 0 20px rgba(245, 158, 11, 0.35); }
	}

	.topbar-notif-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		border: none;
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
		transition: color 0.15s ease, background-color 0.15s ease;
	}
	.topbar-notif-btn:hover,
	.topbar-notif-btn.active {
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 15%, transparent);
	}

	.app-shell.zen-mode {
		--sidebar-w: 0px !important;
		padding-left: 0 !important;
	}
	.app-shell.zen-mode :global(aside) {
		transform: translateX(-105%) !important;
		opacity: 0 !important;
		pointer-events: none !important;
		transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.25s ease !important;
	}
	.app-shell.zen-mode .topbar .topbar-actions .telemetry-capsule,
	.app-shell.zen-mode .topbar .topbar-actions .quick-add,
	.app-shell.zen-mode .topbar .topbar-actions :global(.quick-actions-btn),
	.app-shell.zen-mode .topbar .topbar-actions :global(.account-menu) {
		display: none !important;
	}
	.topbar-search-pill .search-hint {
		flex: 1;
		text-align: left;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		font-size: 0.76rem;
		color: var(--text-secondary);
	}
	.topbar-search-pill kbd {
		display: inline-flex;
		align-items: center;
		padding: 0.12rem 0.4rem;
		border-radius: 6px;
		background: var(--surface-1);
		border: 1px solid var(--border-subtle);
		font-size: 0.68rem;
		font-family: var(--font-mono, monospace);
		color: var(--text-secondary);
		line-height: 1;
		font-weight: 600;
	}
	.topbar-actions { display: flex; align-items: center; gap: .65rem; }

	/* Telemetry Capsule (Pillar 3.1) */
	.telemetry-capsule {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		background: var(--surface-2);
		backdrop-filter: blur(16px);
		-webkit-backdrop-filter: blur(16px);
		border: 1px solid var(--border-subtle);
		border-radius: 999px;
		padding: 3px 5px;
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 10px rgba(0, 0, 0, 0.06);
	}
	.capsule-sep {
		display: block;
		width: 1px;
		height: 16px;
		background: var(--border-subtle);
		margin: 0 2px;
	}
	.save-state {
		display: inline-flex;
		align-items: center;
		gap: .42rem;
		height: 30px;
		padding: 0 .65rem;
		border-radius: 999px;
		background: transparent;
		color: var(--text-secondary);
		font-size: .74rem;
		font-weight: 600;
		font-family: var(--font-mono, monospace);
		font-variant-numeric: tabular-nums;
		border: none;
	}
	.save-state i { display: block; width: 6px; height: 6px; border-radius: 99px; background: var(--success); box-shadow: 0 0 6px var(--success); }
	.save-state.error i { background: var(--danger); box-shadow: 0 0 6px var(--danger); }

	.telemetry-capsule :global(.streak-button),
	.telemetry-capsule :global(.tri-rings-btn) {
		background: transparent !important;
		border: none !important;
		box-shadow: none !important;
		height: 30px !important;
		padding: 0 8px !important;
		color: var(--text-primary) !important;
		border-radius: 999px !important;
		transition: background 0.16s ease !important;
	}
	.telemetry-capsule :global(.streak-button:hover),
	.telemetry-capsule :global(.tri-rings-btn:hover) {
		background: color-mix(in srgb, var(--accent) 12%, transparent) !important;
		transform: none !important;
	}
	.telemetry-capsule :global(.streak-button .flame) {
		color: var(--accent) !important;
		filter: none !important;
	}
	.telemetry-capsule :global(.streak-button .count),
	.telemetry-capsule :global(.tri-rings-btn .count-pill) {
		color: var(--text-primary) !important;
		text-shadow: none !important;
		font-weight: 700 !important;
		font-family: var(--font-mono, monospace) !important;
		font-variant-numeric: tabular-nums !important;
	}
	.telemetry-capsule :global(.tri-rings-btn .count-pill.complete) {
		color: var(--success) !important;
		text-shadow: none !important;
	}

	.quick-add {
		display: inline-flex;
		align-items: center;
		gap: .42rem;
		height: 36px;
		padding: 0 1rem;
		border-radius: 12px;
		color: var(--accent-contrast, #ffffff);
		background: var(--accent);
		border: 1px solid rgba(255, 255, 255, 0.25);
		box-shadow: 0 4px 16px color-mix(in srgb, var(--accent), transparent 30%), 0 2px 6px rgba(0, 0, 0, 0.3);
		font-size: .78rem;
		font-weight: 750;
		text-decoration: none;
		transition: transform 0.2s var(--ease-ios-spring), filter 0.2s ease, box-shadow 0.2s ease;
		-webkit-tap-highlight-color: transparent;
	}
	.quick-add:hover {
		transform: translateY(-1px);
		filter: brightness(1.1);
		box-shadow: 0 6px 20px color-mix(in srgb, var(--accent), transparent 20%), 0 3px 8px rgba(0, 0, 0, 0.4);
	}
	.quick-add:active { transform: scale(0.96); }

	main { width: min(100%, 1560px); margin: 0 auto; padding: clamp(1.5rem, 3.5vw, 3.5rem) clamp(1.5rem, 4vw, 4rem) 4rem; }
	.mobile-menu {
		display: none;
		width: 38px;
		height: 38px;
		place-items: center;
		border: 1.5px solid color-mix(in srgb, var(--accent) 65%, rgba(255, 255, 255, 0.35));
		border-radius: 12px;
		color: var(--accent-contrast, #ffffff);
		background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 28%, rgba(20, 16, 38, 0.65)), color-mix(in srgb, var(--accent) 18%, rgba(12, 10, 24, 0.78)));
		backdrop-filter: blur(16px);
		-webkit-backdrop-filter: blur(16px);
		box-shadow: 0 4px 18px -2px color-mix(in srgb, var(--accent) 45%, transparent), 0 0 14px -2px color-mix(in srgb, var(--accent) 30%, transparent);
	}
	.scrim { display: none; }
	
	@media (max-width: 1360px) {
		.topbar-search-pill kbd { display: none; }
		.topbar-search-pill { width: min(230px, 100%); padding: 0 0.75rem; }
		.topbar-actions { gap: 0.45rem; }
		.quick-add { padding: 0 0.78rem; }
	}
	@media (max-width: 1200px) {
		.topbar-search-pill { width: min(170px, 100%); }
	}
	@media (max-width: 1024px) {
		.topbar-search-pill {
			width: 36px;
			height: 36px;
			padding: 0;
			justify-content: center;
			flex-shrink: 0;
		}
		.topbar-search-pill .search-hint,
		.topbar-search-pill kbd {
			display: none;
		}
		.save-state {
			padding: 0 0.4rem;
		}
	}
	@media (max-width: 900px) {
		.topbar {
			padding-left: 1.25rem;
			padding-right: 1.25rem;
		}
		.save-state {
			display: none;
		}
		.quick-add span {
			display: none;
		}
		.quick-add {
			width: 36px;
			height: 36px;
			padding: 0;
			justify-content: center;
			border-radius: 50%;
		}
	}

	@media (max-width: 768px) {
		.app-shell { --sidebar-w: 0px !important; padding-left: 0; }
		.app-shell.sidebar-collapsed { padding-left: 0; }
		.topbar-center { display: contents; }
		.topbar {
			min-height: calc(max(env(safe-area-inset-top), 14px) + 54px) !important;
			padding-top: max(env(safe-area-inset-top), 14px) !important;
			padding-left: 1.15rem;
			padding-right: 1.15rem;
			padding-bottom: 0.75rem;
			gap: 0.5rem;
			position: sticky;
			top: 0;
			z-index: 30;
			-webkit-font-smoothing: antialiased;
			-moz-osx-font-smoothing: grayscale;
		}
		.topbar:not(.scrolled) {
			background: transparent !important;
			backdrop-filter: none !important;
			-webkit-backdrop-filter: none !important;
			border-bottom: 1px solid transparent !important;
			box-shadow: none !important;
		}
		.topbar.scrolled {
			min-height: calc(max(env(safe-area-inset-top), 14px) + 52px) !important;
			padding-top: max(env(safe-area-inset-top), 14px) !important;
			padding-bottom: 0.65rem !important;
			background: color-mix(in srgb, var(--surface-1, #12101e) 98%, transparent) !important;
			backdrop-filter: none !important;
			-webkit-backdrop-filter: none !important;
			border-bottom: 1px solid var(--border-subtle) !important;
			box-shadow: 0 4px 20px -4px rgba(0, 0, 0, 0.45) !important;
		}
		:global(:root[data-theme='light']) .topbar.scrolled,
		:global(:root[data-theme='notion']) .topbar.scrolled,
		:global(:root[data-theme='duolingo']) .topbar.scrolled,
		:global(:root[data-theme='anki']) .topbar.scrolled,
		:global(:root[data-theme='master']) .topbar.scrolled {
			background: rgba(255, 255, 255, 0.98) !important;
			backdrop-filter: none !important;
			-webkit-backdrop-filter: none !important;
			border-bottom: 1px solid rgba(0, 0, 0, 0.1) !important;
			box-shadow: 0 4px 18px -4px rgba(0, 0, 0, 0.08) !important;
		}
		.breadcrumb { display: none; }
		.page-heading { gap: 0.6rem; min-width: 0; flex: 1 1 auto; }
		.page-heading > div { min-width: 0; }
		.page-heading h2 { font-size: 1.05rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
		@media (max-width: 380px) {
			.topbar { padding-left: 0.65rem; padding-right: 0.65rem; }
		}
		@media (max-width: 480px) {
			.page-heading h2 { display: none; }
		}
		.topbar-actions { gap: 0.35rem; flex: 0 0 auto; }
		.topbar-search-pill {
			width: 36px;
			height: 36px;
			padding: 0;
			justify-content: center;
			flex-shrink: 0;
		}
		.topbar-search-pill .search-hint,
		.topbar-search-pill kbd { display: none; }
		.capsule-sep,
		.topbar-notif-btn { display: none; }
		.zen-exit-pill { padding: 0 0.7rem; }
		.zen-exit-pill span { max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
		.telemetry-capsule {
			padding: 2px 4px !important;
			gap: 1px !important;
		}
		.telemetry-capsule :global(.streak-button),
		.telemetry-capsule :global(.tri-rings-btn) {
			padding: 0 4px !important;
			height: 28px !important;
		}
		.mobile-menu {
			display: grid;
			width: 38px;
			height: 38px;
			border-radius: 50%;
			border: 1.5px solid color-mix(in srgb, var(--accent) 65%, rgba(255, 255, 255, 0.35));
			background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 35%, rgba(20, 16, 38, 0.92)), color-mix(in srgb, var(--accent) 22%, rgba(12, 10, 24, 0.95)));
			backdrop-filter: none !important;
			-webkit-backdrop-filter: none !important;
			color: var(--accent-contrast, #ffffff);
			box-shadow: 0 4px 18px -2px color-mix(in srgb, var(--accent) 45%, transparent), 0 0 14px -2px color-mix(in srgb, var(--accent) 30%, transparent);
		}
		.mobile-menu:active {
			transform: scale(0.92);
		}
		.save-state { display: none; }
		.quick-add span { display: none; }
		.quick-add {
			width: 36px;
			height: 36px;
			border-radius: 50%;
			justify-content: center;
			padding: 0;
			box-shadow: 0 4px 14px color-mix(in srgb, var(--accent), transparent 60%);
		}
		.quick-add:active {
			transform: scale(0.92);
		}
		@media (max-width: 600px) {
			.topbar-actions :global(.signin) {
				width: 36px;
				height: 36px;
				padding: 0;
				justify-content: center;
			}
			.topbar-actions :global(.signin span) {
				display: none;
			}
		}
		@media (max-width: 480px) {
			.topbar-actions :global(.quick-actions-wrapper) {
				display: none;
			}
		}
		main {
			padding: 1rem .85rem;
			padding-bottom: calc(88px + max(env(safe-area-inset-bottom), 16px)) !important;
		}
		.scrim {
			display: block;
			position: fixed;
			z-index: 115;
			inset: 0;
			width: 100%;
			height: 100%;
			padding: 0;
			border: 0;
			background: rgba(0, 0, 0, 0.60);
			backdrop-filter: blur(28px) saturate(190%);
			-webkit-backdrop-filter: blur(28px) saturate(190%);
			pointer-events: auto;
			cursor: pointer;
		}
	}

	:global(:root[data-theme='light']) .breadcrumb,
	:global(:root[data-theme='notion']) .breadcrumb,
	:global(:root[data-theme='duolingo']) .breadcrumb,
	:global(:root[data-theme='anki']) .breadcrumb,
	:global(:root[data-theme='master']) .breadcrumb,
	:global(:root[data-wallpaper-luminance='bright']) .breadcrumb {
		color: var(--text-secondary) !important;
		text-shadow: none !important;
	}
	:global(:root[data-theme='light']) h2,
	:global(:root[data-theme='notion']) h2,
	:global(:root[data-theme='duolingo']) h2,
	:global(:root[data-theme='anki']) h2,
	:global(:root[data-theme='master']) h2,
	:global(:root[data-wallpaper-luminance='bright']) h2 {
		color: var(--text-primary) !important;
		text-shadow: none !important;
	}
	:global(:root[data-theme='light']) .save-state,
	:global(:root[data-theme='light']) .mobile-menu,
	:global(:root[data-theme='light']) .topbar-actions :global(.streak-button),
	:global(:root[data-theme='light']) .topbar-actions :global(.tri-rings-btn),
	:global(:root[data-theme='light']) .topbar-actions :global(.signin),
	:global(:root[data-theme='light']) .topbar-actions :global(.avatar-btn),
	:global(:root[data-theme='notion']) .save-state,
	:global(:root[data-theme='notion']) .mobile-menu,
	:global(:root[data-theme='notion']) .topbar-actions :global(.streak-button),
	:global(:root[data-theme='notion']) .topbar-actions :global(.tri-rings-btn),
	:global(:root[data-theme='notion']) .topbar-actions :global(.signin),
	:global(:root[data-theme='notion']) .topbar-actions :global(.avatar-btn),
	:global(:root[data-theme='duolingo']) .save-state,
	:global(:root[data-theme='duolingo']) .mobile-menu,
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.streak-button),
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.tri-rings-btn),
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.signin),
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.avatar-btn),
	:global(:root[data-theme='anki']) .save-state,
	:global(:root[data-theme='anki']) .mobile-menu,
	:global(:root[data-theme='anki']) .topbar-actions :global(.streak-button),
	:global(:root[data-theme='anki']) .topbar-actions :global(.tri-rings-btn),
	:global(:root[data-theme='anki']) .topbar-actions :global(.signin),
	:global(:root[data-theme='anki']) .topbar-actions :global(.avatar-btn),
	:global(:root[data-theme='master']) .save-state,
	:global(:root[data-theme='master']) .mobile-menu,
	:global(:root[data-theme='master']) .topbar-actions :global(.streak-button),
	:global(:root[data-theme='master']) .topbar-actions :global(.tri-rings-btn),
	:global(:root[data-theme='master']) .topbar-actions :global(.signin),
	:global(:root[data-theme='master']) .topbar-actions :global(.avatar-btn),
	:global(:root[data-wallpaper-luminance='bright']) .save-state,
	:global(:root[data-wallpaper-luminance='bright']) .mobile-menu,
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.streak-button),
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.tri-rings-btn),
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.signin),
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.avatar-btn) {
		background: color-mix(in srgb, var(--accent) 22%, rgba(255, 255, 255, 0.90)) !important;
		border: 1.5px solid color-mix(in srgb, var(--accent) 55%, rgba(0, 0, 0, 0.14)) !important;
		color: var(--text-primary) !important;
		box-shadow: 0 3px 14px color-mix(in srgb, var(--accent) 28%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.8) !important;
		text-shadow: none !important;
	}
	:global(:root[data-theme='light']) .topbar-actions :global(.streak-button:hover),
	:global(:root[data-theme='light']) .topbar-actions :global(.tri-rings-btn:hover),
	:global(:root[data-theme='light']) .topbar-actions :global(.signin:hover),
	:global(:root[data-theme='light']) .topbar-actions :global(.avatar-btn:hover),
	:global(:root[data-theme='notion']) .topbar-actions :global(.streak-button:hover),
	:global(:root[data-theme='notion']) .topbar-actions :global(.tri-rings-btn:hover),
	:global(:root[data-theme='notion']) .topbar-actions :global(.signin:hover),
	:global(:root[data-theme='notion']) .topbar-actions :global(.avatar-btn:hover),
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.streak-button:hover),
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.tri-rings-btn:hover),
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.signin:hover),
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.avatar-btn:hover),
	:global(:root[data-theme='anki']) .topbar-actions :global(.streak-button:hover),
	:global(:root[data-theme='anki']) .topbar-actions :global(.tri-rings-btn:hover),
	:global(:root[data-theme='anki']) .topbar-actions :global(.signin:hover),
	:global(:root[data-theme='anki']) .topbar-actions :global(.avatar-btn:hover),
	:global(:root[data-theme='master']) .topbar-actions :global(.streak-button:hover),
	:global(:root[data-theme='master']) .topbar-actions :global(.tri-rings-btn:hover),
	:global(:root[data-theme='master']) .topbar-actions :global(.signin:hover),
	:global(:root[data-theme='master']) .topbar-actions :global(.avatar-btn:hover),
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.streak-button:hover),
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.tri-rings-btn:hover),
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.signin:hover),
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.avatar-btn:hover) {
		border-color: var(--accent) !important;
		background: color-mix(in srgb, var(--accent) 32%, rgba(255, 255, 255, 0.96)) !important;
		box-shadow: 0 4px 18px -2px color-mix(in srgb, var(--accent) 45%, transparent) !important;
	}
	:global(:root[data-theme='light']) .topbar-actions :global(.streak-button .count),
	:global(:root[data-theme='light']) .topbar-actions :global(.tri-rings-btn .count-pill),
	:global(:root[data-theme='notion']) .topbar-actions :global(.streak-button .count),
	:global(:root[data-theme='notion']) .topbar-actions :global(.tri-rings-btn .count-pill),
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.streak-button .count),
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.tri-rings-btn .count-pill),
	:global(:root[data-theme='anki']) .topbar-actions :global(.streak-button .count),
	:global(:root[data-theme='anki']) .topbar-actions :global(.tri-rings-btn .count-pill),
	:global(:root[data-theme='master']) .topbar-actions :global(.streak-button .count),
	:global(:root[data-theme='master']) .topbar-actions :global(.tri-rings-btn .count-pill),
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.streak-button .count),
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.tri-rings-btn .count-pill) {
		color: var(--accent) !important;
		font-weight: 850 !important;
	}
	:global(:root[data-theme='light']) .topbar-actions :global(.tri-rings-btn .count-pill.complete),
	:global(:root[data-theme='notion']) .topbar-actions :global(.tri-rings-btn .count-pill.complete),
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.tri-rings-btn .count-pill.complete),
	:global(:root[data-theme='anki']) .topbar-actions :global(.tri-rings-btn .count-pill.complete),
	:global(:root[data-theme='master']) .topbar-actions :global(.tri-rings-btn .count-pill.complete),
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.tri-rings-btn .count-pill.complete) {
		color: var(--success, #2af598) !important;
	}
	:global(:root[data-theme='light']) .topbar-actions :global(.streak-button .flame),
	:global(:root[data-theme='notion']) .topbar-actions :global(.streak-button .flame),
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.streak-button .flame),
	:global(:root[data-theme='anki']) .topbar-actions :global(.streak-button .flame),
	:global(:root[data-theme='master']) .topbar-actions :global(.streak-button .flame),
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.streak-button .flame) {
		color: var(--accent) !important;
	}
	:global(:root[data-theme='light']) .topbar-actions :global(.signin),
	:global(:root[data-theme='notion']) .topbar-actions :global(.signin),
	:global(:root[data-theme='duolingo']) .topbar-actions :global(.signin),
	:global(:root[data-theme='anki']) .topbar-actions :global(.signin),
	:global(:root[data-theme='master']) .topbar-actions :global(.signin),
	:global(:root[data-wallpaper-luminance='bright']) .topbar-actions :global(.signin) {
		color: var(--text-primary) !important;
	}

.live-wallpaper-bg { position: fixed; inset: 0; width: 100vw; height: 100vh; object-fit: cover; z-index: 0; pointer-events: none; opacity: 0.95; -webkit-transform: translateZ(0); transform: translateZ(0); }
:global(:root[data-theme*="-dark"]) .live-wallpaper-bg { opacity: 0.65; }

.wallpaper-adaptive-scrim {
	position: fixed;
	inset: 0;
	width: 100vw;
	height: 100vh;
	z-index: 0;
	pointer-events: none;
	background: radial-gradient(circle at 50% 28%, transparent 40%, rgba(0, 0, 0, 0.45) 100%), var(--wallpaper-adaptive-scrim, rgba(0, 0, 0, 0.22));
	transition: background 0.4s ease;
}
</style>

