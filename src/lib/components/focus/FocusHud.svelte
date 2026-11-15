<script lang="ts">
	import { browser } from '$app/environment';
	import { onMount } from 'svelte';
	import { timerSession, primaryTimerAction, addFiveMinutes, type ActiveTimerSession } from '$lib/stores/timerState';

	const RING = 2 * Math.PI * 19;

	$: running = $timerSession.running;
	$: time = $timerSession.dialTime;
	$: progress = Math.max(0, Math.min(1, $timerSession.ringProgress));
	$: ringOffset = RING * (1 - progress);
	$: subject = $timerSession.subject?.trim() || ($timerSession.tab === 'stopwatch' ? 'Stopwatch' : 'Focus');
	$: chapter = ($timerSession.tab === 'stopwatch' ? $timerSession.swChapter : $timerSession.focusChapter)?.trim() || ($timerSession.phase === 'break' ? 'Break time' : 'Deep work session');

	function inTauri(): boolean {
		return browser && '__TAURI_INTERNALS__' in window;
	}

	async function sendAction(action: 'toggle' | 'add-five') {
		if (!inTauri()) {
			if (action === 'toggle') primaryTimerAction();
			else addFiveMinutes();
			return;
		}
		const { emit } = await import('@tauri-apps/api/event');
		await emit('hud-timer-action', action);
	}

	onMount(() => {
		if (!inTauri()) return;
		let disposed = false;
		let unlisten: (() => void) | undefined;

		void (async () => {
			const { listen, emit } = await import('@tauri-apps/api/event');
			const stop = await listen<ActiveTimerSession>('timer-sync', (event) => {
				if (event.payload) timerSession.set(event.payload);
			});
			if (disposed) {
				stop();
				return;
			}
			unlisten = stop;
			// The HUD can be created before the main window's bridge is listening.
			await emit('hud-ready');
		})();

		return () => {
			disposed = true;
			unlisten?.();
		};
	});
</script>

<div class="hud" data-tauri-drag-region>
	<div class="hud-pill" data-tauri-drag-region>
		<div class="hud-ring" data-tauri-drag-region aria-hidden="true">
			<svg viewBox="0 0 44 44">
				<circle class="ring-track" cx="22" cy="22" r="19" />
				<circle
					class="ring-fill"
					class:live={running}
					cx="22"
					cy="22"
					r="19"
					stroke-dasharray={RING}
					stroke-dashoffset={ringOffset}
					transform="rotate(-90 22 22)"
				/>
			</svg>
			<span class="ring-time">{time}</span>
		</div>

		<div class="hud-meta" data-tauri-drag-region>
			<span class="hud-subject" class:paused={!running}>{subject}</span>
			<span class="hud-chapter" data-tauri-drag-region>{chapter}</span>
		</div>

		<div class="hud-actions">
			<button
				type="button"
				class="hud-btn primary"
				on:click={() => sendAction('toggle')}
				aria-label={running ? 'Pause timer' : 'Start timer'}
				title={running ? 'Pause' : 'Start'}
			>
				{#if running}
					<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="5" width="3.6" height="14" rx="1.2" /><rect x="13.4" y="5" width="3.6" height="14" rx="1.2" /></svg>
				{:else}
					<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.53.85l10-6.5a1 1 0 0 0 0-1.7l-10-6.5A1 1 0 0 0 8 5.5Z" /></svg>
				{/if}
			</button>
			<button
				type="button"
				class="hud-btn"
				on:click={() => sendAction('add-five')}
				aria-label="Add five minutes"
				title="+5 minutes"
			>+5</button>
		</div>
	</div>
</div>

<style>
	:global(html.tauri-hud),
	:global(html.tauri-hud body) {
		background: transparent !important;
		overflow: hidden !important;
		margin: 0;
	}

	.hud {
		display: flex;
		width: 100vw;
		height: 100dvh;
		padding: 6px;
		box-sizing: border-box;
		background: transparent;
		user-select: none;
		-webkit-user-select: none;
		cursor: default;
	}

	.hud-pill {
		display: flex;
		align-items: center;
		gap: 10px;
		flex: 1;
		min-width: 0;
		padding: 8px 10px 8px 8px;
		border-radius: 18px;
		background: color-mix(in srgb, #0b0a14 74%, transparent);
		border: 1px solid rgba(255, 255, 255, 0.16);
		box-shadow: 0 12px 30px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.14);
		backdrop-filter: blur(22px) saturate(180%);
		-webkit-backdrop-filter: blur(22px) saturate(180%);
	}

	.hud-ring {
		position: relative;
		width: 54px;
		height: 54px;
		flex: 0 0 54px;
	}

	.hud-ring svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}

	.ring-track {
		fill: none;
		stroke: rgba(255, 255, 255, 0.16);
		stroke-width: 3.5;
	}

	.ring-fill {
		fill: none;
		stroke: var(--accent, #8b7bff);
		stroke-width: 3.5;
		stroke-linecap: round;
		transition: stroke-dashoffset 0.3s linear;
	}

	.ring-fill.live {
		filter: drop-shadow(0 0 4px color-mix(in srgb, var(--accent, #8b7bff), transparent 45%));
	}

	.ring-time {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		font-size: 12.5px;
		font-weight: 800;
		letter-spacing: -0.03em;
		font-variant-numeric: tabular-nums;
		color: #f7f6ff;
	}

	.hud-meta {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		flex: 1;
	}

	.hud-subject {
		font-size: 11.5px;
		font-weight: 800;
		letter-spacing: 0.02em;
		color: #ffffff;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.hud-subject.paused {
		color: rgba(255, 255, 255, 0.72);
	}

	.hud-chapter {
		font-size: 10.5px;
		font-weight: 600;
		color: rgba(255, 255, 255, 0.58);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.hud-actions {
		display: flex;
		align-items: center;
		gap: 5px;
		flex: 0 0 auto;
	}

	.hud-btn {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		padding: 0;
		border-radius: 9px;
		border: 1px solid rgba(255, 255, 255, 0.16);
		background: rgba(255, 255, 255, 0.08);
		color: #f7f6ff;
		font-size: 10.5px;
		font-weight: 800;
		cursor: pointer;
		transition: background 0.15s ease, transform 0.15s ease;
	}

	.hud-btn svg {
		width: 14px;
		height: 14px;
		fill: currentColor;
	}

	.hud-btn.primary {
		background: var(--accent, #8b7bff);
		border-color: transparent;
		color: #0b0a14;
	}

	.hud-btn:hover {
		background: rgba(255, 255, 255, 0.16);
	}

	.hud-btn.primary:hover {
		background: color-mix(in srgb, var(--accent, #8b7bff), white 12%);
	}

	.hud-btn:active {
		transform: scale(0.94);
	}
</style>
