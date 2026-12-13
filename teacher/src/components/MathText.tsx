import React, { useEffect, useMemo, useState } from 'react';
import type katexType from 'katex';

// KaTeX is heavy; load it (and its stylesheet/fonts) lazily the first time
// math actually renders and show the raw TeX until it arrives. Keeping the
// KaTeX CSS out of the global stylesheet cuts ~70KB from first paint.
let katexModule: typeof katexType | null = null;
let katexPromise: Promise<typeof katexType> | null = null;
const KATEX_CACHE_LIMIT = 500;
const katexHtmlCache = new Map<string, string>();

function renderKatexCached(
  katex: typeof katexType,
  content: string,
  displayMode: boolean
): string {
  const key = `${displayMode ? '1' : '0'}:${content}`;
  const hit = katexHtmlCache.get(key);
  if (hit !== undefined) return hit;
  const html = katex.renderToString(content, {
    displayMode,
    throwOnError: false,
    strict: false,
    trust: false,
  });
  if (katexHtmlCache.size >= KATEX_CACHE_LIMIT) {
    const oldestKey = katexHtmlCache.keys().next().value;
    if (oldestKey !== undefined) katexHtmlCache.delete(oldestKey);
  }
  katexHtmlCache.set(key, html);
  return html;
}

function loadKatex(): Promise<typeof katexType> {
  if (!katexPromise) {
    katexPromise = Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([m]) => {
      katexModule = m.default;
      return m.default;
    });
  }
  return katexPromise;
}

interface Segment {
  kind: 'text' | 'inline' | 'block';
  content: string;
}

function tokenizeMath(input: string): Segment[] {
  const segments: Segment[] = [];
  const regex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', content: input.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('$$') && token.endsWith('$$')) {
      segments.push({ kind: 'block', content: token.slice(2, -2).trim() });
    } else {
      segments.push({ kind: 'inline', content: token.slice(1, -1).trim() });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ kind: 'text', content: input.slice(lastIndex) });
  }

  return segments;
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
        const html = renderKatexCached(katex, seg.content, seg.kind === 'block');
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
