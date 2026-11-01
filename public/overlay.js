(() => {
  const $ = (id) => document.getElementById(id);
  const arena = $('arena');
  const battlefield = $('battlefield');
  const connection = $('connection');
  let state;
  let previousAction;
  let renderedOnce = false;
  let reconnectTimer;
  const actionTimers = new Map();

  arena.classList.toggle('full', new URLSearchParams(location.search).get('layout') === 'full');
  arena.classList.toggle('compact', !arena.classList.contains('full'));

  function actionKey(action) {
    return action ? `${action.at}:${action.side}:${action.userName}:${action.command}` : null;
  }

  function renderFeed(actions = []) {
    const feed = $('feed');
    feed.replaceChildren();
    const recent = [...actions].reverse();
    if (!recent.length) {
      const empty = document.createElement('li');
      empty.className = 'feed-empty';
      empty.textContent = 'Waiting for the first move…';
      feed.append(empty);
      return;
    }
    for (const action of recent.slice(0, 5)) {
      const line = document.createElement('li');
      line.className = `${action.command} side-${action.side}`;
      const icon = document.createElement('span');
      icon.className = 'feed-icon';
      icon.textContent = action.command === 'attack' ? '⚔' : '✦';
      const text = document.createElement('span');
      const target = state.kingdoms[action.targetSide]?.name || `Kingdom ${action.targetSide}`;
      text.textContent = action.command === 'attack'
        ? `${action.userName} → ${target} · −${action.amount} HP`
        : `${action.userName} repaired · +${action.amount} HP`;
      line.append(icon, text);
      feed.append(line);
    }
  }

  function renderBoard(side, entries = []) {
    const summary = entries.slice(0, 3).map((entry, index) => `${index + 1}. ${entry.name}`).join('  ·  ');
    $(`leaders-${side}`).textContent = summary || 'Awaiting the first champions';
    const list = $(`board-${side}`);
    list.replaceChildren();
    if (!entries.length) {
      const li = document.createElement('li');
      li.textContent = 'No champions this round yet';
      list.append(li);
      return;
    }
    entries.slice(0, 3).forEach((entry) => {
      const li = document.createElement('li');
      li.textContent = `${entry.name} · ${entry.points} actions`;
      list.append(li);
    });
  }

  function showAction(action) {
    const targetSide = action.targetSide;
    const panel = $(`kingdom-${targetSide}`);
    const scene = $(`scene-${targetSide}`);
    const label = $(`action-${targetSide}`);
    const amount = $(`float-${targetSide}`);
    panel.classList.remove('hit', 'building');
    label.classList.remove('show');
    amount.classList.remove('show');
    void panel.offsetWidth;

    if (action.command === 'attack') {
      panel.classList.add('hit');
      scene.classList.remove('hit-flash');
      void scene.offsetWidth;
      scene.classList.add('hit-flash');
      label.textContent = `⚔ HIT · −${action.amount} HP`;
      label.style.color = '#ffb0a1';
      amount.textContent = `−${action.amount} HP`;
      amount.className = 'float-number damage';
      void amount.offsetWidth;
      amount.classList.add('show');
      flyProjectile(action.side, targetSide);
    } else {
      panel.classList.add('building');
      label.textContent = `✦ REPAIRED · +${action.amount} HP`;
      label.style.color = '#fff0a4';
      amount.textContent = `+${action.amount} HP`;
      amount.className = 'float-number repair';
      void amount.offsetWidth;
      amount.classList.add('show');
      const sparkle = $(`spark-${targetSide}`);
      sparkle.classList.remove('show');
      void sparkle.offsetWidth;
      sparkle.classList.add('show');
    }
    void label.offsetWidth;
    label.classList.add('show');
    clearTimeout(actionTimers.get(targetSide));
    actionTimers.set(targetSide, window.setTimeout(() => {
      panel.classList.remove('hit', 'building');
      scene.classList.remove('hit-flash');
      label.classList.remove('show');
      amount.classList.remove('show');
      label.textContent = '';
      amount.textContent = '';
      $(`spark-${targetSide}`).classList.remove('show');
    }, 1500));
  }

  function flyProjectile(fromSide, toSide) {
    const projectile = document.createElement('div');
    projectile.className = 'projectile active';
    projectile.setAttribute('aria-hidden', 'true');
    projectile.textContent = '✹';
    battlefield.append(projectile);
    const fromCastle = $(`castle-${fromSide}`);
    const toCastle = $(`castle-${toSide}`);
    if (!fromCastle || !toCastle) { projectile.remove(); return; }
    const from = fromCastle.getBoundingClientRect();
    const to = toCastle.getBoundingClientRect();
    const field = battlefield.getBoundingClientRect();
    const start = { left: from.left + from.width / 2 - field.left - 10, top: from.top + from.height / 2 - field.top - 12 };
    const finish = { left: to.left + to.width / 2 - field.left - 10, top: to.top + to.height / 2 - field.top - 12 };
    projectile.style.left = `${start.left}px`;
    projectile.style.top = `${start.top}px`;
    projectile.style.transform = fromSide === 'B' ? 'rotate(180deg)' : '';
    if (typeof projectile.animate !== 'function') {
      projectile.style.transition = 'left 680ms cubic-bezier(.22,.7,.2,1), top 680ms cubic-bezier(.22,.7,.2,1), opacity 680ms';
      requestAnimationFrame(() => {
        projectile.style.left = `${finish.left}px`;
        projectile.style.top = `${finish.top}px`;
        projectile.style.opacity = '0';
      });
      window.setTimeout(() => projectile.remove(), 760);
      return;
    }
    const animation = projectile.animate([
      { left: `${start.left}px`, top: `${start.top}px`, opacity: 0, transform: `${fromSide === 'B' ? 'rotate(180deg) ' : ''}scale(.55)` },
      { left: `${(start.left + finish.left) / 2}px`, top: `${Math.min(start.top, finish.top) - 24}px`, opacity: 1, transform: `${fromSide === 'B' ? 'rotate(180deg) ' : ''}scale(1.15)`, offset: .55 },
      { left: `${finish.left}px`, top: `${finish.top}px`, opacity: 0, transform: `${fromSide === 'B' ? 'rotate(180deg) ' : ''}scale(.7)` },
    ], { duration: 680, easing: 'cubic-bezier(.22,.7,.2,1)' });
    animation.onfinish = () => projectile.remove();
    animation.oncancel = () => projectile.remove();
    window.setTimeout(() => projectile.remove(), 900);
  }

  function render(next) {
    state = next;
    for (const side of ['A', 'B']) {
      const kingdom = next.kingdoms[side];
      $(`name-${side}`).textContent = kingdom.name.toUpperCase();
      $(`hptext-${side}`).textContent = `${kingdom.hp} / ${kingdom.maxHp}`;
      const fill = $(`hp-${side}`);
      fill.style.width = `${Math.max(0, kingdom.hp / kingdom.maxHp * 100)}%`;
      fill.classList.toggle('low', kingdom.hp <= 30);
      const scene = $(`scene-${side}`);
      scene.classList.toggle('cracked', kingdom.hp <= 55 && kingdom.hp > 25);
      scene.classList.toggle('critical', kingdom.hp <= 25);
      renderBoard(side, kingdom.leaderboard || []);
    }

    const seconds = Math.ceil(next.remainingMs / 1000);
    const time = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    $('timer-compact').textContent = time;
    $('timer-full').textContent = time;
    $('round-compact').textContent = String(next.round).padStart(2, '0');
    $('round-full').textContent = String(next.round).padStart(2, '0');
    $('tension-time').textContent = Math.max(0, seconds);
    $('tension').classList.toggle('visible', next.phase === 'playing' && seconds <= 20);
    renderFeed(next.actions || []);

    const latestAction = (next.actions || []).at(-1) || next.lastAction;
    const key = actionKey(latestAction);
    if (!renderedOnce) {
      previousAction = key;
      renderedOnce = true;
    } else if (key && key !== previousAction) {
      previousAction = key;
      showAction(latestAction);
    }

    const winner = $('winner');
    winner.hidden = next.phase !== 'winner';
    if (!winner.hidden) {
      $('winner-title').textContent = next.winner === 'draw' ? 'THE KINGDOMS DRAW!' : `${next.kingdoms[next.winner].name.toUpperCase()} WINS!`;
    }
    const recap = $('recap');
    recap.hidden = next.phase !== 'recap';
    if (!recap.hidden) {
      const details = next.recap || {};
      $('recap-channel-A').textContent = `${next.kingdoms.A.name} CHAMPION`;
      $('recap-channel-B').textContent = `${next.kingdoms.B.name} CHAMPION`;
      $('recap-top-A').textContent = details.topChatters?.A?.name || 'No actions this round';
      $('recap-top-B').textContent = details.topChatters?.B?.name || 'No actions this round';
      const rival = details.rival;
      $('recap-rival').textContent = rival
        ? `${rival.names.join(' & ')} · ${rival.damage} damage`
        : details.winner === 'draw' ? 'No rival · the round was a draw' : 'No rival this round';
    }
  }

  function connect() {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${location.host}/ws`);
    ws.onopen = () => {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
      connection.classList.remove('offline');
      connection.classList.add('connected');
      connection.querySelector('span').textContent = 'LIVE · SHARED WORLD CONNECTED';
    };
    ws.onmessage = (event) => {
      try { const data = JSON.parse(event.data); if (data.type === 'state') render(data.state); } catch {}
    };
    ws.onerror = () => ws.close();
    ws.onclose = () => {
      connection.classList.remove('connected');
      connection.classList.add('offline');
      connection.querySelector('span').textContent = 'RECONNECTING TO SHARED WORLD';
      if (!reconnectTimer) reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, 1800);
    };
  }

  setInterval(() => {
    if (state?.phase !== 'playing') return;
    state = { ...state, remainingMs: Math.max(1000, state.remainingMs - 1000) };
    const seconds = Math.ceil(state.remainingMs / 1000);
    const time = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    $('timer-compact').textContent = time;
    $('timer-full').textContent = time;
    $('tension-time').textContent = Math.max(0, seconds);
    $('tension').classList.toggle('visible', seconds <= 20);
  }, 1000);

  connect();
})();
