export interface MathSegment {
  kind: 'text' | 'inline' | 'block';
  content: string;
}

const CURRENCY_LEADING_RE =
  /^\d[\d,]*(?:\.\d+)?(?:\s*(?:k|m|b|lakh|lakhs|cr|crore|crores|million|billion|rs|usd|inr|eur))?$/i;
const CURRENCY_PROSE_SEPARATOR_RE = /^\d[\d,]*(?:\.\d+)?\s*(?:[-+,;:/]\s*)+$/;
const CURRENCY_PROSE_WORDS_RE =
  /^\d[\d,]*(?:\.\d+)?\s+(?:and|or|to|per|for|from|at|in|by|only|each|off|plus|minus|vs|approx|more|less)\b/i;

function isLikelyCurrencyToken(inner: string, charBefore: string, charAfter: string): boolean {
  const trimmed = inner.trim();
  if (!trimmed) return true;
  if (CURRENCY_LEADING_RE.test(trimmed)) return true;
  if (CURRENCY_PROSE_SEPARATOR_RE.test(trimmed)) return true;
  if (CURRENCY_PROSE_WORDS_RE.test(trimmed) && !/[\\^_{}=<>]/.test(trimmed)) return true;
  // Example: "$50 and $60" -> regex matches "$50 and $" where inner starts with digits + space/words
  if (/^\d[\d,]*(?:\.\d+)?\s+[a-zA-Z]/.test(trimmed) && !/[\\^_{}=<>]/.test(trimmed)) return true;
  // Unlikely to be math if preceded directly by an alphanumeric word or followed immediately by digits
  if (/[0-9]/.test(charBefore) || /[0-9]/.test(charAfter)) return true;
  return false;
}

export function tokenizeMath(input: string): MathSegment[] {
  const segments: MathSegment[] = [];
  if (!input) return segments;

  const pushText = (chunk: string) => {
    if (!chunk) return;
    const prev = segments[segments.length - 1];
    if (prev && prev.kind === 'text') {
      prev.content += chunk;
    } else {
      segments.push({ kind: 'text', content: chunk });
    }
  };

  let i = 0;
  let textStart = 0;

  while (i < input.length) {
    // Respect escaped \$
    if (input[i] === '\\' && input[i + 1] === '$') {
      pushText(input.slice(textStart, i));
      pushText('$');
      i += 2;
      textStart = i;
      continue;
    }

    if (input[i] !== '$') {
      i += 1;
      continue;
    }

    // Block math: $$...$$
    if (input[i + 1] === '$') {
      const closeIdx = input.indexOf('$$', i + 2);
      if (closeIdx !== -1) {
        const inner = input.slice(i + 2, closeIdx).trim();
        if (inner) {
          pushText(input.slice(textStart, i));
          segments.push({ kind: 'block', content: inner });
          i = closeIdx + 2;
          textStart = i;
          continue;
        }
      }
      i += 2;
      continue;
    }

    // Inline math: $...$ on single line
    let closeIdx = -1;
    for (let j = i + 1; j < input.length; j += 1) {
      if (input[j] === '\n') break;
      if (input[j] === '\\' && input[j + 1] === '$') {
        j += 1;
        continue;
      }
      if (input[j] === '$') {
        closeIdx = j;
        break;
      }
    }

    if (closeIdx === -1) {
      i += 1;
      continue;
    }

    const inner = input.slice(i + 1, closeIdx);
    const charBefore = i > 0 ? input[i - 1] : '';
    const charAfter = closeIdx + 1 < input.length ? input[closeIdx + 1] : '';

    if (isLikelyCurrencyToken(inner, charBefore, charAfter)) {
      // Skip past the opening $ only, so a real math pair later on the line can still match.
      i += 1;
      continue;
    }

    pushText(input.slice(textStart, i));
    segments.push({ kind: 'inline', content: inner.trim() });
    i = closeIdx + 1;
    textStart = i;
  }

  if (textStart < input.length) {
    pushText(input.slice(textStart));
  }

  return segments;
}

const MAX_RENDER_CACHE_SIZE = 300;
const renderedHtmlCache = new Map<string, string>();

export function getBoundedMathCacheValue(
  key: string,
  renderFn: () => string
): string {
  const existing = renderedHtmlCache.get(key);
  if (existing !== undefined) {
    renderedHtmlCache.delete(key);
    renderedHtmlCache.set(key, existing);
    return existing;
  }
  const value = renderFn();
  if (renderedHtmlCache.size >= MAX_RENDER_CACHE_SIZE) {
    const oldestKey = renderedHtmlCache.keys().next().value;
    if (oldestKey !== undefined) renderedHtmlCache.delete(oldestKey);
  }
  renderedHtmlCache.set(key, value);
  return value;
}

export function getMathRenderCacheSizeForTest(): number {
  return renderedHtmlCache.size;
}

export function clearMathRenderCacheForTest(): void {
  renderedHtmlCache.clear();
}
