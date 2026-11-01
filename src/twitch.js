import WebSocket from 'ws';

const EVENTSUB_URL = 'wss://eventsub.wss.twitch.tv/ws';
const SUBSCRIPTIONS_URL = 'https://api.twitch.tv/helix/eventsub/subscriptions';
const USERS_URL = 'https://api.twitch.tv/helix/users';

/** Resolve configured broadcaster logins with the authorized user's Helix token.
 * Explicit numeric IDs take precedence over logins, independently per channel.
 */
export async function resolveChannelIds(env, apiFetch) {
  const ids = {
    A: env.TWITCH_CHANNEL_A_ID?.trim(),
    B: env.TWITCH_CHANNEL_B_ID?.trim(),
  };
  const logins = {
    A: env.TWITCH_CHANNEL_A_LOGIN?.trim().replace(/^@/, ''),
    B: env.TWITCH_CHANNEL_B_LOGIN?.trim().replace(/^@/, ''),
  };
  const needsLookup = ['A', 'B'].filter((side) => !ids[side] && logins[side]);
  const missing = ['A', 'B'].filter((side) => !ids[side] && !logins[side]);
  if (missing.length) {
    const variables = missing.map((side) => `TWITCH_CHANNEL_${side}_LOGIN or TWITCH_CHANNEL_${side}_ID`).join(' and ');
    throw new Error(`Configure ${variables}.`);
  }
  if (!needsLookup.length) return ids;

  const url = new URL(USERS_URL);
  for (const side of needsLookup) url.searchParams.append('login', logins[side]);
  const response = await apiFetch(url);
  if (!response.ok) throw new Error(`Twitch Get Users lookup failed (${response.status}); check the channel logins and token.`);
  const users = (await response.json()).data || [];
  const byLogin = new Map(users.map((entry) => [String(entry.login).toLowerCase(), String(entry.id)]));
  for (const side of needsLookup) {
    ids[side] = byLogin.get(logins[side].toLowerCase());
    if (!ids[side]) throw new Error(`Twitch channel login "${logins[side]}" was not found. Check TWITCH_CHANNEL_${side}_LOGIN.`);
  }
  return ids;
}

export async function startTwitch({ env, onChat, logger = console }) {
  let token = env.TWITCH_USER_TOKEN?.replace(/^oauth:/, '');
  const hasChannelA = env.TWITCH_CHANNEL_A_ID?.trim() || env.TWITCH_CHANNEL_A_LOGIN?.trim();
  const hasChannelB = env.TWITCH_CHANNEL_B_ID?.trim() || env.TWITCH_CHANNEL_B_LOGIN?.trim();
  if (!env.TWITCH_CLIENT_ID || !token || !hasChannelA || !hasChannelB) {
    logger.warn('Twitch EventSub is not configured; running without Twitch chat.');
    return { close() {} };
  }

  let refreshInFlight;
  async function refreshToken() {
    if (!env.TWITCH_REFRESH_TOKEN) throw new Error('Twitch access token expired and TWITCH_REFRESH_TOKEN is not set. Run npm run auth again.');
    if (!refreshInFlight) refreshInFlight = (async () => {
      const body = new URLSearchParams({ client_id: env.TWITCH_CLIENT_ID, client_secret: env.TWITCH_CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: env.TWITCH_REFRESH_TOKEN });
      const response = await fetch('https://id.twitch.tv/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || `Twitch token refresh failed (${response.status}). Run npm run auth again.`);
      token = result.access_token;
      env.TWITCH_USER_TOKEN = token;
      if (result.refresh_token) env.TWITCH_REFRESH_TOKEN = result.refresh_token;
      logger.info('Refreshed Twitch user access token.');
    })().finally(() => { refreshInFlight = null; });
    await refreshInFlight;
  }
  async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}), Authorization: `Bearer ${token}`, 'Client-Id': env.TWITCH_CLIENT_ID };
    let response = await fetch(url, { ...options, headers });
    if (response.status === 401 && env.TWITCH_REFRESH_TOKEN) {
      await refreshToken();
      response = await fetch(url, { ...options, headers: { ...(options.headers || {}), Authorization: `Bearer ${token}`, 'Client-Id': env.TWITCH_CLIENT_ID } });
    }
    return response;
  }

  const userResponse = await apiFetch(USERS_URL);
  if (!userResponse.ok) throw new Error(`Twitch /users lookup failed (${userResponse.status}); check your token and client ID.`);
  const user = (await userResponse.json()).data?.[0];
  if (!user) throw new Error('Twitch did not return the user associated with this token.');

  const channelIds = await resolveChannelIds(env, apiFetch);

  let active;
  let stopped = false;
  const seenMessages = new Map();
  let retryTimer;

  async function subscribe(sessionId) {
    for (const broadcasterId of [channelIds.A, channelIds.B]) {
      const response = await apiFetch(SUBSCRIPTIONS_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'channel.chat.message', version: '1',
          condition: { broadcaster_user_id: broadcasterId, user_id: user.id },
          transport: { method: 'websocket', session_id: sessionId },
        }),
      });
      if (!response.ok) {
        const body = await response.text();
        throw new Error(`EventSub subscription failed for broadcaster ${broadcasterId} (${response.status}): ${body}`);
      }
      logger.info(`Subscribed to chat for broadcaster ${broadcasterId}.`);
    }
  }

  function connect(url = EVENTSUB_URL, migrationFrom = null) {
    if (stopped) return;
    const socket = new WebSocket(url);
    let keepaliveTimer;
    let welcomed = false;
    const resetKeepalive = (seconds) => {
      socket._keepaliveSeconds = seconds;
      clearTimeout(keepaliveTimer);
      keepaliveTimer = setTimeout(() => socket.terminate(), seconds * 1000 + 1000);
    };
    socket.on('message', async (raw) => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch { return; }
      const { metadata, payload } = message;
      if (metadata.message_type === 'session_welcome') {
        welcomed = true;
        resetKeepalive(payload.session.keepalive_timeout_seconds);
        if (migrationFrom) {
          active = socket;
          clearTimeout(migrationFrom._keepaliveTimer);
          migrationFrom.close();
          logger.info('EventSub session migrated without interrupting subscriptions.');
        } else {
          active = socket;
          try { await subscribe(payload.session.id); }
          catch (error) { logger.error(error.message); socket.close(); }
        }
      } else if (metadata.message_type === 'session_keepalive') {
        if (socket._keepaliveSeconds) resetKeepalive(socket._keepaliveSeconds);
      } else if (metadata.message_type === 'session_reconnect') {
        connect(payload.session.reconnect_url, socket);
      } else if (metadata.message_type === 'notification' && payload.subscription?.type === 'channel.chat.message') {
        const event = payload.event;
        const messageId = metadata.message_id;
        if (seenMessages.has(messageId)) return;
        seenMessages.set(messageId, Date.now());
        if (seenMessages.size > 2000) seenMessages.delete(seenMessages.keys().next().value);
        const side = event.broadcaster_user_id === channelIds.A ? 'A'
          : event.broadcaster_user_id === channelIds.B ? 'B' : null;
        if (side) onChat({ side, userId: event.chatter_user_id, userName: event.chatter_user_name, message: event.message?.text || '' });
      } else if (metadata.message_type === 'revocation') {
        logger.error(`EventSub subscription revoked: ${payload.subscription?.status}`);
      }
      if (welcomed && socket._keepaliveSeconds && socket.readyState === WebSocket.OPEN) resetKeepalive(socket._keepaliveSeconds);
    });
    socket.on('open', () => {});
    socket.on('error', (error) => logger.error(`EventSub socket error: ${error.message}`));
    socket.on('close', () => {
      clearTimeout(keepaliveTimer);
      if (!stopped && socket === active) {
        active = null;
        retryTimer = setTimeout(() => connect(), 2500);
      } else if (!stopped && !welcomed && migrationFrom && active === migrationFrom) {
        retryTimer = setTimeout(() => connect(), 2500);
      } else if (!stopped && !welcomed && !migrationFrom) {
        retryTimer = setTimeout(() => connect(), 2500);
      }
    });
    return socket;
  }

  connect();
  return { close() { stopped = true; clearTimeout(retryTimer); active?.close(); } };
}
