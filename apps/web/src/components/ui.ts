const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-400';

/** Secondary action. Large enough to hit easily (Fitts's law). */
export const btn =
  `inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 text-sm font-medium text-zinc-100 transition duration-200 hover:bg-white/10 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40 ${focus}`;

/** The one main action on a screen. */
export const btnPrimary =
  `inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-linear-to-r from-violet-500 via-fuchsia-500 to-pink-500 px-5 text-sm font-semibold text-white shadow-lg shadow-fuchsia-500/25 transition duration-200 hover:shadow-fuchsia-500/40 hover:brightness-110 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 ${focus}`;

export const btnDanger =
  `inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 text-sm font-semibold text-rose-200 transition duration-200 hover:bg-rose-500/25 active:scale-[0.97] ${focus}`;

export const input =
  `w-full rounded-xl border border-white/10 bg-white/5 px-3.5 py-2.5 text-base text-zinc-100 placeholder:text-zinc-500 transition focus:border-fuchsia-400/60 focus:bg-white/[0.07] ${focus}`;

export const label = 'flex flex-col gap-1.5 text-sm text-zinc-300';
