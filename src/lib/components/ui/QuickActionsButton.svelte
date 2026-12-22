<script lang="ts">
	import { onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import { fade, fly } from 'svelte/transition';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import {
		openAiToolkit,
		openFormulaDrill,
		openQuickLog,
		openStudySession,
		openFeynmanDuck,
		toggleZenMode,
		formulaVaultOpen,
		shortcutsModalOpen
	} from '$lib/stores/tracker';

	let menuOpen = false;
	let triggerEl: HTMLButtonElement | null = null;
	let menuTop = 0;
	let menuRight = 16;

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return {
			destroy() {
				if (node.parentNode) {
					node.parentNode.removeChild(node);
				}
			}
		};
	}

	function updateMenuPosition() {
		if (!triggerEl || typeof window === 'undefined') return;
		const rect = triggerEl.getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) {
			menuOpen = false;
			return;
		}
		menuTop = Math.round(rect.bottom + 10);
		menuRight = Math.max(12, Math.round(window.innerWidth - rect.right));
	}

	function toggleMenu() {
		if (!menuOpen) {
			updateMenuPosition();
			menuOpen = true;
		} else {
			menuOpen = false;
		}
	}

	$: if (typeof document !== 'undefined') {
		if (menuOpen) {
			document.body.dataset.fabMenuOpen = 'true';
		} else {
			delete document.body.dataset.fabMenuOpen;
		}
	}

	onDestroy(() => {
		if (typeof document !== 'undefined') {
			delete document.body.dataset.fabMenuOpen;
		}
	});

	function handleAction(action: () => void) {
		menuOpen = false;
		action();
	}

	function handleNav(href: string) {
		menuOpen = false;
		void goto(href);
	}
</script>

<svelte:window
	on:keydown={(e) => {
		if (e.key === 'Escape' && menuOpen) {
			menuOpen = false;
		}
	}}
	on:resize={() => {
		if (menuOpen) updateMenuPosition();
	}}
	on:scroll={() => {
		if (menuOpen) updateMenuPosition();
	}}
/>

{#if menuOpen}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		use:portal
		class="quick-actions-backdrop"
		role="button"
		tabindex="-1"
		aria-label="Close menu"
		on:click|stopPropagation|preventDefault={() => (menuOpen = false)}
		on:outrostart={(e) => { e.currentTarget.style.pointerEvents = 'none'; }}
		transition:fade={{ duration: 150 }}
	></div>
{/if}

<div class="quick-actions-wrapper">
	<button
		bind:this={triggerEl}
		type="button"
		class="quick-actions-btn"
		class:active={menuOpen}
		aria-label="Toggle Quick Actions menu"
		title={menuOpen ? 'Close Quick Actions' : 'Quick Actions Hub (⚡)'}
		aria-expanded={menuOpen}
		aria-haspopup="menu"
		on:click|stopPropagation={toggleMenu}
	>
		<span class="btn-icon" class:rotate={menuOpen}>
			<NavIcon name={menuOpen ? 'x' : 'bolt'} size={16} />
		</span>
	</button>

	{#if menuOpen}
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			use:portal
			class="fab-menu"
			role="menu"
			tabindex="-1"
			style="top: {menuTop}px; right: {menuRight}px;"
			transition:fly={{ y: -8, duration: 180 }}
			on:outrostart={(e) => { e.currentTarget.style.pointerEvents = 'none'; }}
			on:click|stopPropagation
		>
			<div class="menu-head">
				<span class="menu-label">Quick Actions</span>
				<button
					type="button"
					class="btn-shortcuts-hint"
					on:click={() => handleAction(() => shortcutsModalOpen.set(true))}
					title="View all hotkeys"
				>
					<span>Shortcuts (?)</span>
				</button>
			</div>

			<button
				type="button"
				class="menu-item"
				role="menuitem"
				on:click={() => handleAction(() => openFormulaDrill('all'))}
			>
				<div class="item-icon green"><NavIcon name="bolt" size={15} /></div>
				<div class="item-copy">
					<span class="item-name">2-Min Formula Drill</span>
					<span class="item-sub">Commute swipe sprint (P/C/M)</span>
				</div>
			</button>

			<button
				type="button"
				class="menu-item"
				role="menuitem"
				on:click={() => handleAction(() => openAiToolkit())}
			>
				<div class="item-icon purple"><NavIcon name="brain" size={15} /></div>
				<div class="item-copy">
					<span class="item-name">AI Study Toolkit</span>
					<span class="item-sub">Detective, flashcards, post-mortem &amp; voice</span>
				</div>
			</button>

			<button
				type="button"
				class="menu-item"
				role="menuitem"
				on:click={() => handleAction(() => openQuickLog())}
			>
				<div class="item-icon amber"><NavIcon name="bolt" size={15} /></div>
				<div class="item-copy">
					<span class="item-name">+ Quick Log Questions</span>
					<span class="item-sub">Record DPPs & book problems</span>
				</div>
				<kbd class="kbd">L</kbd>
			</button>

			<button
				type="button"
				class="menu-item"
				role="menuitem"
				on:click={() => handleAction(() => openStudySession())}
			>
				<div class="item-icon blue"><NavIcon name="play" size={15} /></div>
				<div class="item-copy">
					<span class="item-name">Start Study Session</span>
					<span class="item-sub">Guided focus launcher</span>
				</div>
				<kbd class="kbd">S</kbd>
			</button>

			<button
				type="button"
				class="menu-item"
				role="menuitem"
				on:click={() => handleNav('/focus')}
			>
				<div class="item-icon purple"><NavIcon name="focus" size={15} /></div>
				<div class="item-copy">
					<span class="item-name">Deep Focus Room</span>
					<span class="item-sub">Rotary timer & ambient sound</span>
				</div>
			</button>

			<button
				type="button"
				class="menu-item"
				role="menuitem"
				on:click={() => handleNav('/todo')}
			>
				<div class="item-icon green"><NavIcon name="list" size={15} /></div>
				<div class="item-copy">
					<span class="item-name">Daily Study Tasks</span>
					<span class="item-sub">Checklists & priority buckets</span>
				</div>
			</button>

			<button
				type="button"
				class="menu-item"
				role="menuitem"
				on:click={() => handleAction(() => openFeynmanDuck({ subject: 'P', concept: 'Core Principles', chapter: '' }))}
			>
				<div class="item-icon yellow"><span>🦆</span></div>
				<div class="item-copy">
					<span class="item-name">Teach Duck AI</span>
					<span class="item-sub">Feynman method partner</span>
				</div>
			</button>

			<div class="menu-divider"></div>

			<button
				type="button"
				class="menu-item"
				role="menuitem"
				on:click={() => handleAction(() => toggleZenMode())}
			>
				<div class="item-icon orange"><NavIcon name="pulse" size={15} /></div>
				<div class="item-copy">
					<span class="item-name">Zen Tunnel Vision</span>
					<span class="item-sub">Zero-distraction workspace</span>
				</div>
				<kbd class="kbd">Z</kbd>
			</button>

			<button
				type="button"
				class="menu-item"
				role="menuitem"
				on:click={() => handleAction(() => formulaVaultOpen.set(true))}
			>
				<div class="item-icon cyan"><NavIcon name="book" size={15} /></div>
				<div class="item-copy">
					<span class="item-name">Formula Vault</span>
					<span class="item-sub">Physics, chemistry & math rules</span>
				</div>
				<kbd class="kbd">F</kbd>
			</button>
		</div>
	{/if}
</div>

<style>
	.quick-actions-wrapper {
		position: relative;
		display: inline-flex;
		align-items: center;
	}

	.quick-actions-backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.35);
		backdrop-filter: blur(2px);
		-webkit-backdrop-filter: blur(2px);
		z-index: 99990;
		pointer-events: auto;
	}

	.quick-actions-btn {
		width: 36px;
		height: 36px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		padding: 0;
		border: 1px solid var(--border-subtle);
		background: var(--surface-2);
		color: var(--text-secondary);
		backdrop-filter: blur(16px);
		-webkit-backdrop-filter: blur(16px);
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 10px rgba(0, 0, 0, 0.06);
		cursor: pointer;
		outline: none;
		transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
		flex-shrink: 0;
	}

	.quick-actions-btn:hover {
		border-color: var(--accent);
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 14%, var(--surface-2));
		transform: translateY(-1px);
		box-shadow: 0 4px 16px -2px color-mix(in srgb, var(--accent) 30%, transparent);
	}

	.quick-actions-btn:active {
		transform: translateY(0) scale(0.95);
	}

	.quick-actions-btn.active {
		border-color: var(--accent);
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 20%, var(--surface-2));
		box-shadow: 0 0 12px color-mix(in srgb, var(--accent) 40%, transparent);
	}

	:global(:root[data-theme='light']) .quick-actions-btn,
	:global(:root[data-theme='notion']) .quick-actions-btn,
	:global(:root[data-theme='duolingo']) .quick-actions-btn,
	:global(:root[data-theme='anki']) .quick-actions-btn,
	:global(:root[data-theme='master']) .quick-actions-btn {
		background: rgba(255, 255, 255, 0.92);
		border-color: color-mix(in srgb, var(--border-subtle) 85%, rgba(0, 0, 0, 0.08));
		box-shadow: 0 4px 14px -2px rgba(44, 37, 92, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.95);
	}

	.btn-icon {
		display: grid;
		place-items: center;
		transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
	}

	.btn-icon.rotate {
		transform: rotate(90deg);
	}

	.fab-menu {
		position: fixed;
		width: 290px;
		max-height: calc(100dvh - 80px);
		overflow-y: auto;
		background: var(--surface-popup, rgba(18, 16, 32, 0.96));
		border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.14));
		border-radius: 20px;
		padding: 8px;
		box-shadow: 0 24px 64px -8px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.14);
		backdrop-filter: blur(32px) saturate(200%);
		-webkit-backdrop-filter: blur(32px) saturate(200%);
		z-index: 100000;
		pointer-events: auto;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	:global(:root[data-theme='light']) .fab-menu,
	:global(:root[data-theme='notion']) .fab-menu,
	:global(:root[data-theme='duolingo']) .fab-menu,
	:global(:root[data-theme='anki']) .fab-menu,
	:global(:root[data-theme='master']) .fab-menu {
		background: rgba(255, 255, 255, 0.97);
		border-color: color-mix(in srgb, var(--border-subtle) 85%, rgba(0, 0, 0, 0.08));
		box-shadow: 0 20px 50px -10px rgba(44, 37, 92, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.95);
	}

	.menu-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 6px 10px 4px;
	}

	.menu-label {
		font-size: 0.72rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: var(--text-secondary);
	}

	.btn-shortcuts-hint {
		font-size: 0.68rem;
		font-weight: 600;
		color: var(--accent);
		background: transparent;
		border: 0;
		padding: 2px 6px;
		border-radius: 6px;
		cursor: pointer;
		transition: background 0.15s ease;
	}

	.btn-shortcuts-hint:hover {
		background: color-mix(in srgb, var(--accent) 14%, transparent);
	}

	.menu-item {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		border-radius: 12px;
		background: transparent;
		border: 0;
		cursor: pointer;
		text-align: left;
		color: var(--text-primary);
		transition: background 0.15s ease, transform 0.15s ease;
		width: 100%;
		box-sizing: border-box;
	}

	.menu-item:hover {
		background: color-mix(in srgb, var(--accent) 12%, transparent);
		transform: translateX(2px);
	}

	.menu-item:active {
		transform: scale(0.98);
	}

	.item-icon {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: 10px;
		flex-shrink: 0;
		font-size: 0.9rem;
	}

	.item-icon.amber { background: rgba(245, 158, 11, 0.16); color: #f59e0b; }
	.item-icon.blue { background: rgba(59, 130, 246, 0.16); color: #3b82f6; }
	.item-icon.purple { background: rgba(168, 85, 247, 0.16); color: #a855f7; }
	.item-icon.green { background: rgba(34, 197, 94, 0.16); color: #22c55e; }
	.item-icon.yellow { background: rgba(234, 179, 8, 0.16); color: #eab308; }
	.item-icon.orange { background: rgba(249, 115, 22, 0.16); color: #f97316; }
	.item-icon.cyan { background: rgba(6, 182, 212, 0.16); color: #06b6d4; }

	.item-copy {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 0;
	}

	.item-name {
		font-size: 0.82rem;
		font-weight: 650;
		line-height: 1.25;
		color: var(--text-primary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.item-sub {
		font-size: 0.68rem;
		color: var(--text-secondary);
		line-height: 1.2;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.kbd {
		padding: 2px 6px;
		font-size: 0.68rem;
		font-weight: 700;
		font-family: inherit;
		color: var(--text-secondary);
		background: color-mix(in srgb, var(--text-primary) 8%, transparent);
		border: 1px solid var(--border-subtle);
		border-radius: 6px;
		flex-shrink: 0;
	}

	.menu-divider {
		height: 1px;
		margin: 4px 6px;
		background: var(--border-subtle);
		opacity: 0.6;
	}

	@media (max-width: 768px) {
		.quick-actions-btn {
			width: 34px;
			height: 34px;
		}

		.fab-menu {
			width: min(calc(100vw - 24px), 290px);
		}
	}
</style>
