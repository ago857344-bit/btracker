import { browser } from '$app/environment';
import type { CustomReminder } from '$lib/types/tracker';

function isTauri(): boolean {
	return browser && '__TAURI_INTERNALS__' in window;
}

async function nativePermission(): Promise<NotificationPermission> {
	try {
		const { isPermissionGranted, requestPermission } = await import('@tauri-apps/plugin-notification');
		if (await isPermissionGranted()) return 'granted';
		return await requestPermission();
	} catch {
		return 'denied';
	}
}

/**
 * Request permission from the user for desktop/mobile notifications.
 */
export async function requestNotificationPermission(): Promise<NotificationPermission> {
	if (!browser) {
		return 'denied';
	}
	if (isTauri()) {
		return nativePermission();
	}
	if (!('Notification' in window)) {
		return 'denied';
	}
	try {
		return await Notification.requestPermission();
	} catch {
		return 'denied';
	}
}

/**
 * Check if notifications are currently permitted.
 */
export function hasNotificationPermission(): boolean {
	if (!browser || !('Notification' in window)) return false;
	return Notification.permission === 'granted';
}

/**
 * Send an immediate browser notification via Service Worker (mobile PWA) or Notification API (desktop).
 */
export async function notifyUser(title: string, options?: NotificationOptions): Promise<void> {
	if (!browser) return;

	if (isTauri()) {
		try {
			if ((await nativePermission()) === 'granted') {
				const { sendNotification } = await import('@tauri-apps/plugin-notification');
				sendNotification({ title, body: options?.body });
				return;
			}
		} catch (e) {
			console.warn('Native notification failed:', e);
		}
	}

	if (!('Notification' in window)) return;
	if (Notification.permission !== 'granted') return;

	const defaultOptions: NotificationOptions & { vibrate?: number[] } = {
		icon: '/favicon.png',
		badge: '/favicon.png',
		vibrate: [200, 100, 200],
		...options
	};

	try {
		if ('serviceWorker' in navigator) {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const registration = await Promise.race([
				navigator.serviceWorker.ready,
				new Promise<null>((resolve) => {
					timer = setTimeout(() => resolve(null), 1000);
				})
			]).finally(() => clearTimeout(timer));
			if (registration && 'showNotification' in registration) {
				await registration.showNotification(title, defaultOptions as any);
				return;
			}
		}
		new Notification(title, defaultOptions as NotificationOptions);
	} catch (e) {
		console.warn('Browser notification failed:', e);
	}
}

const notifiedReminderKeys = new Set<string>();

/** Periodic evaluator for custom and snoozed reminders that have become due. */
export function checkDueReminders(
	reminders: CustomReminder[] | undefined,
	onTrigger?: (reminder: CustomReminder) => void
): void {
	if (!browser || !reminders || !reminders.length) return;
	const now = Date.now();

	for (const reminder of reminders) {
		if (reminder.dismissed) continue;
		// Rescheduling a reminder changes `when`, so key on both to allow the new occurrence to fire.
		const notificationKey = `${reminder.id}:${reminder.when}`;
		if (notifiedReminderKeys.has(notificationKey)) continue;

		let dueEpoch = 0;
		if (typeof reminder?.when === 'string' && reminder.when.includes('T')) {
			dueEpoch = new Date(reminder.when).getTime();
		} else if (typeof reminder?.when === 'string' && reminder.when.trim()) {
			// Date only (YYYY-MM-DD): treat as 9:00 AM on that date
			dueEpoch = new Date(`${reminder.when.trim()}T09:00:00`).getTime();
		}

		if (!isNaN(dueEpoch) && now >= dueEpoch && now - dueEpoch < 24 * 60 * 60 * 1000) {
			notifiedReminderKeys.add(notificationKey);
			notifyUser(`⏰ Reminder: ${reminder.title}`, {
				body: reminder.blurb || 'Scheduled BTracker reminder is due now.',
				tag: `reminder-${reminder.id}`
			});
			onTrigger?.(reminder);
		}
	}
}
