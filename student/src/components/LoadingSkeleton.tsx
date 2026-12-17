import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import Aurora from './reactbits/Aurora';
import BlurText from './reactbits/BlurText';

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
 * Opening screen - shown only while the app actually boots (no fake delay).
 * React Bits Aurora backdrop + BlurText wordmark.
 */
export function BootLoadingScreen({
  status = 'Preparing your assessments...',
}: {
  status?: string;
}) {
  const reducedMotion = usePrefersReducedMotion();

  return (
    <div
      className="relative min-h-dvh overflow-hidden bg-[#03211c] select-none"
      role="status"
      aria-live="polite"
      aria-busy="true"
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
          className="mb-6 h-20 w-20 overflow-hidden rounded-[22px] shadow-[0_18px_45px_-12px_rgba(29,216,147,0.35)] ring-1 ring-white/25"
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

        <div aria-hidden="true" className="mt-7 w-44">
          <div className="h-[3px] overflow-hidden rounded-full bg-white/15">
            <div className="login-progress-bar h-full w-2/5 rounded-full bg-teal-300" />
          </div>
          <p className="mt-3 text-xs font-medium text-teal-100/90">{status}</p>
        </div>
      </div>
    </div>
  );
}
