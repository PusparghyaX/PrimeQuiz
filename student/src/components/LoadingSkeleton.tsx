import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import Aurora from './reactbits/Aurora';
import BlurText from './reactbits/BlurText';
import ShinyText from './reactbits/ShinyText';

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
 * Opening screen — shown only while the app actually boots (no fake delay).
 * React Bits Aurora backdrop + BlurText wordmark + ShinyText status.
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
          className="mb-6 flex h-20 w-20 items-center justify-center rounded-[22px] bg-teal-600/90 shadow-[0_18px_45px_-12px_rgba(45,212,191,0.55)] ring-1 ring-white/25 backdrop-blur-sm"
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="h-11 w-11 text-white" fill="none">
            <path
              d="M7 5.5h5.2a4.3 4.3 0 0 1 0 8.6H7V5.5Z"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path d="M7 14.1V19" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
            <path
              d="m14.5 16.5 1.8 1.8 3.4-3.6"
              stroke="#99f6e4"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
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

        <motion.p
          initial={reducedMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.55, duration: 0.45, ease: 'easeOut' }}
          className="mt-3 text-[11px] font-semibold uppercase tracking-[0.32em] text-teal-200/80"
        >
          Student Exam Portal
        </motion.p>

        <motion.div
          initial={reducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.75, duration: 0.4 }}
          className="mt-12 flex w-52 flex-col items-center gap-3.5"
        >
          <div aria-hidden="true" className="h-1 w-full overflow-hidden rounded-full bg-white/10">
            {reducedMotion ? (
              <div className="h-full w-1/2 rounded-full bg-teal-300/80" />
            ) : (
              <motion.div
                className="h-full w-2/5 rounded-full bg-gradient-to-r from-teal-400 to-emerald-300"
                animate={{ x: ['-110%', '280%'] }}
                transition={{ duration: 1.25, repeat: Infinity, ease: 'easeInOut' }}
              />
            )}
          </div>
          <p className="min-h-4 text-xs font-medium text-teal-100/85">
            {reducedMotion ? (
              status
            ) : (
              <ShinyText
                text={status}
                color="rgba(204,251,241,0.75)"
                shineColor="#ffffff"
                speed={2.2}
              />
            )}
          </p>
        </motion.div>
      </div>
    </div>
  );
}
