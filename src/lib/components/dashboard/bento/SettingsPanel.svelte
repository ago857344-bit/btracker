<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { tracker } from '$lib/stores/tracker';
	import { bentoUi } from '$lib/stores/bento';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { findBlock } from '$lib/dashboard/doc';
	import { CUSTOM_CARD_TYPE, getRegistryEntry } from '$lib/dashboard/registry';
	import { saveCustomCardItems, setAppearance, setBlockConfig } from '$lib/dashboard/actions';
	import {
		CUSTOM_CARD_KINDS,
		CUSTOM_CARD_MAX_ITEMS,
		CUSTOM_KIND_META,
		createCustomItem,
		customCardItems,
		type CustomCardKind
	} from '$lib/dashboard/customCard';
	import type { WidgetConfigField } from '$lib/dashboard/registry';

	export let blockId: string;

	$: doc = $tracker.ui?.dashboard;
	$: block = doc ? findBlock(doc, blockId) : undefined;
	$: entry = block ? getRegistryEntry(block.type) : undefined;
	$: appearance = (block?.config?.appearance as { title?: string; accent?: string; showHeader?: boolean } | undefined) ?? {};
	$: customItems = block?.type === CUSTOM_CARD_TYPE ? customCardItems(block.config) : [];

	const SUBJECT_OPTIONS = [
		{ value: 'P', label: 'Physics' },
		{ value: 'C', label: 'Chemistry' },
		{ value: 'M', label: 'Maths' }
	];

	function valueOf(field: WidgetConfigField): unknown {
		if (!block) return field.default;
		return block.config[field.key] ?? field.default;
	}

	function update(field: WidgetConfigField, value: unknown) {
		if (!block) return;
		setBlockConfig(block.instanceId, field.key, value);
	}

	function updateAppearance(patch: { title?: string; accent?: string; showHeader?: boolean }) {
		if (block) setAppearance(block.instanceId, patch);
	}

	function close() {
		bentoUi.update((state) => ({ ...state, panel: 'add', selectedBlockId: null }));
	}

	function toggleSubject(current: unknown, subject: string, checked: boolean) {
		const list = Array.isArray(current) ? [...(current as string[])] : [];
		const index = list.indexOf(subject);
		if (checked && index === -1) list.push(subject);
		if (!checked && index !== -1) list.splice(index, 1);
		return list;
	}

	function addCustomItem(kind: CustomCardKind) {
		if (!block || customItems.length >= CUSTOM_CARD_MAX_ITEMS) return;
		saveCustomCardItems(block.instanceId, [...customItems, createCustomItem(kind)], { coalesce: `cc-add:${block.instanceId}` });
	}

	function removeCustomItem(id: string) {
		if (!block) return;
		saveCustomCardItems(block.instanceId, customItems.filter((item) => item.id !== id), { coalesce: `cc-remove:${block.instanceId}` });
	}

	function renameCustomItem(id: string, label: string) {
		if (!block) return;
		saveCustomCardItems(
			block.instanceId,
			customItems.map((item) => (item.id === id ? { ...item, label } : item)),
			{ coalesce: `cc-label:${block.instanceId}:${id}` }
		);
	}
</script>

<div class="settings-panel">
	<header class="panel-head">
		<button type="button" class="back" aria-label="Back to Add" on:click={close}><NavIcon name="chevron-left" size={16} /></button>
		<div class="panel-title">
			<p class="eyebrow">Block settings</p>
			<h3>{entry?.title ?? block?.type ?? 'Block'}</h3>
		</div>
	</header>

	{#if !block || !entry}
		<p class="empty-note">This block is no longer on the active view.</p>
	{:else}
		<div class="field-list">
			<label class="field">
				<span class="field-label">Title override</span>
				<input
					type="text"
					placeholder={entry.title}
					value={appearance.title ?? ''}
					on:input={(event) => updateAppearance({ title: event.currentTarget.value })}
				/>
			</label>

			<label class="field inline">
				<span class="field-label">Show header</span>
				<input
					type="checkbox"
					class="ios-switch"
					checked={appearance.showHeader !== false}
					on:change={(event) => updateAppearance({ showHeader: event.currentTarget.checked })}
				/>
			</label>

			<label class="field">
				<span class="field-label">Accent</span>
				<span class="color-row">
					<input
						type="color"
						value={appearance.accent ?? '#7c5cff'}
						on:input={(event) => updateAppearance({ accent: event.currentTarget.value })}
					/>
					{#if appearance.accent}
						<button type="button" class="text-btn" on:click={() => updateAppearance({ accent: undefined })}>Use theme accent</button>
					{:else}
						<span class="muted">Theme accent</span>
					{/if}
				</span>
			</label>

			{#if entry.configSchema.length}
				<div class="divider"></div>
				{#each entry.configSchema as field (field.key)}
					{#if field.type === 'toggle'}
						<label class="field inline">
							<span class="field-label">
								{field.label}
								{#if field.help}<small>{field.help}</small>{/if}
							</span>
							<input
								type="checkbox"
								class="ios-switch"
								checked={valueOf(field) === true}
								on:change={(event) => update(field, event.currentTarget.checked)}
							/>
						</label>
					{:else if field.type === 'select'}
						<label class="field">
							<span class="field-label">{field.label}</span>
							<select value={String(valueOf(field) ?? '')} on:change={(event) => update(field, event.currentTarget.value)}>
								{#each field.options ?? [] as option}
									<option value={option.value}>{option.label}</option>
								{/each}
							</select>
						</label>
					{:else if field.type === 'number'}
						<label class="field">
							<span class="field-label">{field.label}</span>
							<input
								type="number"
								min={field.min}
								max={field.max}
								step={field.step ?? 1}
								value={Number(valueOf(field) ?? field.min ?? 1)}
								on:input={(event) => update(field, Number(event.currentTarget.value))}
							/>
						</label>
					{:else if field.type === 'text'}
						<label class="field">
							<span class="field-label">{field.label}</span>
							<input
								type="text"
								value={String(valueOf(field) ?? '')}
								on:input={(event) => update(field, event.currentTarget.value)}
							/>
						</label>
					{:else if field.type === 'date'}
						<label class="field">
							<span class="field-label">{field.label}</span>
							<input type="date" value={String(valueOf(field) ?? '')} on:change={(event) => update(field, event.currentTarget.value)} />
						</label>
					{:else if field.type === 'color'}
						<label class="field">
							<span class="field-label">{field.label}</span>
							<input type="color" value={String(valueOf(field) ?? '#7c5cff')} on:input={(event) => update(field, event.currentTarget.value)} />
						</label>
					{:else if field.type === 'subjects'}
						<span class="field">
							<span class="field-label">{field.label}</span>
							<span class="chip-row">
								{#each SUBJECT_OPTIONS as subject}
									<label class="chip-check">
										<input
											type="checkbox"
											checked={Array.isArray(valueOf(field)) && (valueOf(field) as string[]).includes(subject.value)}
											on:change={(event) => update(field, toggleSubject(valueOf(field), subject.value, event.currentTarget.checked))}
										/>
										<span>{subject.label}</span>
									</label>
								{/each}
							</span>
						</span>
					{:else if field.type === 'multi-select'}
						<span class="field">
							<span class="field-label">{field.label}</span>
							<span class="chip-row">
								{#each field.options ?? [] as option}
									<label class="chip-check">
										<input
											type="checkbox"
											checked={Array.isArray(valueOf(field)) && (valueOf(field) as string[]).includes(option.value)}
											on:change={(event) => {
												const current = Array.isArray(valueOf(field)) ? [...(valueOf(field) as string[])] : [];
												const index = current.indexOf(option.value);
												if (event.currentTarget.checked && index === -1) current.push(option.value);
												if (!event.currentTarget.checked && index !== -1) current.splice(index, 1);
												update(field, current);
											}}
										/>
										<span>{option.label}</span>
									</label>
								{/each}
							</span>
						</span>
					{/if}
				{/each}
			{/if}

			{#if block.type === CUSTOM_CARD_TYPE}
				<div class="divider"></div>
				<div class="cc-editor">
					<div class="cc-editor-head">
						<span class="field-label">
							Components
							<small>{customItems.length}/{CUSTOM_CARD_MAX_ITEMS}</small>
						</span>
					</div>
					{#if customItems.length}
						<ul class="cc-manage-list">
							{#each customItems as item (item.id)}
								<li>
									<span class="cc-kind-icon" title={CUSTOM_KIND_META[item.kind].hint}>
										<NavIcon name={CUSTOM_KIND_META[item.kind].icon as ComponentProps<NavIcon>['name']} size={12} />
									</span>
									<input
										type="text"
										value={item.label}
										aria-label="{CUSTOM_KIND_META[item.kind].label} label"
										on:change={(event) => renameCustomItem(item.id, event.currentTarget.value)}
									/>
									<button type="button" class="text-btn danger" title="Remove component" aria-label="Remove {item.label}" on:click={() => removeCustomItem(item.id)}>
										<NavIcon name="trash" size={12} />
									</button>
								</li>
							{/each}
						</ul>
					{:else}
						<p class="empty-note">No components yet. Add one below, then edit its content right on the card.</p>
					{/if}
					<div class="chip-row">
						{#each CUSTOM_CARD_KINDS as kind}
							<button
								type="button"
								class="chip-add"
								disabled={customItems.length >= CUSTOM_CARD_MAX_ITEMS}
								title={CUSTOM_KIND_META[kind].hint}
								on:click={() => addCustomItem(kind)}
							>
								<NavIcon name={CUSTOM_KIND_META[kind].icon as ComponentProps<NavIcon>['name']} size={11} />
								{CUSTOM_KIND_META[kind].label}
							</button>
						{/each}
					</div>
					<p class="type-note">Note text, checklist items and counter values are edited in place on the card. Everything autosaves.</p>
				</div>
			{/if}
			<p class="type-note">Type: <code>{block.type}</code> · changes save automatically.</p>
		</div>
	{/if}
</div>

<style>
	.settings-panel {
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
		height: 100%;
		min-height: 0;
	}
	.panel-head {
		display: flex;
		align-items: center;
		gap: 0.45rem;
	}
	.back {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border-radius: 8px;
		border: 1px solid var(--border-subtle);
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
	}
	.back:hover {
		color: var(--accent);
		border-color: var(--accent);
	}
	.panel-title {
		min-width: 0;
	}
	.eyebrow {
		margin: 0;
		font-size: 0.62rem;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-secondary);
		opacity: 0.8;
	}
	.panel-title h3 {
		margin: 0.1rem 0 0;
		font-size: 0.92rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.field-list {
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
		overflow-y: auto;
		padding-right: 0.15rem;
		padding-bottom: 0.5rem;
	}
	.field {
		display: grid;
		gap: 0.28rem;
		font-size: 0.76rem;
	}
	.field.inline {
		grid-template-columns: 1fr auto;
		align-items: center;
	}
	.field-label {
		font-weight: 700;
		color: var(--text-secondary);
		display: grid;
		gap: 0.12rem;
	}
	.field-label small {
		font-weight: 500;
		font-size: 0.68rem;
		opacity: 0.75;
	}
	input[type='text'],
	input[type='number'],
	input[type='date'],
	select {
		width: 100%;
		padding: 0.45rem 0.55rem;
		border-radius: 8px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-canvas) 70%, transparent);
		color: var(--text-primary);
		font-size: 0.78rem;
	}
	input[type='text']:focus,
	input[type='number']:focus,
	select:focus,
	input[type='date']:focus {
		outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
		outline-offset: 1px;
		border-color: var(--accent);
	}
	.chip-check input[type='checkbox'] {
		width: 16px;
		height: 16px;
		accent-color: var(--accent);
	}
	.color-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	input[type='color'] {
		width: 34px;
		height: 28px;
		padding: 0;
		border: 1px solid var(--border-subtle);
		border-radius: 7px;
		background: transparent;
		cursor: pointer;
	}
	.text-btn {
		border: none;
		background: transparent;
		color: var(--accent);
		font-size: 0.72rem;
		font-weight: 700;
		cursor: pointer;
		padding: 0;
	}
	.text-btn:hover {
		text-decoration: underline;
	}
	.muted {
		font-size: 0.72rem;
		color: var(--text-secondary);
		opacity: 0.8;
	}
	.chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.chip-check {
		display: inline-flex;
		align-items: center;
		gap: 0.32rem;
		padding: 0.28rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		font-size: 0.72rem;
		font-weight: 600;
		cursor: pointer;
		background: color-mix(in srgb, var(--surface-canvas) 55%, transparent);
	}
	.chip-check input {
		margin: 0;
	}
	.cc-editor {
		display: grid;
		gap: 0.45rem;
	}
	.cc-editor-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
	}
	.cc-manage-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.28rem;
	}
	.cc-manage-list li {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.26rem 0.32rem;
		border-radius: 8px;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 75%, transparent);
		background: color-mix(in srgb, var(--surface-canvas) 45%, transparent);
	}
	.cc-kind-icon {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		flex: 0 0 22px;
		border-radius: 6px;
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 11%, transparent);
	}
	.cc-manage-list input[type='text'] {
		flex: 1;
		min-width: 0;
		padding: 0.28rem 0.36rem;
		font-size: 0.72rem;
	}
	.text-btn.danger {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		color: var(--text-secondary);
	}
	.text-btn.danger:hover {
		color: var(--danger, #ef4444);
		text-decoration: none;
	}
	.chip-add {
		display: inline-flex;
		align-items: center;
		gap: 0.24rem;
		padding: 0.28rem 0.5rem;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 7%, transparent);
		color: var(--text-secondary);
		font-size: 0.7rem;
		font-weight: 700;
		cursor: pointer;
	}
	.chip-add:hover:not(:disabled) {
		color: var(--accent);
		border-color: var(--accent);
	}
	.chip-add:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.divider {
		height: 1px;
		background: color-mix(in srgb, var(--border-subtle) 60%, transparent);
	}
	.empty-note {
		font-size: 0.74rem;
		color: var(--text-secondary);
		line-height: 1.5;
		background: color-mix(in srgb, var(--accent) 7%, transparent);
		border: 1px dashed color-mix(in srgb, var(--accent) 30%, var(--border-subtle));
		border-radius: 9px;
		padding: 0.55rem 0.65rem;
	}
	.type-note {
		font-size: 0.68rem;
		color: var(--text-secondary);
		opacity: 0.75;
	}
	code {
		font-size: 0.66rem;
		background: color-mix(in srgb, var(--text-secondary) 12%, transparent);
		padding: 0.1rem 0.3rem;
		border-radius: 4px;
	}
</style>
