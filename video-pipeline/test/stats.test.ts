import assert from 'node:assert/strict';
import { test } from 'node:test';
import { statsMessage, zurichToday } from '../src/stats.ts';

test('zurichToday: the Zurich calendar day, not UTC', () => {
  assert.equal(zurichToday(new Date('2026-12-04T23:30:00Z')), '2026-12-05'); // 00:30 in Zurich
  assert.equal(zurichToday(new Date('2026-12-04T19:00:00Z')), '2026-12-04');
});

test('statsMessage: count, time in Zurich, singular', () => {
  const base = { date: '2026-12-04', zone: 'Europe/Zurich', from: '2026-12-03T23:00:00Z', to: '2026-12-04T19:00:00Z', newPlayers: 3, dailyPlayers: 10, endlessPlayers: 5 };
  const m = statsMessage({ ...base, players: 12 });
  assert.match(m, /12 echte Personen haben heute gespielt \(bis 20:00 Uhr\)/);
  assert.match(m, /Neu: 3 · Daily: 10 · Endless: 5/);
  assert.match(m, /4\.12\.2026/);
  assert.match(statsMessage({ ...base, players: 1 }), /1 echte Person hat heute gespielt/);
});
