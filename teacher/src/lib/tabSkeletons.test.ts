import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TeacherTabSkeleton } from '../components/ui/Skeletons';

test('each teacher tab loading state is a skeleton, not a spinner', () => {
  for (const [path, label] of [
    ['/', 'Loading workspace'],
    ['/exams', 'Loading exams'],
    ['/results', 'Loading results'],
    ['/settings', 'Loading settings'],
  ] as const) {
    const html = renderToStaticMarkup(React.createElement(TeacherTabSkeleton, { pathname: path }));
    assert.match(html, new RegExp(`aria-label="${label}"`));
    assert.match(html, /skeleton-bar/);
    assert.doesNotMatch(html, /animate-spin/);
  }
});
