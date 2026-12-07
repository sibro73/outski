import assert from 'node:assert/strict';
import { test } from 'node:test';
import { statsMessage, zurichToday, zurichYesterday } from '../src/stats.ts';

test('zurichToday / zurichYesterday: the Zurich calendar day, not UTC', () => {
  assert.equal(zurichToday(new Date('2026-12-04T23:30:00Z')), '2026-12-05'); // 00:30 in Zurich
  assert.equal(zurichToday(new Date('2026-12-04T19:00:00Z')), '2026-12-04');
  assert.equal(zurichYesterday(new Date('2026-12-07T06:00:00Z')), '2026-12-06');
  assert.equal(zurichYesterday(new Date('2027-01-01T06:00:00Z')), '2026-12-31');
});

const base = { date: '2026-12-06', zone: 'Europe/Zurich', from: '2026-12-05T23:00:00Z', newPlayers: 3, dailyPlayers: 10, endlessPlayers: 5 };

test('statsMessage: the whole day (morning message)', () => {
  const m = statsMessage({ ...base, to: '2026-12-06T23:00:00Z', players: 12 });
  assert.match(m, /Sonntag, 6\.12\.2026/);
  assert.match(m, /12 echte Personen haben gespielt\.$/m);
  assert.match(m, /Neu: 3 · Daily: 10 · Endless: 5/);
  assert.match(statsMessage({ ...base, to: '2026-12-06T23:00:00Z', players: 1 }), /1 echte Person hat gespielt/);
});

test('statsMessage: a manual run for today says until when', () => {
  assert.match(statsMessage({ ...base, to: '2026-12-06T10:26:00Z', players: 2 }), /2 echte Personen haben gespielt \(bis 11:26 Uhr\)/);
});
