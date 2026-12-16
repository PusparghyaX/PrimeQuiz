/** Avatar initials for the teacher profile button/menu (Google-style). */
export function profileInitials(name: string, email: string): string {
  const parts = (name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  if (parts.length === 1 && parts[0].length > 0) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  const local = (email || '').trim().split('@')[0];
  return local ? local.slice(0, 2).toUpperCase() : 'PQ';
}

/**
 * Profile picture URL safe to render as an avatar image. Only https URLs
 * are accepted; anything else (missing, malformed, http, data:) returns
 * '' so the caller falls back to initials.
 */
export function teacherPhotoUrl(photoUrl: string | null | undefined): string {
  const raw = (photoUrl || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}
