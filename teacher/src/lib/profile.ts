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
