<script lang="ts">
	import {
		timerSession,
		primaryTimerAction,
		addFiveMinutes,
		stopSessionAction,
		resetTimerAction,
		aiStart,
		switchTimerTab,
		setTimerSubject,
		setFocusChapter,
		setSwChapter,
		setSwKind,
		setFocusKind,
		setPomodoroMinutes,
		skipBreakAction,
		closeReportModal
	} from '$lib/stores/timerState';

	import { onDestroy, onMount } from 'svelte';
	import { parseVoiceLog } from '$lib/services/voiceParsing';
	import { VoiceDictation } from '$lib/services/voice';
	import { fade, fly } from 'svelte/transition';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import StatRing from '$lib/components/StatRing.svelte';
	import { loadout } from '$lib/stores/cosmetics';
	import Modal from '$lib/components/ui/Modal.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import DailyActivity from '$lib/components/focus/DailyActivity.svelte';
	import ActivityMap from '$lib/components/focus/ActivityMap.svelte';
	import { createSectionViewHelper } from '$lib/state/sections';

	$: sec = createSectionViewHelper($tracker.ui, '/focus');
	import StudyAnalysis from '$lib/components/focus/StudyAnalysis.svelte';
	import SubjectLeaderboard from '$lib/components/focus/SubjectLeaderboard.svelte';
	import WeeklyReportCard from '$lib/components/focus/WeeklyReportCard.svelte';
	import StopwatchReportModal from '$lib/components/focus/StopwatchReportModal.svelte';
	import DeepWorkMode from '$lib/components/focus/DeepWorkMode.svelte';
	import LectureTheater from '$lib/components/focus/LectureTheater.svelte';
	import FocusPetCompanion from '$lib/components/focus/FocusPetCompanion.svelte';
	import GhostPacer from '$lib/components/focus/GhostPacer.svelte';
	import AnimatedNumber from '$lib/components/ui/AnimatedNumber.svelte';
	import { pipIslandOpen, openPipIsland, closePipIsland } from '$lib/stores/pip';
	import { toggleNativePip, nativePipActive } from '$lib/services/pip';
	import {
		tracker, updateTracker, recordFocus, logManualMinutes, addSubjectSession, stopwatchReports,
		weeklyFocusMinutes, peakProductivity, subjectHealth, setWeeklyGoalHours, setStreakGoalHours,
		celebration, openFeynmanDuck, type StopwatchReport
	} from '$lib/stores/tracker';
	import { addDaysKey, focusMinutesOn, formatClock, formatMinutes, lastNDays, sessionDayKey, todayKey } from '$lib/state/dates';
	import { SUBJECTS, chaptersOf, subjectColor, subjectName } from '$lib/state/subjects';
	import { playChime } from '$lib/services/chime';
	import { DEFAULT_POMODORO } from '$lib/state/defaults';
	import { boostChapterFromPractice } from '$lib/stores/recall-actions';

	type Tab = 'focus' | 'stopwatch' | 'short' | 'long';
	const TABS: { id: Tab; label: string }[] = [
		{ id: 'focus', label: 'FOCUS' }, { id: 'stopwatch', label: 'STOPWATCH' },
		{ id: 'short', label: 'SHORT' }, { id: 'long', label: 'LONG' }
	];

	let customOpen = false;
	let deepWorkMode = false;
	let lectureTheaterOpen = false;
	let moreMenuOpen = false;
	let reportsOpen = false;
	let distractionModalOpen = false;
	let distractionReason = '';

	$: tab = $timerSession.tab;
	$: running = $timerSession.running;
	$: phase = $timerSession.phase;
	$: remaining = $timerSession.remaining;
	$: elapsed = $timerSession.elapsed;
	$: subject = $timerSession.subject;
	$: focusChapter = $timerSession.focusChapter;
	$: swChapter = $timerSession.swChapter;
	$: swKind = $timerSession.swKind;
	$: focusKind = $timerSession.focusKind;
	$: focusLen = $timerSession.focusLen;
	$: shortLen = $timerSession.shortLen;
	$: longLen = $timerSession.longLen;
	$: activeLen = $timerSession.activeLen;
	$: ringProgress = $timerSession.ringProgress;
	$: dialTime = $timerSession.dialTime;
	$: report = $timerSession.latestReport;
	$: reportOpen = $timerSession.reportOpen;
	$: sessionStartedEpochMin = $timerSession.sessionStartedEpochMin;
	$: currentActiveSeconds = tab === 'stopwatch' ? elapsed : Math.max(0, (activeLen * 60) - remaining);
	$: customValue = focusLen;

	let logOpen = false; let logMinutes = 30; let logSubject: string | null = null;

	let isListening = false;
	let voiceFeedback = '';
	const voiceLogger = new VoiceDictation();
	
	async function startVoiceLog() {
		if (isListening) {
			voiceLogger.stop();
			isListening = false;
			voiceFeedback = '';
			return;
		}

		isListening = true;
		voiceFeedback = 'Listening...';
		let recordedText = '';

		await voiceLogger.start({
			continuous: false,
			onStart: () => {
				isListening = true;
				voiceFeedback = 'Listening...';
			},
			onInterim: (text) => {
				recordedText = text;
			},
			onResult: async (text) => {
				recordedText = text;
				voiceLogger.stop();
				voiceFeedback = 'Thinking...';
				const res = await parseVoiceLog(text);
				if (res) {
					if (res.minutes) logMinutes = res.minutes;
					if (res.subject) logSubject = res.subject;
					if (res.chapter) logChapter = res.chapter;
					voiceFeedback = 'Ready to log!';
					setTimeout(() => (voiceFeedback = ''), 2000);
				} else {
					voiceFeedback = 'Could not understand.';
				}
				isListening = false;
			},
			onError: (err) => {
				isListening = false;
				voiceFeedback = err;
			},
			onEnd: async () => {
				isListening = false;
				if (voiceFeedback === 'Listening...' && recordedText) {
					voiceFeedback = 'Thinking...';
					const res = await parseVoiceLog(recordedText);
					if (res) {
						if (res.minutes) logMinutes = res.minutes;
						if (res.subject) logSubject = res.subject;
						if (res.chapter) logChapter = res.chapter;
						voiceFeedback = 'Ready to log!';
						setTimeout(() => (voiceFeedback = ''), 2000);
					} else {
						voiceFeedback = 'Could not understand.';
					}
				} else if (voiceFeedback === 'Listening...') {
					voiceFeedback = '';
				}
			}
		});
	}

	let logChapter = '';
	$: focusValid = Boolean(subject) && Boolean(focusChapter);
	let milestoneOpen = false; let milestoneHours = $tracker?.meta?.weekGoalH ?? 25;

	let locked = false; 
	let touchStartX = 0;
	let touchStartY = 0;
	let touchStartTime = 0;
	let startScrollY = 0;
	let touchEndX = 0;
	let touchEndY = 0;
	let isTouchSwiping = false;
	let slideDirection = 1;

	function handleTouchStart(e: TouchEvent) {
		if (e.touches.length !== 1) {
			isTouchSwiping = false;
			return;
		}

		const target = e.target as HTMLElement | null;
		if (target?.closest('input, select, textarea, button, a, [role="button"], [role="slider"], .slider')) {
			isTouchSwiping = false;
			return;
		}
		isTouchSwiping = true;
		touchStartX = e.touches[0].clientX;
		touchStartY = e.touches[0].clientY;
		touchStartTime = Date.now();
		startScrollY = typeof window !== 'undefined' ? window.scrollY : 0;
	}

	function handleTouchMove(e: TouchEvent) {
		if (!isTouchSwiping || e.touches.length !== 1) {
			isTouchSwiping = false;
			return;
		}

		const currentX = e.touches[0].clientX;
		const currentY = e.touches[0].clientY;
		const dy = Math.abs(currentY - touchStartY);
		const dx = Math.abs(currentX - touchStartX);

		if (dy > 20 || (dy > 10 && dy > dx)) {
			isTouchSwiping = false;
			return;
		}

		if (typeof window !== 'undefined' && Math.abs(window.scrollY - startScrollY) > 6) {
			isTouchSwiping = false;
		}
	}

	function handleTouchCancel() {
		isTouchSwiping = false;
		touchStartX = 0;
		touchStartY = 0;
		touchStartTime = 0;
	}

	function handleTouchEnd(e: TouchEvent) {
		if (!isTouchSwiping) return;
		isTouchSwiping = false;

		if (e.changedTouches.length !== 1) return;

		const elapsed = Date.now() - touchStartTime;
		if (elapsed < 50 || elapsed > 350) return;

		if (typeof window !== 'undefined' && Math.abs(window.scrollY - startScrollY) > 6) return;

		touchEndX = e.changedTouches[0].clientX;
		touchEndY = e.changedTouches[0].clientY;
		handleSwipe();
	}

	function handleSwipe() {
		const diffX = touchEndX - touchStartX;
		const diffY = touchEndY - touchStartY;
		if (Math.abs(diffX) < 75 || Math.abs(diffX) <= Math.abs(diffY) * 2.5 || Math.abs(diffY) >= 35) return;
		
		const currentIndex = TABS.findIndex(t => t.id === tab);
		if (diffX < 0 && currentIndex < TABS.length - 1) {
			// Swipe left -> next tab
			switchTab(TABS[currentIndex + 1].id);
		} else if (diffX > 0 && currentIndex > 0) {
			// Swipe right -> prev tab
			switchTab(TABS[currentIndex - 1].id);
		}
	}
  
	let showSettings = false; let ambientOn = false;
	let ambient: { ctx: AudioContext; src: AudioBufferSourceNode } | null = null;
	let clock = new Date();
	let clockTimer: ReturnType<typeof setInterval> | undefined;

	$: pom = $tracker.pom;
	$: presets = tab === 'focus' ? [25, 45, 60] : tab === 'short' ? [5, 10, 15] : tab === 'long' ? [15, 20, 30] : [];
	$: accent = tab === 'short' ? '#2f9e6e' : tab === 'long' ? '#2b8ba6' : 'var(--accent)';
	$: chapters = chaptersOf(subject);
	$: logChapters = chaptersOf(logSubject);
	$: if (focusChapter && !chapters.includes(focusChapter)) setFocusChapter('');
	$: if (logChapter && !logChapters.includes(logChapter)) logChapter = '';
	$: swValid = Boolean(subject) && Boolean(swChapter);
	$: weekKeys = new Set(lastNDays(7));
	$: weekSessions = ($tracker?.log || []).filter((session) => weekKeys.has(sessionDayKey(session))).length;
	$: hourStreak = (() => {
		let n = 0; let key = todayKey();
		const log = $tracker?.log || [];
		if (focusMinutesOn(log, key) < 60) key = addDaysKey(key, -1);
		while (focusMinutesOn(log, key) >= 60 && n < 366) { n += 1; key = addDaysKey(key, -1); }
		return n;
	})();
	$: weekGoalH = $tracker?.meta?.weekGoalH ?? 25;
	$: goalPct = weekGoalH > 0 ? Math.min(100, Math.round(($weeklyFocusMinutes / (weekGoalH * 60)) * 100)) : 0;
	$: clockTime = clock.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
	$: clockDate = clock.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

	function primary() {
		if (locked) return;
		primaryTimerAction();
	}

	function stopSession() {
		stopSessionAction();
	}

	function reset(skipLog: boolean | Event = false) {
		resetTimerAction(skipLog === true);
	}

	function switchTab(next: Tab) {
		switchTimerTab(next);
	}

	function handleTabSwitchPenalty(e?: CustomEvent<{ reason?: string } | void>) {
		if (running) {
			primary(); // pause timer
			distractionReason = (e?.detail && typeof e.detail === 'object' && e.detail.reason) ? String(e.detail.reason) : '';
			distractionModalOpen = true;
			
			// Play an alarm sound
			try {
				const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
				const osc = ctx.createOscillator();
				const gain = ctx.createGain();
				osc.type = 'sawtooth';
				osc.frequency.setValueAtTime(150, ctx.currentTime);
				osc.frequency.exponentialRampToValueAtTime(40, ctx.currentTime + 1.5);
				gain.gain.setValueAtTime(0.5, ctx.currentTime);
				gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 1.5);
				osc.connect(gain);
				gain.connect(ctx.destination);
				osc.start();
				osc.stop(ctx.currentTime + 1.5);
				setTimeout(() => { try { ctx.close(); } catch {} }, 1600);
			} catch(e) {}
		}
	}

	function pickPreset(minutes: number) {
		if (running || locked) return;
		setPomodoroMinutes(minutes);
		customOpen = false;
	}

	function applyCustom() {
		const minutes = Math.max(1, Math.min(240, Number(customValue) || 1));
		customValue = minutes;
		pickPreset(minutes);
	}

	function skipBreak() {
		skipBreakAction();
	}

	function onSaveReport(event: CustomEvent<StopwatchReport>) {
		const savedReport = event.detail;
		const savedChapter = swChapter;
		stopwatchReports.update((list) => [savedReport, ...list]);
		const mins = Math.max(1, Math.round(savedReport.seconds / 60));
		const startedEpochMinutes = Math.floor((savedReport.at - savedReport.seconds * 1000) / 60000);
		const finalSub = savedReport.sub === 'X' ? null : savedReport.sub;
		recordFocus({
			startedEpochMinutes,
			durationMinutes: mins,
			activity: savedReport.kind === 'questions' ? 'Stopwatch · Questions' : savedReport.kind === 'revision' ? 'Stopwatch · Revision' : 'Stopwatch · Theory',
			deadlineId: null, subject: finalSub, chapter: savedChapter || undefined
		});
		if (savedReport.kind === 'questions' && savedReport.done > 0 && finalSub) {
			addSubjectSession({ sub: finalSub, ch: savedChapter || 'General', att: savedReport.done, cor: Math.min(savedReport.correct, savedReport.done) });
		}
		if (finalSub && savedChapter && mins >= 5) {
			boostChapterFromPractice(`${finalSub}-${savedChapter}`, mins);
		}
		setSwChapter('');
		celebration.set(`Stopwatch report saved · ${mins}m logged!`);
	}

	function submitLog() {
		const minutes = Math.max(1, Math.round(Number(logMinutes) || 0));
		logManualMinutes(minutes, logSubject, logChapter || undefined);
		if (logSubject && logChapter && minutes >= 5) {
			boostChapterFromPractice(`${logSubject}-${logChapter}`, minutes);
		}
		celebration.set(`${minutes} min logged!`);
		logOpen = false;
	}

	async function share() {
		const weekHours = $weeklyFocusMinutes / 60;
		const totalQ = (() => {
			let n = 0;
			for (const day of Object.values($tracker?.stat || {})) for (const v of Object.values(day ?? {})) n += Number(v) || 0;
			return n;
		})();

		// 500×625 portrait widget, 2x retina
		const W = 500, H = 625;
		const canvas = document.createElement('canvas');
		canvas.width = W * 2; canvas.height = H * 2;
		const ctx = canvas.getContext('2d')!;
		ctx.scale(2, 2);

		// ── Background ──────────────────────────────────────────────
		const bg = ctx.createLinearGradient(0, 0, 0, H);
		bg.addColorStop(0, '#0f0f1a'); bg.addColorStop(1, '#080810');
		ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

		// Rounded clip
		ctx.save();
		ctx.beginPath();
		if (typeof (ctx as any).roundRect === 'function') {
			(ctx as any).roundRect(0, 0, W, H, 28);
		} else {
			ctx.rect(0, 0, W, H);
		}
		ctx.clip();

		// Glow orbs
		const glow = (x: number, y: number, r: number, c: string) => {
			const g = ctx.createRadialGradient(x, y, 0, x, y, r);
			g.addColorStop(0, c); g.addColorStop(1, 'transparent');
			ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
		};
		glow(W / 2, 200, 260, 'rgba(109,93,252,0.14)');
		glow(W / 2, 480, 200, 'rgba(16,185,129,0.12)');

		// Top accent bar
		const al = ctx.createLinearGradient(0, 0, W, 0);
		al.addColorStop(0, 'transparent'); al.addColorStop(0.35, '#6d5dfc');
		al.addColorStop(0.65, '#f59e0b'); al.addColorStop(1, 'transparent');
		ctx.fillStyle = al; ctx.fillRect(0, 0, W, 3);

		// ── Brand header ─────────────────────────────────────────────
		ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
		ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.font = 'bold 13px system-ui,sans-serif';
		ctx.fillText('B T R A C K E R', W / 2, 38);
		ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.font = '10px system-ui';
		ctx.fillText('WEEKLY SNAPSHOT', W / 2, 56);

		// ── TOP: Speedometer ─────────────────────────────────────────
		const cx = W / 2, cy = 210, R = 130;
		const startAngle = Math.PI * 0.75;   // 225°
		const endAngle   = Math.PI * 2.25;   // 405° (45°)
		const maxH = 10;
		const pct = Math.min(1, weekHours / maxH);
		const needleAngle = startAngle + pct * (endAngle - startAngle);

		// Track bg
		ctx.beginPath(); ctx.arc(cx, cy, R, startAngle, endAngle);
		ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 16; ctx.lineCap = 'round'; ctx.stroke();

		// Filled arc purple → amber
		if (pct > 0) {
			ctx.beginPath(); ctx.arc(cx, cy, R, startAngle, needleAngle);
			const fg = ctx.createLinearGradient(cx - R, cy, cx + R, cy);
			fg.addColorStop(0, '#6d5dfc'); fg.addColorStop(0.5, '#a855f7'); fg.addColorStop(1, '#f59e0b');
			ctx.strokeStyle = fg; ctx.lineWidth = 16; ctx.lineCap = 'round'; ctx.stroke();
			// Tip glow
			const tx = cx + R * Math.cos(needleAngle), ty = cy + R * Math.sin(needleAngle);
			const tg = ctx.createRadialGradient(tx, ty, 0, tx, ty, 22);
			tg.addColorStop(0, 'rgba(245,158,11,0.6)'); tg.addColorStop(1, 'transparent');
			ctx.fillStyle = tg; ctx.beginPath(); ctx.arc(tx, ty, 22, 0, Math.PI * 2); ctx.fill();
		}

		// Centre hub
		ctx.beginPath(); ctx.arc(cx, cy, 10, 0, Math.PI * 2);
		ctx.fillStyle = '#1a1a2e'; ctx.fill();
		ctx.strokeStyle = 'rgba(255,255,255,0.2)'; ctx.lineWidth = 1.5; ctx.stroke();

		// Value inside arc
		ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
		ctx.fillStyle = '#ffffff'; ctx.font = 'bold 52px ui-monospace,monospace';
		ctx.fillText(weekHours.toFixed(1), cx, cy - 8);
		ctx.fillStyle = 'rgba(255,255,255,0.38)'; ctx.font = 'bold 11px system-ui';
		ctx.fillText('HOURS THIS WEEK', cx, cy + 18);

		// ── Horizontal divider ────────────────────────────────────────
		const divY = 348;
		const div = ctx.createLinearGradient(0, 0, W, 0);
		div.addColorStop(0, 'transparent'); div.addColorStop(0.5, 'rgba(255,255,255,0.1)'); div.addColorStop(1, 'transparent');
		ctx.strokeStyle = div; ctx.lineWidth = 1;
		ctx.beginPath(); ctx.moveTo(40, divY); ctx.lineTo(W - 40, divY); ctx.stroke();

		// ── BOTTOM: Questions ring ────────────────────────────────────
		const qcx = W / 2, qcy = 490, qR = 100;

		// Section label
		ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
		ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.font = '700 10px system-ui';
		ctx.fillText('QUESTIONS SOLVED', qcx, 376);

		// Track
		ctx.beginPath(); ctx.arc(qcx, qcy, qR, 0, Math.PI * 2);
		ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 14; ctx.lineCap = 'butt'; ctx.stroke();

		// Fill ring
		const milestone = Math.max(100, Math.ceil((totalQ + 1) / 100) * 100);
		const qPct = Math.min(1, totalQ / milestone);
		if (qPct > 0) {
			ctx.beginPath(); ctx.arc(qcx, qcy, qR, -Math.PI / 2, -Math.PI / 2 + qPct * Math.PI * 2);
			const qg = ctx.createLinearGradient(qcx - qR, qcy, qcx + qR, qcy);
			qg.addColorStop(0, '#10b981'); qg.addColorStop(1, '#34d399');
			ctx.strokeStyle = qg; ctx.lineWidth = 14; ctx.lineCap = 'round'; ctx.stroke();
			// Tip glow
			const qa = -Math.PI / 2 + qPct * Math.PI * 2;
			const qgx = qcx + qR * Math.cos(qa), qgy = qcy + qR * Math.sin(qa);
			const qtgl = ctx.createRadialGradient(qgx, qgy, 0, qgx, qgy, 18);
			qtgl.addColorStop(0, 'rgba(52,211,153,0.65)'); qtgl.addColorStop(1, 'transparent');
			ctx.fillStyle = qtgl; ctx.beginPath(); ctx.arc(qgx, qgy, 18, 0, Math.PI * 2); ctx.fill();
		}

		// Number + label inside ring
		ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
		ctx.fillStyle = '#ffffff'; ctx.font = `bold ${totalQ > 9999 ? '34' : '44'}px ui-monospace,monospace`;
		ctx.fillText(totalQ.toLocaleString(), qcx, qcy + 16);
		ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.font = 'bold 10px system-ui';
		ctx.fillText('QUESTIONS', qcx, qcy + 36);
		ctx.fillStyle = 'rgba(52,211,153,0.65)'; ctx.font = '9px system-ui';
		ctx.fillText(`${Math.round(qPct * 100)}% to ${milestone.toLocaleString()}`, qcx, qcy + 54);

		// ── Footer ───────────────────────────────────────────────────
		ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.font = '9px system-ui';
		ctx.textAlign = 'center'; ctx.fillText('BTRACKER · Your JEE Study OS', W / 2, H - 16);

		ctx.restore();

		const a = document.createElement('a');
		a.download = 'btracker-widget.png'; a.href = canvas.toDataURL('image/png'); a.click();
		celebration.set('Widget exported! 🎉');
	}
	function toggleAmbient() {
		if (ambientOn) {
			try { ambient?.src.stop(); ambient?.ctx.close(); } catch { /* already stopped */ }
			ambient = null; ambientOn = false;
			return;
		}
		try {
			const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
			const ctx = new Ctor();
			const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
			const data = buffer.getChannelData(0);
			let last = 0;
			for (let i = 0; i < data.length; i++) { const white = Math.random() * 2 - 1; last = (last + 0.02 * white) / 1.02; data[i] = last * 3; }
			const src = ctx.createBufferSource();
			src.buffer = buffer; src.loop = true;
			const gain = ctx.createGain(); gain.gain.value = 0.06;
			src.connect(gain).connect(ctx.destination);
			src.start();
			ambient = { ctx, src }; ambientOn = true;
		} catch { ambientOn = false; }
	}

	function toggleFullscreen() {
		if (document.fullscreenElement) void document.exitFullscreen();
		else void document.documentElement.requestFullscreen().catch(() => {});
	}

	onMount(() => {
		clockTimer = setInterval(() => (clock = new Date()), 1000);
	});

	onDestroy(() => {
		if (clockTimer) clearInterval(clockTimer);
		try { voiceLogger.stop(); } catch { /* noop */ }
		try { ambient?.src.stop(); } catch { /* noop */ }
		try { void ambient?.ctx.close(); } catch { /* noop */ }
	});
</script>

<svelte:window on:keydown={(e) => e.key === 'Escape' && (moreMenuOpen = false)} />

<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
<section class="focus" on:click={() => (moreMenuOpen = false)}>
	<header class="page-header page-head">
		<div class="page-header-copy titles">
			<p class="page-eyebrow">Deep Work Engine</p>
			<h1 class="page-title">Focus &amp; Analytics <a class="palette" href="/settings" title="Theme & colors"><NavIcon name="palette" size={15} /></a></h1>
			<p class="page-subtitle">Deep work timers, stopwatch sessions and focus analytics.</p>
		</div>
		<div class="page-header-actions clockbox">
			<b>{clockTime}</b>
			<span>{clockDate}</span>
		</div>
	</header>

	{#if sec.has('focus-toolbar')}
	<div class="toolbar">
		<button type="button" class="tb accent" on:click={() => (logOpen = true)}><NavIcon name="plus" size={14} /> LOG</button>
		<button type="button" class="tb" class:on={deepWorkMode} disabled={tab === 'stopwatch' ? !swValid : !focusValid} title={tab === 'stopwatch' && !swValid ? 'Select subject and chapter to enter Deep Work' : !focusValid ? 'Select subject and chapter to enter Deep Work' : 'Deep Work Mode'} on:click={() => (deepWorkMode = !deepWorkMode)}><NavIcon name="expand" size={14} /> DEEP WORK</button>

		<!-- More menu dropdown -->
		<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
		<div class="more-wrap" on:click|stopPropagation>
			<button type="button" class="tb more-btn" class:on={moreMenuOpen} on:click={() => (moreMenuOpen = !moreMenuOpen)}>
				<NavIcon name="grid" size={14} /> MORE
			</button>
			{#if moreMenuOpen}
				<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
				<div class="more-menu" on:click|stopPropagation role="menu" tabindex="-1">
					<button type="button" class="menu-item" on:click={() => { share(); moreMenuOpen = false; }}>
						<NavIcon name="share" size={14} /> Share
					</button>
					<button type="button" class="menu-item" on:click={() => {
						if ($pipIslandOpen) closePipIsland(); else { openPipIsland(); celebration.set('Mini PiP Floating Island opened!'); }
						moreMenuOpen = false;
					}}>
						<NavIcon name="pip" size={14} /> Mini PiP
					</button>
					<button type="button" class="menu-item lecture-item" on:click={() => { lectureTheaterOpen = true; moreMenuOpen = false; }}>
						<NavIcon name="tv" size={14} /> Lecture Theater
					</button>
					<button type="button" class="menu-item duck-item" on:click={() => {
						openFeynmanDuck({ subject: subject || 'P', chapter: focusChapter || (tab === 'stopwatch' ? swChapter : ''), concept: focusChapter ? `${focusChapter} Core Principles` : 'Current Study Session' });
						moreMenuOpen = false;
					}}>
						🦆 Teach Duck
					</button>
					{#if tab === 'stopwatch'}
						<button type="button" class="menu-item" on:click={() => { reportsOpen = true; moreMenuOpen = false; }}>
							<NavIcon name="history" size={14} /> Reports
						</button>
					{/if}
				</div>
			{/if}
		</div>

		<span class="spacer"></span>
		<button
			type="button"
			class="ic"
			class:on={$nativePipActive}
			title="Pop out into native OS Picture-in-Picture window"
			on:click={async () => {
				await toggleNativePip();
			}}
		>
			<NavIcon name="pip" size={15} />
		</button>
		<button type="button" class="ic" class:on={ambientOn} title="Ambient noise" on:click={toggleAmbient}><NavIcon name="headphones" size={15} /></button>
		<button type="button" class="ic" title="Full screen" on:click={toggleFullscreen}><NavIcon name="expand" size={15} /></button>
		<button type="button" class="ic" class:on={locked} title={locked ? 'Unlock controls' : 'Lock controls'} on:click={() => (locked = !locked)}><NavIcon name="lock" size={15} /></button>
		<button type="button" class="ic" class:on={showSettings} title="Timer settings" on:click={() => (showSettings = !showSettings)}><NavIcon name="sliders" size={15} /></button>
	</div>
	{/if}

	<div class="tabs" role="tablist">
		{#each TABS as t}
			<button type="button" role="tab" class="tab" class:active={tab === t.id} class:green={t.id === 'short'} class:blue={t.id === 'long'} aria-selected={tab === t.id} on:click={() => switchTab(t.id)}>{t.label}</button>
		{/each}
	</div>

	<div
		class="layout"
		role="region"
		aria-label="Timer Stage"
		on:touchstart={handleTouchStart}
		on:touchmove={handleTouchMove}
		on:touchend={handleTouchEnd}
		on:touchcancel={handleTouchCancel}
	>
		{#if sec.has('focus-stage')}
		<div class="timer-column" style:order={sec.orderOf('focus-stage')}>
			<div class="stage-wrapper">
			{#key tab}
				<div class="stage card">
			{#if showSettings}
				<div class="settings">
					<label class="field"><span>Chime</span>
						<select value={pom.chime} on:change={(e) => { const v = e.currentTarget.value as typeof pom.chime; updateTracker((s) => { s.pom.chime = v; }); }}>
							<option value="both">Focus & break</option><option value="focus">Focus only</option>
							<option value="break">Break only</option><option value="none">Silent</option>
						</select>
					</label>
					<label class="check"><input type="checkbox" checked={pom.autoBrk} on:change={(e) => { const v = e.currentTarget.checked; updateTracker((s) => { s.pom.autoBrk = v; }); }} /><span>Auto-start breaks</span></label>
					<label class="check"><input type="checkbox" checked={pom.autoFocus} on:change={(e) => { const v = e.currentTarget.checked; updateTracker((s) => { s.pom.autoFocus = v; }); }} /><span>Auto-start next focus</span></label>
				</div>
			{/if}

			{#if tab === 'stopwatch'}
				<div class="sw-setup" class:hidden={running || elapsed > 0}>
					<p class="label">SESSION TYPE</p>
					<div class="kinds">
						<button type="button" class="kind amber" class:on={swKind === 'questions'} disabled={locked} on:click={() => setSwKind('questions')}>QUESTIONS</button>
						<button type="button" class="kind" class:on={swKind === 'theory'} disabled={locked} on:click={() => setSwKind('theory')}>THEORY</button>
						<button type="button" class="kind green" class:on={swKind === 'revision'} disabled={locked} on:click={() => setSwKind('revision')}>REVISION</button>
					</div>
					<p class="label">SELECT SUBJECT</p>
					<div class="chips">
						{#each SUBJECTS as s}
							<button type="button" class="chip" class:on={subject === s.code} disabled={locked} style="--c: {s.color}" on:click={() => { setTimerSubject(subject === s.code ? null : s.code); setSwChapter(''); }}>
								<span class="dot" style="background: {s.color}"></span>{s.name}
							</button>
						{/each}
					</div>
					<p class="label">CHAPTER{swKind === 'questions' ? ' *' : ''}</p>
					<select class="chapter" value={swChapter} on:change={(e) => setSwChapter(e.currentTarget.value)} disabled={locked || !subject}>
						<option value="">{subject ? 'Select a chapter…' : 'Select a subject first'}</option>
						{#each chapters as ch}<option value={ch}>{ch}</option>{/each}
					</select>
					{#if swKind === 'questions' && !swChapter}
						<p class="hint">Please select a chapter to start.</p>
					{/if}
					<div class="policy">
						<NavIcon name="shield" size={15} />
						<span><b>Persistent Session:</b> Both Focus and Stopwatch sessions survive page refreshes and tab switches seamlessly.</span>
					</div>
				</div>
			{:else if !running && phase === 'focus' && !locked}
				<div class="presets">
					<p class="label">{tab === 'focus' ? 'FOCUS LENGTH' : tab === 'short' ? 'SHORT BREAK' : 'LONG BREAK'}</p>
					<div class="preset-row">
						{#each presets as minutes}
							<button type="button" class="preset" class:on={activeLen === minutes && !customOpen} on:click={() => pickPreset(minutes)}>{minutes} min</button>
						{/each}
						<button type="button" class="preset" class:on={customOpen} on:click={() => (customOpen = !customOpen)}>Custom</button>
						{#if customOpen}
							<span class="custom"><input type="number" min="1" max="240" bind:value={customValue} /> <button type="button" on:click={applyCustom}>Set</button></span>
						{/if}
					</div>
					{#if tab === 'focus'}
						<p class="label">SESSION TYPE</p>
						<div class="kinds">
							<button type="button" class="kind amber" class:on={focusKind === 'questions'} on:click={() => setFocusKind('questions')}>QUESTIONS</button>
							<button type="button" class="kind" class:on={focusKind === 'theory'} on:click={() => setFocusKind('theory')}>THEORY</button>
							<button type="button" class="kind green" class:on={focusKind === 'revision'} on:click={() => setFocusKind('revision')}>REVISION</button>
						</div>
						<p class="label">SELECT SUBJECT</p>
						<div class="chips">
							{#each SUBJECTS as s}
								<button type="button" class="chip" class:on={subject === s.code} style="--c: {s.color}" on:click={() => { setTimerSubject(subject === s.code ? null : s.code); setFocusChapter(''); }}>
									<span class="dot" style="background: {s.color}"></span>{s.name}
								</button>
							{/each}
						</div>
						<p class="label">CHAPTER{focusKind === 'questions' ? ' *' : ''}</p>
						<select class="chapter" value={focusChapter} on:change={(e) => setFocusChapter(e.currentTarget.value)} disabled={!subject}>
							<option value="">{subject ? 'Select a chapter…' : 'Select a subject first'}</option>
							{#each chapters as ch}<option value={ch}>{ch}</option>{/each}
						</select>
					{/if}
				</div>
			{/if}

			{#if tab === 'focus' && phase === 'break' && !running && remaining === shortLen * 60}
				<div class="breather">
					<span class="bicon"><NavIcon name="coffee" size={18} /></span>
					<span class="bicon alt"><NavIcon name="sofa" size={18} /></span>
					<p>Take a breather. You earned it.</p>
				</div>
			{/if}

			<div class="dial" class:running class:break={phase === 'break' && tab === 'focus'}>
				<div class="dial-aura" aria-hidden="true"></div>
				<StatRing value={ringProgress} size={280} stroke={16} skin={phase === 'break' && tab === 'focus' ? 'classic' : $loadout.timer} color={phase === 'break' && tab === 'focus' ? 'var(--success, #2f9e6e)' : accent}>
					<div class="pet-dial-slot">
						<FocusPetCompanion {running} size="compact" />
					</div>
					{#if running && tab !== 'stopwatch'}<span class="state-pill">{phase === 'break' ? 'ON BREAK' : 'FOCUSING'}</span>{/if}
					{#if tab === 'stopwatch' && !running && elapsed === 0}
						<span class="state-pill amber">⚡ COUNTS UP INFINITE</span>
					{/if}
					<span class="time">{dialTime}</span>
					<span class="dial-label">
						{#if tab === 'stopwatch'}
							{swKind === 'theory' && running ? 'Theory mode active' : subject ? `On ${subjectName(subject)}` : 'No subject selected'}
						{:else if phase === 'break'}break time
						{:else}{subject ? `On ${subjectName(subject)}` : 'General focus'}
						{/if}
					</span>
				</StatRing>
			</div>

			{#if tab === 'stopwatch' && swKind === 'theory' && running}
				<div class="theory-card">
					<b>THEORY MODE ACTIVE</b>
					<span>Time is being tracked. No question pressure — just read and absorb.</span>
				</div>
			{/if}

			<div class="controls">
				{#if tab === 'stopwatch'}
					<button type="button" class="primary amber" disabled={!running && !swValid} on:click={primary}>{running ? 'Pause' : elapsed ? 'Resume' : 'Start'}</button>
					<button type="button" class="stop" disabled={!running && elapsed === 0} on:click={stopSession}><NavIcon name="stop" size={14} /> Stop</button>
					<button type="button" class="ghost" disabled={running} on:click={reset}>Reset</button>
				{:else}
					<button type="button" class="primary" style="--btn: {accent}" disabled={tab === 'focus' && !running && !focusValid} on:click={primary}>{running ? 'Pause' : 'Start'}</button>
					{#if running || remaining !== activeLen * 60}
						<button type="button" class="stop" on:click={stopSession}><NavIcon name="stop" size={14} /> Stop</button>
					{/if}
					{#if tab === 'focus' && phase === 'break'}
						<button type="button" class="ghost" on:click={skipBreak}>Skip break</button>
					{:else}
					<button type="button" class="ghost" on:click={reset}>Reset</button>
					{/if}
				{/if}
			</div>
		</div>
		{/key}
			</div>
		</div>
		{/if}

		{#if sec.has('focus-kpis') || sec.has('focus-peak') || sec.has('focus-health') || sec.has('focus-goal')}
		<div class="side" style:order={Math.min(sec.orderOf('focus-kpis'), sec.orderOf('focus-peak'), sec.orderOf('focus-health'), sec.orderOf('focus-goal'))}>
			{#if sec.has('focus-kpis')}
			<div class="stat-grid" style:order={sec.orderOf('focus-kpis')}>
				<div class="stat card">
					<span class="k">WEEKLY TOTAL <InfoTip text="TOTAL TIME SPENT IN FOCUS SESSIONS FOR THE SELECTED PERIOD." /></span>
					<b><AnimatedNumber value={$weeklyFocusMinutes} format={formatMinutes} /></b>
				</div>
				<div class="stat card">
					<span class="k">COMPLETED SESSIONS <InfoTip text="FOCUS SESSIONS COMPLETED IN THE LAST 7 DAYS." /></span>
					<b>{weekSessions}</b>
				</div>
				<div class="stat card">
					<span class="k">MIN 1H DAILY <InfoTip text="DAYS IN A ROW YOU'VE FOCUSED FOR AT LEAST 1 HOUR. KEEP IT UP!" /></span>
					<b>{hourStreak}<small>Days</small></b>
					<span class="sub">CURRENT STREAK</span>
				</div>
				<div class="stat card">
					<span class="k">STREAK GOAL <InfoTip text="Minimum hours per day to keep your streak alive." /></span>
					<b>{$tracker.meta.streakGoalH}h<small>/ day</small></b>
					{#if !locked}
						<span class="goal-edit">
							<button type="button" on:click={() => setStreakGoalHours($tracker.meta.streakGoalH - 1)}>−</button>
							<button type="button" on:click={() => setStreakGoalHours($tracker.meta.streakGoalH + 1)}>+</button>
						</span>
					{:else}
						<span class="sub"><NavIcon name="lock" size={11} /> LOCKED</span>
					{/if}
				</div>
			</div>
			{/if}

			{#if sec.has('focus-peak')}
			<div class="card peak" style:order={sec.orderOf('focus-peak')}>
				<span class="picon"><NavIcon name="sunrise" size={16} /></span>
				<div>
					<span class="k">PEAK PRODUCTIVITY</span>
					{#if $peakProductivity.has}
						<b>{$peakProductivity.label}</b>
						<span class="sub">{$peakProductivity.pct}% OF FOCUS</span>
					{:else}
						<b>—</b><span class="sub">Log sessions to find your peak</span>
					{/if}
				</div>
			</div>
			{/if}

			{#if sec.has('focus-health')}
			<div class="card health" style:order={sec.orderOf('focus-health')}>
				<span class="k">SUBJECT HEALTH</span>
				<ul>
					{#each $subjectHealth as entry (entry.code)}
						<li>
							<span class="dot" style="background: {entry.color}"></span>
							<b>{entry.name}</b>
							<span class="badge" class:fresh={entry.badge === 'JUST NOW'} class:stale={entry.badge === 'NEVER'}>{entry.badge}</span>
						</li>
					{/each}
				</ul>
			</div>
			{/if}

			{#if sec.has('focus-goal')}
			<div class="card goal" style:order={sec.orderOf('focus-goal')}>
				<div class="goal-head">
					<span>WEEKLY GOAL: {weekGoalH}H</span>
					<b>{goalPct}% COMPLETE</b>
				</div>
				<div class="bar"><div class="fill" style="width: {goalPct}%"></div></div>
				<div class="goal-foot">
					<span>{($weeklyFocusMinutes / 60).toFixed(1)}H THIS WEEK</span>
					<button type="button" class="sliders-btn" on:click={() => { milestoneHours = weekGoalH; milestoneOpen = true; }}><NavIcon name="sliders" size={13} /> Edit</button>
				</div>
			</div>
			{/if}
		</div>
		{/if}
	</div>

	{#if sec.has('focus-ghost') || sec.has('focus-daily-activity') || sec.has('focus-activity-map') || sec.has('focus-leaderboard') || sec.has('focus-analysis') || sec.has('focus-weekly-report')}
	<div class="analytics">
		{#if sec.has('focus-ghost')}
			<div class="analytics-slot" style:order={sec.orderOf('focus-ghost')}>
				<GhostPacer activeSessionSeconds={currentActiveSeconds} {accent} />
			</div>
		{/if}
		{#if sec.has('focus-daily-activity')}
			<div class="analytics-slot" style:order={sec.orderOf('focus-daily-activity')}>
				<DailyActivity />
			</div>
		{/if}
		{#if sec.has('focus-activity-map')}
			<div class="analytics-slot" style:order={sec.orderOf('focus-activity-map')}>
				<ActivityMap />
			</div>
		{/if}
		{#if sec.has('focus-leaderboard')}
			<div class="analytics-slot" style:order={sec.orderOf('focus-leaderboard')}>
				<SubjectLeaderboard />
			</div>
		{/if}
		{#if sec.has('focus-analysis')}
			<div class="analytics-slot" style:order={sec.orderOf('focus-analysis')}>
				<StudyAnalysis />
			</div>
		{/if}
		{#if sec.has('focus-weekly-report')}
			<div class="analytics-slot" style:order={sec.orderOf('focus-weekly-report')}>
				<WeeklyReportCard />
			</div>
		{/if}
	</div>
	{/if}
</section>

<StopwatchReportModal bind:open={reportOpen} {report} on:save={onSaveReport} on:close={closeReportModal} />

<Modal bind:open={reportsOpen} title="STOPWATCH REPORTS" width="480px">
	{#if $stopwatchReports.length}
		<ul class="report-list">
			{#each $stopwatchReports as entry, i (i)}
				<li>
					<span class="dot" style="background: {subjectColor(entry.sub)}"></span>
					<div class="rl-main">
						<b>{subjectName(entry.sub)} · {entry.kind === 'questions' ? 'Questions' : entry.kind === 'revision' ? 'Revision' : 'Theory'}</b>
						<span>{new Date(entry.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} — {Math.floor(entry.seconds / 60)}m {entry.seconds % 60}s</span>
					</div>
					<div class="rl-nums">
						<span>{entry.done ? Math.round((entry.correct / entry.done) * 100) : 0}% acc</span>
						<b>{entry.done}/{entry.correct}/{entry.mistakes}</b>
					</div>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="empty-note">No stopwatch reports yet this session.</p>
	{/if}
</Modal>

<Modal bind:open={logOpen} title="LOG FOCUS TIME" width="400px">
	<div class="voice-box">
		<button type="button" class="voice-btn {isListening ? 'active' : ''}" on:click={startVoiceLog}>
			<NavIcon name="plus" size={18} /> {isListening ? 'Listening...' : 'Tap to Voice Log'}
		</button>
		{#if voiceFeedback}
			<div class="voice-feedback">{voiceFeedback}</div>
		{/if}
	</div>
	<div style="text-align: center; color: var(--text-secondary); margin-bottom: 1rem; font-size: 0.75rem;">OR ENTER MANUALLY</div>
	<label class="field"><span>Minutes</span><input type="number" min="1" max="1440" bind:value={logMinutes} /></label>
	<label class="field"><span>Subject</span>
		<select bind:value={logSubject}>
			<option value={null}>No subject</option>
			{#each SUBJECTS as s}<option value={s.code}>{s.name}</option>{/each}
		</select>
	</label>
	{#if logSubject}
		<label class="field"><span>Chapter</span>
			<select bind:value={logChapter}>
				<option value="">Optional…</option>
				{#each logChapters as ch}<option value={ch}>{ch}</option>{/each}
			</select>
		</label>
	{/if}
	<svelte:fragment slot="footer">
		<button type="button" class="btn ghost" on:click={() => (logOpen = false)}>Cancel</button>
		<button type="button" class="btn solid" on:click={submitLog}>Log time</button>
	</svelte:fragment>
</Modal>

<Modal bind:open={milestoneOpen} title="TARGET MILESTONE" width="400px">
	<label class="field"><span>Set Hours</span><input type="number" min="1" max="500" bind:value={milestoneHours} /></label>
	<div class="bump-row">
		<button type="button" class="bump" on:click={() => (milestoneHours += 10)}>+10h</button>
		<button type="button" class="bump" on:click={() => (milestoneHours += 50)}>+50h</button>
		<button type="button" class="bump" on:click={() => (milestoneHours += 100)}>+100h</button>
	</div>
	<svelte:fragment slot="footer">
		<button type="button" class="btn ghost" on:click={() => (milestoneOpen = false)}>CANCEL</button>
		<button type="button" class="btn solid" on:click={() => { setWeeklyGoalHours(Number(milestoneHours)); milestoneOpen = false; }}>SAVE GOAL</button>
	</svelte:fragment>
</Modal>

{#if deepWorkMode}
	<DeepWorkMode
		{running}
		{dialTime}
		{ringProgress}
		{phase}
		subject={subject ? subjectName(subject) : null}
		chapter={tab === 'stopwatch' ? swChapter : focusChapter}
		focusKind={tab === 'stopwatch' ? swKind : focusKind}
		{accent}
		on:start={primary}
		on:pause={primary}
		on:penalty={handleTabSwitchPenalty}
		on:exit={() => (deepWorkMode = false)}
	/>
{/if}

<Modal bind:open={distractionModalOpen} title="🚨 Distraction Warning" width="440px" on:close={() => distractionModalOpen = false}>
	<div class="distraction-box" style="text-align: center; padding: 1rem 0;">
		<div style="font-size: 2.8rem; margin-bottom: 0.5rem;">⚠️</div>
		<h3 style="font-size: 1.25rem; font-weight: 800; margin: 0 0 0.5rem; color: var(--text-primary);">Deep Work Interrupted</h3>
		{#if distractionReason}
			<p style="margin: 0 0 0.75rem; font-size: 0.85rem; color: var(--warning);">Reason: <b>{distractionReason}</b></p>
		{/if}
		<p style="margin: 0; font-size: 0.88rem; color: var(--text-secondary); line-height: 1.45;">Your study session has been paused because a tab switch or distraction was detected. Protect your focus and lock back in!</p>
	</div>
	<svelte:fragment slot="footer">
		<button type="button" class="btn solid" style="width: 100%;" on:click={() => { distractionModalOpen = false; primary(); }}>
			Resume Focus 🔥
		</button>
	</svelte:fragment>
</Modal>

<LectureTheater bind:open={lectureTheaterOpen} />

<style>
	.focus { display: grid; gap: 1.2rem; }
	.page-head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
	.titles h1 { display: flex; align-items: center; gap: .55rem; margin: 0; font-size: 1.5rem; font-weight: 800; letter-spacing: -.04em; }
	.palette { display: grid; place-items: center; width: 30px; height: 30px; border: 1px solid var(--border-subtle); border-radius: 10px; color: var(--accent); background: var(--accent-soft); }
	.titles p { margin: .3rem 0 0; color: var(--text-secondary); font-size: .82rem; }
	.clockbox { display: flex; flex-direction: column; align-items: flex-end; gap: .2rem; }
	.clockbox b { font-size: 1.25rem; font-weight: 800; letter-spacing: -.03em; font-variant-numeric: tabular-nums; }
	.clockbox span { color: var(--text-secondary); font-size: .7rem; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; }

	.toolbar { display: flex; align-items: center; gap: .45rem; flex-wrap: wrap; }
	.tb { display: inline-flex; align-items: center; gap: .4rem; padding: .5rem .85rem; border: 1px solid var(--border-subtle); border-radius: 10px; color: var(--text-secondary); background: var(--surface-panel); font-size: .7rem; font-weight: 800; letter-spacing: .06em; }
	.tb:hover { color: var(--accent); border-color: var(--accent); }
	.tb.accent { color: var(--accent); border-color: color-mix(in srgb, var(--accent), transparent 60%); background: var(--accent-soft); }
	.tb.on { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }

	.more-wrap { position: relative; }
	.more-btn.on { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }
	.more-menu {
		position: absolute;
		top: calc(100% + 6px);
		left: 0;
		z-index: 50;
		min-width: 180px;
		padding: 6px;
		border: 1px solid var(--border-subtle);
		border-radius: 12px;
		background: var(--surface-panel);
		box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.menu-item {
		display: flex;
		align-items: center;
		gap: .55rem;
		width: 100%;
		padding: .55rem .7rem;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: var(--text-primary);
		font-size: .78rem;
		font-weight: 600;
		cursor: pointer;
		font-family: inherit;
		text-align: left;
	}
	.menu-item:hover { background: var(--accent-soft); color: var(--accent); }
	.menu-item.lecture-item { color: #ef4444; }
	.menu-item.lecture-item:hover { background: rgba(239, 68, 68, 0.1); }
	.menu-item.duck-item { color: #f59e0b; }
	.menu-item.duck-item:hover { background: rgba(245, 158, 11, 0.1); }

	.spacer { flex: 1; }
	.ic { display: grid; place-items: center; width: 44px; height: 44px; border: 1px solid var(--border-subtle); border-radius: 10px; color: var(--text-secondary); background: var(--surface-panel); }
	.ic:hover, .ic.on { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }

	.tabs {
		display: inline-flex;
		gap: 4px;
		padding: 4px;
		border: 1px solid var(--border-subtle);
		border-radius: 9999px;
		background: color-mix(in srgb, var(--surface-panel) 82%, transparent);
		backdrop-filter: blur(24px);
		-webkit-backdrop-filter: blur(24px);
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 2px 12px rgba(0, 0, 0, 0.06);
		width: fit-content;
	}
	.tab {
		padding: .52rem 1.25rem;
		border: 0;
		border-radius: 9999px;
		background: transparent;
		color: var(--text-secondary);
		font-size: .74rem;
		font-weight: 750;
		letter-spacing: .04em;
		cursor: pointer;
		font-family: inherit;
		transition: all 0.22s var(--ease-spring, cubic-bezier(0.16, 1, 0.3, 1));
		-webkit-tap-highlight-color: transparent;
	}
	.tab:active { transform: scale(0.96); }
	.tab.active {
		color: var(--accent-contrast, #fff);
		background: var(--accent);
		box-shadow: 0 4px 14px color-mix(in srgb, var(--accent), transparent 45%), inset 0 1px 0 rgba(255, 255, 255, 0.28);
	}
	.tab.green.active {
		background: #2f9e6e;
		box-shadow: 0 4px 14px rgba(47, 158, 110, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.28);
	}
	.tab.blue.active {
		background: #2b8ba6;
		box-shadow: 0 4px 14px rgba(43, 139, 166, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.28);
	}

	.layout { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 1.2rem; align-items: stretch; }
	.timer-column { display: flex; flex-direction: column; gap: 1.2rem; width: 100%; min-width: 0; height: 100%; }
	.card { padding: 1.3rem 1.4rem; border: 1px solid var(--border-subtle); border-radius: 20px; background: var(--surface-panel); box-shadow: var(--shadow-card), inset 0 1px 0 rgba(255, 255, 255, 0.06); }
	.stage { position: relative; overflow: hidden; display: grid; justify-items: center; align-content: center; gap: 1.05rem; text-align: center; height: 100%; box-sizing: border-box; }

	.settings { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: .8rem; width: 100%; padding: .9rem 1rem; border: 1px dashed var(--border-subtle); border-radius: 14px; background: var(--surface-subtle); text-align: left; }
	.field { display: grid; gap: .3rem; }
	.field span { color: var(--text-secondary); font-size: .62rem; font-weight: 800; letter-spacing: .09em; text-transform: uppercase; }
	.field input, .field select, .chapter { padding: .55rem .65rem; border: 1px solid var(--border-subtle); border-radius: 10px; background: var(--surface-panel); color: var(--text-primary); font-size: .82rem; width: 100%; }
	.check { display: flex; align-items: center; gap: .5rem; font-size: .8rem; }
	.check input { width: 16px; height: 16px; accent-color: var(--accent); }

	.label { margin: 0 0 .45rem; color: var(--text-secondary); font-size: .62rem; font-weight: 800; letter-spacing: .1em; }
	.presets, .sw-setup { display: grid; gap: .8rem; width: 100%; max-width: 460px; }
	.sw-setup.hidden { display: none; }
	.preset-row { display: flex; gap: .45rem; flex-wrap: wrap; justify-content: center; }
	.preset { padding: .48rem .95rem; border: 1px solid var(--border-subtle); border-radius: 999px; background: var(--surface-panel); color: var(--text-secondary); font-size: .76rem; font-weight: 750; }
	.preset:hover { border-color: var(--accent); color: var(--accent); }
	.preset.on { color: var(--accent-contrast, #fff); border-color: var(--accent); background: var(--accent); }
	.custom { display: inline-flex; align-items: center; gap: .35rem; }
	.custom input { width: 64px; padding: .45rem .5rem; border: 1px solid var(--border-subtle); border-radius: 9px; background: var(--surface-panel); color: var(--text-primary); }
	.custom button { padding: .45rem .7rem; border: 1px solid var(--accent); border-radius: 9px; color: var(--accent); background: var(--accent-soft); font-weight: 750; font-size: .74rem; }
	.chips { display: flex; gap: .45rem; flex-wrap: wrap; justify-content: center; }
	.chip { display: inline-flex; align-items: center; gap: .45rem; padding: .5rem .9rem; border: 1px solid var(--border-subtle); border-radius: 999px; background: var(--surface-panel); color: var(--text-secondary); font-size: .76rem; font-weight: 750; transition: box-shadow .18s ease, border-color .18s ease; }
	.chip .dot { width: 9px; height: 9px; border-radius: 99px; }
	.chip.on { color: var(--text-primary); border-color: var(--c); box-shadow: 0 0 0 3px color-mix(in srgb, var(--c), transparent 78%), 0 6px 16px color-mix(in srgb, var(--c), transparent 70%); }
	.kinds { display: flex; gap: .45rem; justify-content: center; }
	.kind { padding: .5rem 1.1rem; border: 1px solid var(--border-subtle); border-radius: 11px; background: var(--surface-panel); color: var(--text-secondary); font-size: .72rem; font-weight: 800; letter-spacing: .06em; }
	.kind.on { color: var(--accent-contrast, #fff); border-color: var(--accent); background: var(--accent); }
	.kind.amber.on { border-color: #d99a2b; background: #d99a2b; color: #fff; }
	.kind.green.on { background: var(--success, #2f9e6e); color: var(--accent-contrast, #fff); border-color: var(--success, #2f9e6e); }
	.hint { margin: 0; color: var(--danger, #e0455a); font-size: .72rem; font-weight: 700; }
	.policy { display: flex; gap: .6rem; align-items: flex-start; padding: .75rem .9rem; border: 1px dashed color-mix(in srgb, var(--danger, #e0455a), transparent 55%); border-radius: 12px; background: color-mix(in srgb, var(--danger, #e0455a), transparent 94%); color: var(--text-secondary); font-size: .7rem; line-height: 1.5; text-align: left; }
	.policy :global(svg) { flex: 0 0 15px; margin-top: 2px; color: var(--danger, #e0455a); }
	.policy b { color: var(--danger, #e0455a); }

	.breather { display: grid; justify-items: center; gap: .5rem; }
	.breather .bicon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 14px; color: #fff; background: var(--success, #2f9e6e); }
	.breather .bicon.alt { background: #2b8ba6; }
	.breather p { margin: 0; font-size: .88rem; font-weight: 700; color: var(--text-secondary); }
	.breather { grid-template-columns: 1fr; }
	.breather .bicon + .bicon { display: none; }

	.dial {
		position: relative;
		width: 100%;
		max-width: 280px;
		margin: .3rem 0;
		display: grid;
		place-items: center;
	}
	.dial-aura {
		position: absolute;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		width: 360px;
		height: 360px;
		border-radius: 50%;
		filter: blur(56px);
		opacity: 0.22;
		pointer-events: none;
		z-index: 0;
		background: radial-gradient(circle, var(--accent) 0%, transparent 72%);
		transition: background 0.4s ease, opacity 0.4s ease;
	}
	.dial.running .dial-aura {
		animation: auraPulse 6s ease-in-out infinite;
	}
	.dial:not(.running) .dial-aura {
		background: radial-gradient(circle, #f59e0b 0%, transparent 72%);
		opacity: 0.14;
	}
	.dial.break .dial-aura {
		background: radial-gradient(circle, #2f9e6e 0%, transparent 72%);
	}
	@keyframes auraPulse {
		0%, 100% {
			transform: translate(-50%, -50%) scale(0.94);
			opacity: 0.18;
		}
		50% {
			transform: translate(-50%, -50%) scale(1.10);
			opacity: 0.32;
		}
	}
	.pet-dial-slot { margin-bottom: 0.2rem; display: flex; justify-content: center; transform: scale(0.9); }
	.state-pill { padding: .28rem .8rem; border-radius: 999px; background: var(--accent); color: var(--accent-contrast, #fff); font-size: .62rem; font-weight: 800; letter-spacing: .12em; }
	.state-pill.amber { background: #d99a2b; color: #fff; }
	.dial .time {
		margin-top: .5rem;
		font-family: var(--font-display, var(--font-sans));
		font-size: 3.5rem;
		font-weight: 800;
		letter-spacing: -0.05em;
		line-height: 1;
		font-variant-numeric: tabular-nums;
	}
	.dial-label { margin-top: .45rem; color: var(--text-secondary); font-size: .78rem; font-weight: 650; letter-spacing: .02em; }
	.theory-card { display: grid; gap: .25rem; width: 100%; max-width: 420px; padding: .85rem 1rem; border: 1px solid color-mix(in srgb, #2b8ba6, transparent 55%); border-radius: 13px; background: color-mix(in srgb, #2b8ba6, transparent 92%); }
	.theory-card b { color: #2b8ba6; font-size: .74rem; letter-spacing: .09em; }
	.theory-card span { color: var(--text-secondary); font-size: .76rem; line-height: 1.5; }

	.controls { display: flex; gap: .55rem; flex-wrap: wrap; justify-content: center; }
	.primary, .stop, .ghost {
		padding: .75rem 1.6rem;
		border-radius: 14px;
		border: 1px solid transparent;
		font-size: .88rem;
		font-weight: 700;
		font-family: inherit;
		cursor: pointer;
		transition: all 0.2s var(--ease-spring, cubic-bezier(0.16, 1, 0.3, 1));
		-webkit-tap-highlight-color: transparent;
	}
	.primary:active, .stop:active, .ghost:active { transform: scale(0.96); }
	.primary {
		color: var(--accent-contrast, #fff);
		background: var(--btn, var(--accent));
		box-shadow: 0 4px 14px color-mix(in srgb, var(--btn, var(--accent)), transparent 55%), inset 0 1px 0 rgba(255, 255, 255, 0.25);
	}
	.primary.amber { --btn: #d99a2b; }
	.primary:hover:not(:disabled) {
		transform: translateY(-1px);
		box-shadow: 0 6px 20px color-mix(in srgb, var(--btn, var(--accent)), transparent 40%), inset 0 1px 0 rgba(255, 255, 255, 0.35);
	}
	.primary:disabled { opacity: .45; box-shadow: none; }
	.stop {
		display: inline-flex;
		align-items: center;
		gap: .4rem;
		color: #fff;
		background: var(--danger, #e0455a);
		box-shadow: 0 4px 14px rgba(224, 69, 90, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.25);
	}
	.stop:hover:not(:disabled) {
		transform: translateY(-1px);
		box-shadow: 0 6px 20px rgba(224, 69, 90, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.35);
	}
	.stop:disabled { opacity: .45; box-shadow: none; }
	.ghost {
		color: var(--text-secondary);
		border-color: var(--border-subtle);
		background: color-mix(in srgb, var(--surface-panel) 70%, transparent);
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
	}
	.ghost:hover:not(:disabled) {
		border-color: var(--accent);
		color: var(--accent);
		transform: translateY(-1px);
	}
	.ghost:disabled { opacity: .45; }

	.side { display: grid; gap: .8rem; min-width: 0; }
	.stat-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .8rem; }
	.stat { display: grid; gap: .25rem; min-width: 0; padding: 1.1rem 1.2rem; }
	.k { display: flex; align-items: center; gap: .35rem; color: var(--text-secondary); font-size: .6rem; font-weight: 800; letter-spacing: .09em; }
	.stat b { font-size: 1.45rem; font-weight: 800; letter-spacing: -.04em; font-variant-numeric: tabular-nums; }
	.stat b small { margin-left: .25rem; font-size: .68rem; font-weight: 750; color: var(--text-secondary); }
	.sub { color: var(--text-secondary); font-size: .6rem; font-weight: 800; letter-spacing: .08em; display: inline-flex; align-items: center; gap: .3rem; }
	.goal-edit { display: flex; gap: .35rem; }
	.goal-edit button { width: 26px; height: 24px; border: 1px solid var(--border-subtle); border-radius: 8px; color: var(--text-secondary); background: var(--surface-panel); font-weight: 800; }
	.goal-edit button:hover { color: var(--accent); border-color: var(--accent); }
	.peak { display: flex; gap: .8rem; align-items: center; padding: 1.1rem 1.2rem; }
	.picon { display: grid; place-items: center; width: 38px; height: 38px; flex: 0 0 38px; border-radius: 12px; color: #d99a2b; background: color-mix(in srgb, #d99a2b, transparent 86%); }
	.peak b { display: block; font-size: 1.05rem; letter-spacing: -.03em; }
	.health { padding: 1.1rem 1.2rem; }
	.health ul { display: grid; gap: .45rem; margin: .6rem 0 0; padding: 0; list-style: none; }
	.health li { display: flex; align-items: center; gap: .5rem; font-size: .78rem; }
	.health .dot { width: 9px; height: 9px; border-radius: 99px; }
	.health .badge { margin-left: auto; padding: .18rem .5rem; border-radius: 999px; background: var(--surface-subtle); color: var(--text-secondary); font-size: .56rem; font-weight: 800; letter-spacing: .06em; }
	.health .badge.fresh { background: color-mix(in srgb, #2f9e6e, transparent 86%); color: #2f9e6e; }
	.health .badge.stale { background: color-mix(in srgb, #e0455a, transparent 88%); color: #e0455a; }
	.goal { background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent), #b44df0 55%)); border: 0; color: #fff; padding: 1.1rem 1.2rem; }
	.goal-head { display: flex; justify-content: space-between; gap: .5rem; font-size: .66rem; font-weight: 800; letter-spacing: .08em; }
	.goal-head b { font-size: .8rem; }
	.bar { height: 8px; margin: .7rem 0; border-radius: 99px; background: rgb(255 255 255 / 26%); overflow: hidden; }
	.fill { height: 100%; border-radius: 99px; background: #fff; transition: width .4s ease; }
	.goal-foot { display: flex; align-items: center; justify-content: space-between; font-size: .68rem; font-weight: 750; }
	.sliders-btn { display: inline-flex; align-items: center; gap: .35rem; padding: .35rem .7rem; border: 1px solid rgb(255 255 255 / 45%); border-radius: 9px; color: #fff; background: rgb(255 255 255 / 12%); font-size: .66rem; font-weight: 800; }

	.analytics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.2rem; align-items: stretch; }
	.analytics > :global(*) { height: 100%; box-sizing: border-box; }
	.analytics-slot { min-width: 0; display: flex; flex-direction: column; height: 100%; }
	.analytics-slot > :global(*) { flex: 1 1 auto; height: 100%; }

	.report-list { display: grid; gap: .5rem; margin: 0; padding: 0; list-style: none; }
	.report-list li { display: flex; align-items: center; gap: .6rem; padding: .6rem .7rem; border: 1px solid var(--border-subtle); border-radius: 11px; }
	.report-list .dot { width: 10px; height: 10px; flex: 0 0 10px; border-radius: 99px; }
	.rl-main { display: grid; gap: .1rem; text-align: left; min-width: 0; }
	.rl-main b { font-size: .8rem; }
	.rl-main span { color: var(--text-secondary); font-size: .68rem; }
	.rl-nums { margin-left: auto; display: grid; gap: .1rem; text-align: right; }
	.rl-nums span { color: var(--text-secondary); font-size: .64rem; font-weight: 750; }
	.rl-nums b { font-size: .76rem; font-variant-numeric: tabular-nums; }
	.empty-note { margin: 0; color: var(--text-secondary); font-size: .82rem; text-align: center; padding: 1rem 0; }

	.btn { padding: .6rem 1.15rem; border-radius: 11px; border: 1px solid transparent; font-size: .82rem; font-weight: 750; }
	.btn.ghost { color: var(--text-secondary); border-color: var(--border-subtle); background: var(--surface-panel); }
	.btn.solid { color: var(--accent-contrast, #fff); background: var(--accent); }
	.bump-row { display: flex; gap: .45rem; margin-top: .8rem; }
	.bump { flex: 1; padding: .5rem; border: 1px solid var(--border-subtle); border-radius: 10px; color: var(--accent); background: var(--accent-soft); font-size: .76rem; font-weight: 800; }

	@media (max-width: 1020px) { .layout { grid-template-columns: minmax(0, 1fr); } .analytics { grid-template-columns: minmax(0, 1fr); } .stat-grid { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); } }
	@media (max-width: 768px) {
		.layout { grid-template-columns: 1fr !important; min-width: 0; }
		.timer-column, .stage-wrapper { min-width: 0; }
		.kinds { flex-wrap: wrap; }
		.kind { flex: 1 1 auto; min-width: 0; padding-inline: .55rem; }
		.page-head { flex-direction: column; align-items: flex-start; gap: .75rem; }
		.clockbox { text-align: left; align-items: flex-start; }
		.dial .time { font-size: 2.6rem; }
		.toolbar { flex-wrap: wrap; width: 100% !important; gap: .4rem; }
		.spacer { display: none !important; }
		.toolbar .tb, .toolbar .ic { flex: 1 1 auto; justify-content: center; min-width: 0; }
		.tabs { width: 100% !important; display: flex !important; }
		.tab { flex: 1; text-align: center; padding-inline: .4rem !important; font-size: .68rem !important; }
		.presets, .sw-setup { max-width: none !important; width: 100%; }
		.theory-card { max-width: none !important; width: 100%; }
		.card { width: 100% !important; box-sizing: border-box; padding: 1.15rem 1rem !important; }
		.stat-grid { grid-template-columns: 1fr 1fr; gap: .65rem; }
		.stat.card { padding: 0.85rem .75rem !important; }
		.settings { grid-template-columns: 1fr 1fr !important; width: 100% !important; }
		.chip { flex: 1 1 auto; justify-content: center; }
		.analytics { grid-template-columns: 1fr !important; gap: 1rem; }
		.focus > *, .layout > * { min-width: 0; }
		.stage { width: 100% !important; min-width: 0; box-sizing: border-box; }
	}
	@media (max-width: 440px) {
		.stat-grid { grid-template-columns: 1fr; }
		.settings { grid-template-columns: 1fr !important; }
		.controls .primary, .controls .stop, .controls .ghost { flex: 1 1 auto; min-width: 90px; text-align: center; justify-content: center; }
	}

	.stage-wrapper {
		display: grid;
		grid-template-columns: 1fr;
		grid-template-rows: 1fr;
		width: 100%;
		height: 100%;
		overflow: hidden; /* prevent horizontal scrollbars during animation */
	}
	.stage-wrapper > * {
		grid-column: 1;
		grid-row: 1;
	}

	.voice-box { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 1rem; margin-bottom: 1rem; background: var(--surface-subtle); border-radius: 12px; }
	.voice-btn { display: flex; align-items: center; gap: 0.5rem; padding: 0.6rem 1.2rem; border-radius: 99px; background: color-mix(in srgb, var(--accent) 15%, transparent); color: var(--accent); border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent); font-weight: 700; cursor: pointer; transition: all 0.2s; }
	.voice-btn:hover { background: color-mix(in srgb, var(--accent) 25%, transparent); }
	.voice-btn.active { background: var(--danger); color: var(--accent-contrast, #fff); border-color: var(--danger); animation: pulse 1.5s infinite; }
	.voice-feedback { margin-top: 0.6rem; font-size: 0.8rem; font-weight: 600; color: var(--accent); }
	@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.6; } }



</style>
