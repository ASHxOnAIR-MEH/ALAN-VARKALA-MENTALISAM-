const $ = id => document.getElementById(id);
const message = value => { $('status').textContent = value; };
navigator.serviceWorker?.register('/sw.js').catch(() => {});

async function api(route, { code, auth, data } = {}) {
  const headers = {};
  if (code) headers['X-Hum-Code'] = code;
  if (auth) headers.Authorization = auth;
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/' + route, {
    method: data ? 'POST' : 'GET', headers, body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Hum could not reach the server. Try again.');
  return result;
}

function bind(element, action, event = 'click') {
  element.addEventListener(event, async interaction => {
    interaction.preventDefault();
    const button = element.matches('button') ? element : element.querySelector('button');
    button.disabled = true;
    try { await action(); }
    catch (error) { message(error.message); }
    finally { button.disabled = false; }
  });
}

function watch(action) {
  async function tick() {
    try { if (!await action()) return; }
    catch (error) { message(error.message); }
    setTimeout(tick, 1800);
  }
  tick();
}

if (document.body.dataset.side === 'guest') {
  bind($('join'), async () => {
    const code = new FormData($('join')).get('code');
    const { ticket } = await api('guest/join', { data: { code } });
    $('join').hidden = true;
    message('Connected. Keep this page open.');
    watch(async () => {
      const state = await api('guest/status', { code, auth: ticket });
      if (state.expired) {
        $('join').hidden = false;
        message('This performance expired. Ask for a new code.');
        return false;
      }
      if (state.video) {
        const link = $('video');
        link.href = 'https://www.youtube.com/watch?v=' + state.video;
        link.hidden = false;
        message('Your song is ready. If YouTube doesn’t open, tap the link below.');
        try { location.assign(link.href); } catch { /* The visible link can open the video. */ }
        return false;
      }
      message('Connected. Keep this page open.');
      return true;
    });
  }, 'submit');
}

if (document.body.dataset.side === 'performer') {
  let room;
  let revealPending = false;
  let errorUntil = 0;
  function showAddress(state) {
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    const links = state.guestOrigin ? [state.guestOrigin] : loopback && state.localLinks?.length
      ? [...new Set(state.localLinks)] : [location.origin];
    $('guestLinks').replaceChildren(...links.map(origin => {
      const link = document.createElement('a');
      link.href = origin;
      link.textContent = new URL(origin).host;
      return link;
    }));
    $('copyLink').hidden = links.length !== 1 || !navigator.clipboard;
  }
  bind($('copyLink'), async () => {
    await navigator.clipboard.writeText($('guestLinks').firstElementChild.href);
    errorUntil = Date.now() + 3000;
    message('Spectator link copied.');
  });
  bind($('new'), async () => {
    if (revealPending) return;
    $('new').hidden = true;
    message('Getting your code…');
    let created;
    try {
      created = await api('control/new', { data: {} });
    } catch (error) {
      $('new').hidden = false;
      throw error;
    }
    room = created;
    errorUntil = 0;
    $('reveal').reset();
    $('reveal').hidden = true;
    $('code').textContent = room.code;
    $('room').hidden = false;
    $('spectatorAddress').hidden = true;
    showAddress({});
    message('');
    watch(async () => {
      if (room !== created) return false;
      if (revealPending || Date.now() < errorUntil) return true;
      let state;
      try {
        state = await api('control/status', { code: created.code, auth: created.secret });
      } catch (error) {
        if (room !== created) return false;
        if (!error.message.includes('expired')) throw error;
        room = undefined;
        $('room').hidden = true;
        $('reveal').hidden = true;
        $('new').hidden = false;
        message(error.message);
        return false;
      }
      if (room !== created) return false;
      showAddress(state);
      $('spectatorAddress').hidden = !state.joined;
      $('new').hidden = !state.sent;
      $('reveal').hidden = !state.joined || state.sent;
      message(state.sent ? 'Reveal sent. YouTube may ask the spectator to tap Play.' :
        state.online ? 'Spectator connected.' : state.joined ? 'Spectator page is reconnecting.' :
        '');
      return !state.sent;
    });
  });
  bind($('reveal'), async () => {
    if (!room) return;
    revealPending = true;
    $('new').disabled = true;
    message('Sending reveal…');
    try {
      const fields = Object.fromEntries(new FormData($('reveal')));
      await api('control/save', { auth: room.secret, data: { ...fields, code: room.code } });
      $('reveal').hidden = true;
      message('Reveal sent. YouTube may ask the spectator to tap Play.');
    } catch (error) {
      errorUntil = Date.now() + 8000;
      throw error;
    } finally {
      revealPending = false;
      $('new').disabled = false;
    }
  }, 'submit');
  $('new').click();
}
