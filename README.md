# Shared World: Castle Siege

One live castle battle shared by two Twitch chats. Viewers type `!build` to restore their own channel's castle or `!attack` to damage the other kingdom. Each chatter has a three-second cooldown. A round lasts up to three minutes; a destroyed castle ends it early. After a winner screen and both top-three leaderboards, the next round starts automatically.

## Requirements

- Node.js 20 or newer
- A Twitch developer application
- One Twitch account authorized with `user:read:chat` to read chat in both channels

## Run locally

1. Copy `.env.example` to `.env` and fill in the Twitch app client ID and secret, plus `TWITCH_CHANNEL_A_LOGIN` and `TWITCH_CHANNEL_B_LOGIN` with the channels' Twitch login names (without `@`). Numeric `TWITCH_CHANNEL_A_ID` and `TWITCH_CHANNEL_B_ID` values are optional overrides. The `.env` file is ignored by Git.
2. In the Twitch developer console, add `http://localhost:3001/callback` as an OAuth redirect URL.
3. Install and authorize:

   ```sh
   npm install
   npm run auth
   ```

   Open the URL printed by the auth helper and approve `user:read:chat`. It saves access and refresh tokens to `.env`. The server refreshes an expired access token when Twitch returns 401. If Twitch revokes the authorization or a hosted instance restarts after rotating its refresh token, run the helper again and update the host's environment variables.
4. Start the server:

   ```sh
   npm start
   ```

5. Open `http://localhost:3000/overlay`. Both streamers can use the same URL when the server is deployed and publicly reachable.

The app uses Twitch EventSub WebSocket at `wss://eventsub.wss.twitch.tv/ws`. On startup, after the user token is available, it calls Twitch Helix Get Users (`GET https://api.twitch.tv/helix/users?login=...`) with that token to resolve any configured broadcaster logins to numeric user IDs. A configured numeric ID overrides its matching login. It then creates a `channel.chat.message` subscription for each broadcaster through `POST https://api.twitch.tv/helix/eventsub/subscriptions`, using the user ID returned for the token owner. Keepalive silence is timed out, reconnect migration URLs are followed as supplied, and ordinary disconnects reconnect and recreate the two subscriptions. See Twitch's [Get Users reference](https://dev.twitch.tv/docs/api/reference/#get-users), [WebSocket handling guide](https://dev.twitch.tv/docs/eventsub/handling-websocket-events/), [chat subscription requirements](https://dev.twitch.tv/docs/chat/authenticating/), and [authorization code flow](https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/).

## Test and simulate

```sh
npm test
```

With `DEV_MODE=true`, simulate messages without Twitch:

```sh
curl -X POST http://localhost:3000/simulate \
  -H 'Content-Type: application/json' \
  -d '{"side":"A","userName":"Ada","message":"!attack"}'
```

Set `side` to `A` or `B` and use `!build` or `!attack`. The endpoint is disabled unless dev mode is enabled. `GET /state` returns a JSON snapshot and `GET /health` is a health check.

## OBS setup

1. Add a **Browser** source in OBS.
2. Set the URL to `https://YOUR-HOST/overlay` (or the local URL while developing).
3. Set width to **1920** and height to **1080**. The page background is transparent; enable OBS browser-source transparency if your OBS version exposes that option.
4. Both streamers use the exact same deployed URL so they receive the same server state.

The default `/overlay` view is a transparent, compact HUD along the bottom edge, with both castles, HP bars, current top chatters, a five-action battle feed, and the round clock. Use `/overlay?layout=full` for the larger battlefield layout. The winner card appears over the battle while showing both channel leaderboards.

Set `CHANNEL_A_NAME` and `CHANNEL_B_NAME` in `.env` to the names you want displayed. To play or record without Twitch, set `DEMO=true`; generated chatters will issue build and attack commands using the regular game logic. Set `DEMO=false` to connect to Twitch.

## Free hosting (Render)

1. Push this repo to GitHub, then create a **Web Service** on [Render](https://render.com/).
2. Select the free instance plan. Set the build command to `npm install` and the start command to `npm start`.
3. Add the variables from `.env.example` in the Render service's **Environment** settings. Set `DEV_MODE=false` in production.
4. Deploy, then share `https://YOUR-SERVICE.onrender.com/overlay` with both streamers.

Render web services accept public WebSocket connections and can open outbound WebSockets, which this app needs for the OBS overlays and Twitch EventSub. Free services can spin down after 15 minutes without inbound traffic or WebSocket messages and may restart; their local filesystem is ephemeral. This is suitable for a hackathon demo, but a restart resets the in-memory round, and a rotated refresh token may need to be updated in the service settings. See Render's [free service limits](https://render.com/docs/free) and [WebSocket guide](https://render.com/docs/websocket).

## Project layout

```text
src/game.js       Game state and command rules
src/server.js     HTTP API, overlay hosting, WebSocket broadcasts
src/twitch.js     Twitch EventSub WebSocket and subscriptions
scripts/auth.js   Local authorization-code token helper
public/           OBS overlay page, styles, and live rendering
test/             Game logic tests
```
