import { createLogger } from '$lib/utils/log';

const log = createLogger('error');

export interface CapturedError {
	at: number;
	source: string;
	message: string;
	stack?: string;
	context?: Record<string, unknown>;
}

const MAX_CAPTURED = 25;
const DEDUPE_WINDOW_MS = 5000;
const IGNORED = [/^ResizeObserver loop/i, /^Script error\.?$/];

const recent: CapturedError[] = [];
let lastKey = '';
let lastAt = 0;
let installed = false;

function normalize(error: unknown): { message: string; stack?: string } {
	if (error instanceof Error) return { message: error.message, stack: error.stack };
	if (typeof error === 'string') return { message: error };
	try {
		return { message: JSON.stringify(error) };
	} catch {
		return { message: String(error) };
	}
}

export function reportError(error: unknown, source = 'manual', context?: Record<string, unknown>): void {
	const { message, stack } = normalize(error);
	if (IGNORED.some((pattern) => pattern.test(message))) return;

	const now = Date.now();
	const key = `${source}:${message}`;
	if (key === lastKey && now - lastAt < DEDUPE_WINDOW_MS) return;
	lastKey = key;
	lastAt = now;

	recent.push({ at: now, source, message, stack, context });
	if (recent.length > MAX_CAPTURED) recent.shift();

	log.error(`${source}: ${message}`, { ...context, stack });
}

export function getRecentErrors(): CapturedError[] {
	return recent.map((entry) => ({ ...entry }));
}

export function clearRecentErrors(): void {
	recent.length = 0;
	lastKey = '';
	lastAt = 0;
}

/** Installs global capture. Returns an idempotent cleanup. */
export function installErrorReporter(): () => void {
	if (typeof window === 'undefined' || installed) return () => {};
	installed = true;

	const onError = (event: ErrorEvent) => {
		reportError(event.error ?? event.message, 'window.error', {
			filename: event.filename,
			line: event.lineno,
			column: event.colno
		});
	};
	const onRejection = (event: PromiseRejectionEvent) => {
		reportError(event.reason, 'unhandledrejection');
	};

	window.addEventListener('error', onError);
	window.addEventListener('unhandledrejection', onRejection);

	return () => {
		window.removeEventListener('error', onError);
		window.removeEventListener('unhandledrejection', onRejection);
		installed = false;
	};
}
