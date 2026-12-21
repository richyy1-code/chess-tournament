import { useEffect, useRef, useState } from 'react';
import { Handshake, Trophy } from 'lucide-react';
import type { Outcome } from './outcome.ts';


const COLORS = ['#2c5b4a', '#a87326', '#d9b26a', '#1e1b17', '#b5453a', '#fffcf6'];

/** Paper confetti that bursts from both lower corners and falls; about three seconds, then gone. */
export function Confetti() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = ref.current;
    const c = canvas?.getContext('2d');
    if (!canvas || !c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
    };
    resize();
    window.addEventListener('resize', resize);
    const W = () => canvas.width / dpr;
    const H = () => canvas.height / dpr;
    const bits = Array.from({ length: 160 }, (_, i) => {
      const left = i % 2 === 0;
      const angle = (left ? -60 : -120) + (Math.random() - 0.5) * 50;
      const speed = 9 + Math.random() * 9;
      return {
        x: left ? W() * 0.05 : W() * 0.95,
        y: H() * 0.9,
        vx: Math.cos((angle * Math.PI) / 180) * speed,
        vy: Math.sin((angle * Math.PI) / 180) * speed,
        w: 6 + Math.random() * 6,
        h: 3 + Math.random() * 4,
        rot: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.3,
        wobble: Math.random() * Math.PI * 2,
        color: COLORS[i % COLORS.length]!,
        delay: Math.floor(Math.random() * 12),
      };
    });
    let frame = 0;
    let raf = 0;
    const tick = () => {
      frame++;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, W(), H());
      const fade = Math.max(0, Math.min(1, (200 - frame) / 40));
      for (const b of bits) {
        if (frame < b.delay) continue;
        b.vy += 0.25;
        b.vx *= 0.985;
        b.vy *= 0.985;
        b.wobble += 0.12;
        b.x += b.vx + Math.sin(b.wobble) * 0.6;
        b.y += b.vy;
        b.rot += b.spin;
        c.save();
        c.globalAlpha = fade;
        c.translate(b.x, b.y);
        c.rotate(b.rot);
        c.scale(1, Math.cos(b.wobble)); // the flutter of a paper strip turning over
        c.fillStyle = b.color;
        c.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
        c.restore();
      }
      if (frame < 200) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, []);
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-50 h-full w-full" />;
}

/**
 * The card that lands on the board when a game you're watching or playing
 * finishes. Tap it (or wait) to see the final position again.
 */
export function GameOverCard({ outcome, title, detail, onClose }: { outcome: Outcome; title: string; detail: string; onClose: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const t = setTimeout(() => setLeaving(true), outcome === 'win' ? 6000 : 4500);
    return () => clearTimeout(t);
  }, [outcome]);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => close.current(), 300);
    return () => clearTimeout(t);
  }, [leaving]);

  const tone =
    outcome === 'win' ? 'border-brass/60 bg-surface text-ink' : outcome === 'loss' ? 'border-line bg-surface text-ink-soft' : 'border-line bg-surface text-ink';
  return (
    <button
      type="button"
      onClick={() => setLeaving(true)}
      className={`game-over absolute inset-0 z-20 flex items-center justify-center bg-ink/25 ${leaving ? 'game-over-leave' : ''}`}
      aria-label={`${title}. ${detail} Tap to see the board.`}
    >
      <span role="status" className={`game-over-card flex w-[min(80%,20rem)] flex-col items-center gap-2 rounded-2xl border-2 p-6 text-center shadow-xl ${tone}`}>
        {outcome === 'win' ? (
          <Trophy className="trophy size-12 text-brass" aria-hidden />
        ) : outcome === 'draw' ? (
          <Handshake className="size-10 text-accent" aria-hidden />
        ) : null}
        <span className="font-display text-3xl font-semibold">{title}</span>
        <span className="text-sm text-muted">{detail}</span>
      </span>
    </button>
  );
}
