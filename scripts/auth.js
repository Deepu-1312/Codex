import 'dotenv/config';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const clientId = process.env.TWITCH_CLIENT_ID;
const clientSecret = process.env.TWITCH_CLIENT_SECRET;
const redirectUri = process.env.TWITCH_REDIRECT_URI || 'http://localhost:3001/callback';
if (!clientId || !clientSecret) {
  console.error('Set TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in .env first.');
  process.exit(1);
}
const state = randomBytes(24).toString('hex');
const callback = new URL(redirectUri);
const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, redirectUri);
  if (url.pathname !== callback.pathname) { response.writeHead(404); response.end('Not found'); return; }
  if (url.searchParams.get('state') !== state) { response.writeHead(400); response.end('State mismatch. Close this window and restart the auth script.'); server.close(); process.exitCode = 1; return; }
  if (url.searchParams.has('error')) { response.writeHead(400); response.end('Authorization denied.'); console.error(url.searchParams.get('error_description') || url.searchParams.get('error')); server.close(); return; }
  try {
    const form = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code: url.searchParams.get('code'), grant_type: 'authorization_code', redirect_uri: redirectUri });
    const tokenResponse = await fetch('https://id.twitch.tv/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok) throw new Error(tokens.message || `Twitch returned ${tokenResponse.status}`);
    const envPath = new URL('../.env', import.meta.url);
    let contents = '';
    try { contents = await readFile(envPath, 'utf8'); } catch {}
    const lines = contents.split(/\r?\n/).filter((line) => !/^TWITCH_(USER|REFRESH)_TOKEN=/.test(line));
    lines.push(`TWITCH_USER_TOKEN=${tokens.access_token}`, `TWITCH_REFRESH_TOKEN=${tokens.refresh_token}`);
    await writeFile(envPath, `${lines.filter(Boolean).join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Twitch connected. The user access token was saved to your local .env file. You can close this tab.');
    console.log('Saved TWITCH_USER_TOKEN to .env. Restart the server to connect chat.');
  } catch (error) {
    response.writeHead(500); response.end('Could not exchange authorization code. Check the terminal.'); console.error(error.message);
  } finally { server.close(); }
});
server.listen(Number(callback.port || 80), callback.hostname, () => {
  const authorize = new URL('https://id.twitch.tv/oauth2/authorize');
  authorize.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'user:read:chat', state }).toString();
  console.log(`Open this URL to authorize chat access:\n${authorize}`);
  console.log(`Waiting for Twitch callback at ${redirectUri}`);
});
