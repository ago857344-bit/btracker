<script lang="ts">
	import { onMount } from 'svelte';
	import { SITE_HOST, SITE_URL } from '$lib/seo';
	import { fade } from 'svelte/transition';
	import { browser } from '$app/environment';
	import { goto } from '$app/navigation';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import GetStartedModal from '$lib/components/GetStartedModal.svelte';
	import { applyLandingTheme, setLandingThemePref } from '$lib/utils/landingTheme';

	type Mode = 'tracker' | 'mock';
	type MockTab = 'tests' | 'home';
	type MockDevice = 'laptop' | 'mobile';
	type Stage = 'mains' | 'advanced' | 'olympiad';

	const NAV_LINKS = [
		{ label: 'Method', href: '#method' },
		{ label: 'System', href: '/system' },
		{ label: 'Stages', href: '/stages' },
		{ label: 'Playbooks', href: '/playbooks' },
		{ label: 'FAQ', href: '/faq' }
	];

	const TELEMETRY_ALERTS = [
		'[Physics: Mechanics] Q14 logged in 6s',
		'[Tests] BTest 12 logged → rank updated',
		'[Revision] 14 cards due → queue set'
	];

	const subjectSignals = [
		{ id: 'physics', label: 'Physics', retention: 82, recall: 74 },
		{ id: 'chemistry', label: 'Chemistry', retention: 76, recall: 69 },
		{ id: 'maths', label: 'Maths', retention: 88, recall: 71 }
	];

	const pinSteps = [
		{
			kicker: '01',
			title: 'Instant log',
			line: 'Catch the question while the thinking is fresh.',
			long:
				'Subject, chapter, marks — under ten seconds. The timer starts only if you want it; the log never waits for the perfect moment.',
			foot: 'Input: one attempt'
		},
		{
			kicker: '02',
			title: 'Spaced deck',
			line: 'Wrong or slow questions come back on schedule.',
			long:
				'Every miss becomes a card. Intervals decide what returns today, so revision is a system instead of a mood.',
			foot: 'Output: active recall'
		},
		{
			kicker: '03',
			title: 'Test post-mortem',
			line: 'Every mock lands in one ledger.',
			long:
				'Score, accuracy and the subject split sit next to every past paper. The leak is visible without opening a notebook.',
			foot: 'Output: an honest scoreline'
		}
	] as const;

	const stageOrder: Stage[] = ['mains', 'advanced', 'olympiad'];

	const stages: Record<
		Stage,
		{
			label: string;
			tag: string;
			marks: string;
			question: string;
			topics: string[];
			difficulty: number;
			time: string;
			note: string;
		}
	> = {
		mains: {
			label: 'JEE Mains',
			tag: 'Objective · single correct',
			marks: '+4 / −1',
			question:
				'A block of mass 2 kg is pulled up a 30° incline by a force of 20 N. If the coefficient of friction is 0.2, find the acceleration of the block.',
			topics: ['Laws of motion', 'Friction', 'Inclines'],
			difficulty: 3,
			time: 'Suggested: 90s',
			note: 'Speed and elimination'
		},
		advanced: {
			label: 'JEE Advanced',
			tag: 'Numerical · multi-concept',
			marks: '+4 / 0',
			question:
				'A uniform rod of length L and mass M is hinged at one end and released from rest at 60° from the vertical. Find its angular velocity as it passes through the vertical.',
			topics: ['Rotational mechanics', 'Energy', 'Moment of inertia'],
			difficulty: 4,
			time: 'Suggested: 3 min',
			note: 'Depth and connection'
		},
		olympiad: {
			label: 'Olympiad',
			tag: 'Proof · multi-step',
			marks: '6 marks',
			question:
				'A particle moves in a central potential V(r) = −k/r². Show that circular orbits are unstable for every nonzero angular momentum.',
			topics: ['Central forces', 'Stability', 'Effective potential'],
			difficulty: 5,
			time: 'Suggested: 12 min',
			note: 'Proof and rigor'
		}
	};

	const notes = [
		{
			quote: 'The 25-minute post-mortem after every mock.',
			copy: 'A guided debrief that turns a bad test into next week’s plan instead of a bad mood.',
			tag: 'Mock debrief',
			pill: 'Free playbook',
			href: '/playbooks/mock-post-mortem',
			tone: 'peach'
		},
		{
			quote: 'Use PYQs three times, not once.',
			copy: 'First pass for exposure, second for pattern, third for speed. The cycle most toppers actually run.',
			tag: 'PYQ cycle',
			pill: 'Open library',
			href: '/guides/pyq-strategy',
			tone: 'lav'
		},
		{
			quote: 'Choose your exam-day attempt order in advance.',
			copy: 'Decide the order of sections before the hall, not inside it. A calm plan beats a heroic one.',
			tag: 'Exam day',
			pill: 'No card needed',
			href: '/playbooks/attempt-order',
			tone: 'sage'
		},
		{
			quote: 'Build a revision system that survives a busy week.',
			copy: 'Spaced repetition only works if it survives your worst week, not your best one.',
			tag: 'Revision',
			pill: 'Read free',
			href: '/playbooks/spaced-revision-engine',
			tone: 'butter'
		}
	];

	const faqs = [
		{
			q: 'Is BTracker really free?',
			tag: 'Pricing',
			a: 'Yes. Every feature — question log, focus timer, spaced decks, mock analytics and the AI mentor — is included. No card, no trial clock, no locked tier.',
			href: '/login',
			link: 'Start free'
		},
		{
			q: 'Do I have to change my coaching or study material?',
			tag: 'Workflow',
			a: 'No. Log questions from any module, DPP, PYQ set or reference book. BTracker sits beside your routine; it does not replace it.',
			href: '/playbooks',
			link: 'Browse the playbooks'
		},
		{
			q: 'Which exams and stages does it support?',
			tag: 'Coverage',
			a: 'JEE Main, JEE Advanced and Olympiad-style practice. Goals are organised by stage, from early Class 11 through a dropper year.',
			href: '/stages',
			link: 'Compare stage strategies'
		},
		{
			q: 'What happens to my data if I switch devices?',
			tag: 'Sync',
			a: 'Sign in and your tracker syncs to the cloud, so the same log, decks and analytics follow you. The local copy is a cache, never the source of truth.',
			href: '/login',
			link: 'Sign in with Google'
		},
		{
			q: 'How do mock tests fit in?',
			tag: 'Tests',
			a: 'Log a test with subject scores and your mistakes. BTracker keeps the score history, accuracy and marks lost next to your question log, so the next study block starts from evidence.',
			href: '/playbooks/mock-post-mortem',
			link: 'Read the post-mortem method'
		},
		{
			q: 'Can I try it without signing in?',
			tag: 'Getting started',
			a: 'You can open the app and start logging without an account. Signing in with Google turns on cloud sync, so your work follows you to another device.',
			href: '/login',
			link: 'Continue with Google'
		}
	];

	const workflowTabs = [
		{ id: 'logger', label: 'Instant log', icon: 'grid', badge: 'Multi-source' },
		{ id: 'revision', label: 'Spaced recall', icon: 'revise', badge: 'Deck engine' },
		{ id: 'analytics', label: 'Telemetry', icon: 'stats', badge: 'Heatmap' },
		{ id: 'focus', label: 'Deep work', icon: 'focus', badge: 'Timer' }
	] as const;

	let mode: Mode = 'tracker';
	let mockTab: MockTab = 'tests';
	let mockDevice: MockDevice = 'laptop';
	let stage: Stage = 'mains';
	let activeSubject = 'physics';
	let mobileOpen = false;
	let reduced = false;

	let getStartedModalOpen = false;

	let activeTab: string = 'logger';
	let tabNavEl: HTMLElement | null = null;
	let pillLeft = 0;
	let pillWidth = 140;
	let pillReady = false;

	let focusSeconds = 25 * 60;
	let focusTimer: ReturnType<typeof setInterval> | null = null;

	let heroArtEl: HTMLElement | undefined;
	let pinEl: HTMLElement | undefined;
	let pinFill = 0;
	let pinStage = 0;

	let faqEl: HTMLElement | null = null;
	let faqActive = 0;
	let faqPillY = 0;
	let faqPillH = 0;
	let faqReady = false;

	let revealIO: IntersectionObserver | undefined;
	let tickRaf = 0;

	let ribbonShown = TELEMETRY_ALERTS[0];
	let ribbonIndex = 0;
	let ribbonTimer: ReturnType<typeof setTimeout> | undefined;
	let ribbonRun = 0;

	let solvedCount = 42;
	let dailyTargetPct = 76;
	let isIncrementing = false;
	let lastIncrementTime = 0;
	let floatingParticles: Array<{ id: number; text: string }> = [];
	let modulePct = 82;
	let dppPct = 90;
	let pyqPct = 74;
	let bookPct = 68;

	let audioCtx: AudioContext | null = null;

	const CIRCLE_RADIUS = 36;
	const CIRCLE_CIRCUMFERENCE = 2 * Math.PI * CIRCLE_RADIUS;
	$: circleOffset = CIRCLE_CIRCUMFERENCE * (1 - dailyTargetPct / 100);

	$: signal = subjectSignals.find((subject) => subject.id === activeSubject) ?? subjectSignals[0];
	$: stageData = stages[stage];

	$: mockSrc =
		mockDevice === 'laptop'
			? mockTab === 'tests'
				? '/landing/app-tests-desktop.jpg'
				: '/landing/dashboard.jpg'
			: mockTab === 'tests'
				? '/landing/app-tests.jpg'
				: '/landing/dashboard-mobile.jpg';

	$: mockDims =
		mockDevice === 'laptop'
			? mockTab === 'tests'
				? { w: 2000, h: 1250 }
				: { w: 2000, h: 1556 }
			: mockTab === 'tests'
				? { w: 780, h: 1548 }
				: { w: 780, h: 1688 };

	$: mockAlt =
		mockTab === 'tests'
			? 'The real BTracker Tests screen listing past papers with scores and subject-wise marks'
			: 'The real BTracker dashboard showing daily progress, focus time and exam countdown';

	function playClickSound(freq = 520, duration = 0.05) {
		if (!browser) return;
		try {
			if (!audioCtx) {
				const AudioClass =
					window.AudioContext ??
					(window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
				audioCtx = new AudioClass();
			}
			if (audioCtx.state === 'suspended') void audioCtx.resume();
			const osc = audioCtx.createOscillator();
			const gain = audioCtx.createGain();
			osc.type = 'sine';
			osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
			osc.frequency.exponentialRampToValueAtTime(freq * 0.4, audioCtx.currentTime + duration);
			gain.gain.setValueAtTime(0.05, audioCtx.currentTime);
			gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
			osc.connect(gain);
			gain.connect(audioCtx.destination);
			osc.start();
			osc.stop(audioCtx.currentTime + duration);
		} catch {
			/* audio policy */
		}
	}

	function scrollToId(hash: string) {
		const el = document.querySelector<HTMLElement>(hash);
		el?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
	}

	function handleNavClick(href: string) {
		mobileOpen = false;
		if (href === '#top') {
			window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
			return;
		}
		if (href.startsWith('/landing#') || href.startsWith('#')) {
			const hash = href.includes('#') ? '#' + href.split('#')[1] : href;
			if (mode === 'mock') {
				setMode('tracker');
				setTimeout(() => scrollToId(hash), 160);
			} else {
				scrollToId(hash);
			}
			return;
		}
		applyLandingTheme('dark');
		void goto(href);
	}

	function setMode(next: Mode) {
		if (mode === next) return;
		mode = next;
		mobileOpen = false;
		if (next === 'mock') stopRibbon();
		else startRibbon();
		window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
		if (next === 'tracker') {
			setTimeout(() => {
				startReveals();
				measureFaq();
				updatePin();
				updateHero();
				updatePillPosition();
			}, 60);
		}
	}

	function selectMockTab(tab: MockTab) {
		mockTab = tab;
		playClickSound(560, 0.04);
	}

	function selectMockDevice(device: MockDevice) {
		mockDevice = device;
		playClickSound(620, 0.04);
	}

	function handleQuestionIncrement(amount = 1) {
		solvedCount += amount;
		isIncrementing = true;
		lastIncrementTime = Date.now();
		dailyTargetPct = Math.min(100, dailyTargetPct + (amount > 1 ? 8 : 3));
		modulePct = Math.min(100, modulePct + (amount > 1 ? 6 : 2));
		dppPct = Math.min(100, dppPct + (amount > 1 ? 5 : 2));
		pyqPct = Math.min(100, pyqPct + (amount > 1 ? 7 : 3));
		bookPct = Math.min(100, bookPct + (amount > 1 ? 8 : 4));

		const id = Date.now() + Math.random();
		floatingParticles = [...floatingParticles, { id, text: `+${amount}` }];
		setTimeout(() => {
			floatingParticles = floatingParticles.filter((p) => p.id !== id);
		}, 900);

		setTimeout(() => {
			if (Date.now() - lastIncrementTime >= 280) isIncrementing = false;
		}, 300);

		playClickSound(amount > 1 ? 680 : 560);
	}

	function resetLoggerDemo() {
		solvedCount = 42;
		dailyTargetPct = 76;
		modulePct = 82;
		dppPct = 90;
		pyqPct = 74;
		bookPct = 68;
		playClickSound(420, 0.08);
	}

	function updatePillPosition() {
		if (!tabNavEl) return;
		const activeBtn = tabNavEl.querySelector<HTMLElement>(`[data-tab-id="${activeTab}"]`);
		if (!activeBtn) return;
		pillLeft = activeBtn.offsetLeft;
		pillWidth = activeBtn.offsetWidth;
		pillReady = true;
	}

	function selectTab(id: string) {
		activeTab = id;
		updatePillPosition();
		playClickSound(600, 0.04);
	}

	function formatFocusTime(sec: number): string {
		const m = Math.floor(sec / 60);
		const s = sec % 60;
		return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
	}

	function spotlight(node: HTMLElement) {
		let raf = 0;
		let x = 0;
		let y = 0;

		const paint = () => {
			raf = 0;
			const rect = node.getBoundingClientRect();
			node.style.setProperty('--mouse-x', `${x - rect.left}px`);
			node.style.setProperty('--mouse-y', `${y - rect.top}px`);
		};

		const onMove = (event: PointerEvent) => {
			if (reduced || event.pointerType !== 'mouse') return;
			x = event.clientX;
			y = event.clientY;
			if (!raf) raf = requestAnimationFrame(paint);
		};

		node.addEventListener('pointermove', onMove, { passive: true });

		return {
			destroy() {
				node.removeEventListener('pointermove', onMove);
				if (raf) cancelAnimationFrame(raf);
			}
		};
	}

	function updateHero() {
		if (!heroArtEl) return;
		if (reduced || window.innerWidth < 761) {
			heroArtEl.style.transform = '';
			return;
		}
		const drift = Math.min(window.scrollY * 0.03, 22);
		heroArtEl.style.transform = `translate3d(0, ${drift}px, 0)`;
	}

	function updatePin() {
		if (!pinEl) return;
		if (reduced || window.innerWidth < 1024) {
			pinFill = 1;
			return;
		}
		const total = Math.max(1, pinEl.offsetHeight - window.innerHeight);
		const p = Math.min(1, Math.max(0, -pinEl.getBoundingClientRect().top / total));
		const fill = Math.round(p * 1000) / 1000;
		if (fill !== pinFill) pinFill = fill;
		const next = Math.min(2, Math.floor(p * 3));
		if (next !== pinStage) pinStage = next;
	}

	function goPin(i: number) {
		if (!pinEl || reduced || window.innerWidth < 1024) {
			pinStage = i;
			return;
		}
		const total = Math.max(1, pinEl.offsetHeight - window.innerHeight);
		const top = window.scrollY + pinEl.getBoundingClientRect().top;
		window.scrollTo({ top: top + total * ((i + 0.5) / 3), behavior: 'smooth' });
	}

	function measureFaq() {
		if (!faqEl) return;
		const buttons = Array.from(faqEl.querySelectorAll<HTMLButtonElement>('.lx-faq-q'));
		const btn = buttons[faqActive];
		if (!btn) return;
		faqPillY = btn.offsetTop;
		faqPillH = btn.offsetHeight;
		faqReady = true;
	}

	function selectFaq(i: number) {
		faqActive = i;
		measureFaq();
	}

	function heroTilt(node: HTMLElement) {
		const frame = node.querySelector<HTMLElement>('.lx-hero-frame');
		if (!frame) return;

		let raf = 0;
		let targetX = 0;
		let targetY = 0;
		let currentX = 0;
		let currentY = 0;

		const allowed = () => window.innerWidth > 1080 && !reduced;

		const paint = () => {
			currentX += (targetX - currentX) * 0.16;
			currentY += (targetY - currentY) * 0.16;
			const settled = Math.abs(targetX - currentX) < 0.03 && Math.abs(targetY - currentY) < 0.03;
			if (settled) {
				currentX = targetX;
				currentY = targetY;
			}
			frame.style.transform = `perspective(1500px) rotateY(${(-5 + currentY).toFixed(3)}deg) rotateX(${(3 + currentX).toFixed(3)}deg)`;
			raf = settled ? 0 : requestAnimationFrame(paint);
		};

		const kick = () => {
			if (!raf) raf = requestAnimationFrame(paint);
		};

		const onMove = (event: PointerEvent) => {
			if (event.pointerType !== 'mouse' || !allowed()) return;
			const rect = node.getBoundingClientRect();
			const relX = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1));
			const relY = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1));
			targetY = -relX * 5;
			targetX = relY * 4;
			kick();
		};

		const onLeave = () => {
			if (!frame.style.transform) return;
			targetX = 0;
			targetY = 0;
			kick();
		};

		const onResize = () => {
			if (allowed()) return;
			if (raf) cancelAnimationFrame(raf);
			raf = 0;
			targetX = 0;
			targetY = 0;
			currentX = 0;
			currentY = 0;
			frame.style.transform = '';
		};

		node.addEventListener('pointermove', onMove, { passive: true });
		node.addEventListener('pointerleave', onLeave);
		window.addEventListener('resize', onResize);

		return {
			destroy() {
				node.removeEventListener('pointermove', onMove);
				node.removeEventListener('pointerleave', onLeave);
				window.removeEventListener('resize', onResize);
				if (raf) cancelAnimationFrame(raf);
			}
		};
	}

	function stopRibbon() {
		if (ribbonTimer) clearTimeout(ribbonTimer);
		ribbonTimer = undefined;
	}

	function startRibbon() {
		stopRibbon();
		ribbonRun += 1;
		const run = ribbonRun;
		const full = TELEMETRY_ALERTS[ribbonIndex % TELEMETRY_ALERTS.length];
		ribbonIndex = (ribbonIndex + 1) % TELEMETRY_ALERTS.length;
		if (reduced) {
			ribbonShown = full;
			return;
		}
		ribbonShown = '';
		let i = 0;
		const step = () => {
			if (run !== ribbonRun) return;
			ribbonShown = full.slice(0, i);
			i += 1;
			if (i <= full.length) ribbonTimer = setTimeout(step, 22);
			else ribbonTimer = setTimeout(startRibbon, 3800);
		};
		ribbonTimer = setTimeout(step, 420);
	}

	function startReveals() {
		revealIO?.disconnect();
		const els = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));
		if (reduced || !('IntersectionObserver' in window)) {
			els.forEach((el) => el.classList.add('in'));
			return;
		}
		revealIO = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting) {
						entry.target.classList.add('in');
						revealIO?.unobserve(entry.target);
					}
				}
			},
			{ rootMargin: '-50px 0px' }
		);
		els.forEach((el) => revealIO?.observe(el));
	}

	function onScroll() {
		if (tickRaf) return;
		tickRaf = requestAnimationFrame(() => {
			tickRaf = 0;
			updateHero();
			updatePin();
		});
	}

	function onResize() {
		if (window.innerWidth > 900) mobileOpen = false;
		measureFaq();
		updatePin();
		updateHero();
		updatePillPosition();
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') mobileOpen = false;
	}

	onMount(() => {
		applyLandingTheme('dark');
		// app.css locks overflow-x on <html>/<body>, turning them into scroll
		// containers and breaking the pinned method. clip keeps the lock without it.
		const htmlEl = document.documentElement;
		const bodyEl = document.body;
		const prevHtmlOverflow = htmlEl.style.overflowX;
		const prevBodyOverflow = bodyEl.style.overflowX;
		htmlEl.style.overflowX = 'clip';
		bodyEl.style.overflowX = 'clip';

		reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (window.innerWidth < 640) mockDevice = 'mobile';

		if (new URLSearchParams(window.location.search).get('mode') === 'mock') mode = 'mock';
		else startRibbon();
		startReveals();
		measureFaq();
		updatePin();
		updateHero();
		updatePillPosition();

		if (window.location.hash) {
			const hash = window.location.hash;
			setTimeout(() => scrollToId(hash), 160);
		}

		if (document.fonts?.ready) {
			void document.fonts.ready.then(() => {
				measureFaq();
				updatePillPosition();
			});
		}

		focusTimer = setInterval(() => {
			if (activeTab !== 'focus' || focusSeconds <= 0) return;
			focusSeconds -= 1;
		}, 1000);

		const late = setTimeout(() => {
			measureFaq();
			updatePillPosition();
			updatePin();
		}, 400);

		return () => {
			clearTimeout(late);
			htmlEl.style.overflowX = prevHtmlOverflow;
			bodyEl.style.overflowX = prevBodyOverflow;
			stopRibbon();
			revealIO?.disconnect();
			if (focusTimer) clearInterval(focusTimer);
			if (tickRaf) cancelAnimationFrame(tickRaf);
		};
	});
</script>

<svelte:head>
	<title>BTracker — Free JEE Study Tracker, Question Log & Mock Analytics</title>
	<meta
		name="description"
		content="Track every JEE question, focus session and mock test in one place. Spaced revision, rank analytics and a plan that updates itself. 100% free — no card, no trial."
	/>
	<link rel="canonical" href="{SITE_URL}/welcome" />
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link
		href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&display=swap"
		rel="stylesheet"
	/>
</svelte:head>

<svelte:window on:scroll={onScroll} on:resize={onResize} on:keydown={onKeydown} />

<div class="lx-page" id="top">
	<div class="lx-ambient" aria-hidden="true">
		<span class="lx-glow lx-glow-a"></span>
		<span class="lx-glow lx-glow-b"></span>
		<span class="lx-glow lx-glow-c"></span>
		<span class="lx-grid"></span>
	</div>

	<header class="lx-nav">
		<div class="lx-nav-pill">
			<a class="lx-brand" href="#top" aria-label="BTracker — home" on:click|preventDefault={() => handleNavClick('#top')}>
				<span class="lx-brand-mark" aria-hidden="true">B</span>
				<span class="lx-brand-text">
					<span class="lx-brand-name">BTracker</span>
					<span class="lx-brand-sub">JEE Study OS</span>
				</span>
			</a>

			<nav class="lx-links" aria-label="Main navigation">
				{#each NAV_LINKS as link}
					<a href={link.href} on:click|preventDefault={() => handleNavClick(link.href)}>{link.label}</a>
				{/each}
			</nav>

			<div class="lx-seg" role="group" aria-label="Product preview">
				<button
					type="button"
					class:on={mode === 'tracker'}
					aria-pressed={mode === 'tracker'}
					on:click={() => setMode('tracker')}
				>
					Study Tracker
				</button>
				<button
					type="button"
					class:on={mode === 'mock'}
					aria-pressed={mode === 'mock'}
					on:click={() => setMode('mock')}
				>
					Mock Engine
				</button>
			</div>

			<div class="lx-nav-actions">
				<a class="lx-login" href="/login">Log in</a>
				<button type="button" class="lx-btn lx-btn-light lx-nav-cta" on:click={() => (getStartedModalOpen = true)}>
					Get started
				</button>
				<button
					type="button"
					class="lx-burger"
					aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
					aria-expanded={mobileOpen}
					aria-controls="lx-mobile-menu"
					on:click={() => (mobileOpen = !mobileOpen)}
				>
					<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
						{#if mobileOpen}
							<path d="M4 4l12 12M16 4L4 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
						{:else}
							<path d="M3 6h14M3 10h14M3 14h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
						{/if}
					</svg>
				</button>
			</div>
		</div>
	</header>

	{#if mobileOpen}
		<button type="button" class="lx-sheet-scrim" aria-label="Close menu" on:click={() => (mobileOpen = false)}></button>
		<nav class="lx-sheet" id="lx-mobile-menu" aria-label="Mobile navigation">
			<div class="lx-sheet-seg" role="group" aria-label="Product preview">
				<button
					type="button"
					class:on={mode === 'tracker'}
					aria-pressed={mode === 'tracker'}
					on:click={() => {
						setMode('tracker');
						mobileOpen = false;
					}}
				>
					Study Tracker
				</button>
				<button
					type="button"
					class:on={mode === 'mock'}
					aria-pressed={mode === 'mock'}
					on:click={() => {
						setMode('mock');
						mobileOpen = false;
					}}
				>
					Mock Engine
				</button>
			</div>
			{#each NAV_LINKS as link}
				<a href={link.href} on:click|preventDefault={() => handleNavClick(link.href)}>
					<span>{link.label}</span>
					<span class="lx-sheet-arrow" aria-hidden="true">→</span>
				</a>
			{/each}
			<div class="lx-sheet-actions">
				<button
					type="button"
					class="lx-btn lx-btn-light"
					style="width: 100%; justify-content: center;"
					on:click={() => {
						mobileOpen = false;
						getStartedModalOpen = true;
					}}
				>
					Get started
				</button>
				<a class="lx-sheet-login" href="/login">Log in</a>
			</div>
		</nav>
	{/if}

	<main id="lx-main">
		{#if mode === 'mock'}
			<section class="lx-mock" aria-labelledby="lx-mock-title" in:fade={{ duration: 220 }}>
				<div class="lx-wrap">
					<div class="lx-mock-hero">
						<p class="lx-eyebrow">
							<span class="lx-dot" aria-hidden="true"></span>
							Mock Engine
						</p>
						<h1 id="lx-mock-title" class="lx-serif lx-mock-title">
							Simulate the exam.<br />
							<em>Audit every lost mark.</em>
						</h1>
						<p class="lx-mock-lede">
							Track timed papers across BTest, Alt and CET categories. Diagnose root-cause mark leaks,
							keep an honest score history and push every flawed question into spaced active recall
							before test day.
						</p>
					</div>

					<div class="lx-mock-preview">
						<div class="lx-browser-bar">
							<span class="lx-browser-dots" aria-hidden="true"><i></i><i></i><i></i></span>
							<span class="lx-browser-url">{SITE_HOST}/tests</span>
							<span class="lx-browser-tag">Actual screen · demo data</span>
						</div>

						<div class="lx-mock-toolbar">
							<div class="lx-page-tabs" role="group" aria-label="Mock Engine views">
								<button type="button" class:on={mockTab === 'tests'} aria-pressed={mockTab === 'tests'} on:click={() => selectMockTab('tests')}>
									Tests
								</button>
								<button type="button" class:on={mockTab === 'home'} aria-pressed={mockTab === 'home'} on:click={() => selectMockTab('home')}>
									Home
								</button>
							</div>
							<div class="lx-device-toggle" role="group" aria-label="Preview device">
								<button type="button" class:on={mockDevice === 'laptop'} aria-pressed={mockDevice === 'laptop'} on:click={() => selectMockDevice('laptop')}>
									<svg viewBox="0 0 16 16" aria-hidden="true">
										<rect x="2.5" y="3" width="11" height="7.5" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4" />
										<path d="M1 12.5h14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
									</svg>
									Laptop
								</button>
								<button type="button" class:on={mockDevice === 'mobile'} aria-pressed={mockDevice === 'mobile'} on:click={() => selectMockDevice('mobile')}>
									<svg viewBox="0 0 16 16" aria-hidden="true">
										<rect x="5" y="1.8" width="6" height="12.4" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4" />
										<path d="M7.2 12.3h1.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
									</svg>
									Mobile
								</button>
							</div>
						</div>

						<div class="lx-mock-stage" class:phone={mockDevice === 'mobile'}>
							{#key mockSrc}
								<img
									class="lx-mock-shot"
									src={mockSrc}
									alt={mockAlt}
									width={mockDims.w}
									height={mockDims.h}
									decoding="async"
									in:fade={{ duration: 180 }}
								/>
							{/key}
						</div>

						<div class="lx-mock-footer">
							<ul class="lx-chips">
								<li>Real BTracker screens</li>
								<li>NTA &amp; JEE marking formats</li>
								<li>100% free · no card</li>
							</ul>
							<button type="button" class="lx-btn lx-btn-light" on:click={() => (getStartedModalOpen = true)}>
								Open the Mock Engine
								<NavIcon name="arrow-right" size={15} />
							</button>
						</div>
					</div>
				</div>
			</section>
		{:else}
			<!-- HERO -->
			<section class="lx-hero" aria-labelledby="lx-hero-title">
				<div class="lx-wrap lx-hero-grid">
					<div class="lx-hero-copy">
						<p class="lx-live-chip">
							<span class="lx-ping" aria-hidden="true"></span>
							LIVE JEE PREP ENGINE // 2026–27
						</p>

						<h1 id="lx-hero-title" class="lx-serif">
							<span class="lx-h1-line">Don’t just study,</span>
							<span class="lx-h1-line"><em>master the curve.</em></span>
						</h1>
						<p class="lx-lede">
							Every question you attempt becomes a log, a revision card and a signal for what to fix
							next. So effort compounds — instead of evaporating between tests. Completely free, with no
							card and no trial clock.
						</p>

						<div class="lx-hero-cta">
							<div class="lx-hero-actions">
								<button type="button" class="lx-btn lx-btn-light" on:click={() => (getStartedModalOpen = true)}>
									Get started
									<NavIcon name="arrow-right" size={15} />
								</button>
								<a class="lx-btn lx-btn-ghost" href="#method" on:click|preventDefault={() => handleNavClick('#method')}>
									See the method
								</a>
							</div>

							<p class="lx-proof">
								<span class="lx-proof-count">1,280+</span>
								<span class="lx-proof-label">questions logged today</span>
								<span class="lx-proof-free">No card · No trial clock · 100% free</span>
							</p>
						</div>
					</div>

					<div class="lx-hero-art" bind:this={heroArtEl}>
						<span class="lx-hero-glow" aria-hidden="true"></span>

						<div class="lx-hero-stage" use:heroTilt>
							<div class="lx-hero-frame">
								<div class="lx-browser-bar">
									<span class="lx-browser-dots" aria-hidden="true"><i></i><i></i><i></i></span>
									<span class="lx-browser-url">{SITE_HOST}</span>
									<span class="lx-browser-tag">Actual screen</span>
								</div>
								<div class="lx-hero-screen">
									<img
										src="/landing/dashboard.jpg"
										alt="The real BTracker dashboard showing daily progress, focus time, a seven-day consistency chart and exam countdown"
										width="2000"
										height="1556"
										fetchpriority="high"
										decoding="async"
									/>
									<span class="lx-shot-note">Actual BTracker dashboard · demo data</span>
								</div>

								<div class="lx-signal">
									<div class="lx-signal-row">
										<span class="lx-dot" aria-hidden="true"></span>
										<span class="lx-signal-q">[Physics: Mechanics] Q14 logged in 6s</span>
									</div>
									<div class="lx-signal-tabs" role="group" aria-label="Subject signal">
										{#each subjectSignals as subject}
											<button
												type="button"
												class:on={activeSubject === subject.id}
												aria-pressed={activeSubject === subject.id}
												on:mouseenter={() => (activeSubject = subject.id)}
												on:focus={() => (activeSubject = subject.id)}
												on:click={() => (activeSubject = subject.id)}
											>
												{subject.label}
											</button>
										{/each}
									</div>
									<div class="lx-meter-row">
										<div class="lx-meter-block">
											<div class="lx-meter-head"><span>Retention</span><b>{signal.retention}%</b></div>
											<span class="lx-bar"><i style:transform={`scaleX(${signal.retention / 100})`}></i></span>
										</div>
										<div class="lx-meter-block">
											<div class="lx-meter-head"><span>Active recall</span><b>{signal.recall}%</b></div>
											<span class="lx-bar"><i style:transform={`scaleX(${signal.recall / 100})`}></i></span>
										</div>
									</div>
								</div>
							</div>

							<div class="lx-telemetry" aria-hidden="true">
								<span class="lx-telemetry-live"><i></i> LIVE FLOW</span>
								<svg class="lx-wave" viewBox="0 0 128 24" width="80" height="15">
									{#each [8, 15, 22, 11, 18, 6, 16, 21, 9, 14, 20, 7, 17, 12, 23, 10, 19, 8, 16, 13, 21, 9, 15, 21, 11, 18] as h, i}
										<rect x={i * 4.9} y={12 - h / 2} width="1.8" height={h} rx="0.9" />
									{/each}
								</svg>
								<p class="lx-telemetry-type"><span>{ribbonShown}</span><span class="lx-caret"></span></p>
								<span class="lx-telemetry-stamp">BT / 001</span>
							</div>

							<ul class="lx-chips lx-hero-chips" aria-label="Preview notes">
								<li>Actual dashboard</li>
								<li>Demo data labelled</li>
								<li>₹0 to use all of it</li>
							</ul>
						</div>
					</div>
				</div>
			</section>

			<!-- BENCHMARK -->
			<section class="lx-scoop" id="why-us" aria-labelledby="lx-bench-title">
				<div class="lx-wrap">
					<div class="lx-sec-head" data-reveal>
						<p class="lx-eyebrow">
							<span class="lx-dot" aria-hidden="true"></span>
							The honest comparison
						</p>
						<h2 id="lx-bench-title" class="lx-serif">
							Most prep is tracked <em>in your head.</em><br />That is where it leaks.
						</h2>
						<p class="lx-sec-sub">
							A side-by-side of the default routine and the one BTracker is built for. No invented
							numbers — just the mechanics of keeping a real record.
						</p>
					</div>

					<div class="lx-bench-grid">
						<article class="lx-bench lx-bench-manual" data-reveal>
							<div class="lx-bench-top">
								<span class="lx-bench-kicker">Default routine</span>
								<span class="lx-bench-index lx-mono">A</span>
							</div>
							<h3 class="lx-serif">The manual diary</h3>
							<p class="lx-bench-copy">A notebook, a spreadsheet, and memory doing the scheduling.</p>
							<ul class="lx-metrics">
								<li>
									<div class="lx-metric-head"><span>Admin time</span><b>45 min/day</b></div>
									<div class="lx-meter"><i style="--pct: 78%"></i></div>
									<span class="lx-metric-note">Copying questions between sources</span>
								</li>
								<li>
									<div class="lx-metric-head"><span>Retention forecast</span><b>0% scheduled</b></div>
									<div class="lx-meter"><i style="--pct: 0%"></i></div>
									<span class="lx-metric-note">Nothing brings a question back</span>
								</li>
								<li>
									<div class="lx-metric-head"><span>Evidence later</span><b>Very little</b></div>
									<div class="lx-meter"><i style="--pct: 2%"></i></div>
									<span class="lx-metric-note">Hard to prove what you actually covered</span>
								</li>
							</ul>
							<p class="lx-bench-foot">Effort is real. The evidence disappears.</p>
						</article>

						<article class="lx-bench lx-bench-live" data-reveal>
							<div class="lx-bench-top">
								<span class="lx-bench-kicker">The BTracker flow</span>
								<span class="lx-bench-badge">Free, actually</span>
							</div>
							<h3 class="lx-serif">The live flow</h3>
							<p class="lx-bench-copy">One log, then the system does the scheduling and the remembering.</p>
							<ul class="lx-metrics">
								<li>
									<div class="lx-metric-head"><span>Tap to log</span><b>&lt; 10 s</b></div>
									<div class="lx-meter"><i style="--pct: 96%"></i></div>
									<span class="lx-metric-note">Question, chapter, marks — done</span>
								</li>
								<li>
									<div class="lx-metric-head"><span>Spaced recall</span><b>3 × passes</b></div>
									<div class="lx-meter"><i style="--pct: 76%"></i></div>
									<span class="lx-metric-note">Before the next test, not after it</span>
								</li>
								<li>
									<div class="lx-metric-head"><span>Cost to unlock everything</span><b>₹0</b></div>
									<div class="lx-meter"><i style="--pct: 100%"></i></div>
									<span class="lx-metric-note">No tier above you</span>
								</li>
							</ul>
							<div class="lx-schedule">
								<span class="lx-schedule-label lx-mono">NEXT IN THE FLOW</span>
								<div class="lx-schedule-row">
									<span class="lx-schedule-day">Today</span>
									<span>Rotational mechanics · 6 cards</span>
									<i class="lx-schedule-dot on"></i>
								</div>
								<div class="lx-schedule-row">
									<span class="lx-schedule-day">Tomorrow</span>
									<span>Electrochemistry · 4 cards</span>
									<i class="lx-schedule-dot"></i>
								</div>
								<div class="lx-schedule-row">
									<span class="lx-schedule-day">Day 3</span>
									<span>Definite integrals · 3 cards</span>
									<i class="lx-schedule-dot"></i>
								</div>
							</div>
							<p class="lx-bench-foot">Same effort. A record that compounds.</p>
						</article>
					</div>
				</div>
			</section>

			<!-- METHOD (PINNED) -->
			<section class="lx-method" id="method" aria-labelledby="lx-method-title" bind:this={pinEl}>
				<div class="lx-pin-hold">
					<div class="lx-wrap lx-pin-inner">
						<div class="lx-pin-head" data-reveal>
							<p class="lx-eyebrow">
								<span class="lx-dot" aria-hidden="true"></span>
								The method
							</p>
							<h2 id="lx-method-title" class="lx-serif">
								From a logged question to <em>a plan that holds.</em>
							</h2>
						</div>

						<div class="lx-pin-grid">
							<div class="lx-steps">
								<span class="lx-steps-track" aria-hidden="true">
									<i class="lx-steps-fill" style:transform={`scaleY(${pinFill})`}></i>
								</span>
								{#each pinSteps as step, i}
									<button
										type="button"
										class="lx-step"
										class:on={pinStage === i}
										aria-current={pinStage === i ? 'step' : undefined}
										on:click={() => goPin(i)}
									>
										<span class="lx-step-kicker lx-mono">{step.kicker}</span>
										<span class="lx-step-main">
											<b>{step.title}</b>
											<span class="lx-step-line">{step.line}</span>
											<span class="lx-step-long">{step.long}</span>
										</span>
									</button>
								{/each}
							</div>

							<div class="lx-phone-wrap">
								<div class="lx-phone" aria-hidden="true">
									<div class="lx-phone-bar">
										<span class="lx-phone-brand">BTracker</span>
										<span class="lx-phone-demo">Demo data</span>
									</div>
									<div class="lx-phone-screen">
										<div class="lx-screen" class:on={pinStage === 0} aria-hidden={pinStage !== 0}>
											<img src="/landing/app-log.jpg" alt="" width="780" height="1548" decoding="async" />
										</div>
										<div class="lx-screen" class:on={pinStage === 1} aria-hidden={pinStage !== 1}>
											<img src="/landing/app-review.jpg" alt="" width="780" height="1548" loading="lazy" decoding="async" />
										</div>
										<div class="lx-screen" class:on={pinStage === 2} aria-hidden={pinStage !== 2}>
											<img src="/landing/app-tests.jpg" alt="" width="780" height="1548" loading="lazy" decoding="async" />
										</div>
									</div>
								</div>
								<p class="lx-phone-caption">Actual BTracker screens · demo data</p>
							</div>

							<div class="lx-copy">
								{#each pinSteps as step, i}
									<div class="lx-copy-pane" class:on={pinStage === i} aria-hidden={pinStage !== i}>
										<span class="lx-copy-kicker lx-mono">{step.kicker} / THE LOOP</span>
										<h3 class="lx-serif">{step.title}</h3>
										<p>{step.long}</p>
										<div class="lx-copy-foot">
											<span>{step.foot}</span>
											<span class="lx-mono">0{i + 1} — 03</span>
										</div>
									</div>
								{/each}
							</div>
						</div>
					</div>
				</div>
			</section>

			<!-- WORKFLOWS -->
			<section class="lx-workflows" id="system" aria-labelledby="lx-system-title">
				<div class="lx-wrap">
					<div class="lx-sec-head lx-sec-center" data-reveal>
						<p class="lx-eyebrow">
							<span class="lx-dot" aria-hidden="true"></span>
							The system
						</p>
						<h2 id="lx-system-title" class="lx-serif">
							Four workflows, <em>one substrate.</em>
						</h2>
						<p class="lx-sec-sub">
							Switch tabs to preview the modules that share the same log, the same decks and the same
							analytics — no export, no second app.
						</p>
					</div>

					<div class="lx-tab-strip">
						<div class="lx-tabnav" bind:this={tabNavEl} role="tablist" aria-label="Workflow previews">
							<span
								class="lx-tab-pill"
								style="left: {pillLeft}px; width: {pillWidth}px; opacity: {pillReady ? 1 : 0};"
								aria-hidden="true"
							></span>
							{#each workflowTabs as tab}
								<button
									type="button"
									data-tab-id={tab.id}
									role="tab"
									aria-selected={activeTab === tab.id}
									on:click={() => selectTab(tab.id)}
								>
									<NavIcon name={tab.icon as any} size={15} />
									<span>{tab.label}</span>
									<span class="lx-tab-badge">{tab.badge}</span>
								</button>
							{/each}
						</div>
					</div>

					<div class="lx-tab-panel">
						{#key activeTab}
							{#if activeTab === 'logger'}
								<div class="lx-panel lx-anim">
									<div class="lx-panel-head">
										<div>
											<span class="lx-kicker lx-mono">// WORKFLOW 01</span>
											<h3>Universal question logging</h3>
											<p>Record attempted, solved and doubtful problems across any coaching book.</p>
										</div>
										<span class="lx-status lx-status-emerald">● SYNC READY</span>
									</div>

									<div class="lx-tile-row">
										<div class="lx-tile">
											<span class="lx-tile-label lx-mono">SELECTED CHAPTER</span>
											<strong>Rotational Dynamics</strong>
											<small class="lx-emerald">Physics · Standard 11</small>
										</div>
										<div class="lx-tile">
											<span class="lx-tile-label lx-mono">TODAY'S BATCH</span>
											<strong>28 / 32 Solved</strong>
											<small class="lx-indigo">87.5% accuracy</small>
										</div>
										<div class="lx-tile">
											<span class="lx-tile-label lx-mono">FLAGGED FOR RETRY</span>
											<strong class="lx-amber">4 doubts marked</strong>
											<small class="lx-faint">Queued for Sunday</small>
										</div>
									</div>

									<div class="lx-log-list">
										<div class="lx-log-row">
											<span class="lx-emerald lx-mono">[DPP #4]</span>
											<span>Q1 – Q12</span>
											<span class="lx-faint">12 attempted</span>
											<b>10 solved</b>
											<span class="lx-amber">2 doubts</span>
										</div>
										<div class="lx-log-row">
											<span class="lx-indigo lx-mono">[HC Verma Vol 1]</span>
											<span>Ex 1 – Q8</span>
											<span class="lx-faint">8 attempted</span>
											<b>7 solved</b>
											<span class="lx-amber">1 doubt</span>
										</div>
										<div class="lx-log-row">
											<span class="lx-violet lx-mono">[JEE PYQ 2023]</span>
											<span>Shift 2</span>
											<span class="lx-faint">10 attempted</span>
											<b>9 solved</b>
											<span class="lx-emerald">0 doubts</span>
										</div>
									</div>
								</div>
							{:else if activeTab === 'revision'}
								<div class="lx-panel lx-anim">
									<div class="lx-panel-head">
										<div>
											<span class="lx-kicker lx-mono">// WORKFLOW 02</span>
											<h3>Spaced repetition &amp; mistake loop</h3>
											<p>Intervals of 1, 3, 7 and 21 days prevent forgetting-curve decay.</p>
										</div>
										<span class="lx-status lx-status-violet">● 14 DUE TODAY</span>
									</div>

									<div class="lx-tile-row">
										<div class="lx-tile">
											<span class="lx-tile-label lx-mono">INTERVAL 1 · DAY 1</span>
											<strong>6 problems</strong>
											<small class="lx-faint">Fresh concepts flagged yesterday</small>
										</div>
										<div class="lx-tile">
											<span class="lx-tile-label lx-mono">INTERVAL 2 · DAY 3</span>
											<strong class="lx-violet">5 problems</strong>
											<small class="lx-faint">Thermodynamics &amp; calculus proofs</small>
										</div>
										<div class="lx-tile">
											<span class="lx-tile-label lx-mono">FORMULA VAULT</span>
											<strong class="lx-emerald">8 flashcards</strong>
											<small class="lx-faint">Active recall prompts</small>
										</div>
									</div>

									<div class="lx-vault-row">
										<span class="lx-faint">Parallel axis theorem</span>
										<span class="lx-mono lx-ink">I = I<sub>cm</sub> + M·d²</span>
										<a class="lx-mini-btn" href="/revise">Test recall →</a>
									</div>
								</div>
							{:else if activeTab === 'analytics'}
								<div class="lx-panel lx-anim">
									<div class="lx-panel-head">
										<div>
											<span class="lx-kicker lx-mono">// WORKFLOW 03</span>
											<h3>Consistency &amp; accuracy telemetry</h3>
											<p>Every question feeds the output graph, accuracy radar and countdown.</p>
										</div>
										<span class="lx-status lx-status-indigo">● 18 DAY STREAK</span>
									</div>

									<div class="lx-tile-row lx-tile-row-4">
										<div class="lx-tile">
											<span class="lx-tile-label lx-mono">JEE MAIN 2027</span>
											<strong>72 days</strong>
											<small class="lx-faint">Countdown timer</small>
										</div>
										<div class="lx-tile">
											<span class="lx-tile-label lx-mono">ACCURACY</span>
											<strong class="lx-emerald">84.2%</strong>
											<small class="lx-faint">First-attempt rate</small>
										</div>
										<div class="lx-tile">
											<span class="lx-tile-label lx-mono">SOLVED TOTAL</span>
											<strong>1,480</strong>
											<small class="lx-faint">Across 3 subjects</small>
										</div>
										<div class="lx-tile">
											<span class="lx-tile-label lx-mono">DAILY OUTPUT</span>
											<strong class="lx-indigo">42 / day</strong>
											<small class="lx-faint">7-day rolling average</small>
										</div>
									</div>

									<div class="lx-chart">
										<span class="lx-tile-label lx-mono">// 12-WEEK OUTPUT MATRIX</span>
										<div class="lx-bars">
											{#each [35, 42, 28, 56, 48, 62, 54, 70, 65, 80, 74, 92] as val}
												<i style="height: {val}%" title={`${val}% volume`}></i>
											{/each}
										</div>
									</div>
								</div>
							{:else}
								<div class="lx-panel lx-anim">
									<div class="lx-panel-head">
										<div>
											<span class="lx-kicker lx-mono">// WORKFLOW 04</span>
											<h3>Deep work engine</h3>
											<p>Distraction-free timers that translate focus minutes into study logs.</p>
										</div>
										<span class="lx-status lx-status-amber">● 5.2 HOURS TODAY</span>
									</div>

									<div class="lx-focus-grid">
										<div class="lx-timer">
											<span class="lx-tile-label lx-mono">CURRENT INTERVAL</span>
											<div class="lx-timer-clock">{formatFocusTime(focusSeconds)}</div>
											<span class="lx-timer-note lx-emerald">● PHYSICS WORKOUT ACTIVE</span>
											<div class="lx-timer-actions">
												<a class="lx-mini-btn lx-mini-solid" href="/focus">Start focus</a>
												<button type="button" class="lx-mini-btn" on:click={() => (focusSeconds = 25 * 60)}>Reset</button>
											</div>
										</div>

										<div class="lx-focus-stats">
											<div class="lx-focus-stat"><span class="lx-faint">Total deep hours</span><b>142.5 hrs</b></div>
											<div class="lx-focus-stat"><span class="lx-faint">Best daily streak</span><b class="lx-amber">24 days</b></div>
											<div class="lx-focus-stat"><span class="lx-faint">Distraction log</span><b class="lx-emerald">0 tab switches</b></div>
										</div>
									</div>
								</div>
							{/if}
						{/key}
					</div>
				</div>
			</section>

			<!-- BENTO -->
			<section class="lx-bento-sec" id="bento" aria-labelledby="lx-bento-title">
				<div class="lx-wrap">
					<div class="lx-sec-head lx-sec-center" data-reveal>
						<p class="lx-eyebrow">
							<span class="lx-dot" aria-hidden="true"></span>
							Bento architecture
						</p>
						<h2 id="lx-bento-title" class="lx-serif">
							Architected for <em>high-performance prep.</em>
						</h2>
						<p class="lx-sec-sub">
							Hover any card for the cursor spotlight, then click the counter to watch the radial gauge
							and staggered source bars react.
						</p>
					</div>

					<div class="lx-bento-grid">
						<div
							id="logger"
							role="region"
							aria-label="Interactive question logger"
							class="lx-bento lx-bento-logger"
							use:spotlight
							data-reveal
						>
							<span class="lx-spot" aria-hidden="true"></span>
							<div>
								<div class="lx-bento-head">
									<div class="lx-bento-title">
										<span class="lx-icon lx-icon-emerald"><NavIcon name="grid" size={16} /></span>
										<div>
											<span class="lx-kicker lx-mono">FEATURE 02<span class="lx-kicker-suffix"> // INTERACTIVE</span></span>
											<h3>Question logger</h3>
										</div>
									</div>
									<button type="button" class="lx-mini-btn" on:click={resetLoggerDemo} title="Reset demo values">↺ Reset</button>
								</div>

								<p class="lx-bento-copy">
									Click the counter or the action buttons: the number bounces, the radial circle draws
									in, and the source bars race forward with staggered delays.
								</p>

								<div class="lx-logger">
									<div class="lx-counter-side">
										<span class="lx-tile-label lx-mono">QUESTIONS SOLVED TODAY</span>
										<div class="lx-counter-row">
											<button type="button" class="lx-counter" on:click={() => handleQuestionIncrement(1)} title="Log one solved question">
												<span class="lx-counter-num" class:pop={isIncrementing}>{solvedCount}</span>
												{#each floatingParticles as p (p.id)}
													<span class="lx-float" aria-hidden="true">{p.text}</span>
												{/each}
											</button>
											<div class="lx-counter-note">
												<span class="lx-emerald">▲ +12%</span> vs yesterday<br />
												<span class="lx-faint">Click to log</span>
											</div>
										</div>
										<div class="lx-counter-actions">
											<button type="button" class="lx-mini-btn lx-mini-solid" on:click={() => handleQuestionIncrement(1)}>+1 solved</button>
											<button type="button" class="lx-mini-btn" on:click={() => handleQuestionIncrement(5)}>+5 batch log</button>
										</div>
									</div>

									<div class="lx-gauge-side">
										<div class="lx-gauge">
											<svg viewBox="0 0 88 88" class="lx-gauge-svg">
												<circle cx="44" cy="44" r={CIRCLE_RADIUS} class="lx-gauge-track" stroke-width="7" fill="none" />
												<circle
													cx="44"
													cy="44"
													r={CIRCLE_RADIUS}
													class="lx-gauge-fill"
													stroke-width="7"
													stroke-linecap="round"
													fill="none"
													stroke-dasharray={CIRCLE_CIRCUMFERENCE}
													stroke-dashoffset={circleOffset}
												/>
											</svg>
											<div class="lx-gauge-label">
												<b>{dailyTargetPct}%</b>
												<span>Target</span>
											</div>
										</div>
										<div class="lx-gauge-copy">
											<b>Daily goal convergence</b>
											<span class="lx-faint">The SVG stroke offset animates as you record questions.</span>
											<span class="lx-emerald lx-mono">● TARGET LOCK: 50 / DAY</span>
										</div>
									</div>
								</div>

								<div class="lx-source-bars">
									<div class="lx-source-head">
										<span class="lx-tile-label lx-mono">// STAGGERED SOURCE BREAKDOWN</span>
										<span class="lx-faint">0 · 120 · 240 · 360 ms</span>
									</div>
									<div class="lx-source">
										<div class="lx-source-meta"><span>Bakliwal Tutorials modules</span><b class="lx-emerald">{modulePct}%</b></div>
										<span class="lx-bar"><i style="width: {modulePct}%; transition-delay: 0ms"></i></span>
									</div>
									<div class="lx-source">
										<div class="lx-source-meta"><span>Daily practice problems</span><b class="lx-indigo">{dppPct}%</b></div>
										<span class="lx-bar"><i class="lx-indigo-bar" style="width: {dppPct}%; transition-delay: 120ms"></i></span>
									</div>
									<div class="lx-source">
										<div class="lx-source-meta"><span>Previous year questions</span><b class="lx-violet">{pyqPct}%</b></div>
										<span class="lx-bar"><i class="lx-violet-bar" style="width: {pyqPct}%; transition-delay: 240ms"></i></span>
									</div>
									<div class="lx-source">
										<div class="lx-source-meta"><span>Reference books</span><b class="lx-amber">{bookPct}%</b></div>
										<span class="lx-bar"><i class="lx-amber-bar" style="width: {bookPct}%; transition-delay: 360ms"></i></span>
									</div>
								</div>
							</div>
							<div class="lx-bento-foot">
								<span class="lx-mono">TAP TO TEST INCREMENT &amp; STAGGERED FILLS</span>
								<span class="lx-emerald">● INTERACTION ACTIVE</span>
							</div>
						</div>

						<div class="lx-bento" use:spotlight data-reveal>
							<span class="lx-spot" aria-hidden="true"></span>
							<div>
								<span class="lx-icon lx-icon-indigo"><NavIcon name="layers" size={16} /></span>
								<span class="lx-kicker lx-mono">NATIVE SYNC</span>
								<h3>Bakliwal Tutorials wired in</h3>
								<p class="lx-bento-copy">
									Chapter numbers, exercise tables and question counts come pre-indexed. Tick a
									question once — review queues update in unison.
								</p>
								<div class="lx-mini-list">
									<div><span>Module structure</span><b class="lx-emerald">100% pre-mapped</b></div>
									<div><span>Exercise tables</span><b>Ex 1A, 1B, 2, 3</b></div>
									<div><span>Doubt flagging</span><b class="lx-amber">One-tap recall</b></div>
								</div>
							</div>
							<div class="lx-bento-foot"><span class="lx-mono">NATIVE ARCHITECTURE</span><span class="lx-indigo">BT PROTOCOL</span></div>
						</div>

						<div class="lx-bento" use:spotlight data-reveal>
							<span class="lx-spot" aria-hidden="true"></span>
							<div>
								<span class="lx-icon lx-icon-amber"><NavIcon name="focus" size={16} /></span>
								<span class="lx-kicker lx-mono">DEEP WORK</span>
								<h3>Focus streaks &amp; timers</h3>
								<p class="lx-bento-copy">
									Pomodoro sessions translate focus minutes into solved questions, daily streaks and
									weekly consistency.
								</p>
								<div class="lx-focus-card">
									<b>25:00</b>
									<span class="lx-amber lx-mono">● 18-DAY ACTIVE STREAK</span>
								</div>
							</div>
							<div class="lx-bento-foot"><span class="lx-mono">HARDWARE TELEMETRY</span><span class="lx-amber">ZERO FRAME LOSS</span></div>
						</div>

						<div class="lx-bento" use:spotlight data-reveal>
							<span class="lx-spot" aria-hidden="true"></span>
							<div>
								<span class="lx-icon lx-icon-violet"><NavIcon name="stats" size={16} /></span>
								<span class="lx-kicker lx-mono">ANALYTICS</span>
								<h3>One brain for every chart</h3>
								<p class="lx-bento-copy">
									Daily output, heatmaps, accuracy, subject balance and countdowns all read from the
									same underlying record.
								</p>
								<div class="lx-triple">
									<div><b>42</b><span>Today</span></div>
									<div><b class="lx-emerald">84%</b><span>Accuracy</span></div>
									<div><b class="lx-indigo">18d</b><span>Streak</span></div>
								</div>
							</div>
							<div class="lx-bento-foot"><span class="lx-mono">REAL-TIME AGGREGATION</span><span class="lx-violet">POSTGRESQL</span></div>
						</div>

						<div class="lx-bento" use:spotlight data-reveal>
							<span class="lx-spot" aria-hidden="true"></span>
							<div>
								<span class="lx-icon lx-icon-cyan"><NavIcon name="shield" size={16} /></span>
								<span class="lx-kicker lx-mono">PERSISTENCE</span>
								<h3>Offline-first cloud sync</h3>
								<p class="lx-bento-copy">
									Start on your phone on the bus. Finish on your laptop at your desk. The local copy
									is a cache; the cloud is the source of truth.
								</p>
								<div class="lx-sync-row">
									<span class="lx-faint"><NavIcon name="layers" size={14} /> Local cache</span>
									<span class="lx-faint">⇄</span>
									<span class="lx-emerald"><NavIcon name="check-circle" size={14} /> Cloud synced</span>
								</div>
							</div>
							<div class="lx-bento-foot"><span class="lx-mono">ENCRYPTED TRANSPORT</span><span class="lx-cyan">AES-256</span></div>
						</div>
					</div>
				</div>
			</section>

			<!-- STAGES -->
			<section class="lx-stages" id="stages" aria-labelledby="lx-stages-title">
				<div class="lx-wrap">
					<div class="lx-sec-head" data-reveal>
						<p class="lx-eyebrow">
							<span class="lx-dot" aria-hidden="true"></span>
							Stage bento
						</p>
						<h2 id="lx-stages-title" class="lx-serif">Every stage asks <em>a different question.</em></h2>
						<p class="lx-sec-sub">
							Switch the paper, not the system. The same log and the same decks hold all three.
						</p>
					</div>

					<div class="lx-stage-card" data-reveal>
						<div class="lx-stage-side">
							<span class="lx-kicker lx-mono">CHOOSE THE PAPER</span>
							{#each stageOrder as s}
								<button type="button" class="lx-stage-tab" class:on={stage === s} aria-pressed={stage === s} on:click={() => (stage = s)}>
									<span>{stages[s].label}</span>
									<small>{stages[s].note}</small>
								</button>
							{/each}
							<p class="lx-stage-aside">
								The sample morphs in place. Your log, decks and analytics stay exactly where they are.
							</p>
						</div>

						<div class="lx-stage-paper">
							<div class="lx-stage-meta">
								<span class="lx-stage-tag">{stageData.tag}</span>
								<span class="lx-mono lx-faint">{stageData.marks}</span>
							</div>
							{#key stage}
								<div class="lx-stage-content" in:fade={{ duration: 220 }}>
									<p class="lx-stage-q">{stageData.question}</p>
									<div class="lx-topics">
										{#each stageData.topics as topic}
											<span>{topic}</span>
										{/each}
									</div>
									<div class="lx-stage-bottom">
										<div>
											<span class="lx-kicker lx-mono">DIFFICULTY</span>
											<div class="lx-diff" aria-label={`Difficulty ${stageData.difficulty} of 5`}>
												{#each [1, 2, 3, 4, 5] as d}
													<i class:on={d <= stageData.difficulty}></i>
												{/each}
											</div>
										</div>
										<span class="lx-mono lx-faint">{stageData.time}</span>
									</div>
								</div>
							{/key}
							<div class="lx-stage-footer">
								<span class="lx-mono">PREVIEW</span>
								<span>Tap a stage to morph the paper</span>
							</div>
						</div>
					</div>
				</div>
			</section>

			<!-- PLAYBOOKS -->
			<section class="lx-playbooks" id="playbooks" aria-labelledby="lx-playbooks-title">
				<div class="lx-wrap">
					<div class="lx-sec-head" data-reveal>
						<p class="lx-eyebrow">
							<span class="lx-dot" aria-hidden="true"></span>
							From the free library
						</p>
						<h2 id="lx-playbooks-title" class="lx-serif">The quiet parts of <em>a good prep week.</em></h2>
						<p class="lx-sec-sub">
							Notes from the BTracker playbooks. No testimonials, no invented numbers — just the methods
							we actually use.
						</p>
					</div>

					<div class="lx-masonry">
						{#each notes as note}
							<a
								class="lx-note"
								class:lx-note-peach={note.tone === 'peach'}
								class:lx-note-lav={note.tone === 'lav'}
								class:lx-note-sage={note.tone === 'sage'}
								class:lx-note-butter={note.tone === 'butter'}
								href={note.href}
								data-reveal
							>
								<div class="lx-note-top">
									<span class="lx-note-tag">{note.tag}</span>
									<span class="lx-note-pill">{note.pill}</span>
								</div>
								<p class="lx-note-quote lx-serif">“{note.quote}”</p>
								<p class="lx-note-copy">{note.copy}</p>
								<span class="lx-note-link">Read the playbook <span aria-hidden="true">→</span></span>
							</a>
						{/each}

						<a class="lx-note lx-note-free" href="/login" data-reveal>
							<div class="lx-note-top">
								<span class="lx-note-tag">Pricing</span>
								<span class="lx-note-pill">No card</span>
							</div>
							<p class="lx-free-num lx-serif">₹0</p>
							<p class="lx-note-copy">Every feature, every stage, every plan. No trial clock and no shelf held back.</p>
							<span class="lx-note-link">Start free <span aria-hidden="true">→</span></span>
						</a>

						<a class="lx-note lx-note-library" href="/playbooks" data-reveal>
							<div class="lx-note-top">
								<span class="lx-note-tag">Library</span>
								<span class="lx-note-pill">Open now</span>
							</div>
							<p class="lx-free-num lx-serif">9 + 6</p>
							<p class="lx-note-copy">Free study playbooks and stage-based goal plans — readable without an account.</p>
							<span class="lx-note-link">Open the library <span aria-hidden="true">→</span></span>
						</a>
					</div>
				</div>
			</section>

			<!-- FAQ -->
			<section class="lx-faq" id="faq" aria-labelledby="lx-faq-title">
				<div class="lx-wrap lx-faq-grid">
					<div class="lx-faq-left" data-reveal>
						<p class="lx-eyebrow">
							<span class="lx-dot" aria-hidden="true"></span>
							FAQ
						</p>
						<h2 id="lx-faq-title" class="lx-serif">Questions, <em>answered.</em></h2>
						<p class="lx-faq-intro">
							Short answers to the things students ask before they trust a tracker with their week.
						</p>

						<div class="lx-faq-bubble" aria-live="polite">
							{#each faqs as f, i}
								<div class="lx-faq-pane" class:on={faqActive === i} aria-hidden={faqActive !== i}>
									<span class="lx-faq-tag lx-mono">{f.tag}</span>
									<p>{f.a}</p>
									<a class="lx-faq-link" href={f.href}>{f.link} <span aria-hidden="true">→</span></a>
								</div>
							{/each}
						</div>
					</div>

					<div class="lx-faq-list" bind:this={faqEl} data-reveal>
						<span class="lx-faq-pill" class:ready={faqReady} style="--fy: {faqPillY}px; --fh: {faqPillH}px" aria-hidden="true"></span>
						{#each faqs as f, i}
							<div>
								<button
									type="button"
									class="lx-faq-q"
									class:on={faqActive === i}
									aria-expanded={faqActive === i}
									aria-controls="lx-faq-pane-{i}"
									on:click={() => selectFaq(i)}
								>
									<span>{f.q}</span>
									<span class="lx-faq-plus" aria-hidden="true">+</span>
								</button>
								<div class="lx-faq-inline" class:on={faqActive === i} id="lx-faq-pane-{i}" aria-hidden={faqActive !== i}>
									<p>{f.a}</p>
									<a class="lx-faq-link" href={f.href}>{f.link} <span aria-hidden="true">→</span></a>
								</div>
							</div>
						{/each}
					</div>
				</div>
			</section>
		{/if}
	</main>

	<footer class="lx-footer" id="free">
		<div class="lx-wrap">
			{#if mode === 'tracker'}
				<div class="lx-cta" data-reveal>
					<p class="lx-eyebrow">
						<span class="lx-dot" aria-hidden="true"></span>
						Pricing
					</p>
					<h2 class="lx-serif">Entirely free.<br /><em>Genuinely.</em></h2>
					<p class="lx-cta-sub">
						No Pro plan, no upsell, no card. Sign in with Google and the whole tracker unlocks — the log,
						the decks, the analytics and the mentor.
					</p>
					<div class="lx-cta-actions">
						<button type="button" class="lx-btn lx-btn-light" on:click={() => (getStartedModalOpen = true)}>
							Get started
							<NavIcon name="arrow-right" size={15} />
						</button>
						<a class="lx-cta-link" href="/playbooks">Browse the free library</a>
					</div>
					<ul class="lx-guarantees">
						<li>Unlimited question logging</li>
						<li>Spaced revision and flashcards</li>
						<li>Mock analytics and AI mentor</li>
						<li>Cloud sync and installable PWA</li>
					</ul>
				</div>
			{/if}

			<div class="lx-footer-mid">
				<a class="lx-brand" href="#top" aria-label="BTracker — back to top" on:click|preventDefault={() => handleNavClick('#top')}>
					<span class="lx-brand-mark" aria-hidden="true">B</span>
					<span class="lx-brand-text">
						<span class="lx-brand-name">BTracker</span>
						<span class="lx-brand-sub">JEE Study OS</span>
					</span>
				</a>
				<nav class="lx-footer-links" aria-label="Footer">
					<a href="#method" on:click|preventDefault={() => handleNavClick('#method')}>Method</a>
					<a href="/system">System</a>
					<a href="/stages">Stages</a>
					<a href="/playbooks">Playbooks</a>
					<a href="/faq">FAQ</a>
					<a href="/guides">Guides</a>
					<a href="/goals">Goals</a>
					<a href="/welcome" on:click={() => applyLandingTheme('light')}>Light Mode</a>
					<a href="/login">Log in</a>
				</nav>
				<p class="lx-footer-note">100% free · No card · No trial clock</p>
			</div>

			<div class="lx-wordmark" aria-hidden="true">
				<span>BTRACKER</span>
			</div>

			<div class="lx-base">
				<span>Built for JEE aspirants</span>
				<span>Made to be used daily</span>
			</div>
		</div>
	</footer>

	<GetStartedModal bind:open={getStartedModalOpen} onClose={() => (getStartedModalOpen = false)} />
</div>

<style>
	.lx-page {
		--bg: #08080a;
		--bg-soft: #0c0c10;
		--panel: rgba(24, 24, 27, 0.62);
		--panel-solid: #131316;
		--panel-hi: #1a1a20;
		--line: rgba(255, 255, 255, 0.08);
		--line-hi: rgba(255, 255, 255, 0.16);
		--ink: #f4f4f5;
		--muted: #a1a1aa;
		--faint: #71717a;
		--emerald: #34d399;
		--indigo: #818cf8;
		--violet: #c084fc;
		--amber: #fbbf24;
		--cyan: #67e8f9;
		--serif: 'Instrument Serif', 'Iowan Old Style', 'Times New Roman', serif;
		--sans: 'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
		--mono: ui-monospace, 'SFMono-Regular', 'JetBrains Mono', Menlo, monospace;
		position: relative;
		min-height: 100vh;
		background: var(--bg);
		color: var(--ink);
		font-family: var(--sans);
		line-height: 1.55;
		-webkit-font-smoothing: antialiased;
		overflow-x: clip;
	}

	.lx-page h1,
	.lx-page h2,
	.lx-page h3,
	.lx-page p,
	.lx-page ul {
		margin: 0;
	}
	.lx-page ul {
		padding: 0;
		list-style: none;
	}
	.lx-page a {
		color: inherit;
		text-decoration: none;
	}
	.lx-page button {
		font: inherit;
		color: inherit;
		background: none;
		border: 0;
		cursor: pointer;
	}
	.lx-page img {
		max-width: 100%;
		display: block;
	}
	.lx-page ::selection {
		background: rgba(52, 211, 153, 0.32);
		color: #fff;
	}
	.lx-page sub {
		font-size: 0.7em;
	}

	.lx-wrap {
		width: min(1180px, 92vw);
		margin-inline: auto;
	}
	.lx-serif {
		font-family: var(--serif);
		font-weight: 400;
		letter-spacing: -0.025em;
		line-height: 1.02;
	}
	.lx-mono {
		font-family: var(--mono);
		font-size: 10.5px;
		letter-spacing: 0.09em;
		text-transform: uppercase;
	}
	.lx-emerald { color: var(--emerald); }
	.lx-indigo { color: var(--indigo); }
	.lx-violet { color: var(--violet); }
	.lx-amber { color: var(--amber); }
	.lx-cyan { color: var(--cyan); }
	.lx-faint { color: var(--faint); }
	.lx-ink { color: var(--ink); }

	/* ---------- ambient ---------- */
	.lx-ambient {
		position: fixed;
		inset: 0;
		z-index: 0;
		pointer-events: none;
		overflow: hidden;
	}
	.lx-glow {
		position: absolute;
		border-radius: 50%;
		filter: blur(40px);
	}
	.lx-glow-a {
		top: -18rem;
		left: 50%;
		width: 62rem;
		height: 42rem;
		transform: translateX(-50%);
		background: radial-gradient(closest-side, rgba(16, 185, 129, 0.14), transparent 72%);
	}
	.lx-glow-b {
		top: 60rem;
		left: -18rem;
		width: 40rem;
		height: 40rem;
		background: radial-gradient(closest-side, rgba(99, 102, 241, 0.12), transparent 72%);
	}
	.lx-glow-c {
		top: 130rem;
		right: -18rem;
		width: 44rem;
		height: 44rem;
		background: radial-gradient(closest-side, rgba(168, 85, 247, 0.09), transparent 72%);
	}
	.lx-grid {
		position: absolute;
		inset: 0;
		background-image:
			linear-gradient(to right, rgba(255, 255, 255, 0.028) 1px, transparent 1px),
			linear-gradient(to bottom, rgba(255, 255, 255, 0.028) 1px, transparent 1px);
		background-size: 4.5rem 4.5rem;
		mask-image: radial-gradient(ellipse 80% 60% at 50% 0%, #000 25%, transparent 78%);
	}

	/* ---------- nav ---------- */
	.lx-nav {
		position: fixed;
		top: max(env(safe-area-inset-top, 0px), 10px);
		left: 0;
		right: 0;
		z-index: 60;
		display: flex;
		justify-content: center;
		padding-inline: 16px;
		pointer-events: none;
	}
	.lx-nav-pill {
		pointer-events: auto;
		display: flex;
		align-items: center;
		gap: 18px;
		padding: 6px 8px 6px 10px;
		border-radius: 999px;
		background: rgba(10, 10, 13, 0.84);
		border: 1px solid var(--line-hi);
		box-shadow:
			0 22px 54px -20px rgba(0, 0, 0, 0.9),
			inset 0 1px 0 rgba(255, 255, 255, 0.07);
		-webkit-backdrop-filter: blur(18px) saturate(150%);
		backdrop-filter: blur(18px) saturate(150%);
	}
	.lx-brand {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		flex-shrink: 0;
	}
	.lx-brand-mark {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border-radius: 9px;
		background: #fff;
		color: #09090b;
		font-weight: 900;
		font-size: 16px;
		line-height: 1;
		box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
		transition: transform 0.2s ease;
	}
	.lx-brand:hover .lx-brand-mark {
		transform: rotate(-4deg) scale(1.05);
	}
	.lx-brand-text {
		display: flex;
		flex-direction: column;
		line-height: 1;
	}
	.lx-brand-name {
		font-size: 14.5px;
		font-weight: 800;
		letter-spacing: -0.02em;
	}
	.lx-brand-sub {
		margin-top: 2px;
		font-size: 8px;
		font-weight: 700;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		color: var(--faint);
	}
	.lx-links {
		display: flex;
		align-items: center;
		gap: 1px;
	}
	.lx-links a {
		padding: 7px 12px;
		border-radius: 999px;
		font-size: 13.5px;
		font-weight: 500;
		color: var(--muted);
		transition: color 0.18s ease, background 0.18s ease;
	}
	.lx-links a:hover {
		color: #fff;
		background: rgba(255, 255, 255, 0.06);
	}
	.lx-seg {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 3px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid var(--line);
	}
	.lx-seg button {
		padding: 6px 12px;
		border-radius: 999px;
		font-size: 12px;
		font-weight: 600;
		white-space: nowrap;
		color: var(--muted);
		transition: color 0.18s ease, background 0.18s ease;
	}
	.lx-seg button:hover {
		color: var(--ink);
	}
	.lx-seg button.on {
		background: rgba(255, 255, 255, 0.11);
		color: #fff;
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14);
	}
	.lx-nav-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.lx-login {
		padding: 7px 8px;
		font-size: 12.5px;
		font-weight: 500;
		color: var(--muted);
		transition: color 0.18s ease;
	}
	.lx-login:hover {
		color: #fff;
	}
	.lx-nav-cta {
		padding: 8px 15px;
		font-size: 12.5px;
	}
	.lx-burger {
		display: none;
		align-items: center;
		justify-content: center;
		width: 34px;
		height: 34px;
		border-radius: 999px;
		color: var(--ink);
		background: rgba(255, 255, 255, 0.05);
		border: 1px solid var(--line);
	}

	/* ---------- buttons ---------- */
	.lx-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 9px;
		padding: 12px 21px;
		border-radius: 999px;
		font-size: 14px;
		font-weight: 600;
		letter-spacing: -0.005em;
		transition: transform 0.2s ease, box-shadow 0.2s ease, background 0.2s ease, border-color 0.2s ease;
	}
	.lx-btn-light {
		background: #fafafa;
		color: #09090b;
		box-shadow: 0 12px 36px -14px rgba(255, 255, 255, 0.5);
	}
	.lx-btn-light:hover {
		transform: translateY(-1px);
		box-shadow: 0 18px 44px -14px rgba(255, 255, 255, 0.6);
	}
	.lx-btn-light:active {
		transform: scale(0.98);
	}
	.lx-btn-ghost {
		border: 1px solid var(--line-hi);
		background: rgba(255, 255, 255, 0.03);
		color: var(--ink);
	}
	.lx-btn-ghost:hover {
		border-color: rgba(255, 255, 255, 0.3);
		background: rgba(255, 255, 255, 0.06);
	}

	.lx-mini-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 6px 11px;
		border-radius: 8px;
		font-size: 11.5px;
		font-weight: 600;
		color: var(--muted);
		background: rgba(255, 255, 255, 0.05);
		border: 1px solid var(--line);
		transition: color 0.18s ease, background 0.18s ease, border-color 0.18s ease;
	}
	.lx-mini-btn:hover {
		color: #fff;
		background: rgba(255, 255, 255, 0.09);
		border-color: var(--line-hi);
	}
	.lx-mini-solid {
		background: var(--emerald);
		border-color: transparent;
		color: #04150f;
	}
	.lx-mini-solid:hover {
		background: #6ee7b7;
		color: #04150f;
	}

	/* ---------- shared type ---------- */
	.lx-eyebrow {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-family: var(--mono);
		font-size: 10.5px;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--muted);
	}
	.lx-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--emerald);
		box-shadow: 0 0 0 4px rgba(52, 211, 153, 0.12);
	}
	.lx-kicker {
		color: var(--faint);
	}
	.lx-sec-head {
		max-width: 44rem;
		margin-bottom: 52px;
	}
	.lx-sec-head h2 {
		margin-top: 16px;
		font-size: clamp(2rem, 3.9vw, 3.35rem);
		color: #fff;
	}
	.lx-sec-head h2 em {
		font-style: italic;
		color: var(--emerald);
	}
	.lx-sec-sub {
		margin-top: 16px;
		font-size: 15px;
		line-height: 1.65;
		color: var(--muted);
	}
	.lx-sec-center {
		text-align: center;
		margin-inline: auto;
	}
	.lx-sec-center .lx-sec-sub {
		margin-inline: auto;
	}

	/* ---------- hero ---------- */
	.lx-hero {
		position: relative;
		z-index: 1;
		padding: 148px 0 84px;
		overflow-x: clip;
	}
	.lx-hero-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.02fr);
		gap: 56px;
		align-items: center;
	}
	.lx-hero-copy {
		position: relative;
		z-index: 2;
	}
	.lx-live-chip {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		padding: 6px 12px;
		border-radius: 999px;
		font-family: var(--mono);
		font-size: 10px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--muted);
		background: rgba(255, 255, 255, 0.03);
		border: 1px solid var(--line);
	}
	.lx-ping {
		position: relative;
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--emerald);
	}
	.lx-ping::after {
		content: '';
		position: absolute;
		inset: -4px;
		border-radius: 50%;
		border: 1px solid rgba(52, 211, 153, 0.6);
		animation: lx-ping 2s cubic-bezier(0, 0, 0.2, 1) infinite;
	}
	@keyframes lx-ping {
		0% { transform: scale(0.7); opacity: 0.9; }
		80%, 100% { transform: scale(1.8); opacity: 0; }
	}
	.lx-hero h1 {
		margin-top: 22px;
		font-size: clamp(3rem, 6vw, 5rem);
		color: #fff;
	}
	.lx-h1-line {
		display: block;
	}
	.lx-hero h1 em {
		font-style: italic;
		color: var(--emerald);
	}
	.lx-lede {
		margin-top: 22px;
		max-width: 32rem;
		font-size: 16px;
		line-height: 1.7;
		color: var(--muted);
	}
	.lx-hero-cta {
		margin-top: 32px;
	}
	.lx-hero-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
	}
	.lx-proof {
		margin-top: 28px;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 8px 12px;
		font-size: 12.5px;
		color: var(--faint);
	}
	.lx-proof-count {
		font-family: var(--serif);
		font-size: 27px;
		line-height: 1;
		color: var(--ink);
	}
	.lx-proof-label {
		color: var(--muted);
	}
	.lx-proof-free {
		flex-basis: 100%;
		padding-top: 2px;
		font-family: var(--mono);
		font-size: 10px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--faint);
	}

	.lx-hero-art {
		position: relative;
		z-index: 1;
		will-change: transform;
	}
	.lx-hero-glow {
		position: absolute;
		inset: -12% 0 -16%;
		background: radial-gradient(closest-side, rgba(16, 185, 129, 0.16), transparent 70%);
		filter: blur(20px);
		pointer-events: none;
	}
	.lx-hero-stage {
		position: relative;
		z-index: 1;
	}
	.lx-hero-frame {
		position: relative;
		border-radius: 18px;
		background: linear-gradient(180deg, rgba(28, 28, 34, 0.96), rgba(14, 14, 18, 0.98));
		border: 1px solid var(--line-hi);
		box-shadow:
			0 40px 90px -34px rgba(0, 0, 0, 0.95),
			inset 0 1px 0 rgba(255, 255, 255, 0.08);
		padding: 8px;
		transform-style: preserve-3d;
		will-change: transform;
		transition: transform 0.35s cubic-bezier(0.16, 1, 0.3, 1);
	}
	.lx-browser-bar {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 7px 8px 10px;
	}
	.lx-browser-dots {
		display: inline-flex;
		gap: 5px;
	}
	.lx-browser-dots i {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: rgba(255, 255, 255, 0.14);
	}
	.lx-browser-url {
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-family: var(--mono);
		font-size: 10.5px;
		color: var(--faint);
		letter-spacing: 0.02em;
	}
	.lx-browser-tag {
		flex-shrink: 0;
		white-space: nowrap;
		margin-left: auto;
		padding: 3px 8px;
		border-radius: 6px;
		font-family: var(--mono);
		font-size: 9px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--emerald);
		background: rgba(16, 185, 129, 0.1);
		border: 1px solid rgba(16, 185, 129, 0.28);
	}
	.lx-hero-screen {
		position: relative;
		border-radius: 11px;
		overflow: hidden;
		border: 1px solid var(--line);
		background: #000;
		aspect-ratio: 16 / 11.6;
	}
	.lx-hero-screen img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: top center;
	}
	.lx-shot-note {
		position: absolute;
		left: 8px;
		bottom: 8px;
		padding: 3px 8px;
		border-radius: 5px;
		font-family: var(--mono);
		font-size: 9px;
		letter-spacing: 0.06em;
		color: rgba(255, 255, 255, 0.86);
		background: rgba(0, 0, 0, 0.5);
		-webkit-backdrop-filter: blur(6px);
		backdrop-filter: blur(6px);
	}

	.lx-signal {
		position: relative;
		z-index: 1;
		margin-top: 8px;
		padding: 12px 14px 13px;
		border-radius: 15px;
		background: rgba(13, 13, 17, 0.94);
		border: 1px solid var(--line-hi);
		box-shadow: 0 24px 60px -22px rgba(0, 0, 0, 0.95);
		-webkit-backdrop-filter: blur(16px);
		backdrop-filter: blur(16px);
	}
	.lx-signal-row {
		display: flex;
		align-items: center;
		gap: 7px;
	}
	.lx-signal-q {
		font-family: var(--mono);
		font-size: 9.5px;
		line-height: 1.35;
		color: var(--muted);
	}
	.lx-signal-tabs {
		display: flex;
		gap: 3px;
		margin-top: 11px;
		padding: 3px;
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid var(--line);
	}
	.lx-signal-tabs button {
		flex: 1;
		padding: 5px 4px;
		border-radius: 6px;
		font-size: 10.5px;
		font-weight: 600;
		color: var(--muted);
		transition: color 0.18s ease, background 0.18s ease;
	}
	.lx-signal-tabs button.on {
		background: rgba(255, 255, 255, 0.1);
		color: #fff;
	}
	.lx-meter-row {
		display: grid;
		gap: 10px;
		margin-top: 12px;
	}
	.lx-meter-block {
		display: grid;
		gap: 5px;
	}
	.lx-meter-head {
		display: flex;
		justify-content: space-between;
		font-size: 10px;
		color: var(--faint);
	}
	.lx-meter-head b {
		font-family: var(--mono);
		color: var(--ink);
	}
	.lx-bar {
		position: relative;
		display: block;
		height: 5px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.06);
		overflow: hidden;
	}
	.lx-bar > i {
		position: absolute;
		inset: 0;
		border-radius: inherit;
		background: linear-gradient(90deg, #10b981, #34d399);
		transform-origin: left center;
		transition: transform 0.6s cubic-bezier(0.16, 1, 0.3, 1), width 0.6s cubic-bezier(0.16, 1, 0.3, 1);
	}

	.lx-telemetry {
		position: relative;
		z-index: 2;
		margin: 14px 0 0 auto;
		width: min(84%, 360px);
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 12px;
		border-radius: 12px;
		background: rgba(13, 13, 17, 0.92);
		border: 1px solid var(--line);
	}
	.lx-telemetry-live {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-family: var(--mono);
		font-size: 8.5px;
		letter-spacing: 0.12em;
		color: var(--emerald);
		white-space: nowrap;
	}
	.lx-telemetry-live i {
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: var(--emerald);
		animation: lx-blink 1.6s ease-in-out infinite;
	}
	@keyframes lx-blink {
		50% { opacity: 0.25; }
	}
	.lx-wave rect {
		fill: rgba(52, 211, 153, 0.55);
	}
	.lx-telemetry-type {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		font-family: var(--mono);
		font-size: 9.5px;
		color: var(--muted);
	}
	.lx-caret {
		display: inline-block;
		width: 6px;
		height: 11px;
		margin-left: 2px;
		vertical-align: -1px;
		background: var(--emerald);
		animation: lx-blink 1s steps(2, start) infinite;
	}
	.lx-telemetry-stamp {
		font-family: var(--mono);
		font-size: 8.5px;
		letter-spacing: 0.1em;
		color: var(--faint);
		white-space: nowrap;
	}

	.lx-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 7px;
	}
	.lx-chips li {
		padding: 4px 10px;
		border-radius: 999px;
		font-family: var(--mono);
		font-size: 9.5px;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--muted);
		background: rgba(255, 255, 255, 0.035);
		border: 1px solid var(--line);
	}
	.lx-hero-chips {
		margin-top: 14px;
	}

	/* ---------- benchmark ---------- */
	.lx-scoop {
		position: relative;
		z-index: 1;
		padding: 96px 0;
		border-top: 1px solid var(--line);
		background: linear-gradient(180deg, rgba(255, 255, 255, 0.014), transparent 60%);
	}
	.lx-bench-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 20px;
	}
	.lx-bench {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 30px;
		border-radius: 20px;
		background: var(--panel);
		border: 1px solid var(--line);
	}
	.lx-bench-manual {
		background: linear-gradient(180deg, rgba(24, 24, 27, 0.5), rgba(14, 14, 18, 0.7));
	}
	.lx-bench-live {
		background:
			radial-gradient(120% 90% at 100% 0%, rgba(16, 185, 129, 0.12), transparent 60%),
			linear-gradient(180deg, rgba(23, 27, 26, 0.75), rgba(12, 16, 15, 0.85));
		border-color: rgba(52, 211, 153, 0.24);
	}
	.lx-bench-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.lx-bench-kicker {
		font-family: var(--mono);
		font-size: 10px;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--faint);
	}
	.lx-bench-index {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		border: 1px solid var(--line-hi);
		color: var(--faint);
	}
	.lx-bench-badge {
		padding: 4px 10px;
		border-radius: 999px;
		font-family: var(--mono);
		font-size: 9px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--emerald);
		background: rgba(16, 185, 129, 0.12);
		border: 1px solid rgba(16, 185, 129, 0.3);
	}
	.lx-bench h3 {
		font-size: 30px;
		color: #fff;
	}
	.lx-bench-copy {
		font-size: 13.5px;
		color: var(--muted);
	}
	.lx-metrics {
		display: grid;
		gap: 16px;
		margin-top: 4px;
	}
	.lx-metrics li {
		display: grid;
		gap: 6px;
	}
	.lx-metric-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		font-size: 12.5px;
		color: var(--muted);
	}
	.lx-metric-head b {
		font-family: var(--mono);
		font-size: 11.5px;
		color: var(--ink);
	}
	.lx-meter {
		position: relative;
		height: 6px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.055);
		overflow: hidden;
	}
	.lx-meter i {
		position: absolute;
		inset: 0 auto 0 0;
		width: var(--pct, 0%);
		border-radius: inherit;
		background: rgba(255, 255, 255, 0.24);
	}
	.lx-bench-live .lx-meter i {
		background: linear-gradient(90deg, #10b981, #34d399);
	}
	.lx-metric-note {
		font-size: 11px;
		color: var(--faint);
	}
	.lx-bench-foot {
		margin-top: auto;
		padding-top: 16px;
		border-top: 1px solid var(--line);
		font-family: var(--serif);
		font-size: 18px;
		color: var(--muted);
	}
	.lx-bench-live .lx-bench-foot {
		color: var(--emerald);
	}
	.lx-schedule {
		display: grid;
		gap: 2px;
		padding: 14px;
		border-radius: 13px;
		background: rgba(0, 0, 0, 0.28);
		border: 1px solid var(--line);
	}
	.lx-schedule-label {
		padding-bottom: 8px;
		color: var(--faint);
	}
	.lx-schedule-row {
		display: grid;
		grid-template-columns: 74px minmax(0, 1fr) 8px;
		align-items: center;
		gap: 10px;
		padding: 7px 0;
		border-top: 1px solid rgba(255, 255, 255, 0.045);
		font-size: 12px;
		color: var(--muted);
	}
	.lx-schedule-day {
		font-family: var(--mono);
		font-size: 9.5px;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--faint);
	}
	.lx-schedule-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		border: 1px solid var(--line-hi);
	}
	.lx-schedule-dot.on {
		background: var(--emerald);
		border-color: var(--emerald);
		box-shadow: 0 0 0 4px rgba(52, 211, 153, 0.14);
	}

	/* ---------- method ---------- */
	.lx-method {
		position: relative;
		height: 300vh;
		border-top: 1px solid var(--line);
	}
	.lx-pin-hold {
		position: sticky;
		top: 0;
		display: flex;
		align-items: center;
		height: 100vh;
		overflow: hidden;
	}
	.lx-pin-inner {
		width: min(1180px, 92vw);
	}
	.lx-pin-head {
		max-width: 40rem;
		margin-bottom: 44px;
	}
	.lx-pin-head h2 {
		margin-top: 14px;
		font-size: clamp(1.9rem, 3.4vw, 2.9rem);
		color: #fff;
	}
	.lx-pin-head h2 em {
		font-style: italic;
		color: var(--emerald);
	}
	.lx-pin-grid {
		display: grid;
		grid-template-columns: minmax(0, 0.95fr) 292px minmax(0, 1fr);
		gap: 44px;
		align-items: center;
	}
	.lx-steps {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding-left: 20px;
	}
	.lx-steps-track {
		position: absolute;
		left: 5px;
		top: 14px;
		bottom: 14px;
		width: 2px;
		border-radius: 2px;
		background: var(--line);
		overflow: hidden;
	}
	.lx-steps-fill {
		position: absolute;
		inset: 0;
		background: linear-gradient(180deg, #34d399, #6366f1);
		transform-origin: top center;
		transition: transform 0.18s linear;
	}
	.lx-step {
		display: flex;
		gap: 14px;
		width: 100%;
		padding: 16px 18px;
		border-radius: 14px;
		border: 1px solid transparent;
		text-align: left;
		transition: background 0.22s ease, border-color 0.22s ease;
	}
	.lx-step:hover {
		background: rgba(255, 255, 255, 0.025);
	}
	.lx-step.on {
		background: rgba(255, 255, 255, 0.045);
		border-color: var(--line);
	}
	.lx-step-kicker {
		padding-top: 2px;
		color: var(--faint);
		transition: color 0.22s ease;
	}
	.lx-step.on .lx-step-kicker {
		color: var(--emerald);
	}
	.lx-step-main {
		display: grid;
		gap: 5px;
	}
	.lx-step-main b {
		font-size: 16px;
		font-weight: 600;
		letter-spacing: -0.01em;
		color: var(--muted);
		transition: color 0.22s ease;
	}
	.lx-step.on .lx-step-main b {
		color: #fff;
	}
	.lx-step-line {
		font-size: 13px;
		line-height: 1.5;
		color: var(--faint);
	}
	.lx-step-long {
		display: none;
		font-size: 12.5px;
		line-height: 1.55;
		color: var(--faint);
	}

	.lx-phone-wrap {
		display: grid;
		justify-items: center;
		gap: 10px;
	}
	.lx-phone {
		width: 100%;
		max-width: 278px;
		padding: 9px;
		border-radius: 32px;
		background: linear-gradient(180deg, #1c1c22, #0c0c10);
		border: 1px solid var(--line-hi);
		box-shadow: 0 34px 70px -30px rgba(0, 0, 0, 0.95);
	}
	.lx-phone-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 4px 8px 9px;
	}
	.lx-phone-brand {
		font-size: 10.5px;
		font-weight: 800;
		letter-spacing: -0.01em;
	}
	.lx-phone-demo {
		font-family: var(--mono);
		font-size: 8px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--faint);
	}
	.lx-phone-screen {
		position: relative;
		aspect-ratio: 780 / 1548;
		border-radius: 24px;
		overflow: hidden;
		background: #000;
		border: 1px solid var(--line);
	}
	.lx-screen {
		position: absolute;
		inset: 0;
		opacity: 0;
		transform: scale(1.03);
		transition: opacity 0.4s ease, transform 0.5s cubic-bezier(0.16, 1, 0.3, 1);
	}
	.lx-screen.on {
		opacity: 1;
		transform: none;
	}
	.lx-screen img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: top center;
	}
	.lx-phone-caption {
		font-family: var(--mono);
		font-size: 9px;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--faint);
		text-align: center;
	}

	.lx-copy {
		position: relative;
		min-height: 240px;
	}
	.lx-copy-pane {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		opacity: 0;
		transform: translateY(12px);
		transition: opacity 0.4s ease, transform 0.45s cubic-bezier(0.16, 1, 0.3, 1);
		pointer-events: none;
	}
	.lx-copy-pane.on {
		opacity: 1;
		transform: none;
		pointer-events: auto;
	}
	.lx-copy-kicker {
		color: var(--emerald);
	}
	.lx-copy-pane h3 {
		margin-top: 12px;
		font-size: 34px;
		color: #fff;
	}
	.lx-copy-pane p {
		margin-top: 12px;
		font-size: 14px;
		line-height: 1.7;
		color: var(--muted);
	}
	.lx-copy-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-top: auto;
		padding-top: 16px;
		border-top: 1px solid var(--line);
		font-size: 11.5px;
		color: var(--faint);
	}

	/* ---------- workflows ---------- */
	.lx-workflows {
		position: relative;
		z-index: 1;
		padding: 100px 0;
		border-top: 1px solid var(--line);
	}
	.lx-tab-strip {
		display: flex;
		justify-content: center;
		margin-bottom: 26px;
	}
	.lx-tabnav {
		position: relative;
		display: flex;
		align-items: center;
		padding: 5px;
		border-radius: 16px;
		background: rgba(18, 18, 22, 0.9);
		border: 1px solid var(--line);
		max-width: 100%;
		overflow-x: auto;
		scrollbar-width: none;
	}
	.lx-tabnav::-webkit-scrollbar {
		display: none;
	}
	.lx-tab-pill {
		position: absolute;
		top: 5px;
		bottom: 5px;
		border-radius: 12px;
		background: rgba(255, 255, 255, 0.07);
		border: 1px solid var(--line-hi);
		transition: left 0.32s cubic-bezier(0.16, 1, 0.3, 1), width 0.32s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.2s ease;
		pointer-events: none;
	}
	.lx-tabnav button {
		position: relative;
		z-index: 1;
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 10px 16px;
		border-radius: 12px;
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
		color: var(--muted);
		transition: color 0.2s ease;
	}
	.lx-tabnav button:hover {
		color: var(--ink);
	}
	.lx-tabnav button[aria-selected='true'] {
		color: #fff;
	}
	.lx-tab-badge {
		display: none;
		padding: 2px 7px;
		border-radius: 5px;
		font-family: var(--mono);
		font-size: 8.5px;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--faint);
		background: rgba(255, 255, 255, 0.05);
	}
	.lx-tab-panel {
		position: relative;
		min-height: 430px;
		padding: 30px;
		border-radius: 20px;
		background: var(--panel);
		border: 1px solid var(--line);
		overflow: hidden;
	}
	.lx-anim {
		animation: lx-cross 0.35s cubic-bezier(0.16, 1, 0.3, 1) both;
	}
	@keyframes lx-cross {
		from {
			opacity: 0;
			transform: translate3d(0, 10px, 0);
		}
	}
	.lx-panel {
		display: grid;
		gap: 20px;
	}
	.lx-panel-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 18px;
		padding-bottom: 18px;
		border-bottom: 1px solid var(--line);
	}
	.lx-panel-head h3 {
		margin-top: 4px;
		font-size: 22px;
		font-weight: 700;
		letter-spacing: -0.02em;
		color: #fff;
	}
	.lx-panel-head p {
		margin-top: 5px;
		font-size: 12.5px;
		color: var(--muted);
	}
	.lx-status {
		flex-shrink: 0;
		padding: 5px 10px;
		border-radius: 7px;
		font-family: var(--mono);
		font-size: 9.5px;
		letter-spacing: 0.06em;
		white-space: nowrap;
	}
	.lx-status-emerald {
		color: var(--emerald);
		background: rgba(16, 185, 129, 0.1);
		border: 1px solid rgba(16, 185, 129, 0.28);
	}
	.lx-status-indigo {
		color: var(--indigo);
		background: rgba(99, 102, 241, 0.1);
		border: 1px solid rgba(99, 102, 241, 0.28);
	}
	.lx-status-violet {
		color: var(--violet);
		background: rgba(168, 85, 247, 0.1);
		border: 1px solid rgba(168, 85, 247, 0.28);
	}
	.lx-status-amber {
		color: var(--amber);
		background: rgba(245, 158, 11, 0.1);
		border: 1px solid rgba(245, 158, 11, 0.28);
	}
	.lx-tile-row {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 12px;
	}
	.lx-tile-row-4 {
		grid-template-columns: repeat(4, minmax(0, 1fr));
	}
	.lx-tile {
		display: grid;
		gap: 5px;
		padding: 16px;
		border-radius: 12px;
		background: rgba(0, 0, 0, 0.28);
		border: 1px solid var(--line);
	}
	.lx-tile-label {
		color: var(--faint);
	}
	.lx-tile strong {
		font-size: 18px;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: #fff;
	}
	.lx-tile small {
		font-size: 11px;
	}
	.lx-log-list {
		display: grid;
		border-radius: 12px;
		background: rgba(0, 0, 0, 0.3);
		border: 1px solid var(--line);
		overflow: hidden;
	}
	.lx-log-row {
		display: grid;
		grid-template-columns: 1.1fr 0.8fr 0.9fr 0.8fr 0.7fr;
		gap: 10px;
		padding: 11px 16px;
		font-family: var(--mono);
		font-size: 10.5px;
		color: var(--muted);
		border-top: 1px solid rgba(255, 255, 255, 0.045);
	}
	.lx-log-row:first-child {
		border-top: 0;
	}
	.lx-log-row b {
		color: var(--ink);
	}
	.lx-vault-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
		padding: 14px 16px;
		border-radius: 12px;
		background: rgba(0, 0, 0, 0.3);
		border: 1px solid var(--line);
		font-size: 12px;
	}
	.lx-vault-row .lx-mini-btn {
		margin-left: auto;
	}
	.lx-chart {
		display: grid;
		gap: 10px;
		padding: 16px;
		border-radius: 12px;
		background: rgba(0, 0, 0, 0.3);
		border: 1px solid var(--line);
	}
	.lx-bars {
		display: grid;
		grid-template-columns: repeat(12, 1fr);
		gap: 6px;
		height: 74px;
		align-items: end;
	}
	.lx-bars i {
		border-radius: 3px;
		background: linear-gradient(180deg, #818cf8, #4f46e5);
		transition: filter 0.18s ease;
	}
	.lx-bars i:hover {
		filter: brightness(1.35);
	}
	.lx-focus-grid {
		display: grid;
		grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
		gap: 18px;
		align-items: stretch;
	}
	.lx-timer {
		display: grid;
		justify-items: center;
		gap: 8px;
		padding: 24px;
		border-radius: 14px;
		background: rgba(0, 0, 0, 0.32);
		border: 1px solid var(--line);
		text-align: center;
	}
	.lx-timer-clock {
		font-family: var(--mono);
		font-size: 46px;
		font-weight: 700;
		letter-spacing: 0.02em;
		color: #fff;
	}
	.lx-timer-note {
		font-family: var(--mono);
		font-size: 9.5px;
		letter-spacing: 0.08em;
	}
	.lx-timer-actions {
		display: flex;
		gap: 8px;
		margin-top: 8px;
	}
	.lx-focus-stats {
		display: grid;
		gap: 8px;
	}
	.lx-focus-stat {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 14px 16px;
		border-radius: 11px;
		background: rgba(0, 0, 0, 0.28);
		border: 1px solid var(--line);
		font-family: var(--mono);
		font-size: 11px;
	}
	.lx-focus-stat b {
		color: var(--ink);
	}

	/* ---------- bento ---------- */
	.lx-bento-sec {
		position: relative;
		z-index: 1;
		padding: 100px 0;
		border-top: 1px solid var(--line);
	}
	.lx-bento-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 18px;
	}
	.lx-bento {
		--mouse-x: -500px;
		--mouse-y: -500px;
		position: relative;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		gap: 20px;
		padding: 26px;
		border-radius: 18px;
		background: var(--panel);
		border: 1px solid var(--line);
		overflow: hidden;
		transition: border-color 0.25s ease;
	}
	.lx-bento:hover {
		border-color: var(--line-hi);
	}
	.lx-bento-logger {
		grid-column: span 2;
	}
	.lx-spot {
		position: absolute;
		inset: -1px;
		border-radius: inherit;
		opacity: 0;
		background: radial-gradient(560px circle at var(--mouse-x) var(--mouse-y), rgba(255, 255, 255, 0.07), transparent 42%);
		transition: opacity 0.3s ease;
		pointer-events: none;
	}
	.lx-bento:hover .lx-spot {
		opacity: 1;
	}
	.lx-bento-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding-bottom: 16px;
		border-bottom: 1px solid var(--line);
	}
	.lx-bento-title {
		display: flex;
		align-items: center;
		gap: 11px;
	}
	.lx-bento-title h3 {
		font-size: 20px;
		font-weight: 700;
		letter-spacing: -0.02em;
		color: #fff;
	}
	.lx-icon {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 10px;
		flex-shrink: 0;
	}
	.lx-icon-emerald {
		color: var(--emerald);
		background: rgba(16, 185, 129, 0.1);
		border: 1px solid rgba(16, 185, 129, 0.24);
	}
	.lx-icon-indigo {
		color: var(--indigo);
		background: rgba(99, 102, 241, 0.1);
		border: 1px solid rgba(99, 102, 241, 0.24);
	}
	.lx-icon-amber {
		color: var(--amber);
		background: rgba(245, 158, 11, 0.1);
		border: 1px solid rgba(245, 158, 11, 0.24);
	}
	.lx-icon-violet {
		color: var(--violet);
		background: rgba(168, 85, 247, 0.1);
		border: 1px solid rgba(168, 85, 247, 0.24);
	}
	.lx-icon-cyan {
		color: var(--cyan);
		background: rgba(34, 211, 238, 0.1);
		border: 1px solid rgba(34, 211, 238, 0.24);
	}
	.lx-bento h3 {
		margin-top: 10px;
		font-size: 19px;
		font-weight: 700;
		letter-spacing: -0.02em;
		color: #fff;
	}
	.lx-bento-copy {
		margin-top: 9px;
		font-size: 12.5px;
		line-height: 1.6;
		color: var(--muted);
	}
	.lx-bento-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding-top: 14px;
		border-top: 1px solid var(--line);
		font-family: var(--mono);
		font-size: 9px;
		letter-spacing: 0.07em;
		color: var(--faint);
	}

	.lx-logger {
		display: grid;
		grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
		gap: 22px;
		align-items: center;
		margin-top: 18px;
		padding: 20px;
		border-radius: 14px;
		background: rgba(0, 0, 0, 0.28);
		border: 1px solid var(--line);
	}
	.lx-counter-side {
		display: grid;
		gap: 10px;
		justify-items: start;
	}
	.lx-counter-row {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.lx-counter {
		position: relative;
		padding: 0;
	}
	.lx-counter-num {
		display: inline-block;
		font-family: var(--mono);
		font-size: clamp(2.6rem, 6vw, 3.8rem);
		font-weight: 700;
		line-height: 1;
		letter-spacing: -0.03em;
		color: #fff;
		transition: transform 0.2s ease, color 0.2s ease, text-shadow 0.2s ease;
	}
	.lx-counter-num.pop {
		transform: scale(1.08);
		color: var(--emerald);
		text-shadow: 0 0 22px rgba(52, 211, 153, 0.55);
	}
	.lx-float {
		position: absolute;
		top: -10px;
		left: 50%;
		font-family: var(--mono);
		font-size: 13px;
		font-weight: 700;
		color: var(--emerald);
		pointer-events: none;
		animation: lx-float 0.85s cubic-bezier(0.16, 1, 0.3, 1) forwards;
	}
	@keyframes lx-float {
		from {
			opacity: 1;
			transform: translate(0, 0) scale(1);
		}
		to {
			opacity: 0;
			transform: translate(0, -30px) scale(1.3);
		}
	}
	.lx-counter-note {
		font-family: var(--mono);
		font-size: 10px;
		line-height: 1.6;
		color: var(--faint);
	}
	.lx-counter-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 7px;
	}
	.lx-gauge-side {
		display: flex;
		align-items: center;
		gap: 18px;
	}
	.lx-gauge {
		position: relative;
		width: 96px;
		height: 96px;
		flex-shrink: 0;
	}
	.lx-gauge-svg {
		width: 100%;
		height: 100%;
		transform: rotate(-90deg);
	}
	.lx-gauge-track {
		stroke: rgba(255, 255, 255, 0.08);
	}
	.lx-gauge-fill {
		stroke: var(--emerald);
		transition: stroke-dashoffset 0.7s cubic-bezier(0.16, 1, 0.3, 1);
	}
	.lx-gauge-label {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 1px;
	}
	.lx-gauge-label b {
		font-family: var(--mono);
		font-size: 15px;
		color: #fff;
	}
	.lx-gauge-label span {
		font-family: var(--mono);
		font-size: 8px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--faint);
	}
	.lx-gauge-copy {
		display: grid;
		gap: 4px;
		font-size: 11.5px;
		line-height: 1.5;
		color: var(--muted);
	}
	.lx-gauge-copy b {
		font-size: 12.5px;
		color: #fff;
	}
	.lx-source-bars {
		display: grid;
		gap: 10px;
		margin-top: 18px;
	}
	.lx-source-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 4px 12px;
		padding-top: 4px;
		font-size: 9px;
		color: var(--faint);
	}
	.lx-source-head .lx-faint {
		white-space: nowrap;
	}
	.lx-source {
		display: grid;
		gap: 5px;
	}
	.lx-source-meta {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		font-family: var(--mono);
		font-size: 10.5px;
		color: var(--muted);
	}
	.lx-source .lx-bar > i {
		background: linear-gradient(90deg, #10b981, #34d399);
	}
	.lx-source .lx-bar > .lx-indigo-bar {
		background: linear-gradient(90deg, #6366f1, #818cf8);
	}
	.lx-source .lx-bar > .lx-violet-bar {
		background: linear-gradient(90deg, #a855f7, #c084fc);
	}
	.lx-source .lx-bar > .lx-amber-bar {
		background: linear-gradient(90deg, #f59e0b, #fbbf24);
	}
	.lx-mini-list {
		display: grid;
		gap: 7px;
		margin-top: 16px;
	}
	.lx-mini-list > div {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 10px 12px;
		border-radius: 9px;
		background: rgba(0, 0, 0, 0.28);
		border: 1px solid var(--line);
		font-family: var(--mono);
		font-size: 10px;
		color: var(--muted);
	}
	.lx-mini-list b {
		color: var(--ink);
	}
	.lx-focus-card {
		display: grid;
		justify-items: center;
		gap: 4px;
		margin-top: 16px;
		padding: 16px;
		border-radius: 11px;
		background: rgba(0, 0, 0, 0.28);
		border: 1px solid var(--line);
	}
	.lx-focus-card b {
		font-family: var(--mono);
		font-size: 26px;
		color: #fff;
	}
	.lx-focus-card span {
		font-size: 9px;
	}
	.lx-triple {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 7px;
		margin-top: 16px;
	}
	.lx-triple > div {
		display: grid;
		justify-items: center;
		gap: 2px;
		padding: 10px 4px;
		border-radius: 9px;
		background: rgba(0, 0, 0, 0.28);
		border: 1px solid var(--line);
	}
	.lx-triple b {
		font-family: var(--mono);
		font-size: 15px;
		color: #fff;
	}
	.lx-triple span {
		font-family: var(--mono);
		font-size: 8.5px;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--faint);
	}
	.lx-sync-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-top: 16px;
		padding: 12px;
		border-radius: 10px;
		background: rgba(0, 0, 0, 0.28);
		border: 1px solid var(--line);
		font-family: var(--mono);
		font-size: 10px;
		white-space: nowrap;
	}
	.lx-sync-row > span {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}

	/* ---------- stages ---------- */
	.lx-stages {
		position: relative;
		z-index: 1;
		padding: 100px 0;
		border-top: 1px solid var(--line);
	}
	.lx-stage-card {
		display: grid;
		grid-template-columns: 268px minmax(0, 1fr);
		border-radius: 20px;
		background: var(--panel);
		border: 1px solid var(--line);
		overflow: hidden;
	}
	.lx-stage-side {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 26px;
		border-right: 1px solid var(--line);
		background: rgba(0, 0, 0, 0.18);
	}
	.lx-stage-side > .lx-kicker {
		margin-bottom: 4px;
	}
	.lx-stage-tab {
		display: grid;
		gap: 3px;
		padding: 13px 14px;
		border-radius: 11px;
		border: 1px solid transparent;
		text-align: left;
		transition: background 0.2s ease, border-color 0.2s ease;
	}
	.lx-stage-tab span {
		font-size: 14.5px;
		font-weight: 600;
		color: var(--muted);
		transition: color 0.2s ease;
	}
	.lx-stage-tab small {
		font-size: 11px;
		color: var(--faint);
	}
	.lx-stage-tab:hover {
		background: rgba(255, 255, 255, 0.03);
	}
	.lx-stage-tab.on {
		background: rgba(255, 255, 255, 0.05);
		border-color: var(--line-hi);
	}
	.lx-stage-tab.on span {
		color: #fff;
	}
	.lx-stage-aside {
		margin-top: auto;
		padding-top: 18px;
		border-top: 1px solid var(--line);
		font-size: 11.5px;
		line-height: 1.6;
		color: var(--faint);
	}
	.lx-stage-paper {
		display: flex;
		flex-direction: column;
		padding: 30px;
		background:
			radial-gradient(120% 90% at 100% 0%, rgba(99, 102, 241, 0.08), transparent 60%),
			rgba(255, 255, 255, 0.012);
	}
	.lx-stage-meta {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding-bottom: 18px;
		border-bottom: 1px solid var(--line);
	}
	.lx-stage-tag {
		font-family: var(--mono);
		font-size: 9.5px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--muted);
	}
	.lx-stage-content {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 20px;
		padding-top: 24px;
	}
	.lx-stage-q {
		font-family: var(--serif);
		font-size: clamp(1.35rem, 2.3vw, 1.85rem);
		line-height: 1.35;
		color: var(--ink);
	}
	.lx-topics {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.lx-topics span {
		padding: 4px 10px;
		border-radius: 999px;
		font-family: var(--mono);
		font-size: 9px;
		letter-spacing: 0.05em;
		color: var(--muted);
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid var(--line);
	}
	.lx-stage-bottom {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 16px;
		margin-top: auto;
	}
	.lx-diff {
		display: flex;
		gap: 5px;
		margin-top: 7px;
	}
	.lx-diff i {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: rgba(255, 255, 255, 0.1);
	}
	.lx-diff i.on {
		background: var(--emerald);
		box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.12);
	}
	.lx-stage-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-top: 22px;
		padding-top: 16px;
		border-top: 1px solid var(--line);
		font-size: 11px;
		color: var(--faint);
	}

	/* ---------- playbooks ---------- */
	.lx-playbooks {
		position: relative;
		z-index: 1;
		padding: 100px 0;
		border-top: 1px solid var(--line);
	}
	.lx-masonry {
		columns: 2;
		column-gap: 18px;
	}
	.lx-note {
		display: flex;
		flex-direction: column;
		gap: 12px;
		margin-bottom: 18px;
		padding: 26px;
		border-radius: 18px;
		background: rgba(24, 24, 27, 0.6);
		border: 1px solid var(--line);
		break-inside: avoid;
		transition: transform 0.25s ease, border-color 0.25s ease, background 0.25s ease;
	}
	.lx-note:hover {
		transform: translateY(-3px);
		border-color: var(--line-hi);
	}
	.lx-note-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}
	.lx-note-tag {
		font-family: var(--mono);
		font-size: 9.5px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--faint);
	}
	.lx-note-pill {
		padding: 3px 9px;
		border-radius: 999px;
		font-family: var(--mono);
		font-size: 8.5px;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--muted);
		background: rgba(255, 255, 255, 0.05);
		border: 1px solid var(--line);
	}
	.lx-note-quote {
		font-size: 25px;
		line-height: 1.22;
		color: #fff;
	}
	.lx-note-copy {
		font-size: 13px;
		line-height: 1.6;
		color: var(--muted);
	}
	.lx-note-link {
		margin-top: 4px;
		font-size: 12px;
		font-weight: 600;
		color: var(--muted);
		transition: color 0.2s ease;
	}
	.lx-note:hover .lx-note-link {
		color: var(--emerald);
	}
	.lx-note-peach {
		background: linear-gradient(170deg, rgba(251, 146, 60, 0.1), rgba(24, 24, 27, 0.62) 60%);
		border-color: rgba(251, 146, 60, 0.2);
	}
	.lx-note-lav {
		background: linear-gradient(170deg, rgba(167, 139, 250, 0.1), rgba(24, 24, 27, 0.62) 60%);
		border-color: rgba(167, 139, 250, 0.2);
	}
	.lx-note-sage {
		background: linear-gradient(170deg, rgba(52, 211, 153, 0.1), rgba(24, 24, 27, 0.62) 60%);
		border-color: rgba(52, 211, 153, 0.2);
	}
	.lx-note-butter {
		background: linear-gradient(170deg, rgba(251, 191, 36, 0.1), rgba(24, 24, 27, 0.62) 60%);
		border-color: rgba(251, 191, 36, 0.2);
	}
	.lx-note-free,
	.lx-note-library {
		background: linear-gradient(160deg, rgba(255, 255, 255, 0.07), rgba(24, 24, 27, 0.6) 70%);
	}
	.lx-free-num {
		font-size: 46px;
		line-height: 1;
		color: #fff;
	}

	/* ---------- faq ---------- */
	.lx-faq {
		position: relative;
		z-index: 1;
		padding: 100px 0;
		border-top: 1px solid var(--line);
	}
	.lx-faq-grid {
		display: grid;
		grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.15fr);
		gap: 56px;
		align-items: start;
	}
	.lx-faq-left h2 {
		margin-top: 14px;
		font-size: clamp(2rem, 3.6vw, 3rem);
		color: #fff;
	}
	.lx-faq-left h2 em {
		font-style: italic;
		color: var(--emerald);
	}
	.lx-faq-intro {
		margin-top: 14px;
		font-size: 14px;
		line-height: 1.65;
		color: var(--muted);
	}
	.lx-faq-bubble {
		position: relative;
		min-height: 178px;
		margin-top: 26px;
		padding: 22px;
		border-radius: 16px;
		background: rgba(24, 24, 27, 0.6);
		border: 1px solid var(--line);
	}
	.lx-faq-pane {
		position: absolute;
		inset: 22px;
		display: flex;
		flex-direction: column;
		opacity: 0;
		transform: translateY(8px);
		transition: opacity 0.3s ease, transform 0.35s ease;
		pointer-events: none;
	}
	.lx-faq-pane.on {
		opacity: 1;
		transform: none;
		pointer-events: auto;
	}
	.lx-faq-tag {
		color: var(--emerald);
	}
	.lx-faq-pane p {
		margin-top: 10px;
		font-size: 13px;
		line-height: 1.65;
		color: var(--muted);
	}
	.lx-faq-link {
		margin-top: auto;
		padding-top: 12px;
		font-size: 12px;
		font-weight: 600;
		color: var(--ink);
		transition: color 0.2s ease;
	}
	.lx-faq-link:hover {
		color: var(--emerald);
	}
	.lx-faq-list {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.lx-faq-pill {
		position: absolute;
		left: 0;
		right: 0;
		top: var(--fy, 0);
		height: var(--fh, 0);
		border-radius: 14px;
		background: rgba(255, 255, 255, 0.045);
		border: 1px solid var(--line);
		opacity: 0;
		transition: top 0.3s cubic-bezier(0.16, 1, 0.3, 1), height 0.3s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.2s ease;
		pointer-events: none;
	}
	.lx-faq-pill.ready {
		opacity: 1;
	}
	.lx-faq-q {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 18px;
		width: 100%;
		padding: 18px 20px;
		border-radius: 14px;
		text-align: left;
		font-size: 15px;
		font-weight: 500;
		color: var(--muted);
		transition: color 0.2s ease;
	}
	.lx-faq-q:hover {
		color: var(--ink);
	}
	.lx-faq-q.on {
		color: #fff;
	}
	.lx-faq-plus {
		flex-shrink: 0;
		font-family: var(--mono);
		font-size: 17px;
		font-weight: 400;
		color: var(--faint);
		transition: transform 0.25s ease, color 0.25s ease;
	}
	.lx-faq-q.on .lx-faq-plus {
		transform: rotate(45deg);
		color: var(--emerald);
	}
	.lx-faq-inline {
		display: none;
	}

	/* ---------- mock mode ---------- */
	.lx-mock {
		position: relative;
		z-index: 1;
		padding: 148px 0 90px;
	}
	.lx-mock-hero {
		max-width: 46rem;
		margin-bottom: 44px;
	}
	.lx-mock-title {
		margin-top: 16px;
		font-size: clamp(2.7rem, 5.5vw, 4.5rem);
		color: #fff;
	}
	.lx-mock-title em {
		font-style: italic;
		color: var(--emerald);
	}
	.lx-mock-lede {
		margin-top: 18px;
		max-width: 40rem;
		font-size: 15.5px;
		line-height: 1.7;
		color: var(--muted);
	}
	.lx-mock-preview {
		border-radius: 20px;
		background: rgba(16, 16, 20, 0.92);
		border: 1px solid var(--line);
		box-shadow: 0 40px 90px -40px rgba(0, 0, 0, 0.95);
		overflow: hidden;
	}
	.lx-mock-preview > .lx-browser-bar {
		padding: 12px 16px;
		border-bottom: 1px solid var(--line);
	}
	.lx-mock-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 14px;
		padding: 12px 16px;
		border-bottom: 1px solid var(--line);
		flex-wrap: wrap;
	}
	.lx-page-tabs,
	.lx-device-toggle {
		display: flex;
		gap: 2px;
		padding: 3px;
		border-radius: 10px;
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid var(--line);
	}
	.lx-page-tabs button,
	.lx-device-toggle button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border-radius: 7px;
		font-size: 12px;
		font-weight: 600;
		color: var(--muted);
		transition: color 0.18s ease, background 0.18s ease;
	}
	.lx-page-tabs button:hover,
	.lx-device-toggle button:hover {
		color: var(--ink);
	}
	.lx-page-tabs button.on,
	.lx-device-toggle button.on {
		background: rgba(255, 255, 255, 0.1);
		color: #fff;
	}
	.lx-device-toggle svg {
		width: 14px;
		height: 14px;
	}
	.lx-mock-stage {
		padding: 18px;
		background:
			radial-gradient(90% 80% at 50% 0%, rgba(16, 185, 129, 0.08), transparent 60%),
			#0a0a0d;
	}
	.lx-mock-shot {
		width: 100%;
		height: auto;
		border-radius: 10px;
		border: 1px solid var(--line);
	}
	.lx-mock-stage.phone {
		display: flex;
		justify-content: center;
		padding: 26px 18px;
	}
	.lx-mock-stage.phone .lx-mock-shot {
		width: min(340px, 100%);
		border-radius: 24px;
		border: 1px solid var(--line-hi);
		box-shadow: 0 30px 70px -30px #000;
	}
	.lx-mock-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
		padding: 16px;
		border-top: 1px solid var(--line);
	}

	/* ---------- footer ---------- */
	.lx-footer {
		position: relative;
		z-index: 1;
		padding: 40px 0 34px;
		border-top: 1px solid var(--line);
		background: linear-gradient(180deg, transparent, rgba(0, 0, 0, 0.4));
	}
	.lx-cta {
		display: grid;
		justify-items: center;
		gap: 16px;
		padding: 64px 32px;
		margin-bottom: 56px;
		border-radius: 24px;
		text-align: center;
		background:
			radial-gradient(90% 130% at 50% 0%, rgba(16, 185, 129, 0.16), transparent 62%),
			linear-gradient(180deg, rgba(24, 24, 27, 0.8), rgba(12, 12, 16, 0.9));
		border: 1px solid var(--line-hi);
	}
	.lx-cta h2 {
		font-size: clamp(2.6rem, 6vw, 4.6rem);
		color: #fff;
	}
	.lx-cta h2 em {
		font-style: italic;
		color: var(--emerald);
	}
	.lx-cta-sub {
		max-width: 36rem;
		font-size: 14.5px;
		line-height: 1.7;
		color: var(--muted);
	}
	.lx-cta-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: 18px;
		margin-top: 4px;
	}
	.lx-cta-link {
		font-size: 13px;
		font-weight: 600;
		color: var(--muted);
		transition: color 0.2s ease;
	}
	.lx-cta-link:hover {
		color: var(--emerald);
	}
	.lx-guarantees {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 10px 26px;
		width: min(100%, 520px);
		margin: 24px auto 0;
		padding-top: 20px;
		border-top: 1px solid var(--line);
		text-align: left;
	}
	.lx-guarantees li {
		position: relative;
		padding-left: 16px;
		font-family: var(--mono);
		font-size: 10px;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--faint);
	}
	.lx-guarantees li::before {
		content: '✓';
		position: absolute;
		left: 0;
		color: var(--emerald);
	}
	.lx-footer-mid {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 18px;
		padding-bottom: 26px;
		border-bottom: 1px solid var(--line);
	}
	.lx-footer-links {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 4px;
	}
	.lx-footer-links a {
		padding: 5px 10px;
		border-radius: 8px;
		font-size: 12px;
		color: var(--muted);
		transition: color 0.18s ease, background 0.18s ease;
	}
	.lx-footer-links a:hover {
		color: #fff;
		background: rgba(255, 255, 255, 0.05);
	}
	.lx-footer-note {
		font-family: var(--mono);
		font-size: 9.5px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--faint);
	}
	.lx-wordmark {
		margin-top: 44px;
		overflow: hidden;
	}
	.lx-wordmark span {
		display: block;
		font-family: var(--serif);
		font-size: clamp(3.6rem, 14.5vw, 12.5rem);
		line-height: 0.78;
		letter-spacing: -0.03em;
		text-align: center;
		color: transparent;
		-webkit-text-stroke: 1px rgba(255, 255, 255, 0.12);
		user-select: none;
	}
	.lx-base {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-top: 30px;
		padding-top: 18px;
		border-top: 1px solid var(--line);
		font-family: var(--mono);
		font-size: 9.5px;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--faint);
	}

	/* ---------- sheet ---------- */
	.lx-sheet-scrim {
		position: fixed;
		inset: 0;
		z-index: 55;
		background: rgba(0, 0, 0, 0.6);
		-webkit-backdrop-filter: blur(4px);
		backdrop-filter: blur(4px);
	}
	.lx-sheet {
		position: fixed;
		top: calc(max(env(safe-area-inset-top, 0px), 10px) + 60px);
		left: 12px;
		right: 12px;
		z-index: 56;
		max-height: calc(100dvh - 84px);
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 14px;
		border-radius: 22px;
		background: rgba(13, 13, 17, 0.98);
		border: 1px solid var(--line-hi);
		box-shadow: 0 40px 90px -30px #000;
		animation: lx-sheet-in 0.25s cubic-bezier(0.16, 1, 0.3, 1);
	}
	@keyframes lx-sheet-in {
		from {
			opacity: 0;
			transform: translateY(-10px);
		}
	}
	.lx-sheet-seg {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 3px;
		padding: 3px;
		margin-bottom: 8px;
		border-radius: 12px;
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid var(--line);
	}
	.lx-sheet-seg button {
		padding: 9px;
		border-radius: 9px;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--muted);
	}
	.lx-sheet-seg button.on {
		background: rgba(255, 255, 255, 0.1);
		color: #fff;
	}
	.lx-sheet > a {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 12px 10px;
		border-radius: 10px;
		font-size: 15px;
		font-weight: 500;
		color: var(--ink);
	}
	.lx-sheet > a:hover {
		background: rgba(255, 255, 255, 0.05);
	}
	.lx-sheet-arrow {
		color: var(--faint);
	}
	.lx-sheet-actions {
		display: grid;
		gap: 8px;
		margin-top: 8px;
		padding-top: 12px;
		border-top: 1px solid var(--line);
	}
	.lx-sheet-login {
		padding: 8px;
		text-align: center;
		font-size: 12.5px;
		color: var(--muted);
	}

	/* ---------- reveal + responsive ---------- */
	[data-reveal] {
		opacity: 0;
		transform: translateY(16px);
		transition: opacity 0.6s ease, transform 0.65s cubic-bezier(0.16, 1, 0.3, 1);
	}
	[data-reveal]:global(.in) {
		opacity: 1;
		transform: none;
	}

	@media (min-width: 640px) {
		.lx-tab-badge {
			display: inline-block;
		}
	}

	@media (max-width: 1080px) {
		.lx-links {
			display: none;
		}
		.lx-hero-grid {
			grid-template-columns: minmax(0, 1fr);
			gap: 56px;
		}
		.lx-hero {
			padding-top: 128px;
		}
		.lx-hero-art {
			max-width: 720px;
			margin-inline: auto;
			width: 100%;
		}
		.lx-pin-grid {
			grid-template-columns: minmax(0, 0.95fr) 270px;
			gap: 34px;
		}
		.lx-copy {
			display: none;
		}
	}

	@media (max-width: 1024px) {
		.lx-method {
			height: auto;
		}
		.lx-pin-hold {
			position: static;
			height: auto;
			padding: 84px 0;
		}
		.lx-pin-grid {
			grid-template-columns: minmax(0, 1fr);
			gap: 32px;
		}
		.lx-step-long {
			display: block;
			margin-top: 2px;
		}
		.lx-phone-wrap {
			order: 2;
		}
		.lx-bento-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.lx-bento-logger {
			grid-column: span 2;
		}
		.lx-stage-card {
			grid-template-columns: 232px minmax(0, 1fr);
		}
		.lx-faq-grid {
			grid-template-columns: minmax(0, 1fr);
			gap: 34px;
		}
	}

	@media (max-width: 900px) {
		.lx-seg,
		.lx-login,
		.lx-nav-cta {
			display: none;
		}
		.lx-burger {
			display: inline-flex;
		}
		.lx-nav-pill {
			width: 100%;
			justify-content: space-between;
			padding: 6px 8px 6px 12px;
		}
		.lx-bench-grid {
			grid-template-columns: minmax(0, 1fr);
		}
		.lx-tile-row,
		.lx-tile-row-4 {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.lx-focus-grid {
			grid-template-columns: minmax(0, 1fr);
		}
		.lx-stage-card {
			grid-template-columns: minmax(0, 1fr);
		}
		.lx-stage-side {
			border-right: 0;
			border-bottom: 1px solid var(--line);
		}
		.lx-stage-aside {
			margin-top: 8px;
		}
		.lx-masonry {
			columns: 1;
		}
		.lx-logger {
			grid-template-columns: minmax(0, 1fr);
		}
		.lx-faq-bubble,
		.lx-faq-pill {
			display: none;
		}
		.lx-faq-inline {
			display: block;
			max-height: 0;
			opacity: 0;
			overflow: hidden;
			padding: 0 20px;
			transition: max-height 0.35s ease, opacity 0.25s ease, padding 0.35s ease;
		}
		.lx-faq-inline.on {
			max-height: 320px;
			opacity: 1;
			padding: 0 20px 16px;
		}
		.lx-faq-inline p {
			font-size: 13px;
			line-height: 1.65;
			color: var(--muted);
		}
		.lx-faq-inline .lx-faq-link {
			display: inline-block;
			margin-top: 8px;
			padding-top: 0;
		}
	}

	@media (max-width: 640px) {
		.lx-brand-sub {
			display: none;
		}
		.lx-kicker-suffix {
			display: none;
		}
		.lx-tab-strip {
			justify-content: flex-start;
			margin-inline: -12px;
			padding-inline: 12px;
		}
		.lx-tabnav {
			width: 100%;
		}
		.lx-guarantees {
			grid-template-columns: minmax(0, 1fr);
			gap: 9px;
		}
		.lx-bento-foot {
			flex-direction: column;
			align-items: flex-start;
			gap: 4px;
		}
		.lx-hero {
			padding: 112px 0 64px;
		}
		.lx-hero h1 {
			font-size: clamp(2.6rem, 10.5vw, 3.4rem);
		}
		.lx-lede {
			font-size: 15px;
		}
		.lx-signal {
			position: static;
			width: 100%;
			margin-top: 12px;
		}
		.lx-telemetry {
			width: 100%;
		}
		.lx-scoop,
		.lx-workflows,
		.lx-bento-sec,
		.lx-stages,
		.lx-playbooks,
		.lx-faq {
			padding: 68px 0;
		}
		.lx-sec-head {
			margin-bottom: 34px;
		}
		.lx-bench {
			padding: 22px;
		}
		.lx-bento {
			padding: 20px;
		}
		.lx-bento-grid {
			grid-template-columns: minmax(0, 1fr);
		}
		.lx-bento-logger {
			grid-column: span 1;
		}
		.lx-gauge-side {
			flex-direction: column;
			align-items: flex-start;
		}
		.lx-tab-panel {
			padding: 20px;
			min-height: 0;
		}
		.lx-panel-head {
			flex-direction: column;
		}
		.lx-tile-row,
		.lx-tile-row-4 {
			grid-template-columns: minmax(0, 1fr);
		}
		.lx-log-row {
			grid-template-columns: 1fr 1fr;
			row-gap: 4px;
		}
		.lx-log-row span:nth-child(3) {
			display: none;
		}
		.lx-stage-paper {
			padding: 20px;
		}
		.lx-cta {
			padding: 42px 20px;
		}
		.lx-footer-mid {
			flex-direction: column;
			align-items: flex-start;
		}
		.lx-base {
			flex-direction: column;
			align-items: flex-start;
			gap: 6px;
		}
		.lx-mock {
			padding-top: 118px;
		}
		.lx-mock-toolbar {
			justify-content: flex-start;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.lx-page *,
		.lx-page *::before,
		.lx-page *::after {
			animation-duration: 0.001ms !important;
			animation-iteration-count: 1 !important;
			transition-duration: 0.001ms !important;
		}
		.lx-method {
			height: auto;
		}
		.lx-pin-hold {
			position: static;
			height: auto;
			padding: 96px 0;
		}
		[data-reveal] {
			opacity: 1;
			transform: none;
		}
		.lx-hero-frame {
			transform: none !important;
		}
	}
</style>
