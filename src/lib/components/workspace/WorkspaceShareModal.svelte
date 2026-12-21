<script lang="ts">
	import { createEventDispatcher } from 'svelte';
	import { browser } from '$app/environment';
	import Modal from '$lib/components/ui/Modal.svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import {
		buildWorkspaceShareUrl,
		decodeWorkspaceTemplate,
		encodeWorkspaceTemplate
	} from '$lib/utils/workspaceTemplates';
	import type { WorkspaceDraft } from '$lib/state/workspace';

	export let open = false;
	export let draft: WorkspaceDraft;
	export let zIndex = 10020;

	const dispatch = createEventDispatcher<{ import: { draft: WorkspaceDraft; name?: string } }>();

	let templateName = '';
	let importText = '';
	let status = '';
	let error = '';

	$: shareCode = open ? encodeWorkspaceTemplate(draft, templateName) : '';
	$: shareUrl = open && browser ? buildWorkspaceShareUrl(draft, window.location.origin, templateName) : '';

	async function copyText(val: string, label: string) {
		error = '';
		try {
			await navigator.clipboard.writeText(val);
			status = `${label} copied!`;
			setTimeout(() => (status = ''), 2200);
		} catch {
			error = 'Clipboard unavailable — copy the code manually below.';
		}
	}

	function handleImport() {
		error = '';
		status = '';
		const res = decodeWorkspaceTemplate(importText);
		if (!res.ok) {
			error = res.error;
			return;
		}
		dispatch('import', { draft: res.draft, name: res.name });
		importText = '';
		open = false;
	}
</script>

<Modal bind:open title="Share Workspace Template" width="480px" {zIndex}>
	<div class="ws-share">
		<div class="ws-block">
			<label for="ws-tpl-name">Template Name (optional)</label>
			<input
				id="ws-tpl-name"
				type="text"
				bind:value={templateName}
				maxlength="40"
				placeholder="e.g. Dropper Focus Setup"
			/>
		</div>

		<div class="ws-block">
			<span class="ws-lbl">Export your current layout ({draft.visibleNav.length} pages · {draft.widgets.length} widgets)</span>
			<textarea readonly rows="3" value={shareCode} aria-label="Workspace share code"></textarea>
			<div class="ws-row">
				<button type="button" class="ws-btn primary" on:click={() => copyText(shareCode, 'Template code')}>
					<NavIcon name="copy" size={13} /> Copy Code
				</button>
				<button type="button" class="ws-btn" on:click={() => copyText(shareUrl, 'Share link')}>
					<NavIcon name="share" size={13} /> Copy Link
				</button>
			</div>
		</div>

		<div class="ws-sep"></div>

		<div class="ws-block">
			<label for="ws-import-code">Import someone’s template</label>
			<textarea
				id="ws-import-code"
				rows="2"
				bind:value={importText}
				placeholder="Paste a BTWS1-... code or share link"
			></textarea>
			<button
				type="button"
				class="ws-btn primary"
				disabled={!importText.trim()}
				on:click={handleImport}
			>
				Apply to Draft
			</button>
		</div>

		{#if status}
			<p class="ws-status">{status}</p>
		{/if}
		{#if error}
			<p class="ws-error">{error}</p>
		{/if}
	</div>
</Modal>

<style>
	.ws-share {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.ws-block {
		display: flex;
		flex-direction: column;
		gap: 0.42rem;
	}
	.ws-block label,
	.ws-lbl {
		font-size: 0.74rem;
		font-weight: 750;
		color: var(--text-secondary);
	}
	.ws-block input,
	.ws-block textarea {
		width: 100%;
		padding: 0.55rem 0.7rem;
		border-radius: 10px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-primary);
		font-size: 0.76rem;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		box-sizing: border-box;
		resize: vertical;
	}
	.ws-block input {
		font-family: inherit;
	}
	.ws-row {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.ws-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.38rem;
		padding: 0.46rem 0.85rem;
		border-radius: 9px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-panel);
		color: var(--text-primary);
		font-size: 0.76rem;
		font-weight: 750;
		cursor: pointer;
	}
	.ws-btn.primary {
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		border-color: transparent;
	}
	.ws-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.ws-sep {
		height: 1px;
		background: var(--border-subtle);
	}
	.ws-status {
		margin: 0;
		font-size: 0.76rem;
		font-weight: 700;
		color: #10b981;
	}
	.ws-error {
		margin: 0;
		font-size: 0.76rem;
		font-weight: 650;
		color: #ef4444;
	}
</style>
