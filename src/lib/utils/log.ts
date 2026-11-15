export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const WEIGHT: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function debugOptIn(): boolean {
	if (typeof localStorage === 'undefined') return false;
	try {
		return localStorage.getItem('btracker_debug') === '1';
	} catch {
		return false;
	}
}

function threshold(): number {
	const configured = (import.meta.env?.VITE_LOG_LEVEL as string | undefined)?.toLowerCase();
	if (configured && configured in WEIGHT) return WEIGHT[configured as LogLevel];
	if (import.meta.env?.DEV || debugOptIn()) return WEIGHT.debug;
	return WEIGHT.info;
}

export interface Logger {
	debug(message: string, ...args: unknown[]): void;
	info(message: string, ...args: unknown[]): void;
	warn(message: string, ...args: unknown[]): void;
	error(message: string, ...args: unknown[]): void;
	child(suffix: string): Logger;
}

export function createLogger(namespace: string): Logger {
	const emit = (level: LogLevel, message: string, args: unknown[]) => {
		if (WEIGHT[level] < threshold()) return;
		const line = `[${namespace}] ${message}`;
		const sink = level === 'debug' ? console.debug : level === 'info' ? console.info : level === 'warn' ? console.warn : console.error;
		sink(line, ...args);
	};

	return {
		debug: (message, ...args) => emit('debug', message, args),
		info: (message, ...args) => emit('info', message, args),
		warn: (message, ...args) => emit('warn', message, args),
		error: (message, ...args) => emit('error', message, args),
		child: (suffix) => createLogger(`${namespace}:${suffix}`)
	};
}

export const log = createLogger('btracker');

export function newTraceId(prefix = 'trace'): string {
	const random =
		typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
			? crypto.randomUUID().slice(0, 8)
			: Math.random().toString(36).slice(2, 10);
	return `${prefix}-${random}`;
}
