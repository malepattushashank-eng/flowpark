'use strict';
/* FlowPark dashboard — realtime via Socket.IO, actions via REST API. */

const $ = (id) => document.getElementById(id);
const els = {
  totalCapacity: $('total-capacity'), availableSpaces: $('available-spaces'),
  criticalStatus: $('critical-status'), occupiedSub: $('occupied-sub'),
  revenueToday: $('revenue-today'), entriesSub: $('entries-sub'),
  pricingBadge: $('pricing-badge'), floors: $('floors'),
  slotGrid: $('slot-grid'), slotEmpty: $('slot-empty'),
  slotSearch: $('slot-search'), floorFilter: $('floor-filter'),
  statusFilter: $('status-filter'), typeFilter: $('type-filter'),
  ticketsBody: $('tickets-body'), activityList: $('activity-list'),
  ticketDisplay: $('ticket-display'), live: $('live-indicator'),
  authBtn: $('auth-btn'), logoutBtn: $('logout-btn'), userChip: $('user-chip'),
  authModal: $('auth-modal'), authForm: $('auth-form'),
};

let state = null;
let authMode = 'login';
let token = localStorage.getItem('flowpark-token') || null;
let currentUser = JSON.parse(localStorage.getItem('flowpark-user') || 'null');

// ── Theme ────────────────────────────────────────────────────────────────
const savedTheme = localStorage.getItem('flowpark-theme');
if (savedTheme) document.documentElement.dataset.theme = savedTheme;
$('theme-toggle').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('flowpark-theme', next);
});

// ── Toasts ───────────────────────────────────────────────────────────────
function toast(message, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 4200);
}

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const timeAgo = (ts) => {
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  return hrs < 24 ? `${hrs}h ${mins % 60}m ago` : `${Math.floor(hrs / 24)}d ago`;
};
const duration = (from) => {
  const mins = Math.max(0, Math.round((Date.now() - from) / 60000));
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
};

// ── API ──────────────────────────────────────────────────────────────────
async function api(path, options = {}) {
  const res = await fetch(path, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function requireLogin() {
  if (token) return true;
  openAuth('login');
  toast('Sign in as an operator first — the first account created becomes admin.', 'error');
  return false;
}

// ── Rendering ────────────────────────────────────────────────────────────
function render(nextState) {
  state = nextState;
  els.totalCapacity.textContent = state.totalCapacity;
  els.availableSpaces.textContent = state.availableSpaces;
  els.criticalStatus.textContent = `${state.occupancyPercent}%`;
  els.occupiedSub.textContent = `${state.occupiedSpaces} vehicles parked`;
  els.revenueToday.textContent = money(state.stats.revenueToday);
  els.entriesSub.textContent = `${state.stats.entriesToday} entries · ${state.stats.exitsToday} exits today`;
  els.pricingBadge.textContent = `${money(state.pricing.hourlyRate)}/hr · ${state.pricing.graceMinutes} min grace · ${money(state.pricing.dailyCap)} daily cap`;

  els.floors.innerHTML = Object.entries(state.floors).map(([floorNum, floor]) => {
    const availability = floor.total ? (floor.available / floor.total) * 100 : 0;
    const status = availability === 0 ? ['full', 'Full'] : availability <= 20 ? ['warn', 'Almost full'] : ['ok', 'Available'];
    const barColor = availability === 0 ? 'var(--red)' : availability <= 20 ? 'var(--amber)' : '';
    return `
      <div class="floor-row" id="floor-${floorNum}" style="border-left-color:${barColor || 'var(--green)'}">
        <div class="floor-top">
          <span class="floor-name">Floor ${floorNum}</span>
          <span class="floor-count">(${floor.available}/${floor.total} Available)</span>
          <span class="floor-status ${status[0]}">${status[1]}</span>
        </div>
        <div class="bar"><div class="fill" style="width:${availability}%;${barColor ? `background:${barColor}` : ''}"></div></div>
      </div>`;
  }).join('');

  renderSlots();
  renderTickets();
  renderActivity();
}

function renderSlots() {
  if (!state) return;
  const query = els.slotSearch.value.trim().toLowerCase();
  const floor = els.floorFilter.value;
  const status = els.statusFilter.value;
  const type = els.typeFilter.value;
  const slots = state.slots.filter((slot) =>
    (!floor || String(slot.floor) === floor) &&
    (!status || slot.status === status) &&
    (!type || slot.type === type) &&
    (!query || [slot.id, slot.plate, slot.ticketId, slot.type].some((v) => String(v || '').toLowerCase().includes(query))));

  els.slotGrid.innerHTML = slots.map((slot) => `
    <div class="slot ${slot.status}" title="${esc(slot.id)} · ${esc(slot.type)} · ${esc(slot.status)}${slot.plate ? ` · ${esc(slot.plate)}` : ''}">
      <span class="slot-id">${esc(slot.id)}</span>
      <span class="slot-meta">${slot.type === 'ev' ? '⚡ EV' : slot.type === 'accessible' ? '♿ Access' : 'Standard'}</span>
      ${slot.plate ? `<span class="slot-plate">${esc(slot.plate)}</span>` : ''}
    </div>`).join('');
  els.slotEmpty.classList.toggle('hidden', slots.length > 0);
}

function renderTickets() {
  const tickets = state.activeTickets || [];
  els.ticketsBody.innerHTML = tickets.length ? tickets.map((t) => `
    <tr>
      <td class="mono">${esc(t.id)}</td>
      <td class="mono">${esc(t.plate)}</td>
      <td>${esc(t.slotId)} <span class="muted">(Floor ${t.floor})</span></td>
      <td style="text-transform:capitalize">${esc(t.vehicleType)}</td>
      <td>${new Date(t.entryAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
      <td>${duration(t.entryAt)}</td>
      <td><button class="btn btn-danger btn-small" data-exit-ticket="${esc(t.id)}" type="button">Exit</button></td>
    </tr>`).join('')
    : '<tr><td colspan="7" class="empty">No vehicles parked right now.</td></tr>';

  els.ticketsBody.querySelectorAll('[data-exit-ticket]').forEach((btn) => {
    btn.addEventListener('click', () => closeTicket({ ticketId: btn.dataset.exitTicket }));
  });
}

function renderActivity() {
  const items = state.activity || [];
  els.activityList.innerHTML = items.length ? items.map((item) => `
    <li>
      <span class="activity-icon ${item.type}">${item.type === 'entry' ? '🚗' : '🏁'}</span>
      <span>${esc(item.message)}<span class="activity-time">${timeAgo(item.at)}</span></span>
    </li>`).join('')
    : '<li class="empty">No activity yet — simulate an entry to get started.</li>';
}

[els.slotSearch, els.floorFilter, els.statusFilter, els.typeFilter]
  .forEach((el) => el.addEventListener('input', renderSlots));

// ── Ticket display ───────────────────────────────────────────────────────
function showTicket(ticket, exited = false) {
  els.ticketDisplay.innerHTML = exited
    ? `<div class="ticket-card">
         <div class="big">🏁 ${esc(ticket.plate)} exited</div>
         <div>Ticket <span class="mono">${esc(ticket.id)}</span> · Slot ${esc(ticket.slotId)} · ${ticket.durationMinutes} min</div>
         <div>Fee due: <strong>${money(ticket.fee)}</strong></div>
       </div>`
    : `<div class="ticket-card">
         <div class="big">🎫 Ticket ${esc(ticket.id)}</div>
         <div>${esc(ticket.plate)} → go to <strong>Floor ${ticket.floor}</strong>, slot <strong>${esc(ticket.slotId)}</strong></div>
         <div class="muted">Entry ${new Date(ticket.entryAt).toLocaleTimeString()}</div>
       </div>`;
}

// ── Operations ───────────────────────────────────────────────────────────
async function closeTicket(ref) {
  if (!requireLogin()) return;
  try {
    const data = await api('/api/exit', { method: 'POST', body: ref });
    showTicket(data.ticket, true);
    toast(`${data.ticket.plate} exited ${data.ticket.slotId}. Fee ${money(data.ticket.fee)}.`);
    render(data.state);
  } catch (err) { toast(err.message, 'error'); }
}

$('entry-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!requireLogin()) return;
  try {
    const data = await api('/api/entry', {
      method: 'POST',
      body: { plate: $('entry-plate').value, vehicleType: $('entry-type').value },
    });
    showTicket(data.ticket);
    toast(`Ticket ${data.ticket.id} issued — Floor ${data.ticket.floor}, ${data.ticket.slotId}.`);
    $('entry-plate').value = '';
    render(data.state);
  } catch (err) { toast(err.message, 'error'); }
});

$('exit-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const ref = $('exit-ref').value.trim();
  closeTicket(/^FP-/i.test(ref) ? { ticketId: ref } : { plate: ref });
  $('exit-ref').value = '';
});

// Hardware simulation (original buttons / behaviour)
async function simulate(path, body) {
  if (!requireLogin()) return;
  try {
    const data = await api(path, { method: 'POST', body });
    showTicket(data.ticket, path.endsWith('/exit'));
    render(data.state);
  } catch (err) { toast(err.message, 'error'); }
}
$('entry-btn').addEventListener('click', () => simulate('/api/simulate/entry', {}));
$('exit-f1-btn').addEventListener('click', () => simulate('/api/simulate/exit', { floor: 1 }));
$('exit-f2-btn').addEventListener('click', () => simulate('/api/simulate/exit', { floor: 2 }));
$('exit-f3-btn').addEventListener('click', () => simulate('/api/simulate/exit', { floor: 3 }));

// ── Auth UI ──────────────────────────────────────────────────────────────
function openAuth(mode) {
  authMode = mode;
  $('tab-login').classList.toggle('active', mode === 'login');
  $('tab-register').classList.toggle('active', mode === 'register');
  $('name-field').classList.toggle('hidden', mode === 'login');
  $('auth-title').textContent = mode === 'login' ? 'Operator sign in' : 'Create operator account';
  $('auth-submit').textContent = mode === 'login' ? 'Sign in' : 'Create account';
  els.authModal.classList.remove('hidden');
}
function closeAuth() { els.authModal.classList.add('hidden'); }
els.authBtn.addEventListener('click', () => openAuth('login'));
$('auth-close').addEventListener('click', closeAuth);
els.authModal.addEventListener('click', (e) => { if (e.target === els.authModal) closeAuth(); });
$('tab-login').addEventListener('click', () => openAuth('login'));
$('tab-register').addEventListener('click', () => openAuth('register'));

function updateAuthUi() {
  const signedIn = Boolean(token && currentUser);
  els.authBtn.classList.toggle('hidden', signedIn);
  els.logoutBtn.classList.toggle('hidden', !signedIn);
  els.userChip.classList.toggle('hidden', !signedIn);
  if (signedIn) els.userChip.textContent = `${currentUser.name} · ${currentUser.role}`;
}
els.logoutBtn.addEventListener('click', () => {
  token = null; currentUser = null;
  localStorage.removeItem('flowpark-token');
  localStorage.removeItem('flowpark-user');
  updateAuthUi();
  connectSocket();
  toast('Signed out.');
});

els.authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const data = await api(`/api/auth/${authMode}`, {
      method: 'POST',
      body: {
        name: $('auth-name').value,
        email: $('auth-email').value,
        password: $('auth-password').value,
      },
    });
    token = data.token; currentUser = data.user;
    localStorage.setItem('flowpark-token', token);
    localStorage.setItem('flowpark-user', JSON.stringify(currentUser));
    updateAuthUi(); closeAuth(); connectSocket();
    toast(`Welcome, ${currentUser.name} (${currentUser.role}).`);
  } catch (err) { toast(err.message, 'error'); }
});

// ── Realtime ─────────────────────────────────────────────────────────────
let socket = null;
function connectSocket() {
  if (socket) socket.disconnect();
  socket = io({ auth: { token } });
  socket.on('connect', () => {
    els.live.classList.add('online');
    els.live.innerHTML = '<span class="dot"></span> Live';
  });
  socket.on('disconnect', () => {
    els.live.classList.remove('online');
    els.live.innerHTML = '<span class="dot"></span> Reconnecting…';
  });
  socket.on('parkingUpdate', render);
  socket.on('allocationResult', (result) => {
    if (result.success) showTicket(result, Boolean(result.exited));
    else toast(result.message || 'Allocation failed', 'error');
  });
}

updateAuthUi();
connectSocket();
api('/api/state').then((data) => render(data.state)).catch(() => { /* socket will deliver state */ });
setInterval(() => { if (state) { renderTickets(); renderActivity(); } }, 60000);
