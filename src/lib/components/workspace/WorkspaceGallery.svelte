<script lang="ts">
	import { createEventDispatcher, onMount } from 'svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import Modal from '$lib/components/ui/Modal.svelte';
	import SegmentedGlass from '$lib/components/dashboard/bento/SegmentedGlass.svelte';
	import WidgetMiniPreview from '$lib/components/dashboard/bento/WidgetMiniPreview.svelte';
	import { currentUser } from '$lib/stores/auth';
	import { triggerToast } from '$lib/stores/tracker';
	import { navToolByHref } from '$lib/state/nav';
	import { NATIVE_WIDGET_REGISTRY } from '$lib/dashboard/registry';
	import type { WorkspaceDraft } from '$lib/state/workspace';
	import {
		OFFICIAL_WORKSPACE_TEMPLATES,
		WORKSPACE_GALLERY_TAGS,
		filterAndSortTemplates,
		type GalleryTemplate,
		type WorkspaceGallerySort,
		type WorkspaceGalleryTag
	} from '$lib/state/workspaceGallery';
	import {
		deleteWorkspaceTemplate,
		fetchCommunityTemplates,
		recordTemplateUse,
		toggleTemplateStar
	} from '$lib/services/workspaceGallery';

	const dispatch = createEventDispatcher<{
		apply: { template: GalleryTemplate; draft: WorkspaceDraft };
		customize: { template: GalleryTemplate; draft: WorkspaceDraft };
		publish: void;
	}>();

	const SOURCE_TABS = [
		{ value: 'all', label: 'All' },
		{ value: 'official', label: 'Pre-made' },
		{ value: 'community', label: 'Community' },
		{ value: 'mine', label: 'Mine' }
	];

	let source: 'all' | 'official' | 'community' | 'mine' = 'all';
	let sort: WorkspaceGallerySort = 'popular';
	let activeTag: WorkspaceGalleryTag | 'All' = 'All';
	let search = '';

	let communityItems: GalleryTemplate[] = [];
	let loading = false;
	let setupNeeded = false;
	let loadError = '';
	let previewTemplate: GalleryTemplate | null = null;
	let previewOpen = false;
	let busyId: string | null = null;
	let galleryEl: HTMLElement | null = null;
	let communityLoaded = false;

	async function loadCommunity(force = false) {
		if (communityLoaded && !force) return;
		communityLoaded = true;
		loading = true;
		loadError = '';
		const res = await fetchCommunityTemplates({ sort, tag: activeTag, search });
		communityItems = res.items;
		setupNeeded = res.setupNeeded;
		loadError = res.error || '';
		if (res.error) communityLoaded = false;
		loading = false;
	}

	onMount(() => {
		if (typeof IntersectionObserver === 'undefined' || !galleryEl) {
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					observer.disconnect();
					void loadCommunity();
				}
			},
			{ rootMargin: '120px' }
		);
		observer.observe(galleryEl);
		return () => observer.disconnect();
	});

	export function addPublishedTemplate(item: GalleryTemplate) {
		communityItems = [item, ...communityItems.filter((x) => x.id !== item.id)];
		setupNeeded = false;
		source = 'community';
	}

	$: sourcePool =
		source === 'official'
			? OFFICIAL_WORKSPACE_TEMPLATES
			: source === 'community'
				? communityItems
				: source === 'mine'
					? communityItems.filter((t) => t.isMine)
					: [...OFFICIAL_WORKSPACE_TEMPLATES, ...communityItems];

	$: visibleTemplates = filterAndSortTemplates(sourcePool, {
		search,
		tag: activeTag,
		sort
	});

	function openPreview(tpl: GalleryTemplate) {
		previewTemplate = tpl;
		previewOpen = true;
	}

	async function handleApply(tpl: GalleryTemplate, openBuilder = false) {
		if (!tpl.isOfficial) {
			const newUses = await recordTemplateUse(tpl.id);
			if (newUses !== null) {
				communityItems = communityItems.map((item) =>
					item.id === tpl.id ? { ...item, usesCount: newUses } : item
				);
			}
		}
		previewOpen = false;
		if (openBuilder) {
			dispatch('customize', { template: tpl, draft: tpl.draft });
		} else {
			dispatch('apply', { template: tpl, draft: tpl.draft });
		}
	}

	async function handleStar(tpl: GalleryTemplate) {
		if (tpl.isOfficial || busyId === tpl.id) return;
		if (!$currentUser) {
			triggerToast('Sign in to star community workspaces');
			return;
		}
		busyId = tpl.id;
		const res = await toggleTemplateStar(tpl.id);
		busyId = null;
		if (!res.ok) {
			triggerToast(res.error);
			return;
		}
		communityItems = communityItems.map((item) =>
			item.id === tpl.id
				? { ...item, starredByMe: res.starred, starsCount: res.starsCount }
				: item
		);
		if (previewTemplate?.id === tpl.id) {
			previewTemplate = {
				...previewTemplate,
				starredByMe: res.starred,
				starsCount: res.starsCount
			};
		}
	}

	async function handleDelete(tpl: GalleryTemplate) {
		if (!tpl.isMine || busyId === tpl.id) return;
		busyId = tpl.id;
		const res = await deleteWorkspaceTemplate(tpl.id);
		busyId = null;
		if (!res.ok) {
			triggerToast(res.error || 'Could not delete template');
			return;
		}
		communityItems = communityItems.filter((item) => item.id !== tpl.id);
		previewOpen = false;
		previewTemplate = null;
		triggerToast(`Removed "${tpl.title}" from the gallery`);
	}

	function widgetTitle(type: string): string {
		return NATIVE_WIDGET_REGISTRY[type]?.title ?? type;
	}

	function navTitle(href: string): string {
		return navToolByHref(href)?.label ?? href;
	}
</script>

<section class="wg-panel panel" id="workspace-gallery" bind:this={galleryEl}>
	<div class="wg-head">
		<div>
			<h2><NavIcon name="grid" size={15} /> Workspace Gallery</h2>
			<p class="muted">
				Browse pre-made and community-published layouts, preview every page &amp; widget, or publish your own setup for others to use.
			</p>
		</div>
		<button type="button" class="btn accent wg-publish-btn" on:click={() => dispatch('publish')}>
			<NavIcon name="share" size={13} />
			<span>Publish Current</span>
		</button>
	</div>

	<div class="wg-controls">
		<SegmentedGlass
			options={SOURCE_TABS}
			value={source}
			compact
			ariaLabel="Workspace gallery source"
			on:change={(e) => {
				source = e.detail as typeof source;
				if (source === 'community' || source === 'mine') void loadCommunity();
			}}
		/>

		<div class="wg-search-row">
			<div class="wg-search-wrap">
				<NavIcon name="search" size={13} />
				<input
					type="search"
					bind:value={search}
					placeholder="Search layouts or creators…"
					aria-label="Search workspace gallery"
				/>
			</div>
			<select bind:value={sort} aria-label="Sort workspaces">
				<option value="popular">Popular</option>
				<option value="uses">Most Used</option>
				<option value="newest">Newest</option>
			</select>
		</div>
	</div>

	<div class="wg-tags" role="group" aria-label="Filter by tag">
		<button
			type="button"
			class="wg-tag"
			class:active={activeTag === 'All'}
			on:click={() => (activeTag = 'All')}
		>
			All
		</button>
		{#each WORKSPACE_GALLERY_TAGS as tag}
			<button
				type="button"
				class="wg-tag"
				class:active={activeTag === tag}
				on:click={() => (activeTag = tag)}
			>
				{tag}
			</button>
		{/each}
	</div>

	{#if setupNeeded && (source === 'community' || source === 'mine')}
		<div class="wg-notice">
			<strong>Community gallery setup pending.</strong>
			<span>Run <code>supabase/workspace_templates.sql</code> in Supabase SQL Editor to enable publishing and community browsing. All 6 pre-made layouts work right now.</span>
		</div>
	{:else if loadError && source !== 'official'}
		<div class="wg-notice">
			<span>{loadError}</span>
		</div>
	{/if}

	{#if loading && source === 'community' && visibleTemplates.length === 0}
		<p class="wg-empty">Loading community workspaces…</p>
	{:else if visibleTemplates.length === 0}
		<div class="wg-empty">
			{#if source === 'mine'}
				<p>You haven’t published a workspace yet.</p>
				<button type="button" class="btn ghost" on:click={() => dispatch('publish')}>
					Publish your current layout
				</button>
			{:else}
				<p>No layouts match your current filter.</p>
			{/if}
		</div>
	{:else}
		<div class="wg-grid">
			{#each visibleTemplates as tpl (tpl.id)}
				<div
					class="wg-card"
					role="button"
					tabindex="0"
					on:click={() => openPreview(tpl)}
					on:keydown={(e) => {
						if (e.key === 'Enter' || e.key === ' ') {
							e.preventDefault();
							openPreview(tpl);
						}
					}}
				>
					<div
						class="wg-thumb"
						style="--tpl-accent: {tpl.accentHint || 'var(--accent)'}; --cols: {tpl.draft.columns};"
						aria-hidden="true"
					>
						<div class="wg-thumb-side">
							{#each tpl.draft.visibleNav.slice(0, 6) as _}
								<span></span>
							{/each}
						</div>
						<div class="wg-thumb-canvas">
							{#each tpl.draft.widgets.slice(0, 6) as w}
								<i
									class="wg-block"
									class:wide={w.size !== '1x1' && tpl.draft.columns > 1}
									class:tall={w.size === '2x2'}
								></i>
							{/each}
						</div>
					</div>

					<div class="wg-card-body">
						<div class="wg-card-top">
							<span class="wg-badge" class:official={tpl.isOfficial} class:mine={tpl.isMine}>
								{tpl.isOfficial ? 'Official' : tpl.isMine ? 'Yours' : 'Community'}
							</span>
							<span class="wg-meta tabular-nums">
								{tpl.draft.visibleNav.length}p · {tpl.draft.widgets.length}w · {tpl.draft.columns}c
							</span>
						</div>

						<h3>{tpl.title}</h3>
						<p class="wg-desc">{tpl.description || 'Custom BTracker workspace layout.'}</p>

						<div class="wg-card-tags">
							{#each tpl.tags.slice(0, 2) as tag}
								<span>{tag}</span>
							{/each}
						</div>

						<div class="wg-card-foot">
							<span class="wg-author">{tpl.authorName}</span>
							<div class="wg-stats">
								{#if !tpl.isOfficial}
									<button
										type="button"
										class="wg-star-btn tabular-nums"
										class:starred={tpl.starredByMe}
										aria-label={tpl.starredByMe ? 'Unstar workspace' : 'Star workspace'}
										disabled={busyId === tpl.id}
										on:click|stopPropagation={() => handleStar(tpl)}
									>
										<span>{tpl.starredByMe ? '★' : '☆'}</span>
										{tpl.starsCount}
									</button>
									<span class="wg-uses tabular-nums" title="Times applied">
										↓ {tpl.usesCount}
									</span>
								{:else}
									<span class="wg-use-label">Preview →</span>
								{/if}
							</div>
						</div>
					</div>
				</div>
			{/each}
		</div>
	{/if}
</section>

<Modal bind:open={previewOpen} title={previewTemplate?.title ?? 'Workspace Preview'} width="640px">
	{#if previewTemplate}
		<div class="wg-modal">
			<div class="wg-modal-meta">
				<span class="wg-badge" class:official={previewTemplate.isOfficial} class:mine={previewTemplate.isMine}>
					{previewTemplate.isOfficial ? 'Official Pre-made' : previewTemplate.isMine ? 'Your Published Layout' : 'Community'}
				</span>
				<span>by <b>{previewTemplate.authorName}</b></span>
				<span class="tabular-nums">
					{previewTemplate.draft.visibleNav.length} pages · {previewTemplate.draft.widgets.length} widgets · {previewTemplate.draft.columns} columns
				</span>
			</div>

			{#if previewTemplate.description}
				<p class="wg-modal-desc">{previewTemplate.description}</p>
			{/if}

			<div class="wg-modal-section">
				<h4>Sidebar Pages</h4>
				<div class="wg-page-chips">
					{#each previewTemplate.draft.visibleNav as href}
						<span>{navTitle(href)}</span>
					{/each}
				</div>
			</div>

			<div class="wg-modal-section">
				<h4>Home Canvas ({previewTemplate.draft.columns}-Column Grid)</h4>
				<div class="wg-preview-grid" style="--pcols: {Math.min(previewTemplate.draft.columns, 3)};">
					{#each previewTemplate.draft.widgets as w}
						<div class="wg-preview-tile" class:span-2={w.size !== '1x1' && previewTemplate.draft.columns > 1}>
							<div class="wg-preview-tile-head">
								<strong>{widgetTitle(w.type)}</strong>
								<span>{w.size}</span>
							</div>
							<WidgetMiniPreview type={w.type} size={w.size} />
						</div>
					{/each}
				</div>
			</div>

			<div class="wg-modal-actions">
				{#if previewTemplate.isMine}
					<button
						type="button"
						class="btn ghost danger"
						disabled={busyId === previewTemplate.id}
						on:click={() => previewTemplate && handleDelete(previewTemplate)}
					>
						<NavIcon name="trash" size={13} /> Delete
					</button>
				{:else if !previewTemplate.isOfficial}
					<button
						type="button"
						class="btn ghost tabular-nums"
						disabled={busyId === previewTemplate.id}
						on:click={() => previewTemplate && handleStar(previewTemplate)}
					>
						<span>{previewTemplate.starredByMe ? '★ Starred' : '☆ Star'}</span>
						({previewTemplate.starsCount})
					</button>
				{/if}

				<div class="wg-modal-primary-actions">
					<button
						type="button"
						class="btn ghost"
						on:click={() => previewTemplate && handleApply(previewTemplate, true)}
					>
						Customize in Builder
					</button>
					<button
						type="button"
						class="btn accent"
						on:click={() => previewTemplate && handleApply(previewTemplate, false)}
					>
						Use This Workspace
					</button>
				</div>
			</div>
		</div>
	{/if}
</Modal>

<style>
	.wg-panel {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.wg-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.wg-head h2 {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		margin: 0 0 0.25rem;
	}
	.wg-head .muted {
		margin: 0;
		max-width: 560px;
	}
	.wg-publish-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		white-space: nowrap;
	}
	.wg-controls {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	.wg-controls :global(.seg-glass) {
		min-width: 280px;
	}
	.wg-search-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex: 1;
		min-width: 220px;
		justify-content: flex-end;
	}
	.wg-search-wrap {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex: 1;
		max-width: 280px;
		padding: 0.38rem 0.65rem;
		border-radius: 10px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-muted);
	}
	.wg-search-wrap input {
		width: 100%;
		border: none;
		background: transparent;
		color: var(--text-primary);
		font-size: 0.78rem;
		outline: none;
	}
	.wg-search-row select {
		padding: 0.42rem 0.65rem;
		border-radius: 10px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-primary);
		font-size: 0.76rem;
		font-weight: 700;
	}
	.wg-tags {
		display: flex;
		align-items: center;
		gap: 0.38rem;
		flex-wrap: wrap;
	}
	.wg-tag {
		padding: 0.25rem 0.62rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-secondary);
		font-size: 0.7rem;
		font-weight: 750;
		cursor: pointer;
	}
	.wg-tag.active {
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		border-color: color-mix(in srgb, var(--accent) 45%, transparent);
		color: var(--accent);
	}
	.wg-notice {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		padding: 0.7rem 0.9rem;
		border-radius: 12px;
		border: 1px solid color-mix(in srgb, #f59e0b 35%, transparent);
		background: color-mix(in srgb, #f59e0b 10%, transparent);
		font-size: 0.76rem;
		color: var(--text-secondary);
	}
	.wg-notice code {
		font-size: 0.72rem;
		color: var(--text-primary);
	}
	.wg-empty {
		text-align: center;
		padding: 1.6rem 1rem;
		color: var(--text-muted);
		font-size: 0.82rem;
	}
	.wg-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(245px, 1fr));
		gap: 0.85rem;
	}
	.wg-card {
		display: flex;
		flex-direction: column;
		border-radius: 14px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		overflow: hidden;
		cursor: pointer;
		transition: border-color 160ms ease, transform 160ms ease, box-shadow 160ms ease;
	}
	.wg-card:hover {
		border-color: color-mix(in srgb, var(--accent) 50%, transparent);
		transform: translateY(-2px);
		box-shadow: 0 10px 24px -14px rgba(0, 0, 0, 0.35);
	}
	.wg-thumb {
		height: 92px;
		display: grid;
		grid-template-columns: 38px 1fr;
		gap: 6px;
		padding: 8px;
		background:
			radial-gradient(circle at 80% 0%, color-mix(in srgb, var(--tpl-accent) 18%, transparent), transparent 60%),
			color-mix(in srgb, var(--surface-panel) 90%, transparent);
		border-bottom: 1px solid var(--border-subtle);
	}
	.wg-thumb-side {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 4px;
		border-radius: 6px;
		background: color-mix(in srgb, var(--text-secondary) 8%, transparent);
	}
	.wg-thumb-side span {
		height: 6px;
		border-radius: 3px;
		background: color-mix(in srgb, var(--tpl-accent) 32%, var(--border-subtle));
	}
	.wg-thumb-canvas {
		display: grid;
		grid-template-columns: repeat(var(--cols, 3), minmax(0, 1fr));
		gap: 5px;
		align-content: start;
	}
	.wg-block {
		display: block;
		height: 22px;
		border-radius: 5px;
		background: color-mix(in srgb, var(--tpl-accent) 16%, var(--surface-panel));
		border: 1px solid color-mix(in srgb, var(--tpl-accent) 28%, var(--border-subtle));
	}
	.wg-block.wide {
		grid-column: span 2;
	}
	.wg-block.tall {
		height: 36px;
	}
	.wg-card-body {
		display: flex;
		flex-direction: column;
		gap: 0.42rem;
		padding: 0.78rem 0.85rem;
		flex: 1;
	}
	.wg-card-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
	}
	.wg-badge {
		font-size: 0.62rem;
		font-weight: 850;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		padding: 0.14rem 0.42rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--text-secondary) 14%, transparent);
		color: var(--text-secondary);
	}
	.wg-badge.official {
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--accent);
	}
	.wg-badge.mine {
		background: color-mix(in srgb, #10b981 16%, transparent);
		color: #10b981;
	}
	.wg-meta {
		font-size: 0.66rem;
		font-weight: 700;
		color: var(--text-muted);
	}
	.wg-card-body h3 {
		margin: 0;
		font-size: 0.9rem;
		font-weight: 800;
		color: var(--text-primary);
		line-height: 1.25;
	}
	.wg-desc {
		margin: 0;
		font-size: 0.74rem;
		color: var(--text-secondary);
		line-height: 1.38;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.wg-card-tags {
		display: flex;
		gap: 0.3rem;
		flex-wrap: wrap;
	}
	.wg-card-tags span {
		font-size: 0.62rem;
		font-weight: 700;
		padding: 0.12rem 0.4rem;
		border-radius: 6px;
		background: var(--surface-panel);
		border: 1px solid var(--border-subtle);
		color: var(--text-muted);
	}
	.wg-card-foot {
		margin-top: auto;
		padding-top: 0.4rem;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		font-size: 0.7rem;
		color: var(--text-muted);
	}
	.wg-author {
		font-weight: 700;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.wg-stats {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		flex-shrink: 0;
	}
	.wg-star-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.2rem;
		padding: 0.12rem 0.4rem;
		border-radius: 6px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-panel);
		color: var(--text-secondary);
		font-size: 0.68rem;
		font-weight: 750;
		cursor: pointer;
	}
	.wg-star-btn.starred {
		color: #f59e0b;
		border-color: color-mix(in srgb, #f59e0b 45%, transparent);
	}
	.wg-use-label {
		font-weight: 750;
		color: var(--accent);
	}

	/* Preview modal */
	.wg-modal {
		display: flex;
		flex-direction: column;
		gap: 0.95rem;
	}
	.wg-modal-meta {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
		font-size: 0.75rem;
		color: var(--text-secondary);
	}
	.wg-modal-desc {
		margin: 0;
		font-size: 0.84rem;
		line-height: 1.45;
		color: var(--text-primary);
	}
	.wg-modal-section h4 {
		margin: 0 0 0.45rem;
		font-size: 0.7rem;
		font-weight: 850;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-muted);
	}
	.wg-page-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}
	.wg-page-chips span {
		font-size: 0.72rem;
		font-weight: 700;
		padding: 0.24rem 0.56rem;
		border-radius: 8px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-primary);
	}
	.wg-preview-grid {
		display: grid;
		grid-template-columns: repeat(var(--pcols, 3), minmax(0, 1fr));
		gap: 0.55rem;
	}
	.wg-preview-tile {
		padding: 0.55rem;
		border-radius: 12px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		min-width: 0;
	}
	.wg-preview-tile.span-2 {
		grid-column: span 2;
	}
	.wg-preview-tile-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.35rem;
		font-size: 0.7rem;
	}
	.wg-preview-tile-head strong {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--text-primary);
	}
	.wg-preview-tile-head span {
		font-size: 0.62rem;
		font-weight: 700;
		color: var(--text-muted);
		flex-shrink: 0;
	}
	.wg-modal-actions {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.65rem;
		flex-wrap: wrap;
		padding-top: 0.5rem;
		border-top: 1px solid var(--border-subtle);
	}
	.wg-modal-primary-actions {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		margin-left: auto;
	}
	.btn.danger {
		color: #ef4444;
	}

	@media (max-width: 640px) {
		.wg-controls :global(.seg-glass) {
			width: 100%;
			min-width: 0;
		}
		.wg-search-row {
			width: 100%;
			justify-content: stretch;
		}
		.wg-search-wrap {
			max-width: none;
		}
		.wg-preview-grid {
			grid-template-columns: 1fr;
		}
		.wg-preview-tile.span-2 {
			grid-column: span 1;
		}
	}
</style>
