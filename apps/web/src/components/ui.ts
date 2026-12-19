const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/** Secondary action. Large enough to hit easily (Fitts's law). */
export const btn =
  `inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-medium text-ink transition duration-150 hover:border-ink/25 hover:bg-paper active:translate-y-px disabled:pointer-events-none disabled:opacity-40 ${focus}`;

/** The one main action on a screen. */
export const btnPrimary =
  `inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-accent px-5 text-sm font-semibold text-paper shadow-[0_1px_0_0_rgb(0_0_0/0.25)] transition duration-150 hover:bg-accent-strong active:translate-y-px disabled:pointer-events-none disabled:opacity-50 ${focus}`;

export const btnDanger =
  `inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-rose-300 bg-rose-50 px-4 text-sm font-semibold text-rose-800 transition duration-150 hover:bg-rose-100 active:translate-y-px ${focus}`;

export const input =
  `w-full rounded-lg border border-line bg-surface px-3.5 py-2.5 text-base text-ink placeholder:text-muted transition focus:border-accent ${focus}`;

export const label = 'flex flex-col gap-1.5 text-sm font-medium text-ink-soft';
