const $ = id => document.getElementById(id);
const message = value => { $('status').textContent = value; };
async function api(route, { method = 'GET', auth, data } = {}) {
  const headers = {};
  if (auth) headers.Authorization = auth;
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/' + route, { method, headers, body: data ? JSON.stringify(data) : undefined });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
const later = callback => setTimeout(callback, 1000);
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
if (document.body.dataset.side === 'guest') {
  let ticket, code, armed = false;
  async function listen() {
    try {
      if (!ticket) ({ ticket, code } = await api('guest/join', { method: 'POST' }));
      if (!ticket) { message('Waiting for the performer…'); return later(listen); }
      const state = await api('guest/status', { auth: ticket });
      if (state.expired) { ticket = undefined; return later(listen); }
      if (state.video) {
        const link = $('video');
        link.href = 'https://www.youtube.com/watch?v=' + state.video;
        link.hidden = false;
        message('Your song is ready.');
        location.assign(link.href);
        return;
      }
      message(state.paired ? 'Connected. Keep this page open.' : 'Your code is ' + code);
    } catch { message('Reconnecting…'); }
    later(listen);
  }
  bind($('join'), () => {
    if (armed) return;
    armed = true;
    $('join').hidden = true;
    listen();
  });
} else {
  navigator.serviceWorker?.register('/sw.js').catch(() => {});
  let shownLinks = [];
  function showAddress(state) {
    $('spectatorAddress').hidden = !state.active;
    if (!state.active) return;
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    const links = state.guestOrigin ? [state.guestOrigin] : loopback ? [...new Set(state.localLinks ?? [])] : [location.origin];
    if (links.join('|') !== shownLinks.join('|')) {
      shownLinks = links;
      $('guestLinks').replaceChildren(...links.map(origin => {
        const link = document.createElement('a');
        link.href = origin;
        link.textContent = new URL(origin).host;
        link.target = '_blank';
        link.rel = 'noopener';
        return link;
      }));
      $('copyStatus').textContent = '';
    }
    $('addressHelp').textContent = !links.length ? 'Connect this computer and both phones to the same Wi-Fi.' :
      links.length > 1 ? 'Use the address for the Wi-Fi network both phones are on.' : 'Open this address on the spectator’s phone.';
    $('copyLink').hidden = links.length !== 1 || !navigator.clipboard;
  }
  bind($('copyLink'), async () => {
    await navigator.clipboard.writeText(shownLinks[0]);
    $('copyStatus').textContent = 'Spectator link copied.';
  });
  let secret;
  let actionPending = false;
  let errorUntil = 0;
  const control = (route, data) => api('control/' + route, { auth: 'Bearer ' + secret, method: data ? 'POST' : 'GET', data });
  function show(state) {
    showAddress(state);
    $('pair').hidden = !state.active || state.locked;
    $('reveal').hidden = !state.locked || state.sent;
    message(state.sent ? 'Reveal sent. YouTube may ask the spectator to tap Play.' :
      state.locked ? (state.online ? 'Spectator connected and locked.' : 'Spectator page is reconnecting.') :
      state.active ? state.count + ' spectator phone(s) ready. Enter the code shown on their screen.' :
      'Start a new performance.');
  }
  async function refresh() {
    try {
      if (!actionPending && Date.now() >= errorUntil) {
        const status = await control('status');
        if (!actionPending && Date.now() >= errorUntil) show(status);
      }
    } catch {}
    later(refresh);
  }
  bind($('login'), async () => {
    secret = $('password').value;
    const status = await control('status');
    $('password').value = '';
    $('login').hidden = true;
    $('controls').hidden = false;
    show(status);
    later(refresh);
  }, 'submit');
  function run(route, data, after) {
    return async () => {
      if (actionPending) return;
      actionPending = true;
      errorUntil = 0;
      try {
        await control(route, data());
        after?.();
        show(await control('status'));
      } catch (error) {
        errorUntil = Date.now() + 8000;
        message(error.message);
      } finally {
        actionPending = false;
      }
    };
  }
  bind($('new'), run('new', () => ({}), () => { $('pair').reset(); $('reveal').reset(); }));
  for (const [id, route] of [['pair', 'lock'], ['reveal', 'save']]) {
    bind($(id), run(route, () => Object.fromEntries(new FormData($(id)))), 'submit');
  }
}

