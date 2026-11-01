import 'dotenv/config';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { applyCommand, createGame, snapshot, startNextRound, startRecap, tick } from './game.js';
import { startTwitch } from './twitch.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, '..', 'public');
const game = createGame({ channelNames: {
  A: process.env.CHANNEL_A_NAME || 'Kingdom A',
  B: process.env.CHANNEL_B_NAME || 'Kingdom B',
} });
const clients = new Set();
const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (url.pathname === '/') { response.writeHead(302, { Location: '/overlay' }); response.end(); return; }
  if (url.pathname === '/health') { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ ok: true })); return; }
  if (url.pathname === '/state') { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(snapshot(game))); return; }
  if (url.pathname === '/simulate' && request.method === 'POST') {
    if (process.env.DEV_MODE !== 'true') { response.writeHead(404); response.end('Not found'); return; }
    let raw = '';
    request.on('data', (chunk) => { raw += chunk; if (raw.length > 4096) request.destroy(); });
    request.on('end', () => {
      try {
        const input = JSON.parse(raw || '{}');
        const result = applyCommand(game, { side: input.side, userId: input.userId || input.userName, userName: input.userName || 'Viewer', message: input.message });
        response.writeHead(result.accepted ? 200 : 400, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ ...result, state: snapshot(game) }));
      } catch { response.writeHead(400); response.end('Invalid JSON'); }
    });
    return;
  }
  const asset = url.pathname === '/overlay' || url.pathname === '/overlay/' ? 'overlay.html'
    : url.pathname === '/overlay.css' ? 'overlay.css' : url.pathname === '/overlay.js' ? 'overlay.js' : null;
  if (asset) {
    try { const body = await readFile(path.join(publicDir, asset)); response.writeHead(200, { 'Content-Type': asset.endsWith('.html') ? 'text/html; charset=utf-8' : asset.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' }); response.end(body); }
    catch { response.writeHead(404); response.end('Not found'); }
    return;
  }
  response.writeHead(404); response.end('Not found');
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (request, socket, head) => {
  if (new URL(request.url, 'http://localhost').pathname !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));
});
function broadcast(state = snapshot(game)) {
  const payload = JSON.stringify({ type: 'state', state });
  for (const client of clients) if (client.readyState === 1) client.send(payload);
}
game.onChange = broadcast;
wss.on('connection', (ws) => { clients.add(ws); ws.send(JSON.stringify({ type: 'state', state: snapshot(game) })); ws.on('close', () => clients.delete(ws)); });

let winnerTimer;
let nextRoundTimer;
setInterval(() => {
  tick(game);
  if (game.phase === 'winner' && !winnerTimer && !nextRoundTimer) {
    winnerTimer = setTimeout(() => { winnerTimer = null; startRecap(game); }, 10000);
  } else if (game.phase === 'recap' && !nextRoundTimer) {
    nextRoundTimer = setTimeout(() => { nextRoundTimer = null; startNextRound(game); }, 10000);
  }
}, 250);

const port = Number(process.env.PORT || 3000);
server.listen(port, () => console.log(`Shared World listening on http://localhost:${port}/overlay`));
if (process.env.DEMO === 'true') {
  console.log('Demo mode is on; simulated chatters are playing the round.');
  const demoPlayers = {
    A: ['SunSmith', 'GoldGnome', 'CrownScout', 'HoneyHammer'],
    B: ['FrostByte', 'MoonMason', 'BlueWarden', 'IcePixie'],
  };
  setInterval(() => {
    if (game.phase !== 'playing') return;
    const side = Math.random() < 0.5 ? 'A' : 'B';
    const names = demoPlayers[side];
    const userName = names[Math.floor(Math.random() * names.length)];
    const message = Math.random() < 0.72 ? '!attack' : '!build';
    applyCommand(game, { side, userId: `demo-${side}-${userName}`, userName, message });
  }, 1100);
} else {
  startTwitch({ env: process.env, onChat: (chat) => applyCommand(game, chat) })
    .catch((error) => console.error(`Twitch startup failed: ${error.message}`));
}

function shutdown() { clearTimeout(winnerTimer); clearTimeout(nextRoundTimer); server.close(); wss.close(); process.exit(0); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
