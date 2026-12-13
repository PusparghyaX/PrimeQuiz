import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import Aurora from './reactbits/Aurora';
import BlurText from './reactbits/BlurText';
import { BOOT_EXIT_MS, bootWaitMs } from '../utils/bootTiming';

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

/**
 * Opening screen — React Bits Aurora backdrop + BlurText wordmark.
 * Rendered as an overlay above the app (see BootOverlay).
 */
export function BootLoadingScreen({
  status = 'Preparing your assessments...',
  exiting = false,
}: {
  status?: string;
  exiting?: boolean;
}) {
  const reducedMotion = usePrefersReducedMotion();

  return (
    <div
      className={`fixed inset-0 z-[300] overflow-hidden bg-[#03211c] select-none transition-opacity ease-out ${
        exiting ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
      style={{ transitionDuration: `${reducedMotion ? 0 : BOOT_EXIT_MS}ms` }}
      role="status"
      aria-live="polite"
      aria-busy={!exiting}
      aria-hidden={exiting}
      aria-label={status}
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(ellipse_80%_55%_at_50%_38%,rgba(13,148,136,0.35),transparent_70%)]"
      />
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[62dvh] opacity-80">
        <Aurora
          colorStops={['#0d9488', '#34d399', '#0f766e']}
          amplitude={0.9}
          blend={0.55}
          speed={0.7}
          mouseInteraction={false}
        />
      </div>
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[#03211c] to-transparent"
      />

      <div className="relative z-10 flex min-h-dvh flex-col items-center justify-center px-6 text-center">
        <motion.div
          initial={reducedMotion ? false : { opacity: 0, scale: 0.7, y: 14 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 260, damping: 19 }}
          className="mb-6 h-20 w-20 overflow-hidden rounded-[22px] shadow-[0_18px_45px_-12px_rgba(99,102,241,0.65)] ring-1 ring-white/25"
          aria-hidden="true"
        >
          <img src="/icon.svg" alt="" className="h-full w-full object-cover" draggable={false} />
        </motion.div>

        {reducedMotion ? (
          <h1 className="text-5xl font-extrabold tracking-tight text-white">
            Prime<span className="text-teal-300">Quiz</span>
          </h1>
        ) : (
          <BlurText
            text="PrimeQuiz"
            animateBy="letters"
            trigger="load"
            delay={55}
            stepDuration={0.32}
            blur={12}
            distance={34}
            className="justify-center text-5xl font-extrabold tracking-tight text-white"
          />
        )}


      </div>
    </div>
  );
}

/**
 * Startup overlay: keeps the opening animation on screen until BOTH the
 * app has finished booting (`ready`) and the intro sequence has played
 * to completion, then fades out over the already-rendered app so there
 * is no flash or jump. On slow loads it simply stays until ready.
 * Reduced-motion users skip straight through.
 */
export function BootOverlay({ ready }: { ready: boolean }) {
  const reducedMotion = usePrefersReducedMotion();
  const [phase, setPhase] = useState<'intro' | 'exiting' | 'done'>('intro');
  const startedAtRef = useRef<number | null>(null);
  if (startedAtRef.current === null) {
    startedAtRef.current =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  useEffect(() => {
    if (!ready || phase !== 'intro') return;
    const now =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    const wait = bootWaitMs(now - (startedAtRef.current ?? now), reducedMotion);
    const timers: number[] = [];
    timers.push(
      window.setTimeout(() => {
        if (reducedMotion) {
          setPhase('done');
          return;
        }
        setPhase('exiting');
        timers.push(window.setTimeout(() => setPhase('done'), BOOT_EXIT_MS));
      }, wait),
    );
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [ready, phase, reducedMotion]);

  if (phase === 'done') return null;
  return <BootLoadingScreen exiting={phase === 'exiting'} />;
}
