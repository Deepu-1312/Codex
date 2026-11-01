import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveChannelIds } from '../src/twitch.js';

test('resolves both broadcaster logins from one Helix Get Users request', async () => {
  let requested;
  const ids = await resolveChannelIds({
    TWITCH_CHANNEL_A_LOGIN: 'GoldKeep',
    TWITCH_CHANNEL_B_LOGIN: 'FrostHold',
  }, async (url) => {
    requested = new URL(url);
    return { ok: true, json: async () => ({ data: [
      { id: '1001', login: 'goldkeep' },
      { id: '2002', login: 'frosthold' },
    ] }) };
  });
  assert.deepEqual(ids, { A: '1001', B: '2002' });
  assert.deepEqual(requested.searchParams.getAll('login'), ['GoldKeep', 'FrostHold']);
});

test('numeric IDs override logins while missing IDs are resolved', async () => {
  let requested;
  const ids = await resolveChannelIds({
    TWITCH_CHANNEL_A_ID: 'override-a',
    TWITCH_CHANNEL_A_LOGIN: 'ignored-login',
    TWITCH_CHANNEL_B_LOGIN: '@FrostHold',
  }, async (url) => {
    requested = new URL(url);
    return { ok: true, json: async () => ({ data: [{ id: '2002', login: 'frosthold' }] }) };
  });
  assert.deepEqual(ids, { A: 'override-a', B: '2002' });
  assert.deepEqual(requested.searchParams.getAll('login'), ['FrostHold']);
});

test('reports unknown broadcaster logins', async () => {
  await assert.rejects(
    resolveChannelIds({ TWITCH_CHANNEL_A_LOGIN: 'missing', TWITCH_CHANNEL_B_ID: '2' }, async () => ({ ok: true, json: async () => ({ data: [] }) })),
    /TWITCH_CHANNEL_A_LOGIN/,
  );
});
