import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ChevronDown, Gavel, ShieldAlert, ShieldCheck, Swords } from 'lucide-react';
import { api, errorText } from '../../lib/api.ts';
import { btn, btnDanger, btnPrimary, input } from '../../components/ui.ts';
import { usePulse } from '../../components/motion.tsx';
import { useSession } from '../authentication/auth.tsx';
import { moveNo, pct, type Appeal, type Report, type ReportStatus, type Risk } from './types.ts';

const RISK_TONE: Record<Risk, string> = {
  high: 'border-rose-400/40 bg-rose-500/15 text-rose-200',
  medium: 'border-amber-400/40 bg-amber-400/10 text-amber-200',
  low: 'text-zinc-300',
};
const STATUS_TONE: Record<ReportStatus, string> = {
  open: 'border-fuchsia-400/30 bg-fuchsia-400/10 text-fuchsia-200',
  reviewing: 'border-sky-400/30 bg-sky-400/10 text-sky-200',
  upheld: 'border-rose-400/30 bg-rose-400/10 text-rose-200',
  dismissed: 'text-zinc-400',
};

/** Fair-play review for admins: flagged games, decisions and appeals. */
export function FairPlayAdmin() {
  const s = useSession();
  const [reports, setReports] = useState<Report[] | null>(null);
  const [appeals, setAppeals] = useState<Appeal[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [showDecided, setShowDecided] = useState(false);

  const load = useCallback(() => {
    api<Report[]>('/api/admin/fair-play/reports', { token: s.token }).then(setReports).catch(() => setReports([]));
    api<Appeal[]>('/api/admin/fair-play/appeals', { token: s.token }).then(setAppeals).catch(() => setAppeals([]));
  }, [s.token]);
  useEffect(load, [load]);

  const pending = appeals.filter((a) => !a.decision);
  const undecided = (r: Report) => r.status === 'open' || r.status === 'reviewing';
  const openCount = reports?.filter(undecided).length ?? 0;
  const decidedCount = (reports?.length ?? 0) - openCount;
  // Keep the list short: decided reports stay hidden unless asked for, or
  // unless one is opened from an appeal or was just decided here.
  const shown = reports?.filter((r) => showDecided || undecided(r) || r.id === open);

  return (
    <section aria-labelledby="fp-title" className="mt-10">
      <div className="flex items-center gap-3">
        <h2 id="fp-title" className="text-2xl font-semibold tracking-tight">Fair play</h2>
        {openCount > 0 && <span className="chip border-fuchsia-400/30 bg-fuchsia-400/10 text-fuchsia-200">{openCount} to review</span>}
      </div>
      <p className="mt-1 text-sm text-zinc-400">
        Finished tournament games are checked with Stockfish. A flag is a lead, not proof: look at the game before deciding.
      </p>

      {pending.length > 0 && (
        <ul className="mt-4 grid gap-3">
          {pending.map((a) => (
            <AppealCard key={a.id} appeal={a} report={reports?.find((r) => r.id === a.reportId)} onDone={load} onShow={() => setOpen(a.reportId)} />
          ))}
        </ul>
      )}

      <ul className="stagger mt-4 grid gap-3">
        {reports === null && [0, 1].map((i) => <li key={i} className="card h-20 animate-pulse" />)}
        {shown?.map((r, i) => (
          <ReportCard
            key={r.id}
            i={i}
            report={r}
            expanded={open === r.id}
            onToggle={() => setOpen((x) => (x === r.id ? null : r.id))}
            onDecided={(status, reason) => {
              setReports((list) => list?.map((x) => (x.id === r.id ? { ...x, status, decisionReason: reason } : x)) ?? null);
            }}
          />
        ))}
        {reports && openCount === 0 && (
          <li className="card flex items-center gap-3 p-4 text-zinc-400"><ShieldCheck className="size-5 text-emerald-300" aria-hidden /> Nothing waiting for review.</li>
        )}
      </ul>
      {decidedCount > 0 && (
        <button type="button" className={`${btn} mt-3`} aria-expanded={showDecided} onClick={() => setShowDecided((x) => !x)}>
          <ChevronDown className={`size-4 transition-transform duration-300 ${showDecided ? 'rotate-180' : ''}`} aria-hidden />
          {showDecided ? 'Hide decided' : `Show decided (${decidedCount})`}
        </button>
      )}
    </section>
  );
}

function ReportCard({ report: r, i, expanded, onToggle, onDecided }: {
  report: Report; i: number; expanded: boolean; onToggle: () => void; onDecided: (s: ReportStatus, reason: string) => void;
}) {
  const s = useSession();
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { pulse, className: pulseClass, key } = usePulse();
  const ev = r.evidence;
  const undecided = r.status === 'open' || r.status === 'reviewing';
  const name = r.username ?? 'Player';

  async function decide(action: 'dismiss' | 'uphold') {
    if (reason.trim().length < 3) {
      setErr('Add a reason (at least 3 characters) for the audit log first.');
      return;
    }
    setBusy(true);
    setErr(null);
    const previous = r.status;
    // Optimistic: show the decision at once, roll back if the server refuses.
    onDecided(action === 'dismiss' ? 'dismissed' : 'upheld', reason.trim());
    try {
      await api(`/api/admin/fair-play/reports/${r.id}/${action}`, { method: 'POST', token: s.token, body: { reason: reason.trim() } });
      pulse();
      setConfirm(false);
    } catch (e) {
      onDecided(previous, r.decisionReason ?? '');
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li key={key} style={{ '--i': i } as React.CSSProperties} className={`card overflow-hidden ${pulseClass}`}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={`fp-${r.id}`}
        onClick={onToggle}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 p-4 text-left transition hover:bg-white/[0.03]"
      >
        <ShieldAlert className={`size-5 shrink-0 ${r.riskLevel === 'high' ? 'text-rose-300' : 'text-amber-300'}`} aria-hidden />
        <span className="font-semibold">{name}</span>
        <span className={`chip ${RISK_TONE[r.riskLevel]}`}>{r.riskLevel} risk</span>
        <span className={`chip ${STATUS_TONE[r.status]}`}>{r.status}</span>
        <span className="ml-auto flex items-center gap-4 text-sm tabular-nums text-zinc-300">
          <span title="Moves that matched the engine's first choice"><b className="text-zinc-100">{pct(ev.matchRate ?? 0)}</b> match</span>
          <span title="Average centipawn loss"><b className="text-zinc-100">{ev.acpl ?? 0}</b> ACPL</span>
          <ChevronDown className={`size-4 transition-transform duration-300 ${expanded ? 'rotate-180' : ''}`} aria-hidden />
        </span>
        <span className="basis-full text-sm text-zinc-400">
          {r.tournamentName} · {r.roundType === 'league' ? `League round ${r.roundNumber}` : `Knockout round ${r.roundNumber}`} {ev.side && <> · played {ev.side}</>}
        </span>
      </button>

      <div id={`fp-${r.id}`} className="expand" data-open={expanded}>
        <div className="min-h-0">
          <div className="border-t border-white/10 p-4">
            <p className="text-sm text-zinc-400">
              {ev.analysedMoves} moves analysed at depth {ev.depth}. The bar for a {r.riskLevel} flag is {pct(ev.thresholds?.matchRate ?? 0)} match
              and at most {ev.thresholds?.acpl} ACPL. Openings, forced moves and already-won positions aren't counted.
            </p>
            <ol aria-label="Moves compared with the engine" className="mt-3 flex flex-wrap gap-1.5">
              {ev.moves?.map((m) => {
                const same = m.played === m.best;
                return (
                  <li
                    key={m.ply}
                    title={same ? 'Engine’s first choice' : `Engine preferred ${m.best}, lost ${m.loss} cp`}
                    className={`rounded-lg border px-2 py-1 font-mono text-xs ${same ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200' : m.loss >= 100 ? 'border-rose-400/30 bg-rose-400/10 text-rose-200' : 'border-white/10 bg-white/5 text-zinc-300'}`}
                  >
                    {moveNo(m.ply)} {m.played}
                  </li>
                );
              })}
            </ol>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Link to={`/games/${r.gameId}`} className={btn}><Swords className="size-4" aria-hidden /> Open game</Link>
              {!undecided && r.decisionReason && <p className="text-sm text-zinc-400">Decision: {r.decisionReason}</p>}
            </div>
            {undecided && (
              <div className="mt-4 flex flex-col gap-3">
                <input aria-label={`Reason for the decision on ${name}`} placeholder="Reason (audit log, shown to the player if upheld)" className={input} value={reason} onChange={(e) => setReason(e.target.value)} />
                {confirm ? (
                  <div className="reveal flex flex-wrap items-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3">
                    <p className="mr-auto text-sm text-rose-100">Disqualify {name} from {r.tournamentName}? Unplayed games and knockout matches go to their opponents.</p>
                    <button className={btnDanger} disabled={busy} onClick={() => decide('uphold')}><Gavel className="size-4" aria-hidden /> Disqualify</button>
                    <button className={btn} disabled={busy} onClick={() => setConfirm(false)}>Back</button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button className={btn} disabled={busy} onClick={() => decide('dismiss')}><ShieldCheck className="size-4" aria-hidden /> Dismiss</button>
                    <button className={btnDanger} disabled={busy} onClick={() => setConfirm(true)}><Gavel className="size-4" aria-hidden /> Uphold…</button>
                  </div>
                )}
              </div>
            )}
            {err && <p role="alert" className="mt-2 text-sm text-rose-300">{err}</p>}
          </div>
        </div>
      </div>
    </li>
  );
}

function AppealCard({ appeal: a, report, onDone, onShow }: { appeal: Appeal; report?: Report; onDone: () => void; onShow: () => void }) {
  const s = useSession();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function decide(grant: boolean) {
    if (reason.trim().length < 3) {
      setErr('Add a reason (at least 3 characters) first.');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/admin/fair-play/appeals/${a.id}/decide`, { method: 'POST', token: s.token, body: { grant, reason: reason.trim() } });
      onDone();
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  }

  return (
    <li className="card spotlight p-4">
      <p className="text-sm text-zinc-400">
        Appeal from <b className="text-zinc-100">{a.username ?? 'a player'}</b>
        {report && <> · {report.tournamentName}</>}
        {' · '}
        <button type="button" className="text-fuchsia-200 underline-offset-2 hover:underline" onClick={onShow}>show report</button>
      </p>
      <blockquote className="mt-2 border-l-2 border-fuchsia-400/50 pl-3 text-zinc-100">{a.statement}</blockquote>
      <div className="mt-3 flex flex-wrap gap-2">
        <input aria-label="Reason for the appeal decision" placeholder="Reason (shown to the player)" className={`${input} max-w-md flex-1`} value={reason} onChange={(e) => setReason(e.target.value)} />
        <button className={btnPrimary} disabled={busy} onClick={() => decide(true)}>Grant</button>
        <button className={btn} disabled={busy} onClick={() => decide(false)}>Deny</button>
      </div>
      {err && <p role="alert" className="mt-2 text-sm text-rose-300">{err}</p>}
    </li>
  );
}
