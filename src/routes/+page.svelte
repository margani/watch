<script lang="ts">
	import Poster from '#lib/components/Poster.svelte';
	import ProviderLogo from '#lib/components/ProviderLogo.svelte';
	import DemoNote from '#lib/components/DemoNote.svelte';
	import WatchSearch from '#lib/components/WatchSearch.svelte';
	import ListTabs from '#lib/components/ListTabs.svelte';
	import Check from '@lucide/svelte/icons/check';
	import { invalidate, invalidateAll } from '$app/navigation';
	import { tick } from 'svelte';
	import { holdToDrag } from '#lib/hold-to-drag.ts';
	import { episodeLabel, formatAirDate, newsLabel, progressLabel, titleHref } from '#lib/watch.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let clearing = $state(false);

	// The viewer's own order (#21): hold a title and drag it; Alt and the arrow keys with a keyboard.
	// A move shows at once, then the list is loaded again.
	type Row = (typeof data.titles)[number];
	const keyOf = (t: Row) => `${t.media}-${t.tmdbId}`;
	let moved = $state<Row[] | null>(null);
	let drag = $state<{ from: number; to: number; dx: number; dy: number } | null>(null);
	const placed = (list: Row[], from: number, to: number) => {
		const l = [...list];
		l.splice(to, 0, ...l.splice(from, 1));
		return l;
	};
	const shown = $derived(moved ?? data.titles);
	const titles = $derived(drag ? placed(shown, drag.from, drag.to) : shown);
	const draggedKey = $derived(drag ? keyOf(shown[drag.from]) : null);
	let moveFailed = $state(false);
	let announce = $state('');
	let listEl = $state<HTMLUListElement>();
	// Moves are sent one after another, each against the order the one before left, so a quick
	// second drag never waits and never undoes the first. The list loads again once all are saved.
	let saving: Promise<void> = Promise.resolve();
	let unsaved = 0;

	function commit(from: number, to: number) {
		if (from === to || to < 0 || to >= shown.length) return;
		moveFailed = false;
		const t = shown[from];
		moved = placed(shown, from, to);
		announce = `${t.title} moved to place ${to + 1} of ${shown.length}.`;
		unsaved++;
		saving = saving.then(async () => {
			const res = await fetch(`/api/${t.media}/${t.tmdbId}/move`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ to })
			}).catch(() => null);
			if (!res?.ok) moveFailed = true;
			if (--unsaved) return;
			await invalidateAll();
			if (!unsaved) moved = null;
		});
	}

	// A remote has neither: this makes the arrows move the focused title until it is turned off.
	// OK picks a title up and puts it down, so the arrows are free to choose one the rest of the time.
	let reordering = $state(false);
	let held = $state<string | null>(null);

	function pick(e: MouseEvent, t: Row) {
		if (!reordering) return;
		e.preventDefault();
		held = held === keyOf(t) ? null : keyOf(t);
		announce = held ? `${t.title} picked up.` : `${t.title} put down.`;
	}

	function onKey(e: KeyboardEvent, i: number, t: Row) {
		const carried = held === keyOf(t);
		const back = e.key === 'ArrowUp' || (carried && e.key === 'ArrowLeft');
		const on = e.key === 'ArrowDown' || (carried && e.key === 'ArrowRight');
		if (!(e.altKey || carried) || !(back || on)) return;
		e.preventDefault();
		const key = keyOf(t);
		// In the TV's grid, up and down move a row.
		const rows = [...(listEl?.children ?? [])] as HTMLElement[];
		const across = rows.filter((li) => li.offsetTop === rows[0].offsetTop).length || 1;
		const by = carried && (e.key === 'ArrowUp' || e.key === 'ArrowDown') ? across : 1;
		commit(i, Math.max(0, Math.min(shown.length - 1, back ? i - by : i + by)));
		// The row's link moved in the page and lost focus on the way.
		void tick().then(() => listEl?.querySelector<HTMLElement>(`[data-key="${key}"] a`)?.focus());
	}

	$effect(() => {
		if (!listEl) return;
		return holdToDrag(listEl, {
			rows: () => [...listEl!.children] as HTMLElement[],
			canStart: () => shown.length > 1,
			onMove: (from, to, dx, dy) => (drag = { from, to, dx, dy }),
			onDrop: (from, to) => {
				drag = null;
				commit(from, to);
			},
			onCancel: () => (drag = null)
		});
	});
	let emailOverride = $state<boolean | null>(null);
	const emailNews = $derived(emailOverride ?? data.emailNews);
	let saveFailed = $state(false);

	async function clearNews() {
		clearing = true;
		try {
			const res = await fetch('/api/news/seen', { method: 'POST' });
			if (res.ok) await invalidate('app:watch-news');
		} finally {
			clearing = false;
		}
	}

	// One item at a time (#49): it goes at once, and comes back if the server didn't take it.
	let seenNow = $state(new Set<number>());
	let seenFailed = $state(false);
	const news = $derived(data.news.filter((n) => !seenNow.has(n.id)));
	async function seenOne(id: number) {
		seenFailed = false;
		seenNow = new Set([...seenNow, id]);
		const res = await fetch('/api/news/seen', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ids: [id] })
		}).catch(() => null);
		if (res?.ok) await invalidate('app:watch-news');
		else {
			seenNow = new Set([...seenNow].filter((n) => n !== id));
			seenFailed = true;
		}
	}

	async function setEmail(on: boolean) {
		emailOverride = on;
		saveFailed = false;
		const res = await fetch('/api/settings', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ emailNews: on })
		}).catch(() => null);
		if (!res?.ok) {
			emailOverride = !on;
			saveFailed = true;
		}
	}
	const empty: Record<string, string> = {
		want: 'Films and series you add to watch later show up here.',
		watching: 'Series and films you are in the middle of show up here.',
		watched: 'What you have seen, with your own rating, is kept here.'
	};
</script>

<svelte:head><title>My list · Watch</title></svelte:head>

<h1 class="mb-4 font-serif text-2xl font-semibold max-sm:sr-only sm:text-3xl">Films and series</h1>

<div class="mb-3"><WatchSearch /></div>

<p class="mb-6 flex flex-wrap items-center gap-2 text-sm text-ink-2">
	{#if data.services.length}
		<span>Your services:</span>
		{#each data.services as p (p.id)}<ProviderLogo provider={p} class="size-6" />{/each}
		<a href="/services" class="text-accent hover:underline">Change</a>
	{:else}
		<a href="/services" class="text-accent hover:underline">Choose your streaming services</a>
		<span class="text-muted">to see which of them has each title.</span>
	{/if}
	{#if !data.tv}
		<span class="text-muted" aria-hidden="true">·</span>
		<a href="/import" class="text-accent hover:underline">Import from Netflix</a>
	{/if}
</p>

{#if news.length}
	<section class="mb-8 rounded-2xl bg-accent-soft p-4" aria-labelledby="news-heading">
		<div class="mb-3 flex min-h-9 items-center justify-between gap-3">
			<h2 id="news-heading" class="text-sm font-bold tracking-wide text-accent uppercase">New</h2>
			{#if news.length > 1}
				<button type="button" class="btn-ghost h-9" disabled={clearing} onclick={clearNews}
					>Mark all as seen</button
				>
			{/if}
		</div>
		<ul class="flex flex-col gap-2">
			{#each news as n (n.id)}
				<li class="flex items-center gap-3">
					<a href={titleHref(n)} class="group flex min-w-0 flex-1 items-center gap-3">
						<Poster
							title={n.title}
							path={n.posterPath}
							size="w185"
							showTitle={false}
							class="w-10 shrink-0"
						/>
						<div class="min-w-0">
							<p class="text-lg font-semibold group-hover:text-accent">{n.title}</p>
							<p class="text-ink-2">
								{newsLabel(n)}{#if n.airDate},<span class="whitespace-nowrap"
										>&nbsp;{formatAirDate(n.airDate)}</span
									>{/if}
							</p>
						</div>
					</a>
					<button
						type="button"
						class="btn-ghost h-9 shrink-0 gap-1.5 px-3"
						aria-label="Seen: {n.title}, {newsLabel(n)}"
						onclick={() => seenOne(n.id)}><Check class="size-4" aria-hidden="true" />Seen</button
					>
				</li>
			{/each}
		</ul>
		{#if seenFailed}<p class="mt-2 text-sm text-heart" role="alert">
				Could not save that, try again.
			</p>{/if}
	</section>
{/if}

<ListTabs current={data.tab} counts={data.counts} lists={data.lists} />

<p class="sr-only" id="order-help">
	Hold a title, then drag it to put it in your own order. With a keyboard: Alt and the arrow keys.
</p>
<p class="sr-only" aria-live="polite">{announce}</p>
{#if moveFailed}<p class="mt-3 text-sm text-heart" role="alert">
		Could not move it, try again.
	</p>{/if}

{#if !titles.length}
	<div class="flex flex-col items-center gap-2 card px-6 py-16 text-center">
		<p class="font-serif text-lg font-semibold">Nothing here yet</p>
		<p class="max-w-sm text-sm text-ink-2">{empty[data.tab]}</p>
	</div>
{:else}
	{#if data.tv && titles.length > 1}
		<button
			type="button"
			class="btn-ghost mt-2 mb-3 h-11 aria-pressed:bg-accent aria-pressed:text-accent-ink"
			aria-pressed={reordering}
			onclick={() => {
				reordering = !reordering;
				held = null;
			}}>Change order</button
		>
		{#if reordering}<p class="mt-1 mb-4 text-sm text-ink-2">
				Go to a title and press OK to pick it up, move it with the arrows, and press OK again.
			</p>{/if}
	{/if}
	<!-- One title a row, with room for the details (the owner chose the Editorial design, #1). -->
	<!-- Hold a title to lift it, then drag it to its place (#21). -->
	<ul
		class="grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-3 tv:grid-cols-6 tv:gap-x-4"
		bind:this={listEl}
		aria-describedby="order-help"
	>
		{#each titles as t, i (keyOf(t))}
			<li
				data-key={keyOf(t)}
				data-held={held === keyOf(t) || undefined}
				class="relative border-b border-line bg-bg select-none [-webkit-touch-callout:none] tv:border-b-0 {draggedKey ===
				keyOf(t)
					? 'z-10 rounded-2xl shadow-xl ring-1 ring-line'
					: ''}"
				style={draggedKey === keyOf(t) && drag
					? `transform: translate(${drag.dx}px, ${drag.dy}px) scale(1.02)`
					: undefined}
			>
				<a
					href={titleHref(t)}
					class="group flex min-w-0 items-center gap-4 py-4 tv:h-full tv:flex-col tv:items-stretch tv:gap-2 tv:rounded-2xl tv:px-2"
					draggable="false"
					onclick={(e) => pick(e, t)}
					onkeydown={(e) => onKey(e, i, t)}
				>
					<Poster
						title={t.title}
						path={t.posterPath}
						size="w185"
						showTitle={false}
						class="w-16 shrink-0 group-hover:ring-2 group-hover:ring-accent tv:w-full"
					/>
					<div class="min-w-0 flex-1 tv:flex-none">
						<h2 class="line-clamp-2 text-lg leading-snug font-semibold group-hover:text-accent">
							{t.title}
						</h2>
						<p class="mt-0.5 text-sm text-ink-2">
							{t.media === 'tv' ? 'Series' : 'Film'}{#if t.year}&nbsp;· {t.year}{/if}{#if t.rating}&nbsp;·
								yours {t.rating}/10{/if}{#if t.imdb}&nbsp;· IMDb {t.imdb.rating.toFixed(1)}{/if}
						</p>
						{#if t.media === 'tv' && t.seenEpisodes}
							<p class="mt-0.5 text-sm text-ink-2">
								{progressLabel(t.seenEpisodes, t.episodes)} watched
							</p>
						{/if}
						{#if data.tab === 'watching' && t.nextEpisode}
							<p class="mt-0.5 text-sm text-ink-2">
								Next: {episodeLabel(t.nextEpisode)}{#if t.nextEpisode.airDate},<span
										class="whitespace-nowrap">&nbsp;{formatAirDate(t.nextEpisode.airDate)}</span
									>{/if}
							</p>
						{/if}
						{#if t.onMine.length}
							<div
								class="mt-1.5 flex items-center gap-1"
								role="group"
								aria-label="On your services"
							>
								{#each t.onMine as p (p.id)}<ProviderLogo provider={p} class="size-6" />{/each}
							</div>
						{/if}
					</div>
				</a>
			</li>
		{/each}
	</ul>
{/if}

<label class="mt-10 flex items-start gap-2 text-sm text-ink-2">
	<input
		type="checkbox"
		class="mt-0.5 size-4 accent-[var(--accent)]"
		checked={emailNews}
		onchange={(e) => setEmail((e.currentTarget as HTMLInputElement).checked)}
	/>
	<span
		>Email me when a series I am watching has a new episode, or a film I want to watch comes out.
		{#if saveFailed}<span class="text-heart" role="alert">Could not save, try again.</span
			>{/if}</span
	>
</label>

<DemoNote demo={data.demo} />
