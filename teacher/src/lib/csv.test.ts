import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCsv, escapeCsvCell } from './csv.ts';

test('buildCsv prefixes a UTF-8 BOM for non-Latin names', () => {
  const csv = buildCsv([['Student Name'], ['অনন্যা দাস']]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes('অনন্যা দাস'));
});

test('negative numeric scores are not apostrophe-prefixed', () => {
  assert.equal(escapeCsvCell(-5), '-5');
  assert.equal(escapeCsvCell('-5%'), '-5%');
  assert.equal(escapeCsvCell(0), '0');
});

test('formula injection is neutralized, including leading-space variants', () => {
  assert.equal(escapeCsvCell('=2+2'), "'=2+2");
  assert.equal(escapeCsvCell(' =2+2'), "' =2+2");
  assert.equal(escapeCsvCell('\t@SUM(A1:A9)'), "'\t@SUM(A1:A9)");
  assert.equal(escapeCsvCell('  +2+2'), "'  +2+2");
  assert.equal(escapeCsvCell('-2+2'), "'-2+2");
  assert.equal(escapeCsvCell('Normal Name'), 'Normal Name');
});

test('quotes, commas and newlines are escaped', () => {
  assert.equal(escapeCsvCell('Das, "Ananya"'), '"Das, ""Ananya"""');
  assert.equal(buildCsv([['a', 'b'], [1, -2]]), '\uFEFFa,b\r\n1,-2');
});
