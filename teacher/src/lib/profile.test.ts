import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileInitials } from './profile';

test('profileInitials uses first and last name initials', () => {
  assert.equal(profileInitials('Pusparghya Manna', 'p@example.com'), 'PM');
  assert.equal(profileInitials('  Ada  Lovelace Byron ', 'a@example.com'), 'AB');
});

test('profileInitials falls back for single name and email', () => {
  assert.equal(profileInitials('Pusparghya', 'p@example.com'), 'PU');
  assert.equal(profileInitials('', 'teacher@example.com'), 'TE');
  assert.equal(profileInitials('', ''), 'PQ');
});
