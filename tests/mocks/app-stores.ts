import { writable } from 'svelte/store';

export const page = writable({
	url: new URL('http://localhost/'),
	params: {},
	route: { id: '/' },
	status: 200,
	error: null,
	data: {},
	state: {}
});

export const navigating = writable(null);
export const updated = writable(false);
