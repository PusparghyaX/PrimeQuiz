import { useEffect, useMemo, useState } from 'react';
import { containsMathDelimiters, tokenizeMath } from '../utils/mathTokens';

type KatexApi = typeof import('katex').default;

let katexPromise: Promise<KatexApi> | null = null;
let cachedKatex: KatexApi | null = null;

function loadKatex(): Promise<KatexApi> {
  if (cachedKatex) return Promise.resolve(cachedKatex);
  if (!katexPromise) {
    katexPromise = Promise.all([
      import('katex'),
      import('katex/dist/katex.min.css'),
    ]).then(([mod]) => {
      const api = (mod.default ?? mod) as KatexApi;
      cachedKatex = api;
      return api;
    });
  }
  return katexPromise;
}

const MAX_RENDER_CACHE = 500;
const renderedHtmlCache = new Map<string, string>();

function renderMathHtml(katex: KatexApi, expr: string, display: boolean): string {
  const key = `${display ? 'D' : 'I'}:${expr}`;
  const hit = renderedHtmlCache.get(key);
  if (hit !== undefined) return hit;

  let html: string;
  try {
    html = katex.renderToString(expr, {
      displayMode: display,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    html = '';
  }

  if (renderedHtmlCache.size >= MAX_RENDER_CACHE) {
    const oldestKey = renderedHtmlCache.keys().next().value;
    if (oldestKey !== undefined) renderedHtmlCache.delete(oldestKey);
  }
  renderedHtmlCache.set(key, html);
  return html;
}

export interface MathTextProps {
  text?: string | null;
  className?: string;
  /** Render display math inline (useful for compact audit rows). */
  inline?: boolean;
}

export function MathText({ text, className = '', inline = false }: MathTextProps) {
  const safeText = text ?? '';
  const hasMath = useMemo(() => containsMathDelimiters(safeText), [safeText]);
  const tokens = useMemo(
    () => (hasMath ? tokenizeMath(safeText) : null),
    [hasMath, safeText]
  );
  const needsKatex = Boolean(tokens && tokens.some((t) => t.type === 'math'));

  const [katexApi, setKatexApi] = useState<KatexApi | null>(() => cachedKatex);

  useEffect(() => {
    if (!needsKatex || katexApi) return;
    let active = true;
    loadKatex()
      .then((api) => {
        if (active) setKatexApi(() => api);
      })
      .catch(() => {
        // Keep raw fallback text if KaTeX fails to load
      });
    return () => {
      active = false;
    };
  }, [needsKatex, katexApi]);

  if (!needsKatex || !tokens) {
    return <span className={className}>{safeText}</span>;
  }

  return (
    <span className={className}>
      {tokens.map((tok, idx) => {
        if (tok.type === 'text') {
          return <span key={idx}>{tok.value}</span>;
        }
        if (!katexApi) {
          return (
            <span key={idx} className="font-mono text-[0.95em]">
              {tok.value}
            </span>
          );
        }
        const displayMode = tok.display && !inline;
        const html = renderMathHtml(katexApi, tok.value, displayMode);
        if (!html) {
          return (
            <span key={idx} className="font-mono text-[0.95em]">
              {tok.value}
            </span>
          );
        }
        if (displayMode) {
          return (
            <span
              key={idx}
              className="block my-2 overflow-x-auto"
              // Safe: rendered by KaTeX with trust: false (no raw HTML/JS links)
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        return (
          <span
            key={idx}
            className="inline-block align-middle max-w-full overflow-x-auto"
            // Safe: rendered by KaTeX with trust: false (no raw HTML/JS links)
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </span>
  );
}
