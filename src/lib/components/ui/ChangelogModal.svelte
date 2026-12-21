<script lang="ts">
	import { createEventDispatcher } from 'svelte';
	import Modal from '$lib/components/ui/Modal.svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { CHANGELOG_ENTRIES, markChangelogSeen } from '$lib/data/changelog';

	export let open = false;

	const dispatch = createEventDispatcher<{ close: void; read: void }>();

	$: if (open) {
		markChangelogSeen();
		dispatch('read');
	}

	function close() {
		open = false;
		dispatch('close');
	}
</script>

<Modal {open} title="What’s New" width="500px" on:close={close}>
	<div class="cl-list">
		{#each CHANGELOG_ENTRIES as entry (entry.id)}
			<article class="cl-item">
				<div class="cl-meta">
					<span class="cl-tag tag-{entry.tag.toLowerCase()}">{entry.tag}</span>
					<time>{entry.date}</time>
				</div>
				<h3>{entry.title}</h3>
				<p>{entry.summary}</p>
			</article>
		{/each}
	</div>
	<svelte:fragment slot="footer">
		<button type="button" class="btn-cl" on:click={close}>
			<NavIcon name="check-circle" size={14} />
			<span>Done</span>
		</button>
	</svelte:fragment>
</Modal>

<style>
	.cl-list {
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
		max-height: 58vh;
		overflow-y: auto;
		padding-right: 0.2rem;
	}
	.cl-item {
		padding: 0.85rem 0.95rem;
		border-radius: 13px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
	}
	.cl-meta {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin-bottom: 0.35rem;
	}
	.cl-tag {
		font-size: 0.62rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		padding: 0.14rem 0.48rem;
		border-radius: 999px;
	}
	.tag-new {
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--accent);
	}
	.tag-improved {
		background: color-mix(in srgb, #10b981 16%, transparent);
		color: color-mix(in srgb, #10b981 86%, var(--text-primary));
	}
	.tag-fixed {
		background: color-mix(in srgb, #f59e0b 16%, transparent);
		color: color-mix(in srgb, #f59e0b 86%, var(--text-primary));
	}
	.cl-meta time {
		font-size: 0.68rem;
		color: var(--text-muted);
	}
	.cl-item h3 {
		margin: 0 0 0.2rem;
		font-size: 0.88rem;
		font-weight: 800;
		color: var(--text-primary);
	}
	.cl-item p {
		margin: 0;
		font-size: 0.78rem;
		line-height: 1.45;
		color: var(--text-secondary);
	}
	.btn-cl {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4rem;
		height: 40px;
		padding: 0 1.15rem;
		border-radius: 10px;
		border: 0;
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		font-size: 0.8rem;
		font-weight: 750;
		cursor: pointer;
	}
</style>
