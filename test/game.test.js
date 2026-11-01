import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, leaderboard, snapshot, startNextRound, tick, COOLDOWN_MS, ROUND_MS } from '../src/game.js';

function setup() { let time = 1000; return { game: createGame({ now: () => time }), advance(ms) { time += ms; } }; }

test('build heals own castle and clamps at max HP', () => {
  const { game } = setup();
  game.kingdoms.A.hp = 99;
  assert.equal(applyCommand(game, { side: 'A', userId: '1', userName: 'Ada', message: '!build' }).accepted, true);
  assert.equal(game.kingdoms.A.hp, 100);
});

test('attack damages the opposing castle', () => {
  const { game } = setup();
  applyCommand(game, { side: 'A', userId: '1', userName: 'Ada', message: '!attack' });
  assert.equal(game.kingdoms.B.hp, 93);
  assert.equal(leaderboard(game, 'A')[0].name, 'Ada');
  assert.equal(leaderboard(game, 'B').length, 0);
});

test('a chatter has a three second cooldown per channel', () => {
  const { game, advance } = setup();
  const message = { side: 'A', userId: '1', userName: 'Ada', message: '!attack' };
  assert.equal(applyCommand(game, message).accepted, true);
  assert.equal(applyCommand(game, message).reason, 'cooldown');
  assert.equal(applyCommand(game, { ...message, side: 'B' }).reason, 'cooldown');
  advance(COOLDOWN_MS);
  assert.equal(applyCommand(game, message).accepted, true);
});

test('castle destruction ends round and next round resets state', () => {
  const { game, advance } = setup();
  game.kingdoms.B.hp = 7;
  applyCommand(game, { side: 'A', userId: '1', userName: 'Ada', message: '!attack' });
  assert.equal(game.phase, 'winner');
  assert.equal(game.winner, 'A');
  advance(COOLDOWN_MS);
  assert.equal(startNextRound(game), true);
  assert.equal(game.round, 2);
  assert.equal(game.kingdoms.B.hp, 100);
  assert.equal(snapshot(game).remainingMs, ROUND_MS);
});

test('playing countdown stays above zero until the server ends the round', () => {
  let time = 1000;
  const game = createGame({ now: () => time });
  time += ROUND_MS;
  assert.equal(game.phase, 'playing');
  assert.equal(snapshot(game).remainingMs, 1000);
});

test('timeout picks the castle with more HP; leaderboard is sorted', () => {
  const { game, advance } = setup();
  game.kingdoms.A.hp = 70;
  game.kingdoms.A.score = { Bea: 2, Ada: 5, Cal: 3, Dee: 1 };
  advance(180000);
  tick(game);
  assert.equal(game.winner, 'B');
  assert.deepEqual(leaderboard(game, 'A').map((x) => x.name), ['Ada', 'Cal', 'Bea']);
});
