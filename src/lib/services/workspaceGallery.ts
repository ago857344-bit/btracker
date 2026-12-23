import { browser } from '$app/environment';
import { getSupabase, supabaseConfigured } from '$lib/services/supabase';
import { currentUser } from '$lib/stores/auth';
import { get } from 'svelte/store';
import type { WorkspaceDraft } from '$lib/state/workspace';
import {
	sanitizeTemplateTags,
	sanitizeWorkspaceDraftPayload,
	validatePublishInput,
	type GalleryTemplate,
	type WorkspaceGallerySort,
	type WorkspaceGalleryTag
} from '$lib/state/workspaceGallery';

interface RawTemplateRow {
	id: string;
	author_name: string;
	title: string;
	description: string;
	tags: string[];
	template_json: unknown;
	uses_count: number;
	stars_count: number;
	is_official: boolean;
	created_at: string;
	starred_by_me?: boolean;
	is_mine?: boolean;
}

const MISSING_SCHEMA_BACKOFF_MS = 5 * 60 * 1000;
let missingSchemaUntil = 0;

function isMissingSchemaError(message?: string, code?: string): boolean {
	if (code === '42883' || code === '42P01' || code === 'PGRST202' || code === 'PGRST205') return true;
	const m = (message || '').toLowerCase();
	return m.includes('could not find the function') || m.includes('does not exist');
}

function mapRow(row: RawTemplateRow): GalleryTemplate | null {
	const draft = sanitizeWorkspaceDraftPayload(row.template_json);
	if (!draft) return null;
	return {
		id: row.id,
		title: row.title,
		description: row.description || '',
		authorName: row.author_name || 'Anonymous',
		tags: sanitizeTemplateTags(row.tags),
		draft,
		usesCount: Number(row.uses_count) || 0,
		starsCount: Number(row.stars_count) || 0,
		isOfficial: Boolean(row.is_official),
		isMine: Boolean(row.is_mine),
		starredByMe: Boolean(row.starred_by_me),
		createdAt: row.created_at || new Date().toISOString()
	};
}

export async function fetchCommunityTemplates(opts: {
	sort?: WorkspaceGallerySort;
	tag?: WorkspaceGalleryTag | 'All';
	search?: string;
}): Promise<{ items: GalleryTemplate[]; setupNeeded: boolean; error?: string }> {
	if (!browser || !supabaseConfigured) {
		return { items: [], setupNeeded: false };
	}
	if (Date.now() < missingSchemaUntil) {
		return { items: [], setupNeeded: true };
	}
	const sb = getSupabase();
	if (!sb) return { items: [], setupNeeded: false };

	try {
		const { data, error } = await sb.rpc('list_workspace_templates', {
			p_sort: opts.sort || 'popular',
			p_tag: opts.tag && opts.tag !== 'All' ? opts.tag : null,
			p_search: opts.search?.trim() || null
		});
		if (error) {
			if (isMissingSchemaError(error.message, error.code)) {
				missingSchemaUntil = Date.now() + MISSING_SCHEMA_BACKOFF_MS;
				return { items: [], setupNeeded: true };
			}
			return { items: [], setupNeeded: false, error: error.message };
		}
		missingSchemaUntil = 0;
		const items = Array.isArray(data)
			? data.map((row) => mapRow(row as RawTemplateRow)).filter((x): x is GalleryTemplate => Boolean(x))
			: [];
		return { items, setupNeeded: false };
	} catch (err) {
		return {
			items: [],
			setupNeeded: false,
			error: err instanceof Error ? err.message : 'Could not load community templates.'
		};
	}
}

export async function publishWorkspaceTemplate(input: {
	title: string;
	description: string;
	tags: string[];
	anonymous: boolean;
	authorDisplayName: string;
	draft: WorkspaceDraft;
}): Promise<{ ok: true; item: GalleryTemplate } | { ok: false; error: string; setupNeeded?: boolean }> {
	const validated = validatePublishInput(input);
	if (!validated.ok) return validated;

	if (!browser || !supabaseConfigured) {
		return { ok: false, error: 'Cloud sync is not configured.' };
	}
	const user = get(currentUser);
	if (!user) {
		return { ok: false, error: 'Sign in to publish your workspace to the gallery.' };
	}
	const sb = getSupabase();
	if (!sb) return { ok: false, error: 'Supabase client unavailable.' };

	const authorName = input.anonymous
		? 'Anonymous'
		: (input.authorDisplayName || user.email?.split('@')[0] || 'Student').trim().slice(0, 40) || 'Student';

	const cleanDraft = sanitizeWorkspaceDraftPayload(input.draft);
	if (!cleanDraft) {
		return { ok: false, error: 'Workspace layout could not be validated.' };
	}

	try {
		const { data, error } = await sb
			.from('workspace_templates')
			.insert({
				author_id: user.id,
				author_name: authorName,
				title: validated.title,
				description: validated.description,
				tags: validated.tags,
				template_json: cleanDraft,
				columns: cleanDraft.columns,
				pages_count: cleanDraft.visibleNav.length,
				widgets_count: cleanDraft.widgets.length,
				is_public: true,
				is_official: false
			})
			.select('*')
			.single();

		if (error) {
			if (isMissingSchemaError(error.message, error.code)) {
				return {
					ok: false,
					setupNeeded: true,
					error: 'Run supabase/workspace_templates.sql in Supabase SQL Editor first to enable publishing.'
				};
			}
			return { ok: false, error: error.message };
		}

		const mapped = mapRow({ ...(data as RawTemplateRow), is_mine: true, starred_by_me: false });
		if (!mapped) return { ok: false, error: 'Published template could not be parsed.' };
		return { ok: true, item: mapped };
	} catch (err) {
		return {
			ok: false,
			error: err instanceof Error ? err.message : 'Publishing failed.'
		};
	}
}

export async function deleteWorkspaceTemplate(id: string): Promise<{ ok: boolean; error?: string }> {
	if (!browser || !supabaseConfigured) return { ok: false, error: 'Cloud sync unavailable.' };
	const sb = getSupabase();
	if (!sb) return { ok: false, error: 'Supabase client unavailable.' };
	const { error } = await sb.from('workspace_templates').delete().eq('id', id);
	if (error) return { ok: false, error: error.message };
	return { ok: true };
}

export async function recordTemplateUse(id: string): Promise<number | null> {
	if (!browser || !supabaseConfigured) return null;
	const sb = getSupabase();
	if (!sb) return null;
	try {
		const { data, error } = await sb.rpc('use_workspace_template', { p_id: id });
		if (error) return null;
		return typeof data === 'number' ? data : null;
	} catch {
		return null;
	}
}

export async function toggleTemplateStar(
	id: string
): Promise<{ ok: true; starred: boolean; starsCount: number } | { ok: false; error: string }> {
	if (!browser || !supabaseConfigured) {
		return { ok: false, error: 'Cloud sync is not configured.' };
	}
	if (!get(currentUser)) {
		return { ok: false, error: 'Sign in to star community workspaces.' };
	}
	const sb = getSupabase();
	if (!sb) return { ok: false, error: 'Supabase client unavailable.' };
	const { data, error } = await sb.rpc('toggle_workspace_star', { p_id: id });
	if (error) return { ok: false, error: error.message };
	const payload = data as { starred?: boolean; stars_count?: number } | null;
	return {
		ok: true,
		starred: Boolean(payload?.starred),
		starsCount: Number(payload?.stars_count) || 0
	};
}
