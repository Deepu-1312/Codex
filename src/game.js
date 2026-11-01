export const ROUND_MS = 3 * 60 * 1000;
export const STARTING_HP = 100;
export const BUILD_AMOUNT = 5;
export const ATTACK_AMOUNT = 7;
export const COOLDOWN_MS = 3000;

const freshKingdom = (name) => ({ name, hp: STARTING_HP, score: {} });

export function createGame({ now = Date.now, onChange = () => {}, channelNames = {} } = {}) {
  const names = { A: channelNames.A || 'Kingdom A', B: channelNames.B || 'Kingdom B' };
  const game = {
    round: 1,
    roundEndsAt: now() + ROUND_MS,
    phase: 'playing',
    winner: null,
    lastAction: null,
    actions: [],
    channelNames: names,
    kingdoms: { A: freshKingdom(names.A), B: freshKingdom(names.B) },
    cooldowns: new Map(),
    now,
    onChange,
  };
  return game;
}

export function leaderboard(game, side, limit = 3) {
  return Object.entries(game.kingdoms[side].score)
    .map(([name, points]) => ({ name, points }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export function snapshot(game) {
  const now = game.now();
  return {
    round: game.round,
    phase: game.phase,
    winner: game.winner,
    endsAt: game.roundEndsAt,
    remainingMs: Math.max(game.phase === 'playing' ? 1000 : 0, game.roundEndsAt - now),
    lastAction: game.lastAction,
    actions: game.actions.slice(-5),
    kingdoms: Object.fromEntries(['A', 'B'].map((side) => [side, {
      name: game.kingdoms[side].name,
      hp: game.kingdoms[side].hp,
      maxHp: STARTING_HP,
      leaderboard: leaderboard(game, side),
    }])),
  };
}

export function applyCommand(game, { side, userId, userName, message }) {
  if (!['A', 'B'].includes(side)) return { accepted: false, reason: 'invalid-side' };
  if (game.phase !== 'playing') return { accepted: false, reason: 'round-over' };
  const command = String(message ?? '').trim().toLowerCase().split(/\s+/)[0];
  if (command !== '!build' && command !== '!attack') return { accepted: false, reason: 'unknown-command' };
  const identity = String(userId || userName || 'anonymous').toLowerCase();
  const key = identity;
  const now = game.now();
  const availableAt = game.cooldowns.get(key) ?? 0;
  if (now < availableAt) return { accepted: false, reason: 'cooldown', retryAfterMs: availableAt - now };

  const targetSide = command === '!build' ? side : side === 'A' ? 'B' : 'A';
  const target = game.kingdoms[targetSide];
  const before = target.hp;
  target.hp = command === '!build'
    ? Math.min(STARTING_HP, target.hp + BUILD_AMOUNT)
    : Math.max(0, target.hp - ATTACK_AMOUNT);
  const ownScore = game.kingdoms[side].score;
  ownScore[userName || identity] = (ownScore[userName || identity] ?? 0) + 1;
  game.cooldowns.set(key, now + COOLDOWN_MS);
  game.lastAction = { side, targetSide, command: command.slice(1), userName: userName || identity, at: now, amount: Math.abs(target.hp - before) };
  game.actions.push(game.lastAction);
  if (game.actions.length > 5) game.actions.shift();
  if (target.hp <= 0) finishRound(game, side);
  game.onChange(snapshot(game));
  return { accepted: true, action: game.lastAction };
}

export function tick(game) {
  if (game.phase === 'playing' && game.now() >= game.roundEndsAt) {
    const a = game.kingdoms.A.hp;
    const b = game.kingdoms.B.hp;
    finishRound(game, a === b ? 'draw' : a > b ? 'A' : 'B');
    game.onChange(snapshot(game));
  }
}

function finishRound(game, winner) {
  game.phase = 'winner';
  game.winner = winner;
}

export function startNextRound(game) {
  if (game.phase !== 'winner') return false;
  game.round += 1;
  game.phase = 'playing';
  game.winner = null;
  game.roundEndsAt = game.now() + ROUND_MS;
  game.lastAction = null;
  game.actions = [];
  game.cooldowns.clear();
  game.kingdoms = { A: freshKingdom(game.channelNames.A), B: freshKingdom(game.channelNames.B) };
  game.onChange(snapshot(game));
  return true;
}
