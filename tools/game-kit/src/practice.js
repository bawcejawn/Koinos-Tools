// A practice copy of the game kit's rules for the page's example game: check-ins, streaks, badges and a top 10.
// It runs only in the page: no chain, no wallet, nothing kept. The rules are the contract's own (contract/assembly);
// the numbers come from game-kit.js so they can't drift apart.

import { BOARD_SIZE, STREAK_MARKS } from './game-kit.js';

export function newPractice(others = []) {
  return { day: 1, lastDay: 0, streak: 0, best: 0, checkins: 0, badges: [], me: 0, others: others.map((o) => ({ ...o })) };
}

/** Once a day. The very next day grows the streak, a gap restarts it. */
export function checkIn(game) {
  if (game.lastDay === game.day) return { ...game, says: 'Already checked in today. Come back tomorrow.' };
  const streak = game.lastDay === game.day - 1 ? game.streak + 1 : 1;
  const won = STREAK_MARKS.filter((m) => m === streak && !game.badges.includes(m));
  const next = STREAK_MARKS.find((m) => m > streak);
  let says = `Checked in. Your streak is ${streak} day${streak === 1 ? '' : 's'}.`;
  if (won.length) says += ` You earned the ${won[0]}-day badge, and it is yours for good.`;
  else if (next) says += ` ${next - streak} more for the ${next}-day badge.`;
  return {
    ...game, lastDay: game.day, streak, best: Math.max(game.best, streak), checkins: game.checkins + 1, badges: [...game.badges, ...won], says,
  };
}

export function sleep(game, days = 1) {
  const day = game.day + days;
  const lost = game.streak > 0 && game.lastDay < day - 1;
  return {
    ...game, day, streak: lost ? 0 : game.streak,
    says: lost ? `Day ${day}. You missed a day, so the streak starts again.` : `Day ${day}. Check in to keep the streak going.`,
  };
}

/** Only a score higher than the player's best counts. */
export function postScore(game, score) {
  if (!Number.isInteger(score) || score < 1) return { ...game, says: 'A score is a whole number, 1 or more.' };
  if (score <= game.me) return { ...game, says: `${score} is not higher than your best, ${game.me}. The board keeps your best.` };
  const after = { ...game, me: score };
  const place = board(after).findIndex((e) => e.me) + 1;
  return { ...after, says: place ? `You scored ${score}: number ${place} on the board.` : `You scored ${score}. Not in the top ${BOARD_SIZE} yet.` };
}

/** The top 10, best first; on a tie the earlier score stays ahead. */
export function board(game) {
  const all = game.others.map((o) => ({ name: o.name, score: o.score, me: false }));
  if (game.me) all.push({ name: 'You', score: game.me, me: true });
  return all.sort((a, b) => b.score - a.score).slice(0, BOARD_SIZE);
}
