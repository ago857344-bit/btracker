import { writable } from 'svelte/store';
import type { DashboardDoc } from '$lib/types/tracker';

export type BentoPanel = 'add' | 'layers' | 'layout' | 'configure';
export type RailWindowMode = 'normal' | 'minimized' | 'maximized';

export interface BentoMenuAnchor {
	blockId: string;
	sectionId: string;
	x: number;
	y: number;
}

export interface BentoDragState {
	blockId: string | null;
	catalogType: string | null;
}

export interface BentoUiState {
	panel: BentoPanel;
	selectedBlockId: string | null;
	menu: BentoMenuAnchor | null;
	drag: BentoDragState;
	grabbedBlockId: string | null;
	announcement: string;
	railOpen: boolean;
	/** Desktop gallery window state driven by the header traffic lights. */
	railMode: RailWindowMode;
	/** User-resized desktop gallery height in px; null keeps the default height. */
	railHeight: number | null;
	/** Screen rect of the Customize pill, used for the toolbar morph. */
	origin: { x: number; y: number; w: number; h: number } | null;
}

export const bentoUi = writable<BentoUiState>({
	panel: 'add',
	selectedBlockId: null,
	menu: null,
	drag: { blockId: null, catalogType: null },
	grabbedBlockId: null,
	announcement: '',
	railOpen: true,
	railMode: 'normal',
	railHeight: null,
	origin: null
});

export interface BentoHistoryState {
	canUndo: boolean;
	canRedo: boolean;
	snapshots: Array<{ at: number; blocks: number }>;
}

export const bentoHistory = writable<BentoHistoryState>({ canUndo: false, canRedo: false, snapshots: [] });

export interface BentoConflictNotice {
	/** Dashboard that arrived from another device while the user was editing. */
	remote: DashboardDoc;
	detectedAt: number;
}

/** Non-blocking prompt: a newer remote dashboard is held until the user picks a side. */
export const bentoConflict = writable<BentoConflictNotice | null>(null);

export interface SnapshotEntry {
	doc: DashboardDoc;
	at: number;
}

/** Internal store so the Layout tab can read snapshot bodies without exposing history globally. */
export const bentoSnapshots = writable<SnapshotEntry[]>([]);

export function resetBentoUi() {
	bentoUi.update((state) => ({
		...state,
		panel: 'add',
		selectedBlockId: null,
		menu: null,
		drag: { blockId: null, catalogType: null },
		grabbedBlockId: null,
		announcement: '',
		railMode: 'normal',
		origin: null
	}));
}
