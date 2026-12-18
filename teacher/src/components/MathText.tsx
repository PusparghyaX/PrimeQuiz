import React, { useEffect, useMemo, useState } from 'react';
import type katexType from 'katex';
import { getBoundedMathCacheValue, tokenizeMath } from '../lib/mathTextUtils';

// KaTeX is heavy; load it (and its stylesheet/fonts) lazily the first time
// math actually renders and show the raw TeX until it arrives. Keeping the
// KaTeX CSS out of the global stylesheet cuts ~70KB from first paint.
let katexModule: typeof katexType | null = null;
let katexPromise: Promise<typeof katexType> | null = null;

function loadKatex(): Promise<typeof katexType> {
  if (!katexPromise) {
    katexPromise = Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([m]) => {
      katexModule = m.default;
      return m.default;
    });
  }
  return katexPromise;
}

interface MathTextProps {
  text: string;
  className?: string;
  inline?: boolean;
}

export const MathText: React.FC<MathTextProps> = React.memo(function MathText({
  text,
  className = '',
  inline,
}) {
  const segments = useMemo(() => tokenizeMath(text || ''), [text]);
  const hasMath = segments.some((seg) => seg.kind !== 'text');
  const [katex, setKatex] = useState<typeof katexType | null>(katexModule);

  useEffect(() => {
    if (!hasMath || katex) return;
    let active = true;
    void loadKatex().then((mod) => {
      if (active) setKatex(mod);
    });
    return () => {
      active = false;
    };
  }, [hasMath, katex]);

  return (
    <span className={`${inline ? 'inline' : 'block'} ${className}`}>
      {segments.map((seg, idx) => {
        if (seg.kind === 'text') {
          return <React.Fragment key={idx}>{seg.content}</React.Fragment>;
        }
        if (!katex) {
          return (
            <span key={idx} className={seg.kind === 'block' ? 'block my-2' : undefined}>
              {seg.content}
            </span>
          );
        }
        const cacheKey = `${seg.kind}:${seg.content}`;
        const html = getBoundedMathCacheValue(cacheKey, () =>
          katex.renderToString(seg.content, {
            displayMode: seg.kind === 'block',
            throwOnError: false,
            strict: false,
            trust: false,
          })
        );
        if (seg.kind === 'block') {
          return (
            <span
              key={idx}
              className="block my-2 overflow-x-auto"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        return (
          <span
            key={idx}
            className="inline-block align-baseline"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </span>
  );
});
