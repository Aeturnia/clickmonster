// Kingdoms K-1, stage K1-3: the player's interface (#83; docs/kingdoms-scope.md 5.1.1, 5.2, 5.5;
// docs/kingdoms-k1-plan.md 2.3). The plot map, the Kingdom Zone's Explore screen, the Hero tab's
// Kingdom section and the management view.
//
// Only views and pure helpers live here: main.js owns the state (ui.kingdom, in freshUi()), the
// reads (net.js), the requests and the confirmations, and passes helpers in. This module never
// imports main.js. Nothing here is drawn while Kingdoms are closed: main.js asks kingdomsOpen()
// first.
import { PLOT_WINDOW, KINGDOM_SIZE } from './data/kingdoms.js';
import {
  economyOpen, economyConfig, storageCap, BUILDINGS, PRODUCES, RESOURCES, RESOURCE_NAME, BUILDING_NAME, COST_KEYS, UNLIMITED,
} from './data/kingdom-economy.js';
import { readEconomy } from './engine/kingdom-economy.js';

// The per-account state (freshUi()). The window is the top-left plot of the 10 x 10 view; the cells
// are the loaded window's plots, by "x,y", and their key says which window they belong to.
export function freshKingdomState() {
  return {
    win: null, // { x, y }: the window's top-left plot
    cursor: null, // { x, y }: the plot in the tab order (roving focus)
    selected: null, // { x, y }: the plot whose details are shown
    cells: null, cellsKey: null, loadingKey: null, errorKey: null,
    owners: {}, // character id -> hero name
    myId: null, // the hero's character id (my_character()): a plot is theirs only if its owner is this
    mine: null, mineKey: null, mineLoading: null, mineErrorKey: null, // the hero's own plot row
    mineProblem: null, // why mineErrorKey is set: 'error' (the read failed) or 'mismatch' (not theirs)
    resyncedFor: null, // the mismatch the hero was last read again for, so it happens once per mismatch
    stale: false, mineStale: false, // reload when next drawn, keeping what is shown meanwhile
    recheck: false, // after a refusal: Claim waits for the plots to be read again
    hero: null, // the hero read after a refusal or mismatch: null, 'loading' or 'failed'
    // Each read's number (the K1-3 review, K1-UI03): an answer is used only if its read is still the
    // latest of its kind, so a slow, superseded read never replaces a newer one.
    plotsSeq: 0, mineSeq: 0, findSeq: 0,
    finding: false, note: null,
    // K2-3: the server's time, as the latest fresh reply settled it (char.kingdom.clock), with the
    // monotonic time it arrived at (performance.now()). The device's wall clock is never used, so a
    // clock changed after sign-in changes nothing (K2-UI01).
    serverAnchor: null,
    finishSeq: 0, finishReadFor: null, // the quiet read when a construction's finish comes (one per id)
    finishChecks: null, // { id, n }: successful reads that found that construction still pending (K2-UI02)
  };
}

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export const MAX_ORIGIN = KINGDOM_SIZE - PLOT_WINDOW + 1;
export const windowKey = (win) => (win ? `${win.x},${win.y}` : null);

// The window that shows (x, y), as near the middle as the map's edges allow.
export function windowAround(x, y) {
  const half = Math.floor(PLOT_WINDOW / 2);
  return { x: clamp(x - half + 1, 1, MAX_ORIGIN), y: clamp(y - half + 1, 1, MAX_ORIGIN) };
}
export const inWindow = (win, x, y) => !!win && x >= win.x && y >= win.y && x < win.x + PLOT_WINDOW && y < win.y + PLOT_WINDOW;
export function shiftWindow(win, dx, dy) {
  return { x: clamp(win.x + dx, 1, MAX_ORIGIN), y: clamp(win.y + dy, 1, MAX_ORIGIN) };
}

// What a plot is, for its label and its look. Unknown until the window's plots have loaded:
// a plot is never called free before that is known (the K1-3 plan).
export function plotStatus(k, x, y, char) {
  if (!k.cells || k.cellsKey !== windowKey(k.win)) return { kind: 'loading', text: 'Loading' };
  const p = k.cells[`${x},${y}`];
  if (!p) return { kind: 'free', text: 'Free' };
  if (p.status === 'reserved') return { kind: 'reserved', text: 'Reserved' };
  // The hero's own plot is one the database says they own, never one that only matches the
  // coordinates their Kingdom records: those may be out of date (the K1-3 review, K1-UI02).
  if (p.status === 'claimed' && k.myId && p.character_id === k.myId) return { kind: 'mine', text: 'Your Kingdom' };
  const name = k.owners[p.character_id];
  return { kind: 'claimed', text: name ? `Claimed by ${name}` : 'Claimed' };
}
const MARK = { free: '', reserved: 'R', claimed: 'C', mine: 'Y', loading: '' };

// Why a free plot can't be claimed now, or null if it can.
export function claimBlock(char, cfg) {
  if (char.kingdom) return 'You already have a Kingdom.';
  if (char.battle && !char.battle.over) return 'Finish your fight first.';
  if (char.level < cfg.minLevel) return `You must be level ${cfg.minLevel} to claim a plot.`;
  if ((char.gold || 0) < cfg.cost) return `Claiming costs ${cfg.cost} gold, carried. You carry ${char.gold || 0}. Withdraw gold at a bank first.`;
  return null;
}

// When the screen can't vouch for the hero or their plot (the K1-3 review, K1-UI01 and K1-UI02):
// what is wrong, and a way to try again. Claim and Release are withheld meanwhile.
export function kingdomNotice({ char, k, btn }) {
  if (k.hero === 'loading') return '<p class="small muted" aria-busy="true">Checking your hero…</p>';
  if (k.hero === 'failed') {
    return `<div class="notice bad" role="alert"><p class="small" style="margin:0">Couldn’t check your hero. Claiming and releasing wait until it is checked.</p>${btn('kresync', null, 'Try again', 'sm')}</div>`;
  }
  const p = char?.kingdom?.plot;
  if (p && k.mineErrorKey === `${p.x},${p.y}`) {
    const what = k.mineProblem === 'mismatch' ? `Plot ${p.x}, ${p.y} couldn’t be confirmed as your Kingdom.` : 'Couldn’t load your plot.';
    return `<div class="notice bad" role="alert"><p class="small" style="margin:0">${what}</p>${btn('kretry', null, 'Try again', 'sm')}</div>`;
  }
  return '';
}

// ------------------------------------------------------------ the plot map (the Map tab)
export function viewPlotMap({ char, k, cfg, esc, btn, fmt }) {
  const win = k.win;
  const cur = k.cursor && inWindow(win, k.cursor.x, k.cursor.y) ? k.cursor : { x: win.x, y: win.y };
  const loaded = k.cells && k.cellsKey === windowKey(win);
  // A failed read is shown even when the plots read before it stay on screen (the K1-3 re-review,
  // K1-UI01a): they may be out of date, and Try again reads them again.
  const failed = k.errorKey === windowKey(win);
  const cells = [];
  for (let y = win.y; y < win.y + PLOT_WINDOW; y++) {
    for (let x = win.x; x < win.x + PLOT_WINDOW; x++) {
      const s = failed && !loaded ? { kind: 'loading', text: 'Not loaded' } : plotStatus(k, x, y, char);
      const sel = k.selected && k.selected.x === x && k.selected.y === y;
      const label = `Plot ${x}, ${y}. ${s.text}${sel ? '. Selected' : ''}`;
      cells.push(`<button class="${s.kind}${sel ? ' sel' : ''}" data-a="kplot" data-v="${x},${y}" tabindex="${x === cur.x && y === cur.y ? '0' : '-1'}" aria-label="${esc(label)}"${sel ? ' aria-pressed="true"' : ' aria-pressed="false"'}>${MARK[s.kind]}</button>`);
    }
  }
  const last = { x: win.x + PLOT_WINDOW - 1, y: win.y + PLOT_WINDOW - 1 };
  const range = `Plots ${win.x} to ${last.x} across, ${win.y} to ${last.y} down`;
  const status = failed
    ? `<div class="notice bad" role="alert"><p class="small" style="margin:0">${loaded ? 'Couldn’t check these plots again. They may be out of date.' : 'Couldn’t load these plots.'}</p>${btn('kretry', null, 'Try again', 'sm')}</div>`
    : loaded ? '' : '<p class="small muted" aria-busy="true">Loading plots…</p>';
  const others = loaded ? Object.values(k.cells).sort((a, b) => a.y - b.y || a.x - b.x) : [];
  const free = loaded ? PLOT_WINDOW * PLOT_WINDOW - others.length : null;
  const list = loaded ? `<h3>In view</h3>
    <p class="small muted">${free === 0 ? 'No free plots in view.' : `${free} free ${free === 1 ? 'plot' : 'plots'} in view.`}${others.length ? ' Taken and reserved:' : ''}</p>
    ${others.length ? `<div class="rows">${others.map((p) => {
      const s = plotStatus(k, p.x, p.y, char);
      return `<button class="row" data-a="kplot" data-v="${p.x},${p.y}"><span class="lv num">${p.x}, ${p.y}</span><span class="nm">${esc(s.text)}</span><span class="go">Show</span></button>`;
    }).join('')}</div>` : ''}` : '';
  return `
    <div class="place-row"><h2>The Kingdom Lands</h2><span class="coords">${KINGDOM_SIZE} by ${KINGDOM_SIZE}</span></div>
    <p class="small muted" style="margin-top:6px">Choose a plot. Moving the view doesn’t move you: you stay at the gate.</p>
    <div class="plot-tools" role="group" aria-label="Move the view">
      ${btn('kwin', 'n', 'North', 'sm', win.y <= 1)}${btn('kwin', 'w', 'West', 'sm', win.x <= 1)}${btn('kwin', 'e', 'East', 'sm', win.x >= MAX_ORIGIN)}${btn('kwin', 's', 'South', 'sm', win.y >= MAX_ORIGIN)}
    </div>
    <p class="small muted" id="plot-range">${range}.</p>
    ${kingdomNotice({ char, k, btn })}
    ${status}
    <div class="map plots" id="plots" role="group" aria-label="${esc(`${range}, ${PLOT_WINDOW} by ${PLOT_WINDOW}`)}" aria-describedby="plot-help" style="--n:${PLOT_WINDOW}">${cells.join('')}</div>
    <div class="legend"><span><b>Y</b> Yours</span><span><b>C</b> Claimed</span><span><b>R</b> Reserved</span><span>Blank: free</span><span id="plot-help">Tap a plot to see it. With a keyboard, arrow keys move between plots, and past the edge move the view by one row.</span></div>
    ${viewSelected({ char, k, cfg, esc, btn, fmt })}
    <h3>Find a plot</h3>
    <div class="plot-find">
      ${char.kingdom ? btn('kmine', null, 'My Kingdom', 'sm') : ''}
      ${btn('kfind', 'near', 'Nearest free plot', 'sm', k.finding)}
      ${btn('kfind', 'random', 'Random free plot', 'sm', k.finding)}
    </div>
    <div class="plot-jump" role="group" aria-label="Show a plot by its coordinates">
      <label class="field">Across <input id="kjump-x" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${esc(k.jumpX ?? '')}"></label>
      <label class="field">Down <input id="kjump-y" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${esc(k.jumpY ?? '')}"></label>
      ${btn('kjump', null, 'Show plot', 'sm')}
    </div>
    ${k.note ? `<p class="small" role="status">${esc(k.note)}</p>` : ''}
    ${list}`;
}

// The selected plot: what it is, and what can be done with it.
function viewSelected({ char, k, cfg, esc, btn, fmt }) {
  if (!k.selected || !inWindow(k.win, k.selected.x, k.selected.y)) return '';
  const { x, y } = k.selected;
  const s = plotStatus(k, x, y, char);
  let act = '';
  if (s.kind === 'free') {
    // After a refusal, Claim waits until the hero and the plots are read again (K1-UI01).
    const why = claimBlock(char, cfg)
      || (k.hero === 'failed' ? 'Your hero couldn’t be checked. Try again above.'
        : k.recheck && k.errorKey === windowKey(k.win) ? 'The plots couldn’t be checked again. Try again above.'
          : k.hero || k.recheck ? 'Checking the plots again…' : null);
    act = `${btn('kclaim', `${x},${y}`, `Claim for ${fmt(cfg.cost)} gold`, 'primary', !!why)}${why ? `<p class="small muted">${esc(why)}</p>` : ''}`;
  } else if (s.kind === 'mine') {
    act = btn('kmanage', null, 'Manage my Kingdom', 'primary');
  }
  return `<div class="plot-sel" aria-live="polite"><h3>Plot ${x}, ${y}</h3><p class="small">${esc(s.text)}.</p>${act}</div>`;
}

// ------------------------------------------------------------ the Kingdom Zone's Explore screen
export function viewKingdomPlace({ char, k, cfg, esc, btn, fmt, zone }) {
  const plot = ownPlot(char);
  const own = char.kingdom && !plot ? MALFORMED_NOTICE
    : char.kingdom
    ? `<p>Your Kingdom is on plot ${plot.x}, ${plot.y}.</p>${btn('kmanage', null, 'Manage my Kingdom', 'primary', !k.mine)}`
    : `<p>Each hero may hold one plot here, as their Kingdom. Choose a free plot on the plot map to claim it.</p>
       <p class="small muted">Claiming needs level ${cfg.minLevel} and costs ${fmt(cfg.cost)} gold, paid from the gold you carry. A Kingdom can’t be moved later.</p>
       ${btn('tab', 'map', 'Open the plot map', 'primary')}`;
  return `<div class="place">
      <div class="place-row"><h2>${esc(zone.name)}</h2><span class="coords">The gate</span></div>
      <p class="here">${esc(zone.desc)}</p>
    </div>
    ${kingdomNotice({ char, k, btn })}
    ${own}`;
}

// ------------------------------------------------------------ the Hero tab's Kingdom section (5.5)
export function viewHeroKingdom({ char, k, cfg, esc, btn, fmt, inZone }) {
  let body;
  if (!char.kingdom) {
    body = `<p class="small">You have no Kingdom yet. Each hero may claim one plot in the Kingdom Lands, reached from the Crossroads on the Overworld.</p>
      <p class="small muted">Claiming needs level ${cfg.minLevel} and costs ${fmt(cfg.cost)} gold, carried.</p>`;
  } else if (!ownPlot(char)) {
    body = `<p class="small">${esc(char.name)}’s Kingdom.</p>${MALFORMED_NOTICE}`;
  } else if (inZone) {
    body = `<p class="small">${esc(char.name)}’s Kingdom, on plot ${char.kingdom.plot.x}, ${char.kingdom.plot.y}.</p>${heroEconomySummary({ char, k, fmt })}${btn('kmanage', null, 'Manage my Kingdom', 'primary')}`;
  } else {
    body = `<p class="small">${esc(char.name)}’s Kingdom, on plot ${char.kingdom.plot.x}, ${char.kingdom.plot.y}.</p>${heroEconomySummary({ char, k, fmt })}
      <p class="small muted">Travel to the Kingdom Lands to manage it.</p>`;
  }
  return `<h3>Kingdom</h3>${body}`;
}

// ------------------------------------------------------------ the economy (K2-3; plan 2.7)
export { BUILDING_NAME }; // defined with the resource names, shared with the admin console (K2-4)

// The server's time now: the latest fresh reply's, plus the monotonic time elapsed since it arrived.
// Never the device's wall clock, which a player or the system can change at any time (K2-UI01).
export function serverNow(k) {
  const a = k.serverAnchor;
  return a ? a.time + (performance.now() - a.at) : null;
}

// K2-UI03: the hero's plot, only if it is a plot on the map: a malformed Kingdom (missing or invalid
// plot) is never drawn or read by guessed coordinates.
export function ownPlot(char) {
  const p = char?.kingdom?.plot;
  return p && typeof p === 'object' && Number.isInteger(p.x) && Number.isInteger(p.y)
    && p.x >= 1 && p.y >= 1 && p.x <= KINGDOM_SIZE && p.y <= KINGDOM_SIZE ? p : null;
}
export const MALFORMED_NOTICE = '<div class="notice bad" role="alert"><p class="small" style="margin:0">This Kingdom’s records need a staff member’s attention. Managing it waits until then.</p></div>';

export function durationText(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${s % 60 ? ` ${s % 60}s` : ''}`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h${m % 60 ? ` ${m % 60}m` : ''}`;
  return `${Math.floor(h / 24)}d${h % 24 ? ` ${h % 24}h` : ''}`;
}
export function costText(cost, fmt) {
  return COST_KEYS.filter((r) => cost[r]).map((r) => (r === 'gold' ? `${fmt(cost.gold)} gold` : `${fmt(cost[r])} ${RESOURCE_NAME[r]}`)).join(', ') || 'nothing';
}
const capText = (cap, fmt) => (cap === Number.MAX_SAFE_INTEGER ? 'no limit' : fmt(cap));

// The economic state to show: the hero's Kingdom as the server settled it in its reply, or why not.
export function economyState(char) {
  if (!economyOpen() || !char?.kingdom) return { closed: true };
  const econ = economyConfig();
  const r = readEconomy(char.kingdom, econ.MAX_BUILDING_LEVEL);
  if (r.malformed) return { malformed: true };
  return { state: r.state, econ };
}

// What stops a building's next level being started now, or null.
function startBlock(char, s, econ, building) {
  if (s.construction) return 'A construction is under way. One at a time.';
  const to = s.levels[building] + 1;
  if (to > econ.MAX_BUILDING_LEVEL) return 'At its highest level.';
  const cost = econ.BUILD_COST[building][to];
  for (const r of RESOURCES) if (s.stock[r] < cost[r]) return `You need ${cost[r] - s.stock[r]} more ${RESOURCE_NAME[r]}.`;
  if ((char.gold || 0) < cost.gold) return `You need ${cost.gold - (char.gold || 0)} more gold, carried.`;
  return null;
}

// The construction under way: what, to what level, and when it finishes by the server's clock. The
// countdown and the progress bar are drawn empty, and filled in place by updateCountdowns(), so the
// view's markup doesn't change from one second to the next: a redraw would otherwise rebuild the whole
// sheet each second, losing its scroll, focus and nodes.
function constructionLine(k, c, fmt) {
  const total = c.finishAt - c.startedAt;
  return `<p class="small">${BUILDING_NAME[c.building]}, to level ${fmt(c.toLevel)}. <span class="kcountdown" data-finish="${c.finishAt}"></span></p>`
    + `<progress class="kprogress" data-finish="${c.finishAt}" max="${total}" aria-label="${BUILDING_NAME[c.building]} construction"></progress>`;
}

// Fill every construction countdown and progress bar on screen, from the server's clock (K2-3).
// Called after each redraw, and each second while a construction is under way, instead of a redraw.
export function updateCountdowns(k, root = document) {
  const now = serverNow(k);
  for (const el of root.querySelectorAll('.kcountdown')) {
    const left = Number(el.dataset.finish) - now;
    const text = now == null ? '' : left > 0 ? `Finishes in ${durationText(left)}.` : 'Finishing…';
    if (el.textContent !== text) el.textContent = text;
  }
  for (const p of root.querySelectorAll('.kprogress')) {
    if (now == null) continue;
    const total = Number(p.max);
    p.value = Math.min(total, Math.max(0, total - (Number(p.dataset.finish) - now)));
  }
}

// The management view's economy (plan 2.7). The buttons carry what the player saw, read when one is
// pressed: the ownership instance (data-plot), the level built from and the construction revision
// (data-from, data-rev), or the construction's id (data-construction). Their keys stay
// kbuild/kcancel and the building, so a pending press survives redraws.
function economyPanel({ char, k, esc, btn, fmt, plotId }) {
  const e = economyState(char);
  if (e.closed) return '<h3>Buildings and resources</h3><p class="small muted">The Kingdom’s economy isn’t open yet.</p>';
  if (e.malformed) {
    return '<h3>Buildings and resources</h3><div class="notice bad" role="alert"><p class="small" style="margin:0">This Kingdom’s records need a staff member’s attention. Building, cancelling and releasing wait until then.</p></div>';
  }
  const { state: s, econ } = e;
  const ready = plotId != null;
  const stock = RESOURCES.map((r) => {
    const cap = storageCap(econ, r, s.levels.storehouse);
    const full = s.stock[r] >= cap;
    return `<li><span>${RESOURCE_NAME[r]}</span> <b class="num">${fmt(s.stock[r])}</b> <span class="muted">of ${capText(cap, fmt)}${full && r !== 'material' ? ', full: paused' : full ? ', full' : ''}</span></li>`;
  }).join('');
  const buildings = BUILDINGS.map((b) => {
    const level = s.levels[b];
    const what = b === 'storehouse'
      ? `Holds up to ${['ore', 'food', 'wood'].map((r) => `${capText(storageCap(econ, r, level), fmt)} ${RESOURCE_NAME[r]}`).join(', ')}.`
      : level === 0 ? 'Not built.' : `Makes ${fmt(econ.OUTPUT[b][level])} ${RESOURCE_NAME[PRODUCES[b]]} an hour.`;
    const to = level + 1;
    let next;
    if (to > econ.MAX_BUILDING_LEVEL) next = '<p class="small muted">At its highest level.</p>';
    else {
      const cost = econ.BUILD_COST[b][to];
      const why = !ready ? null : startBlock(char, s, econ, b);
      const label = `${level === 0 ? 'Build' : `Upgrade to level ${fmt(to)}`} for ${costText(cost, fmt)}`;
      const attrs = ready ? ` data-plot="${plotId}" data-from="${level}" data-rev="${s.rev}"` : '';
      next = `${btn('kbuild', b, label, 'sm', !ready || !!why).replace('<button ', `<button${attrs} `)}<p class="small muted">Takes ${durationText(econ.BUILD_TIME[b][to] * 1000)}.${why ? ` ${esc(why)}` : ''}</p>`;
    }
    return `<div class="kbuilding"><h4>${BUILDING_NAME[b]} <span class="muted">level ${fmt(level)}</span></h4><p class="small">${what}</p>${next}</div>`;
  }).join('');
  const c = s.construction;
  const under = c
    ? `<h3>Under construction</h3>${constructionLine(k, c, fmt)}${ready ? btn('kcancel', c.building, 'Cancel and refund', 'sm').replace('<button ', `<button data-plot="${plotId}" data-construction="${esc(c.id)}" `) : ''}`
    : '';
  return `<h3>Stock</h3><ul class="kstock">${stock}</ul>${under}<h3>Buildings</h3>${buildings}`;
}

// The Hero tab's summary (plan 2.7): the stock, the levels and any construction. No Cancel (question 5).
export function heroEconomySummary({ char, k, fmt }) {
  const e = economyState(char);
  if (e.closed || e.malformed) return '';
  const { state: s } = e;
  const stock = RESOURCES.map((r) => `${fmt(s.stock[r])} ${RESOURCE_NAME[r]}`).join(', ');
  const levels = BUILDINGS.map((b) => `${BUILDING_NAME[b]} ${fmt(s.levels[b])}`).join(', ');
  return `<p class="small">Stock: ${stock}.</p><p class="small">Buildings: ${levels}.</p>${s.construction ? constructionLine(k, s.construction, fmt) : ''}`;
}

// ------------------------------------------------------------ the management view
// Release is offered only once the hero's own plot row is loaded, current, and theirs by its owner
// (K1-UI02), and the hero isn't being read again (K1-UI01): the button carries that row's ownership
// instance id, which the release names (K1-DB01). Otherwise the sheet says why, with Try again.
export function sheetKingdom({ char, k, esc, btn, fmt }) {
  const p = ownPlot(char);
  if (!p) {
    return `<div class="panel">
    <div class="panel-head"><h2 id="sheet-title" tabindex="-1">${esc(char.name)}’s Kingdom</h2>${btn('close', null, 'Close', 'sm ghost')}</div>
    ${MALFORMED_NOTICE}
  </div>`;
  }
  const mk = p ? `${p.x},${p.y}` : null;
  const ready = !!k.mine && k.mineKey === mk && !k.mineStale && !k.hero; // k.mine is set only for the hero's own row (loadMine)
  const e = economyState(char);
  // K2-3: Release is withheld while a construction is under way (question 11): the server refuses it.
  const building = !!e.state?.construction;
  const release = e.malformed ? '<p class="small muted">Releasing waits until a staff member has looked at your Kingdom’s records.</p>'
    : building ? '<p class="small muted">Cancel the construction first. A Kingdom can’t be released while one is under way.</p>'
      : ready ? btn('krelease', String(k.mine.id), 'Release my Kingdom', 'danger')
        : kingdomNotice({ char, k, btn }) || '<p class="small muted" aria-busy="true">Loading your plot…</p>';
  const notice = !ready && !e.closed && !e.malformed ? (kingdomNotice({ char, k, btn }) || '<p class="small muted" aria-busy="true">Loading your plot…</p>') : '';
  return `<div class="panel">
    <div class="panel-head"><h2 id="sheet-title" tabindex="-1">${esc(char.name)}’s Kingdom</h2>${btn('close', null, 'Close', 'sm ghost')}</div>
    <p class="small">On plot ${p ? `${p.x}, ${p.y}` : 'none'}.</p>
    ${notice}
    ${economyPanel({ char, k, esc, btn, fmt, plotId: ready ? k.mine.id : null })}
    <h3>Release</h3>
    <p class="small muted">${e.closed ? 'Releasing gives up your plot and everything on it. Nothing is refunded.' : 'Releasing gives up your plot, its buildings and its stock. Nothing is refunded.'}</p>
    ${release}
  </div>`;
}

// The cancel's question (tier 3, a normal dialog: it refunds in full and loses nothing; plan 2.7).
export function cancelQuestion(c, fmt) {
  return {
    title: `Cancel the ${BUILDING_NAME[c.building]}’s construction?`,
    points: [`Everything it cost is refunded: ${costText(c.paid, fmt)}.`, 'The building stays at its current level.'],
    confirm: 'Cancel and refund', cancel: 'Keep building', tone: 'normal',
  };
}

// The parts of the claim confirmation (tier 2, focus on Cancel; question 7).
export function claimQuestion(x, y, cfg, fmt) {
  return {
    title: `Claim plot ${x}, ${y}?`,
    points: [
      `It costs ${fmt(cfg.cost)} gold, from the gold you carry.`,
      'Your Kingdom can’t be moved later. You can release it, but you lose it.',
    ],
    confirm: `Claim for ${fmt(cfg.cost)} gold`, cancel: 'Not now',
  };
}
