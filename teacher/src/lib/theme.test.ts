import test from 'node:test';
import assert from 'node:assert/strict';
import { nextThemeMode, parseThemeMode, resolveEffectiveTheme } from './theme';

test('parseThemeMode falls back to system for invalid values', () => {
  assert.equal(parseThemeMode(null), 'system');
  assert.equal(parseThemeMode(undefined), 'system');
  assert.equal(parseThemeMode('auto'), 'system');
  assert.equal(parseThemeMode('light'), 'light');
  assert.equal(parseThemeMode('dark'), 'dark');
  assert.equal(parseThemeMode('system'), 'system');
});

test('resolveEffectiveTheme respects system preference in auto mode and explicit overrides', () => {
  assert.equal(resolveEffectiveTheme('system', true), 'dark');
  assert.equal(resolveEffectiveTheme('system', false), 'light');
  assert.equal(resolveEffectiveTheme('light', true), 'light');
  assert.equal(resolveEffectiveTheme('dark', false), 'dark');
});

test('nextThemeMode cycles cleanly system -> light -> dark -> system', () => {
  assert.equal(nextThemeMode('system'), 'light');
  assert.equal(nextThemeMode('light'), 'dark');
  assert.equal(nextThemeMode('dark'), 'system');
});
