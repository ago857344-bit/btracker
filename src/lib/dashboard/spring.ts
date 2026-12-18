export type SpringPreset = 'snappy' | 'gentle' | 'bouncy' | 'dismiss';

interface SpringConfig {
	stiffness: number;
	damping: number;
	mass: number;
	duration: number;
}

const PRESETS: Record<SpringPreset, SpringConfig> = {
	snappy: { stiffness: 420, damping: 34, mass: 1, duration: 320 },
	gentle: { stiffness: 260, damping: 28, mass: 1, duration: 440 },
	bouncy: { stiffness: 380, damping: 24, mass: 1, duration: 480 },
	dismiss: { stiffness: 340, damping: 34, mass: 1, duration: 300 }
};

export function prefersReducedMotion(): boolean {
	if (typeof window === 'undefined') return false;
	return (
		window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
		document.documentElement.getAttribute('data-reduced-motion') === 'true'
	);
}

function sheenDisabled(): boolean {
	if (typeof document === 'undefined') return true;
	const root = document.documentElement;
	return (
		prefersReducedMotion() ||
		root.getAttribute('data-eco') === 'true' ||
		root.getAttribute('data-lg-solid') === 'true'
	);
}

/** Analytic underdamped spring position, normalized: 0 → 1, may overshoot. */
function springPosition(config: SpringConfig, seconds: number): number {
	const omega0 = Math.sqrt(config.stiffness / config.mass);
	const zeta = config.damping / (2 * Math.sqrt(config.stiffness * config.mass));
	if (zeta >= 1) {
		return 1 - Math.exp(-omega0 * seconds) * (1 + omega0 * seconds);
	}
	const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
	return (
		1 -
		Math.exp(-zeta * omega0 * seconds) *
			(Math.cos(omegaD * seconds) + ((zeta * omega0) / omegaD) * Math.sin(omegaD * seconds))
	);
}

export interface SpringSample {
	offset: number;
	value: number;
}

export function springSamples(preset: SpringPreset, steps = 32): SpringSample[] {
	const config = PRESETS[preset];
	const duration = config.duration / 1000;
	const samples: SpringSample[] = [];
	for (let index = 0; index <= steps; index += 1) {
		const offset = index / steps;
		samples.push({ offset, value: springPosition(config, offset * duration) });
	}
	samples[samples.length - 1] = { offset: 1, value: 1 };
	return samples;
}

const GENTLE_EASING_SAMPLES: SpringSample[] = springSamples('gentle', 40);

/**
 * Build a keyframe list by sampling the spring and letting the caller render
 * each sampled position (0 → 1, overshoot allowed) into a Keyframe.
 */
export function springKeyframes(
	preset: SpringPreset,
	render: (progress: number) => Keyframe,
	steps = 32
): Keyframe[] {
	return springSamples(preset, steps).map(({ offset, value }) => ({
		offset,
		easing: 'linear',
		...render(value)
	}));
}

/** Svelte `animate:flip` / transitions easing adapter. */
export function iosSpringEasing(progress: number): number {
	if (progress <= 0) return 0;
	if (progress >= 1) return 1;
	const samples = GENTLE_EASING_SAMPLES;
	for (let index = 1; index < samples.length; index += 1) {
		const previous = samples[index - 1];
		const next = samples[index];
		if (progress <= next.offset) {
			const span = Math.max(1e-6, next.offset - previous.offset);
			return previous.value + ((progress - previous.offset) / span) * (next.value - previous.value);
		}
	}
	return 1;
}

export interface AnimateSpringOptions {
	duration?: number;
	steps?: number;
	fill?: FillMode;
}

/**
 * Animate an element with spring-sampled keyframes. No-ops under reduced
 * motion so callers can leave the final state to CSS.
 */
export function animateSpring(
	element: Element | null | undefined,
	render: (progress: number) => Keyframe,
	preset: SpringPreset = 'gentle',
	options: AnimateSpringOptions = {}
): Animation | null {
	if (!element || prefersReducedMotion()) return null;
	if (typeof (element as HTMLElement).animate !== 'function') return null;
	const duration = options.duration ?? PRESETS[preset].duration;
	return (element as HTMLElement).animate(springKeyframes(preset, render, options.steps ?? 28), {
		duration,
		easing: 'linear',
		fill: options.fill ?? 'both'
	});
}

/**
 * Pointer specular sheen for Liquid Glass surfaces. Skips touch-only devices,
 * eco/low-fidelity modes and reduced motion; resets softly on pointerleave.
 */
export function glassSheen(node: HTMLElement) {
	if (typeof window === 'undefined') return { destroy() {} };
	const hoverQuery = window.matchMedia('(hover: hover)');
	let frame = 0;
	let last: { x: number; y: number } | null = null;

	const enabled = () => hoverQuery.matches && !sheenDisabled();

	const apply = () => {
		frame = 0;
		if (!last) return;
		const rect = node.getBoundingClientRect();
		node.style.setProperty('--mouse-x', `${last.x - rect.left}px`);
		node.style.setProperty('--mouse-y', `${last.y - rect.top}px`);
	};

	const onMove = (event: PointerEvent) => {
		if (!enabled()) return;
		last = { x: event.clientX, y: event.clientY };
		if (!frame) frame = requestAnimationFrame(apply);
	};

	const onLeave = () => {
		last = null;
		node.style.removeProperty('--mouse-x');
		node.style.removeProperty('--mouse-y');
	};

	node.addEventListener('pointermove', onMove);
	node.addEventListener('pointerleave', onLeave);
	return {
		destroy() {
			if (frame) cancelAnimationFrame(frame);
			node.removeEventListener('pointermove', onMove);
			node.removeEventListener('pointerleave', onLeave);
			onLeave();
		}
	};
}
