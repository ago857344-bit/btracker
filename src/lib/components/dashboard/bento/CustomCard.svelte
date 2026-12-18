<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { tracker } from '$lib/stores/tracker';
	import { saveCustomCardItems } from '$lib/dashboard/actions';
	import { glassCue } from '$lib/utils/feedback';
	import {
		CUSTOM_CARD_KINDS,
		CUSTOM_CARD_MAX_ITEMS,
		CUSTOM_KIND_META,
		CUSTOM_METRICS,
		countdownDays,
		createCustomItem,
		customCardItems,
		customItemId,
		customMetricProgress,
		customMetricValue,
		formatCountdownDate,
		formatCustomMetric,
		type CustomCardItem,
		type CustomCardKind
	} from '$lib/dashboard/customCard';
	import type { DashboardBlockInstance } from '$lib/types/tracker';

	export let block: DashboardBlockInstance;
	export let editing = false;

	$: items = customCardItems(block.config);
	$: full = items.length >= CUSTOM_CARD_MAX_ITEMS;

	function write(next: CustomCardItem[], options: { history?: boolean; coalesce?: string } = {}) {
		saveCustomCardItems(block.instanceId, next, options);
	}

	function patchItem(item: CustomCardItem, patch: Partial<CustomCardItem>, options: { history?: boolean; coalesce?: string } = {}) {
		write(items.map((candidate) => (candidate.id === item.id ? { ...candidate, ...patch } : candidate)), { history: false, ...options });
	}

	function addItem(kind: CustomCardKind) {
		if (full) return;
		write([...items, createCustomItem(kind)], { coalesce: `cc-add:${block.instanceId}` });
		glassCue('drop');
	}

	function removeItem(item: CustomCardItem) {
		write(items.filter((candidate) => candidate.id !== item.id), { coalesce: `cc-remove:${block.instanceId}` });
		glassCue('remove');
	}

	function kindMeta(kind: CustomCardKind) {
		return CUSTOM_KIND_META[kind];
	}

	function doneCount(item: CustomCardItem): number {
		return (item.entries ?? []).filter((entry) => entry.done).length;
	}

	function toggleEntry(item: CustomCardItem, entryId: string, done: boolean) {
		patchItem(item, { entries: (item.entries ?? []).map((entry) => (entry.id === entryId ? { ...entry, done } : entry)) });
	}

	function editEntry(item: CustomCardItem, entryId: string, text: string) {
		patchItem(item, { entries: (item.entries ?? []).map((entry) => (entry.id === entryId ? { ...entry, text } : entry)) });
	}

	function addEntry(item: CustomCardItem) {
		write(
			items.map((candidate) =>
				candidate.id === item.id
					? { ...candidate, entries: [...(candidate.entries ?? []), { id: customItemId(), text: '', done: false }] }
					: candidate
			),
			{ coalesce: `cc-entry-add:${block.instanceId}:${item.id}` }
		);
	}

	function removeEntry(item: CustomCardItem, entryId: string) {
		write(
			items.map((candidate) =>
				candidate.id === item.id
					? { ...candidate, entries: (candidate.entries ?? []).filter((entry) => entry.id !== entryId) }
					: candidate
			),
			{ coalesce: `cc-entry-remove:${block.instanceId}:${item.id}` }
		);
	}

	function bump(item: CustomCardItem, direction: -1 | 1) {
		const step = item.step ?? 1;
		const value = Math.round(((item.value ?? 0) + step * direction) * 100) / 100;
		patchItem(item, { value });
	}
</script>

<div class="cc" class:is-editing={editing}>
	{#if !items.length}
		<div class="cc-empty">
			<span class="cc-empty-glyph"><NavIcon name="sparkles" size={18} /></span>
			<p>
				{#if editing}
					Compose a mini-feature below — a note, checklist, counter, countdown or a live study metric.
				{:else}
					This card is empty. Open Customize and add a few components.
				{/if}
			</p>
		</div>
	{:else}
		<div class="cc-list">
			{#each items as item (item.id)}
				{@const meta = kindMeta(item.kind)}
				<section class="cc-item">
					<header class="cc-item-head">
						<span class="cc-kind"><NavIcon name={meta.icon as ComponentProps<NavIcon>['name']} size={11} />{meta.label}</span>
						{#if editing}
							<input
								class="cc-label"
								type="text"
								value={item.label}
								aria-label="{meta.label} label"
								on:input={(event) => patchItem(item, { label: event.currentTarget.value })}
							/>
							<button type="button" class="cc-remove" title="Remove {meta.label.toLowerCase()}" aria-label="Remove {item.label}" on:click={() => removeItem(item)}>
								<NavIcon name="x" size={11} />
							</button>
						{:else}
							<span class="cc-label-text">{item.label}</span>
						{/if}
					</header>

					{#if item.kind === 'note'}
						<textarea
							class="cc-note"
							rows="3"
							placeholder="Write anything — doubts, formulas, a pep talk."
							aria-label={item.label}
							value={item.note ?? ''}
							on:input={(event) => patchItem(item, { note: event.currentTarget.value })}
						></textarea>
					{:else if item.kind === 'checklist'}
						{@const entries = item.entries ?? []}
						{@const done = doneCount(item)}
						{#if entries.length}
							<ul class="cc-checks">
								{#each entries as entry (entry.id)}
									<li class:done={entry.done}>
										<label class="cc-check">
											<input
												type="checkbox"
												checked={entry.done}
												on:change={(event) => toggleEntry(item, entry.id, event.currentTarget.checked)}
											/>
											{#if editing}
												<input
													class="cc-check-text"
													type="text"
													value={entry.text}
													placeholder="Item"
													aria-label="Checklist item text"
													on:input={(event) => editEntry(item, entry.id, event.currentTarget.value)}
												/>
												<button type="button" class="cc-entry-remove" title="Remove item" aria-label="Remove checklist item" on:click={() => removeEntry(item, entry.id)}>
													<NavIcon name="x" size={10} />
												</button>
											{:else}
												<span class="cc-check-text">{entry.text || 'Untitled item'}</span>
											{/if}
										</label>
									</li>
								{/each}
							</ul>
							<div class="cc-progress" aria-hidden="true"><i style="width: {entries.length ? (done / entries.length) * 100 : 0}%"></i></div>
							<span class="cc-progress-text">{done}/{entries.length} done</span>
						{:else}
							<p class="cc-hint">No checklist items yet.</p>
						{/if}
						{#if editing}
							<button type="button" class="cc-inline-add" on:click={() => addEntry(item)}>
								<NavIcon name="plus" size={11} /> Add item
							</button>
						{/if}
					{:else if item.kind === 'counter'}
						<div class="cc-counter">
							<button type="button" class="cc-step" aria-label="Decrease {item.label}" on:click={() => bump(item, -1)}>
								<NavIcon name="minus" size={13} />
							</button>
							<span class="cc-value">{item.value ?? 0}{#if item.unit}<small>{item.unit}</small>{/if}</span>
							<button type="button" class="cc-step" aria-label="Increase {item.label}" on:click={() => bump(item, 1)}>
								<NavIcon name="plus" size={13} />
							</button>
							{#if editing}
								<button type="button" class="cc-reset" on:click={() => patchItem(item, { value: 0 })}>Reset</button>
							{/if}
						</div>
					{:else if item.kind === 'countdown'}
						{@const days = countdownDays(item.targetDate ?? '')}
						{#if editing}
							<input
								class="cc-date"
								type="date"
								value={item.targetDate ?? ''}
								aria-label="Countdown target date"
								on:change={(event) => patchItem(item, { targetDate: event.currentTarget.value })}
							/>
						{/if}
						<div class="cc-countdown">
							{#if days === null}
								<span class="cc-value">—</span>
								<span class="cc-caption">No date set</span>
							{:else if days === 0}
								<span class="cc-value">Today</span>
								<span class="cc-caption">{formatCountdownDate(item.targetDate ?? '')}</span>
							{:else if days > 0}
								<span class="cc-value">{days}<small>days</small></span>
								<span class="cc-caption">to {formatCountdownDate(item.targetDate ?? '')}</span>
							{:else}
								<span class="cc-value">{Math.abs(days)}<small>days ago</small></span>
								<span class="cc-caption">{formatCountdownDate(item.targetDate ?? '')}</span>
							{/if}
						</div>
					{:else if item.kind === 'metric'}
						{@const metricId = item.metric ?? 'questions-today'}
						{@const value = customMetricValue(metricId, $tracker)}
						{@const pct = customMetricProgress(metricId, $tracker)}
						{#if editing}
							<select
								class="cc-select"
								value={metricId}
								aria-label="Bound metric"
								on:change={(event) => patchItem(item, { metric: event.currentTarget.value as CustomCardItem['metric'] })}
							>
								{#each CUSTOM_METRICS as metric (metric.id)}
									<option value={metric.id}>{metric.label}</option>
								{/each}
							</select>
						{/if}
						<div class="cc-metric">
							<span class="cc-value">{formatCustomMetric(metricId, value)}</span>
							{#if pct !== null}
								<div class="cc-progress" aria-hidden="true"><i style="width: {pct * 100}%"></i></div>
							{/if}
						</div>
					{/if}
				</section>
			{/each}
		</div>
	{/if}

	{#if editing}
		<div class="cc-palette" class:is-full={full}>
			<span class="cc-palette-label">Add component</span>
			<div class="cc-kind-btns">
				{#each CUSTOM_CARD_KINDS as kind}
					{@const meta = kindMeta(kind)}
					<button
						type="button"
						class="cc-kind-btn"
						disabled={full}
						title={full ? 'Remove a component first' : meta.hint}
						on:click={() => addItem(kind)}
					>
						<NavIcon name={meta.icon as ComponentProps<NavIcon>['name']} size={11} />{meta.label}
					</button>
				{/each}
			</div>
			{#if full}<span class="cc-palette-note">Limit of {CUSTOM_CARD_MAX_ITEMS} components reached.</span>{/if}
		</div>
	{/if}
</div>

<style>
	.cc {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		height: 100%;
		min-height: 0;
	}
	.cc-empty {
		display: flex;
		gap: 0.6rem;
		align-items: flex-start;
		padding: 0.55rem;
		border: 1px dashed color-mix(in srgb, var(--accent) 35%, var(--border-subtle));
		border-radius: 10px;
		background: color-mix(in srgb, var(--accent) 4%, transparent);
	}
	.cc-empty-glyph {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		flex: 0 0 30px;
		border-radius: 8px;
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 12%, transparent);
	}
	.cc-empty p {
		margin: 0.1rem 0 0;
		font-size: 0.74rem;
		line-height: 1.45;
		color: var(--text-secondary);
	}
	.cc-list {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.cc-item {
		min-width: 0;
		padding: 0.5rem 0.55rem 0.55rem;
		border-radius: 10px;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 80%, transparent);
		background: color-mix(in srgb, var(--surface-canvas) 55%, transparent);
		display: grid;
		gap: 0.4rem;
	}
	.is-editing .cc-item {
		border-style: dashed;
	}
	.cc-item-head {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-width: 0;
	}
	.cc-kind {
		display: inline-flex;
		align-items: center;
		gap: 0.22rem;
		flex: 0 0 auto;
		font-size: 0.58rem;
		font-weight: 800;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--accent);
		opacity: 0.9;
	}
	.cc-label {
		flex: 1;
		min-width: 0;
		padding: 0.22rem 0.34rem;
		border-radius: 6px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-primary);
		font-size: 0.74rem;
		font-weight: 700;
	}
	.cc-label:hover {
		border-color: var(--border-subtle);
	}
	.cc-label:focus {
		outline: none;
		border-color: var(--accent);
		background: color-mix(in srgb, var(--surface-panel) 70%, transparent);
	}
	.cc-label-text {
		flex: 1;
		min-width: 0;
		font-size: 0.72rem;
		font-weight: 700;
		color: var(--text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.cc-remove,
	.cc-entry-remove {
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		flex: 0 0 20px;
		border-radius: 6px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
	}
	.cc-remove:hover,
	.cc-entry-remove:hover {
		color: var(--danger, #ef4444);
		border-color: color-mix(in srgb, var(--danger, #ef4444) 40%, var(--border-subtle));
	}
	.cc-note {
		width: 100%;
		min-height: 3.4rem;
		resize: vertical;
		padding: 0.42rem 0.48rem;
		border-radius: 7px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-panel) 55%, transparent);
		color: var(--text-primary);
		font: inherit;
		font-size: 0.76rem;
		line-height: 1.45;
	}
	.cc-note:focus {
		outline: 2px solid color-mix(in srgb, var(--accent) 50%, transparent);
		outline-offset: 1px;
		border-color: var(--accent);
	}
	.cc-checks {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.12rem;
	}
	.cc-check {
		display: flex;
		align-items: center;
		gap: 0.38rem;
		font-size: 0.76rem;
		cursor: pointer;
		min-width: 0;
	}
	.cc-check input[type='checkbox'] {
		width: 15px;
		height: 15px;
		flex: 0 0 15px;
		accent-color: var(--accent);
		cursor: pointer;
	}
	.cc-check-text {
		flex: 1;
		min-width: 0;
		font: inherit;
		color: var(--text-primary);
		background: transparent;
		border: 1px solid transparent;
		border-radius: 5px;
		padding: 0.14rem 0.26rem;
	}
	input.cc-check-text:hover {
		border-color: var(--border-subtle);
	}
	input.cc-check-text:focus {
		outline: none;
		border-color: var(--accent);
		background: color-mix(in srgb, var(--surface-panel) 65%, transparent);
	}
	.cc-checks li.done .cc-check-text {
		color: var(--text-secondary);
		text-decoration: line-through;
		opacity: 0.75;
	}
	.cc-progress {
		height: 5px;
		border-radius: 99px;
		background: color-mix(in srgb, var(--text-secondary) 14%, transparent);
		overflow: hidden;
	}
	.cc-progress i {
		display: block;
		height: 100%;
		border-radius: 99px;
		background: var(--accent);
		transition: width 0.3s cubic-bezier(0.4, 0, 0.2, 1);
	}
	.cc-progress-text {
		font-size: 0.62rem;
		font-weight: 700;
		color: var(--text-secondary);
		opacity: 0.8;
	}
	.cc-hint {
		margin: 0;
		font-size: 0.7rem;
		color: var(--text-secondary);
		opacity: 0.8;
	}
	.cc-inline-add {
		justify-self: start;
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.24rem 0.46rem;
		border-radius: 6px;
		border: 1px dashed color-mix(in srgb, var(--accent) 35%, var(--border-subtle));
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.66rem;
		font-weight: 700;
		cursor: pointer;
	}
	.cc-inline-add:hover {
		color: var(--accent);
		border-color: var(--accent);
	}
	.cc-counter {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.cc-step {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 7px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-panel) 65%, transparent);
		color: var(--text-secondary);
		cursor: pointer;
	}
	.cc-step:hover {
		color: var(--accent);
		border-color: var(--accent);
	}
	.cc-step:active {
		transform: scale(0.94);
	}
	.cc-value {
		font-size: 1.35rem;
		font-weight: 800;
		letter-spacing: -0.04em;
		line-height: 1;
		font-variant-numeric: tabular-nums;
	}
	.cc-value small {
		margin-left: 0.28rem;
		font-size: 0.66rem;
		font-weight: 700;
		letter-spacing: 0;
		color: var(--text-secondary);
	}
	.cc-reset {
		margin-left: auto;
		border: none;
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.64rem;
		font-weight: 700;
		cursor: pointer;
		opacity: 0.8;
	}
	.cc-reset:hover {
		color: var(--accent);
		text-decoration: underline;
	}
	.cc-date,
	.cc-select {
		width: 100%;
		padding: 0.32rem 0.4rem;
		border-radius: 7px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-panel) 60%, transparent);
		color: var(--text-primary);
		font-size: 0.72rem;
	}
	.cc-date:focus,
	.cc-select:focus {
		outline: 2px solid color-mix(in srgb, var(--accent) 50%, transparent);
		outline-offset: 1px;
		border-color: var(--accent);
	}
	.cc-countdown {
		display: flex;
		align-items: baseline;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.cc-caption {
		font-size: 0.66rem;
		color: var(--text-secondary);
		opacity: 0.85;
	}
	.cc-metric {
		display: grid;
		gap: 0.3rem;
	}
	.cc-palette {
		margin-top: auto;
		display: grid;
		gap: 0.35rem;
		padding-top: 0.2rem;
	}
	.cc-palette-label {
		font-size: 0.58rem;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-secondary);
		opacity: 0.8;
	}
	.cc-kind-btns {
		display: flex;
		flex-wrap: wrap;
		gap: 0.28rem;
	}
	.cc-kind-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.22rem;
		padding: 0.26rem 0.46rem;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 7%, transparent);
		color: var(--text-secondary);
		font-size: 0.64rem;
		font-weight: 700;
		cursor: pointer;
	}
	.cc-kind-btn:hover:not(:disabled) {
		color: var(--accent);
		border-color: var(--accent);
	}
	.cc-kind-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.cc-palette-note {
		font-size: 0.62rem;
		color: var(--text-secondary);
		opacity: 0.75;
	}
</style>
