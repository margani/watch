// Moving around with a TV remote (#81): arrows move a visible focus, OK is Enter, Back is the
// browser's. Runs only in TV mode. A component that uses an arrow itself calls preventDefault.
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { nextBox, type Box, type Direction } from './spatial';

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';
const ARROWS: Record<string, Direction> = {
	ArrowUp: 'up',
	ArrowDown: 'down',
	ArrowLeft: 'left',
	ArrowRight: 'right'
};
const TEXT = /^(text|search|email|password|url|tel|number)$/;
const STORE = 'tv-focus';

const isText = (el: Element): el is HTMLInputElement | HTMLTextAreaElement =>
	el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT.test(el.type));

function usable(el: HTMLElement): boolean {
	if (el.tabIndex < 0 || el.matches(':disabled') || el.closest('[inert]')) return false;
	if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) return false;
	const box = el.getBoundingClientRect();
	// A 1px box is there for screen readers only.
	return box.width > 1 && box.height > 1;
}

// Workers' types give Element an `append` of their own, so ParentNode does not fit here.
const candidates = (within: Element = document.body) =>
	[...within.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(usable);

/** Where something is on the page, not the screen; the sticky header is at the page's top. */
function place(el: Element): Box {
	const b = el.getBoundingClientRect();
	const y = el.closest('header') ? 0 : scrollY;
	return { left: b.left, right: b.right, top: b.top + y, bottom: b.bottom + y };
}

function focus(el: HTMLElement) {
	el.focus({ preventScroll: true });
	if (el.closest('header')) scrollTo({ top: 0 });
	else el.scrollIntoView({ block: 'center', inline: 'nearest' });
}

/** A way to find the same thing again after the page was drawn anew. */
function describe(el: HTMLElement): { key: string; nth: number } {
	const key = keyOnly(el);
	const same = candidates().filter((c) => keyOnly(c) === key);
	return { key, nth: Math.max(0, same.indexOf(el)) };
}
function keyOnly(el: HTMLElement): string {
	return [
		el.tagName,
		el.getAttribute('href') ?? el.getAttribute('name') ?? '',
		el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 60) ?? ''
	].join('|');
}

const saved = (): Record<string, { key: string; nth: number }> => {
	try {
		return JSON.parse(sessionStorage.getItem(STORE) ?? '{}');
	} catch {
		return {};
	}
};

const here = () => location.pathname + location.search;

/**
 * Makes Back close something opened over the page, which is what a remote has instead of Escape:
 * opening adds a history entry. Returns what to call when it closes some other way.
 */
export function backCloses(close: () => void): () => void {
	let open = true;
	void goto(location.href, { state: { tvLayer: true }, shallow: true });
	const done = () => {
		open = false;
		removeEventListener('popstate', pop);
	};
	const pop = () => {
		done();
		close();
	};
	addEventListener('popstate', pop);
	return () => {
		if (!open) return;
		done();
		if (page.state.tvLayer) history.back();
	};
}

export function startTvNav() {
	/** The last focused element and where it was, for when it is disabled or gone. */
	let last: HTMLElement | null = null;
	let lastBox: Box | null = null;
	let wanted = 0;
	let rescuing: ReturnType<typeof setTimeout> | undefined;

	function remember(e: FocusEvent) {
		const el = e.target as HTMLElement;
		// SvelteKit focuses the body after a navigation, which would replace the saved place.
		if (el === document.body || !el.matches?.(FOCUSABLE)) return;
		last = el;
		lastBox = place(el);
		// A menu left behind closes: Back is for pages, and a remote has no Escape.
		for (const d of document.querySelectorAll<HTMLDetailsElement>('details[data-popover][open]')) {
			if (!d.contains(el)) d.open = false;
		}
		try {
			sessionStorage.setItem(STORE, JSON.stringify({ ...saved(), [here()]: describe(el) }));
		} catch {
			// Storage blocked: Back starts at the top of the page.
		}
	}

	const visible = (el: Element) => !el.checkVisibility || el.checkVisibility();
	const lost = () => document.activeElement === document.body && !!last;

	/** What is nearest to where the focus was, when that has gone. */
	function nearest(): HTMLElement | undefined {
		// A closed menu keeps its button.
		const menu = last?.closest('details[data-popover]:not([open])')?.querySelector('summary');
		if (menu) return menu;
		const centre = (b: Box) => [(b.left + b.right) / 2, (b.top + b.bottom) / 2];
		const [x, y] = centre(lastBox!);
		const away = (el: Element) => {
			const [ex, ey] = centre(place(el));
			return Math.hypot(ex - x, ey - y);
		};
		const main = document.querySelector('main') ?? document.body;
		return candidates(main)
			.filter((el) => !isText(el))
			.sort((a, b) => away(a) - away(b))[0];
	}

	// Saving disables a button and removing takes one away: either drops the focus, and a remote
	// would be left with nothing ringed. A disabled one is waited for before settling on another.
	function rescue(patient: boolean) {
		clearTimeout(rescuing);
		if (!lost()) return;
		if (last!.isConnected && usable(last!)) return last!.focus({ preventScroll: true });
		if (patient && last!.isConnected && visible(last!) && last!.matches(':disabled')) {
			rescuing = setTimeout(() => rescue(false), 1500);
			return;
		}
		const next = nearest();
		if (next) focus(next);
	}

	const changed = new MutationObserver(() => {
		if (!lost()) return;
		clearTimeout(rescuing);
		rescuing = setTimeout(() => rescue(true), 100);
	});
	changed.observe(document.body, {
		subtree: true,
		childList: true,
		attributeFilter: ['disabled', 'open', 'hidden']
	});

	function move(direction: Direction, from: HTMLElement | null) {
		const box = from ? place(from) : lastBox;
		if (!box) return void start();
		const popover = from?.closest('details[data-popover][open]');
		const pick = (list: HTMLElement[]) => {
			const others = list.filter((el) => el !== from);
			return others[nextBox(box, others.map(place), direction)];
		};
		const to = (popover && pick(candidates(popover))) || pick(candidates());
		const vertical = direction === 'up' || direction === 'down';
		const far =
			to &&
			vertical &&
			Math.max(place(to).top - box.bottom, box.top - place(to).bottom) > innerHeight * 0.8;
		const more =
			direction === 'down'
				? scrollY + innerHeight < document.documentElement.scrollHeight - 1
				: scrollY > 0;
		// Nothing near: scroll, so text between and below the controls can be read.
		if (to && !(far && more)) focus(to);
		else if (vertical) scrollBy(0, (direction === 'down' ? 1 : -1) * innerHeight * 0.6);
	}

	/** The page's first stop; never a text field, which would open the TV's keyboard. */
	function start() {
		const main = document.querySelector('main') ?? document.body;
		const marked = main.querySelector<HTMLElement>('[data-tv-start]');
		const first = marked ?? candidates(main).find((el) => !isText(el));
		first?.focus({ preventScroll: true });
		// On a small screen the first stop can be below the fold.
		first?.scrollIntoView({ block: 'nearest' });
	}

	function keydown(e: KeyboardEvent) {
		wanted++;
		if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
		const el =
			document.activeElement instanceof HTMLElement && document.activeElement !== document.body
				? document.activeElement
				: null;
		if (e.key === 'Enter') {
			// Enter does neither of these by itself.
			if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
				e.preventDefault();
				el.click();
			} else if (el instanceof HTMLSelectElement) {
				e.preventDefault();
				el.showPicker?.();
			}
			return;
		}
		const direction = ARROWS[e.key];
		if (!direction) return;
		if (el && isText(el) && (direction === 'left' || direction === 'right')) {
			// Leave only from the end of the text; email and number have no caret to ask.
			const at = direction === 'left' ? 0 : el.value.length;
			if (el.value && (el.selectionStart !== at || el.selectionEnd !== at)) return;
		}
		// A box wider than its place scrolls before the focus leaves it.
		if (el?.hasAttribute('data-tv-scroll') && (direction === 'left' || direction === 'right')) {
			const room =
				direction === 'left' ? el.scrollLeft : el.scrollWidth - el.clientWidth - el.scrollLeft;
			if (room > 1) {
				e.preventDefault();
				el.scrollBy({ left: (direction === 'left' ? -1 : 1) * el.clientWidth * 0.6 });
				return;
			}
		}
		// Also keeps an arrow from changing a select's value, which would save it.
		e.preventDefault();
		move(direction, el);
	}

	const menus = new Map<HTMLDetailsElement, () => void>();
	function toggled(e: Event) {
		const d = e.target as HTMLDetailsElement;
		if (!d.matches('details[data-popover]')) return;
		if (!d.open) {
			// The browser drops the focus from a closed menu's entry only later, with nothing to
			// hear it by (choosing a theme), so it is moved to the menu's button here.
			if (d.contains(document.activeElement) || (lost() && d.contains(last))) {
				d.querySelector('summary')?.focus({ preventScroll: true });
			}
			menus.get(d)?.();
			menus.delete(d);
			return;
		}
		menus.set(
			d,
			backCloses(() => {
				d.open = false;
				d.querySelector('summary')?.focus();
			})
		);
	}

	// A link in an open menu would leave the menu's history entry behind, and Back would then show
	// the old address over the new page. So the entry is dropped first, then the link is followed.
	function followed(e: MouseEvent) {
		const a = (e.target as Element).closest?.('details[data-popover] a[href]');
		if (!(a instanceof HTMLAnchorElement) || !page.state.tvLayer) return;
		e.preventDefault();
		const href = a.href;
		addEventListener('popstate', () => setTimeout(() => void goto(href)), { once: true });
		a.closest('details')!.open = false;
		menus.get(a.closest('details')!)?.();
		menus.delete(a.closest('details')!);
	}

	document.addEventListener('click', followed, true);
	document.addEventListener('toggle', toggled, true);
	document.addEventListener('focusin', remember);
	addEventListener('keydown', keydown);

	return {
		/**
		 * After moving to another page or back: to what was focused there, waiting a moment for rows
		 * that load late; any key the viewer presses ends the wait.
		 */
		arrive(back: boolean, samePage: boolean) {
			if (samePage && !back) return;
			// What was focused belongs to the page left behind.
			last = null;
			const target = back ? saved()[here()] : undefined;
			const mine = ++wanted;
			const until = performance.now() + (target ? 1500 : 0);
			const attempt = () => {
				if (mine !== wanted) return;
				const found = target && candidates().filter((c) => keyOnly(c) === target.key)[target.nth];
				if (found) focus(found);
				else if (performance.now() < until) requestAnimationFrame(attempt);
				else start();
			};
			requestAnimationFrame(attempt);
		},
		stop() {
			changed.disconnect();
			clearTimeout(rescuing);
			document.removeEventListener('click', followed, true);
			document.removeEventListener('toggle', toggled, true);
			document.removeEventListener('focusin', remember);
			removeEventListener('keydown', keydown);
		}
	};
}
