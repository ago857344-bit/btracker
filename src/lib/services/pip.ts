/**
 * Universal Native Picture-in-Picture (PiP) Engine
 * Provides OS-level always-on-top floating focus timer windows using:
 * 1. Document Picture-in-Picture API (Chrome 116+, Edge, Arc, Brave)
 * 2. Canvas-to-Video Stream PiP with Web Worker ticker + MediaSession API fallback (Safari, Firefox)
 */

import { get, writable } from 'svelte/store';
import { globalTimer } from '$lib/stores/timerState';
import { subjectColor, subjectName } from '$lib/state/subjects';
import { celebration } from '$lib/stores/tracker';

export const nativePipActive = writable<boolean>(false);

const PIP_CANVAS_W = 640;
const PIP_CANVAS_H = 360;

let pipWindow: Window | null = null;
let fallbackVideo: HTMLVideoElement | null = null;
let fallbackCanvas: HTMLCanvasElement | null = null;
let fallbackStream: MediaStream | null = null;
let fallbackWorker: Worker | null = null;
let fallbackInterval: ReturnType<typeof setInterval> | null = null;
let timerUnsub: (() => void) | null = null;

function createPipTicker(onTick: () => void, intervalMs = 500): { stop: () => void } {
	if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
		try {
			const code = `let t=setInterval(()=>postMessage(0),${intervalMs});onmessage=()=>{clearInterval(t);};`;
			const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
			const worker = new Worker(url);
			fallbackWorker = worker;
			worker.onmessage = () => onTick();
			return {
				stop: () => {
					try {
						worker.postMessage(1);
						worker.terminate();
					} catch {}
					try { URL.revokeObjectURL(url); } catch {}
					if (fallbackWorker === worker) fallbackWorker = null;
				}
			};
		} catch {}
	}
	const timer = setInterval(onTick, intervalMs);
	fallbackInterval = timer;
	return {
		stop: () => {
			clearInterval(timer);
			if (fallbackInterval === timer) fallbackInterval = null;
		}
	};
}

let stopFallbackTicker: (() => void) | null = null;

export function isDocumentPipSupported(): boolean {
	return typeof window !== 'undefined' && 'documentPictureInPicture' in window;
}

export function isVideoPipSupported(): boolean {
	return typeof document !== 'undefined' && 'pictureInPictureEnabled' in document;
}

export function isNativePipSupported(): boolean {
	return isDocumentPipSupported() || isVideoPipSupported();
}

/**
 * Open native OS Picture-in-Picture window
 */
export async function openNativePip(): Promise<boolean> {
	if (typeof window === 'undefined') return false;

	closeNativePip();

	// 1. Try modern Document Picture-in-Picture API
	if (isDocumentPipSupported()) {
		try {
			// @ts-ignore
			pipWindow = await window.documentPictureInPicture.requestWindow({
				width: 320,
				height: 200
			});

			if (pipWindow) {
				setupDocumentPip(pipWindow);
				nativePipActive.set(true);
				return true;
			}
		} catch (err) {
			console.warn('Document PiP request failed, falling back to Canvas PiP:', err);
		}
	}

	// 2. Fallback to Canvas Video PiP
	if (isVideoPipSupported()) {
		try {
			const success = await setupCanvasPip();
			if (success) {
				nativePipActive.set(true);
				return true;
			}
		} catch (err) {
			console.error('Canvas Video PiP failed:', err);
			closeNativePip();
		}
	}

	celebration.set('Picture-in-Picture is not supported in this browser.');
	return false;
}

/**
 * Close native OS Picture-in-Picture window
 */
export function closeNativePip() {
	if (pipWindow) {
		try { pipWindow.close(); } catch {}
		pipWindow = null;
	}

	if (stopFallbackTicker) {
		stopFallbackTicker();
		stopFallbackTicker = null;
	}
	if (fallbackWorker) {
		try { fallbackWorker.terminate(); } catch {}
		fallbackWorker = null;
	}
	if (fallbackInterval) {
		clearInterval(fallbackInterval);
		fallbackInterval = null;
	}

	if (fallbackVideo) {
		if (document.pictureInPictureElement === fallbackVideo) {
			try { void document.exitPictureInPicture().catch(() => {}); } catch {}
		}
		try {
			fallbackVideo.pause();
			if (fallbackVideo.srcObject instanceof MediaStream) {
				fallbackVideo.srcObject.getTracks().forEach((track) => track.stop());
			}
			fallbackVideo.srcObject = null;
		} catch {}
	}
	if ('mediaSession' in navigator) {
		try {
			navigator.mediaSession.setActionHandler('play', null);
			navigator.mediaSession.setActionHandler('pause', null);
		} catch {}
	}
	if (fallbackStream) {
		try {
			fallbackStream.getTracks().forEach((track) => track.stop());
		} catch {}
		fallbackStream = null;
	}

	if (timerUnsub) {
		timerUnsub();
		timerUnsub = null;
	}

	nativePipActive.set(false);
}

export async function toggleNativePip(): Promise<boolean> {
	if (pipWindow || (document.pictureInPictureElement && document.pictureInPictureElement === fallbackVideo)) {
		closeNativePip();
		return false;
	}
	return openNativePip();
}

/**
 * Setup DOM Picture-in-Picture Window with interactive controls
 */
function setupDocumentPip(win: Window) {
	const doc = win.document;
	doc.title = 'BTracker Focus PiP';

	const style = doc.createElement('style');
	style.textContent = `
		* { box-sizing: border-box; margin: 0; padding: 0; user-select: none; }
		body {
			background: #09090f;
			color: #ffffff;
			font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
			display: flex;
			flex-direction: column;
			justify-content: space-between;
			height: 100vh;
			padding: 12px 14px;
			overflow: hidden;
		}
		.pip-header {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 8px;
		}
		.sub-pill {
			font-size: 11px;
			font-weight: 700;
			text-transform: uppercase;
			letter-spacing: 0.04em;
			padding: 3px 8px;
			border-radius: 999px;
			border: 1px solid rgba(255, 255, 255, 0.2);
			display: inline-flex;
			align-items: center;
			gap: 4px;
			white-space: nowrap;
		}
		.chapter-name {
			font-size: 11px;
			color: rgba(255, 255, 255, 0.6);
			white-space: nowrap;
			overflow: hidden;
			text-overflow: ellipsis;
			max-width: 140px;
		}
		.phase-badge {
			font-size: 10px;
			font-weight: 800;
			color: #38bdf8;
			letter-spacing: 0.05em;
			white-space: nowrap;
		}
		.pip-main {
			display: flex;
			align-items: center;
			justify-content: center;
			flex-direction: column;
			gap: 4px;
		}
		.timer-clock {
			font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
			font-variant-numeric: tabular-nums;
			font-size: 42px;
			font-weight: 800;
			letter-spacing: -0.04em;
			line-height: 1;
			text-shadow: 0 0 24px rgba(109, 93, 252, 0.4);
		}
		.progress-bar {
			width: 100%;
			height: 4px;
			background: rgba(255, 255, 255, 0.12);
			border-radius: 999px;
			overflow: hidden;
			margin-top: 4px;
		}
		.progress-fill {
			height: 100%;
			background: #6d5dfc;
			transition: width 0.3s ease;
		}
		.pip-actions {
			display: flex;
			align-items: center;
			justify-content: center;
			gap: 8px;
		}
		button {
			background: rgba(255, 255, 255, 0.08);
			border: 1px solid rgba(255, 255, 255, 0.16);
			color: #ffffff;
			border-radius: 999px;
			padding: 6px 14px;
			font-size: 12px;
			font-weight: 650;
			cursor: pointer;
			display: inline-flex;
			align-items: center;
			gap: 4px;
			transition: background 0.15s ease, transform 0.1s ease;
		}
		button:active { transform: scale(0.95); }
		button.primary {
			background: #6d5dfc;
			border-color: #6d5dfc;
			color: #ffffff;
			padding: 6px 18px;
		}
		button.danger {
			background: rgba(239, 68, 68, 0.2);
			border-color: rgba(239, 68, 68, 0.4);
			color: #fca5a5;
		}
	`;
	doc.head.appendChild(style);

	doc.body.innerHTML = `
		<div class="pip-header">
			<span id="subPill" class="sub-pill">Focus</span>
			<span id="chapterName" class="chapter-name"></span>
			<span id="phaseBadge" class="phase-badge">FOCUS</span>
		</div>
		<div class="pip-main">
			<div id="timerClock" class="timer-clock">25:00</div>
			<div class="progress-bar"><div id="progressFill" class="progress-fill" style="width: 0%;"></div></div>
		</div>
		<div class="pip-actions">
			<button id="addFiveBtn" type="button">+5m</button>
			<button id="toggleBtn" class="primary" type="button">▶ Start</button>
			<button id="endBtn" class="danger" type="button">Done</button>
		</div>
	`;

	const subPillEl = doc.getElementById('subPill');
	const chapterEl = doc.getElementById('chapterName');
	const phaseEl = doc.getElementById('phaseBadge');
	const clockEl = doc.getElementById('timerClock');
	const fillEl = doc.getElementById('progressFill');
	const toggleBtn = doc.getElementById('toggleBtn');
	const addFiveBtn = doc.getElementById('addFiveBtn');
	const endBtn = doc.getElementById('endBtn');

	toggleBtn?.addEventListener('click', () => {
		get(globalTimer)?.toggle();
	});
	addFiveBtn?.addEventListener('click', () => {
		get(globalTimer)?.addFive();
	});
	endBtn?.addEventListener('click', () => {
		get(globalTimer)?.stop();
		closeNativePip();
	});

	timerUnsub = globalTimer.subscribe((state) => {
		if (!state) return;
		const sColor = state.subject ? subjectColor(state.subject) : '#6d5dfc';
		const sLabel = state.subject ? subjectName(state.subject) : 'Focus';
		const dial = state.dialTime || '25:00';

		if (clockEl) {
			clockEl.textContent = dial;
			clockEl.style.fontSize = dial.length > 5 ? '34px' : '42px';
		}
		if (fillEl) {
			fillEl.style.width = `${Math.min(100, Math.max(0, state.ringProgress * 100))}%`;
			fillEl.style.background = sColor;
		}
		if (subPillEl) {
			subPillEl.textContent = sLabel;
			subPillEl.style.color = sColor;
			subPillEl.style.borderColor = sColor;
		}
		if (chapterEl) chapterEl.textContent = state.chapter || '';
		if (phaseEl) {
			phaseEl.textContent = state.phase === 'break' ? 'COOLDOWN BREAK' : 'DEEP FOCUS';
			phaseEl.style.color = state.phase === 'break' ? '#4ade80' : '#38bdf8';
		}
		if (toggleBtn) {
			toggleBtn.innerHTML = state.running ? '⏸ Pause' : '▶ Resume';
			toggleBtn.style.background = state.running ? sColor : '#6d5dfc';
			toggleBtn.style.borderColor = state.running ? sColor : '#6d5dfc';
		}
	});

	win.addEventListener('pagehide', () => {
		pipWindow = null;
		if (timerUnsub) {
			timerUnsub();
			timerUnsub = null;
		}
		nativePipActive.set(false);
	});
}

/**
 * Draw a single crisp 16:9 frame at fixed logical dimensions so Safari/WebKit
 * Video PiP never crops, zooms, or clips on Retina displays.
 */
function drawCanvasFrame(ctx: CanvasRenderingContext2D, w: number, h: number) {
	const state = get(globalTimer);
	const sColor = state?.subject ? subjectColor(state.subject) : '#6d5dfc';
	const sLabel = state?.subject ? subjectName(state.subject) : 'Focus Session';
	const dialTime = (state?.dialTime || '25:00').trim();
	const progress = Math.min(1, Math.max(0, state?.ringProgress || 0));

	ctx.save();
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, w, h);

	// Background gradient
	const grad = ctx.createLinearGradient(0, 0, w, h);
	grad.addColorStop(0, '#090912');
	grad.addColorStop(1, '#121024');
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, w, h);

	// Subtle radial accent glow behind the ring
	const centerX = w / 2;
	const centerY = h / 2 + 2;
	const radius = 104;
	const glow = ctx.createRadialGradient(centerX, centerY, radius * 0.25, centerX, centerY, radius * 1.6);
	glow.addColorStop(0, `${sColor}28`);
	glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
	ctx.fillStyle = glow;
	ctx.fillRect(0, 0, w, h);

	// Status label at top
	ctx.font = '700 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
	ctx.fillStyle = state?.running ? '#38bdf8' : 'rgba(255, 255, 255, 0.65)';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(state?.running ? '● FOCUSING' : '❚❚ PAUSED', centerX, 34);

	// Track ring
	ctx.beginPath();
	ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
	ctx.lineWidth = 11;
	ctx.lineCap = 'round';
	ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
	ctx.stroke();

	// Active progress ring
	if (progress > 0) {
		ctx.beginPath();
		ctx.arc(centerX, centerY, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
		ctx.lineWidth = 11;
		ctx.lineCap = 'round';
		ctx.strokeStyle = sColor;
		ctx.stroke();
	}

	// Clock text centered and strictly fitted inside the ring
	const fontPx = dialTime.length > 5 ? 36 : 52;
	ctx.font = `800 ${fontPx}px -apple-system, BlinkMacSystemFont, "SF Pro Display", ui-monospace, monospace`;
	ctx.fillStyle = '#ffffff';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(dialTime, centerX, centerY + 1, radius * 1.66);

	// Subject label centered cleanly below the ring
	ctx.font = '700 21px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
	ctx.fillStyle = sColor;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(sLabel, centerX, h - 34, w - 64);

	ctx.restore();
}

/**
 * Setup Video PiP streaming from an offscreen Canvas with Web Worker ticking
 * so frames keep advancing even when switching tabs or browser windows.
 */
async function setupCanvasPip(): Promise<boolean> {
	if (!fallbackCanvas) {
		fallbackCanvas = document.createElement('canvas');
		fallbackCanvas.style.position = 'fixed';
		fallbackCanvas.style.left = '-9999px';
		fallbackCanvas.style.top = '-9999px';
		fallbackCanvas.style.pointerEvents = 'none';
		fallbackCanvas.style.opacity = '0.001';
		document.body.appendChild(fallbackCanvas);
	}
	fallbackCanvas.width = PIP_CANVAS_W;
	fallbackCanvas.height = PIP_CANVAS_H;
	fallbackCanvas.style.width = `${PIP_CANVAS_W}px`;
	fallbackCanvas.style.height = `${PIP_CANVAS_H}px`;

	if (!fallbackVideo) {
		fallbackVideo = document.createElement('video');
		fallbackVideo.muted = true;
		fallbackVideo.playsInline = true;
		fallbackVideo.autoplay = true;
		fallbackVideo.style.position = 'fixed';
		fallbackVideo.style.left = '-9999px';
		fallbackVideo.style.top = '-9999px';
		fallbackVideo.style.pointerEvents = 'none';
		fallbackVideo.style.opacity = '0.001';
		fallbackVideo.style.objectFit = 'contain';
		document.body.appendChild(fallbackVideo);
	}
	// Explicit HTML dimensions prevent WebKit from sizing the PiP buffer to 300x150 defaults.
	fallbackVideo.width = PIP_CANVAS_W;
	fallbackVideo.height = PIP_CANVAS_H;
	fallbackVideo.style.width = `${PIP_CANVAS_W}px`;
	fallbackVideo.style.height = `${PIP_CANVAS_H}px`;

	const ctx = fallbackCanvas.getContext('2d');
	if (!ctx) return false;

	const renderAndPush = () => {
		if (!fallbackCanvas) return;
		drawCanvasFrame(ctx, fallbackCanvas.width, fallbackCanvas.height);
		const track = fallbackStream?.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined;
		try { track?.requestFrame?.(); } catch {}
	};

	renderAndPush();

	// @ts-ignore
	fallbackStream = fallbackCanvas.captureStream(10);
	fallbackVideo.srcObject = fallbackStream;
	await fallbackVideo.play();

	// Wait briefly for metadata so Safari reads the exact 640x360 frame size before opening PiP.
	if (fallbackVideo.readyState < 1 || fallbackVideo.videoWidth === 0) {
		await new Promise<void>((resolve) => {
			const done = () => resolve();
			fallbackVideo?.addEventListener('loadedmetadata', done, { once: true });
			setTimeout(done, 400);
		});
	}

	await fallbackVideo.requestPictureInPicture();

	fallbackVideo.addEventListener('leavepictureinpicture', () => closeNativePip(), { once: true });

	// Redraw immediately on every timer change AND keep ticking via Web Worker when tab is hidden.
	timerUnsub = globalTimer.subscribe(() => {
		renderAndPush();
	});
	stopFallbackTicker = createPipTicker(() => {
		renderAndPush();
	}, 500).stop;

	if ('mediaSession' in navigator) {
		navigator.mediaSession.metadata = new MediaMetadata({
			title: 'BTracker Focus Timer',
			artist: 'Study Session',
			album: 'BTracker'
		});

		navigator.mediaSession.setActionHandler('play', () => {
			const cur = get(globalTimer);
			if (!cur) return;
			const sessionActive = cur.sessionStarted || cur.elapsed > 0 || cur.remaining < (cur.activeLen || 25) * 60;
			if (sessionActive) {
				if (!cur.running) cur.toggle();
			} else if (!cur.running) {
				cur.start(cur.subject ?? 'P', (cur.activeLen || 25) * 60, cur.chapter || 'Focus');
			}
		});

		navigator.mediaSession.setActionHandler('pause', () => {
			const cur = get(globalTimer);
			if (cur && cur.running) {
				cur.toggle();
			}
		});
	}

	return true;
}
