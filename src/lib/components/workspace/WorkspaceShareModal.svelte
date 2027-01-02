<script lang="ts">
	import { createEventDispatcher, onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import Modal from '$lib/components/ui/Modal.svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import SegmentedGlass from '$lib/components/dashboard/bento/SegmentedGlass.svelte';
	import { currentUser } from '$lib/stores/auth';
	import { tracker } from '$lib/stores/tracker';
	import {
		buildWorkspaceShareUrl,
		decodeWorkspaceTemplate,
		encodeWorkspaceTemplate
	} from '$lib/utils/workspaceTemplates';
	import type { WorkspaceDraft } from '$lib/state/workspace';
	import {
		WORKSPACE_GALLERY_TAGS,
		type GalleryTemplate,
		type WorkspaceGalleryTag
	} from '$lib/state/workspaceGallery';
	import { publishWorkspaceTemplate } from '$lib/services/workspaceGallery';

	export let open = false;
	export let draft: WorkspaceDraft;
	export let zIndex = 10020;
	export let initialTab: 'publish' | 'private' = 'publish';

	const dispatch = createEventDispatcher<{
		import: { draft: WorkspaceDraft; name?: string };
		published: GalleryTemplate;
	}>();

	const MODE_TABS = [
		{ value: 'publish', label: 'Publish to Gallery' },
		{ value: 'private', label: 'Private Link' }
	];

	let tab: 'publish' | 'private' = initialTab;
	let wasOpen = false;
	$: if (open && !wasOpen) {
		tab = initialTab;
		error = '';
		status = '';
		wasOpen = true;
	} else if (!open && wasOpen) {
		wasOpen = false;
	}

	// Publish to Gallery state
	let title = '';
	let description = '';
	let selectedTags: WorkspaceGalleryTag[] = [];
	let anonymous = false;
	let publishing = false;

	// Private link state
	let templateName = '';
	let importText = '';
	let status = '';
	let error = '';
	let statusTimer: ReturnType<typeof setTimeout> | undefined;

	onDestroy(() => {
		clearTimeout(statusTimer);
	});

	$: shareCode = open ? encodeWorkspaceTemplate(draft, templateName || title) : '';
	$: shareUrl =
		open && browser ? buildWorkspaceShareUrl(draft, window.location.origin, templateName || title) : '';

	function toggleTag(tag: WorkspaceGalleryTag) {
		if (selectedTags.includes(tag)) {
			selectedTags = selectedTags.filter((t) => t !== tag);
		} else if (selectedTags.length < 3) {
			selectedTags = [...selectedTags, tag];
		}
	}

	async function handlePublish() {
		if (publishing) return;
		error = '';
		status = '';
		publishing = true;
		const authorDisplayName =
			($tracker.meta?.name || $currentUser?.name || $currentUser?.email?.split('@')[0] || 'Student').trim();
		const res = await publishWorkspaceTemplate({
			title,
			description,
			tags: selectedTags,
			anonymous,
			authorDisplayName,
			draft
		});
		publishing = false;
		if (!res.ok) {
			error = res.error;
			return;
		}
		dispatch('published', res.item);
		title = '';
		description = '';
		selectedTags = [];
		status = `Published "${res.item.title}" to the Workspace Gallery!`;
	}

	async function copyText(val: string, label: string) {
		error = '';
		try {
			await navigator.clipboard.writeText(val);
			status = `${label} copied!`;
			clearTimeout(statusTimer);
			statusTimer = setTimeout(() => { status = ''; }, 2200);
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

<Modal bind:open title="Share Workspace" width="500px" {zIndex}>
	<div class="ws-share">
		<SegmentedGlass
			options={MODE_TABS}
			value={tab}
			compact
			ariaLabel="Share mode"
			on:change={(e) => {
				tab = e.detail as 'publish' | 'private';
				error = '';
				status = '';
			}}
		/>

		{#if tab === 'publish'}
			{#if !$currentUser}
				<div class="ws-signin-note">
					<strong>Sign in to publish to the community gallery.</strong>
					<span>Anyone can browse pre-made layouts, and signed-in users can publish, star, and manage their own workspaces.</span>
				</div>
			{:else}
				<div class="ws-block">
					<label for="ws-pub-title">Workspace Title</label>
					<input
						id="ws-pub-title"
						type="text"
						bind:value={title}
						maxlength="60"
						placeholder="e.g. Dropper Monk Mode"
					/>
				</div>

				<div class="ws-block">
					<label for="ws-pub-desc">Short Description</label>
					<textarea
						id="ws-pub-desc"
						rows="2"
						bind:value={description}
						maxlength="280"
						placeholder="Explain how this layout helps you study (e.g. minimal 2-col timer + mistakes focus)."
					></textarea>
				</div>

				<div class="ws-block">
					<span class="ws-lbl">Tags (up to 3)</span>
					<div class="ws-tags">
						{#each WORKSPACE_GALLERY_TAGS as tag}
							<button
								type="button"
								class="ws-tag"
								class:active={selectedTags.includes(tag)}
								on:click={() => toggleTag(tag)}
							>
								{tag}
							</button>
						{/each}
					</div>
				</div>

				<label class="ws-anon">
					<input type="checkbox" bind:checked={anonymous} />
					<span>Publish anonymously</span>
				</label>

				<div class="ws-summary tabular-nums">
					Publishing <b>{draft.visibleNav.length} pages</b> · <b>{draft.widgets.length} widgets</b> · <b>{draft.columns}-col grid</b>
				</div>

				<button
					type="button"
					class="ws-btn primary"
					disabled={publishing || title.trim().length < 2}
					on:click={handlePublish}
				>
					<NavIcon name="share" size={13} />
					<span>{publishing ? 'Publishing…' : 'Publish to Gallery'}</span>
				</button>
			{/if}
		{:else}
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
				<label for="ws-import-code">Import someone’s private code</label>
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
		{/if}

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
	.ws-signin-note {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		padding: 0.85rem;
		border-radius: 12px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		font-size: 0.78rem;
		color: var(--text-secondary);
	}
	.ws-signin-note strong {
		color: var(--text-primary);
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
		font-size: 0.78rem;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		box-sizing: border-box;
		resize: vertical;
	}
	.ws-block input,
	#ws-pub-desc {
		font-family: inherit;
	}
	.ws-tags {
		display: flex;
		gap: 0.35rem;
		flex-wrap: wrap;
	}
	.ws-tag {
		padding: 0.26rem 0.62rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-secondary);
		font-size: 0.7rem;
		font-weight: 750;
		cursor: pointer;
	}
	.ws-tag.active {
		background: color-mix(in srgb, var(--accent) 18%, transparent);
		border-color: color-mix(in srgb, var(--accent) 50%, transparent);
		color: var(--accent);
	}
	.ws-anon {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		font-size: 0.76rem;
		font-weight: 650;
		color: var(--text-secondary);
		cursor: pointer;
	}
	.ws-summary {
		font-size: 0.74rem;
		color: var(--text-muted);
	}
	.ws-summary b {
		color: var(--text-primary);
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
		padding: 0.5rem 0.9rem;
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
		border-color: var(--accent);
		color: var(--accent-contrast, #fff);
	}
	.ws-btn:disabled {
		opacity: 0.55;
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
		font-weight: 700;
		color: #ef4444;
	}
</style>
