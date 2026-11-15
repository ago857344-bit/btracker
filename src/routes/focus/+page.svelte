<script lang="ts">
	import { page } from '$app/stores';
	import FocusScreen from '$lib/components/focus/FocusScreen.svelte';
	import FocusHud from '$lib/components/focus/FocusHud.svelte';

	$: hudView = $page.url.searchParams.get('view') === 'compact-hud';
</script>

<svelte:head>
	<title>Focus · BTracker</title>
</svelte:head>

{#if hudView}
	<FocusHud />
{:else}
	<FocusScreen />
{/if}
