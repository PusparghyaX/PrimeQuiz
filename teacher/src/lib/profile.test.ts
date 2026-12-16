import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileInitials, teacherPhotoUrl } from './profile';

test('profileInitials uses first and last name initials', () => {
  assert.equal(profileInitials('Pusparghya Manna', 'p@example.com'), 'PM');
  assert.equal(profileInitials('  Ada  Lovelace Byron ', 'a@example.com'), 'AB');
});

test('profileInitials falls back for single name and email', () => {
  assert.equal(profileInitials('Pusparghya', 'p@example.com'), 'PU');
  assert.equal(profileInitials('', 'teacher@example.com'), 'TE');
  assert.equal(profileInitials('', ''), 'PQ');
});

test('teacherPhotoUrl accepts only https profile pictures', () => {
  assert.equal(
    teacherPhotoUrl('https://lh3.googleusercontent.com/a/photo=s96-c'),
    'https://lh3.googleusercontent.com/a/photo=s96-c'
  );
  assert.equal(teacherPhotoUrl(''), '');
  assert.equal(teacherPhotoUrl(null), '');
  assert.equal(teacherPhotoUrl(undefined), '');
  assert.equal(teacherPhotoUrl('http://lh3.googleusercontent.com/a/photo'), '');
  assert.equal(teacherPhotoUrl('data:image/png;base64,abc'), '');
  assert.equal(teacherPhotoUrl('not a url'), '');
});
