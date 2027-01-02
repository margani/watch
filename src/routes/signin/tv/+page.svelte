<script lang="ts">
	import { onMount } from 'svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	interface Request {
		code: string;
		number: number;
		address: string;
		expiresAt: number;
		qr: { size: number; path: string };
	}
	let request = $state<Request | null>(null);
	/** Why there is no code to show. */
	let problem = $state('');
	let timer: ReturnType<typeof setTimeout> | undefined;

	async function start() {
		clearTimeout(timer);
		request = null;
		problem = '';
		const res = await fetch('/signin/tv/start', { method: 'POST' }).catch(() => null);
		if (!res?.ok) {
			problem =
				res?.status === 429
					? 'Too many codes. Wait ten minutes and try again.'
					: 'Could not get a code. Check the network.';
			return;
		}
		request = await res.json();
		timer = setTimeout(poll, 3000);
	}

	async function poll() {
		if (!request) return;
		const res = await fetch('/signin/tv/poll', { method: 'POST' }).catch(() => null);
		const state = res?.ok ? ((await res.json()) as { state: string }).state : null;
		if (state === 'approved') return location.replace(data.next);
		if (state === 'denied') problem = 'Refused on the phone.';
		else if (state === 'expired' || Date.now() > request.expiresAt) problem = 'That code ran out.';
		else {
			timer = setTimeout(poll, 3000);
			return;
		}
		request = null;
	}

	// Asked from the page, not by loading it, so a preload or a crawler makes no codes.
	onMount(() => {
		start();
		return () => clearTimeout(timer);
	});
</script>

<svelte:head><title>Sign in on a TV · Watch</title></svelte:head>

<div class="mx-auto flex max-w-3xl flex-col items-center gap-6 py-6 text-center">
	<h1 class="font-serif text-2xl font-semibold">Sign in with your phone</h1>
	{#if request}
		<div class="flex flex-col items-center gap-8 sm:flex-row sm:text-left">
			<svg
				viewBox="0 0 {request.qr.size} {request.qr.size}"
				class="size-64 shrink-0 rounded-xl"
				role="img"
				aria-label="QR code that opens the approval page"
				shape-rendering="crispEdges"
			>
				<rect width="100%" height="100%" fill="#fff" />
				<path d={request.qr.path} fill="#000" />
			</svg>
			<div class="flex flex-col gap-3">
				<p class="text-ink-2">
					Scan the code with your phone, or open <strong class="text-ink">{request.address}</strong>
					and type
				</p>
				<p class="font-mono text-4xl font-bold tracking-widest" data-testid="tv-code">
					{request.code}
				</p>
				<p class="text-ink-2">Your phone will ask for this number:</p>
				<p class="text-5xl font-bold text-accent" data-testid="tv-number">{request.number}</p>
			</div>
		</div>
		<p class="text-sm text-muted" role="status">
			Waiting for your phone. The code works for ten minutes.
		</p>
	{:else if problem}
		<p class="text-heart" role="alert">{problem}</p>
	{:else}
		<p class="text-muted" role="status">Getting a code…</p>
	{/if}
	<div class="flex flex-wrap justify-center gap-3">
		<button type="button" class="btn-primary" onclick={start}>New code</button>
		<a class="btn-ghost" href="/signin?next={encodeURIComponent(data.next)}"
			>Use email and password</a
		>
	</div>
</div>
