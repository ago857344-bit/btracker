<script lang="ts">
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import { browser } from '$app/environment';
	import HomeDashboard from '$lib/components/dashboard/HomeDashboard.svelte';
	import { resolveLandingPath } from '$lib/utils/landingTheme';
	import { authConfigured, currentUser, hasSkippedLogin, sessionResolved } from '$lib/stores/auth';

	$: isPreview = $page.url.searchParams.get('preview') === '1';
	$: forcedLanding = !isPreview && $page.url.searchParams.get('landing') === 'true';
	$: waitingForSession = !isPreview && !forcedLanding && $authConfigured && !$sessionResolved && !$currentUser && !$hasSkippedLogin;
	$: showLanding = !isPreview && (forcedLanding || ($authConfigured && $sessionResolved && !$currentUser && !$hasSkippedLogin));
	$: if (browser && showLanding) {
		goto(forcedLanding ? '/welcome?landing=true' : resolveLandingPath(), { replaceState: true });
	}
</script>

<svelte:head>
	{#if showLanding}
		<title>BTracker · Track every question, from any coaching</title>
		<meta name="description" content="BTracker is the study command center for JEE aspirants. Log questions from coaching modules, DPPs, books and tests, with native module sync for Bakliwal Tutorials." />
	{:else}
		<title>Home · BTracker</title>
	{/if}
</svelte:head>

{#if !showLanding && !waitingForSession}
	<HomeDashboard />
{/if}
