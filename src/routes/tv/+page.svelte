<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Sign in a TV · Watch</title></svelte:head>

<div class="mx-auto flex max-w-md flex-col gap-4 py-6">
	<h1 class="font-serif text-2xl font-semibold">Sign in a TV</h1>
	{#if form?.message}
		<p class="rounded-xl bg-heart/10 px-3 py-2 text-sm text-heart" role="alert">{form.message}</p>
	{/if}
	{#if form?.done === 'approved'}
		<p role="status">Done. The TV signs in within a few seconds.</p>
		<a class="btn-ghost self-start" href="/">Back to my list</a>
	{:else if form?.done === 'denied'}
		<p role="status">Refused. Nothing was signed in.</p>
		<a class="btn-ghost self-start" href="/">Back to my list</a>
	{:else if data.request && data.code}
		<div class="flex flex-col gap-4 card p-5">
			<p>
				A TV asks to use your account <strong class="break-all">{data.email}</strong>. It will see
				and change everything on it.
			</p>
			<dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
				<dt class="text-muted">Code</dt>
				<dd class="font-mono">{data.shown}</dd>
				<dt class="text-muted">Device</dt>
				<dd>{data.request.device}</dd>
				{#if data.request.place}
					<dt class="text-muted">Near</dt>
					<dd>{data.request.place}</dd>
				{/if}
				<dt class="text-muted">Asked</dt>
				<dd>
					{data.request.minutes < 1 ? 'just now' : `${data.request.minutes} min ago`}
				</dd>
			</dl>
			{#if data.request.otherNetwork}
				<p class="rounded-xl bg-accent-soft px-3 py-2 text-sm">
					The TV is on a different network from this phone.
				</p>
			{/if}
			<p class="text-sm font-semibold">
				Only continue if you are in front of this TV. If someone sent you this link or code, tap No.
			</p>
			<form
				method="POST"
				action="?code={data.code}&/approve"
				class="flex flex-col gap-3"
				use:enhance
			>
				<input type="hidden" name="code" value={data.code} />
				<label class="flex flex-col gap-1.5 text-sm font-medium">
					Number shown on the TV
					<input
						class="field text-2xl"
						name="number"
						inputmode="numeric"
						pattern="[0-9]{'{2}'}"
						maxlength="2"
						autocomplete="off"
						required
					/>
				</label>
				<button class="btn-primary w-full">Yes, sign in the TV</button>
			</form>
			<form method="POST" action="?code={data.code}&/deny" use:enhance>
				<input type="hidden" name="code" value={data.code} />
				<button class="btn-ghost w-full">No</button>
			</form>
		</div>
	{:else}
		{#if data.unknown}
			<p class="text-sm text-heart" role="alert">
				No TV is waiting with that code. Get a new one on the TV.
			</p>
		{/if}
		<form method="GET" class="flex flex-col gap-3 card p-5" data-sveltekit-reload>
			<label class="flex flex-col gap-1.5 text-sm font-medium">
				Code shown on the TV
				<input
					class="field text-2xl uppercase"
					name="code"
					autocomplete="off"
					autocapitalize="characters"
					maxlength="9"
					required
				/>
			</label>
			<button class="btn-primary w-full">Continue</button>
		</form>
	{/if}
</div>
