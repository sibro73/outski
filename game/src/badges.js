// Badges: three tiers each, worked out from the numbers on the stats card (GET /api/friends/{id}/stats), so they need no
// storage of their own and count everything from before they existed. stat = the field in that stats object.
export const BADGES = [
  { id: 'rider', icon: '🎿', name: 'Rider', stat: 'played', unit: 'runs', tiers: [10, 100, 1000] },
  { id: 'regular', icon: '📅', name: 'Regular', stat: 'dailies', unit: 'dailies finished', tiers: [5, 30, 100] },
  { id: 'streak', icon: '🔥', name: 'On fire', stat: 'streak', unit: 'days in a row', tiers: [3, 7, 30] },
  { id: 'flipper', icon: '🤸', name: 'Flipper', stat: 'flips', unit: 'flips', tiers: [25, 250, 2500] },
  { id: 'longhaul', icon: '🏔️', name: 'Long haul', stat: 'bestEndless', unit: 'endless points', tiers: [5000, 20000, 60000] },
  { id: 'racer', icon: '🏁', name: 'Racer', stat: 'roomRaces', unit: 'room races', tiers: [5, 50, 250] },
  { id: 'champion', icon: '🏆', name: 'Champion', stat: 'roomWins', unit: 'room wins', tiers: [1, 10, 50] },
  { id: 'crew', icon: '🤝', name: 'Crew', stat: 'friends', unit: 'friends', tiers: [1, 5, 15] },
  { id: 'quester', icon: '📜', name: 'Quest master', stat: 'questsDone', unit: 'quests', tiers: [5, 50, 250] },
];
export const TIER_NAMES = ['', 'Bronze', 'Silver', 'Gold'];

// every badge with its tier (0 = not yet) and what the next tier needs
export function badgeTiers(stats) {
  return BADGES.map(b => {
    const value = Number((stats || {})[b.stat]) || 0;
    const tier = b.tiers.filter(t => value >= t).length;
    return { ...b, value, tier, next: b.tiers[tier] ?? null };
  });
}
