import React, { useEffect, useState } from 'react';
import { profileInitials, teacherPhotoUrl } from '../lib/profile';
import type { TeacherProfile } from '../types';

/**
 * Teacher identity avatar: the Google profile picture when one is stored,
 * initials otherwise (including when the picture fails to load). Sizing,
 * ring and text size come from the caller's className so each surface
 * keeps its existing look.
 */
export function TeacherAvatar({
  teacher,
  className = '',
}: {
  teacher: Pick<TeacherProfile, 'name' | 'email' | 'photo_url'>;
  className?: string;
}) {
  const photoUrl = teacherPhotoUrl(teacher.photo_url);
  const [failedUrl, setFailedUrl] = useState('');
  useEffect(() => {
    setFailedUrl('');
  }, [photoUrl]);

  if (photoUrl && photoUrl !== failedUrl) {
    return (
      <img
        src={photoUrl}
        alt=""
        aria-hidden="true"
        draggable={false}
        referrerPolicy="no-referrer"
        onError={() => setFailedUrl(photoUrl)}
        className={`rounded-full object-cover shrink-0 ${className}`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`rounded-full bg-[var(--accent-fill)] text-white font-semibold tracking-wide flex items-center justify-center shrink-0 ${className}`}
    >
      {profileInitials(teacher.name, teacher.email)}
    </span>
  );
}
