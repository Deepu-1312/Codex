import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, createRoundRecap, getRivalOfRound, leaderboard, snapshot, startNextRound, startRecap, tick, COOLDOWN_MS, ROUND_MS } from '../src/game.js';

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

test('rival of the round aggregates attack damage and keeps tied leaders', () => {
  const { game } = setup();
  game.winner = 'A';
  game.damageDealt.B = { Zed: 14, Ada: 14, Bea: 7 };
  assert.deepEqual(getRivalOfRound(game), { side: 'B', names: ['Ada', 'Zed'], damage: 14 });
});

test('attack commands accumulate actual damage by chatter for the recap', () => {
  const { game, advance } = setup();
  game.kingdoms.A.hp = 86;
  game.kingdoms.B.hp = 7;
  const first = { side: 'B', userId: 'rival', userName: 'Rival', message: '!attack' };
  applyCommand(game, first);
  advance(COOLDOWN_MS);
  applyCommand(game, first);
  assert.equal(game.damageDealt.B.Rival, 14);
  applyCommand(game, { side: 'A', userId: 'champion', userName: 'Champion', message: '!attack' });
  assert.equal(game.winner, 'A');
  assert.deepEqual(game.recap.rival, { side: 'B', names: ['Rival'], damage: 14 });
});

test('round recap captures each channel champion and the opposing damage leader', () => {
  const { game } = setup();
  game.winner = 'A';
  game.kingdoms.A.score = { Ada: 4, Cal: 2 };
  game.kingdoms.B.score = { Bea: 5 };
  game.damageDealt.B = { Bea: 21 };
  assert.deepEqual(createRoundRecap(game), {
    winner: 'A',
    topChatters: { A: { name: 'Ada', points: 4 }, B: { name: 'Bea', points: 5 } },
    rival: { side: 'B', names: ['Bea'], damage: 21 },
  });
});

test('draw recap with no actions has no top chatters or rival and transitions cleanly', () => {
  const { game } = setup();
  game.phase = 'winner';
  game.winner = 'draw';
  game.recap = createRoundRecap(game);
  assert.deepEqual(game.recap, { winner: 'draw', topChatters: { A: null, B: null }, rival: null });
  assert.equal(startRecap(game), true);
  assert.equal(game.phase, 'recap');
  assert.equal(startNextRound(game), true);
  assert.equal(game.phase, 'playing');
  assert.deepEqual(game.damageDealt, { A: {}, B: {} });
});
