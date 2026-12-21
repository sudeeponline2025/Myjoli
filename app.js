import {
  auth, db, googleProvider, signInWithPopup, onAuthStateChanged, signOut,
  collection, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, query, onSnapshot, increment, serverTimestamp
} from './firebase-config.js';
import { DISTRICTS } from './locations.js';

const DAY = 86400000;
const TALUK_DISTRICT = Object.fromEntries(Object.entries(DISTRICTS).flatMap(([d, ts]) => ts.map(t => [t, d])));
// Filter values: 'All', 'D:<district>' (whole district) or 'T:<taluk>' (single taluk)
const locMatch = (j, f) => f === 'All' || (f.startsWith('D:') ? TALUK_DISTRICT[j.town] === f.slice(2) : j.town === f.slice(2));
const locLabel = f => f === 'All' ? 'All Kerala' : f.startsWith('D:') ? `${f.slice(2)} district` : f.slice(2);
const HOURS = [
  { k: 'lt4', l: 'Under 4 hrs', f: h => h < 4 },
  { k: '4to8', l: '4 to 8 hrs', f: h => h >= 4 && h <= 8 },
  { k: 'gt8', l: 'Over 8 hrs', f: h => h > 8 }
];
const DEFAULT_FILTER = { town: 'All', jt: 'All', hr: 'All', sort: 'new' };
const COLORS = ['#6D4AFF', '#A855F7', '#D946EF', '#0EA5E9', '#14B8A6', '#F59E0B'];
const WA_TEXT = 'Hi, I saw your vacancy on MyJoli and would like to know more.';
const TOUR = [
  { h: 'Browse vacancies', p: 'Search, or use Filters to choose town, job type, hours and sort order.' },
  { h: 'Contact in one tap', p: 'Sign in with Google once, then reach the shop on WhatsApp or by call.' },
  { h: 'Hiring staff?', p: 'Switch at the top to post a vacancy. Posting is free and stays up until you remove it.' }
];

const ICON = {
  find: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  account: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>',
  mine: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="3"/><path d="M9 7V5a2 2 0 012-2h2a2 2 0 012 2v2"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
};

ICON.more = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="12" cy="19" r="1.9"/></svg>';

const S = {
  user: null,
  ready: false,
  jobs: [],
  mode: localStorage.getItem('myjoli_mode') === 'hire' ? 'hire' : (localStorage.getItem('myjoli_mode') === 'seek' ? 'seek' : null),
  tab: 'find',
  filter: { ...DEFAULT_FILTER, q: '' },
  draft: null,
  modal: null,
  contact: null,
  signing: false,
  signErr: '',
  expanded: null,
  filtersOpen: false,
  switchPrompt: false,
  menuOpen: false,
  viewed: new Set(),
  post: { err: '' },
  toast: '',
  tour: localStorage.getItem('myjoli_tour') !== 'done',
  tourStep: 0,
  installEvt: null
};
S.tab = S.mode === 'hire' ? 'mine' : 'find';

/* ---------- helpers ---------- */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = n => String(n).split(' ').filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const colorFor = n => COLORS[[...String(n)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const mask = p => p.slice(0, 2) + ' ••• ••' + p.slice(-2);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const createdMs = j => j.createdAt?.toMillis?.() ?? Date.now();
const payNum = j => Number(String(j.pay).replace(/[^\d.]/g, '')) || 0;
const isOwn = j => !!(S.user && j.ownerUid === S.user.uid);
const findJob = id => S.jobs.find(j => j.id === id);
const myJobs = () => S.jobs.filter(isOwn).sort((a, b) => createdMs(b) - createdMs(a));
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const inAppBrowser = () => /Instagram|FBAN|FBAV|FB_IAB|Messenger|Line\/|Twitter|Snapchat|MicroMessenger/i.test(navigator.userAgent);
const isAndroid = () => /android/i.test(navigator.userAgent);
// Android: an intent link asks the system to open this page in Chrome. iOS cannot be opened from code.
const browserHref = () => isAndroid()
  ? `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(location.href)};end`
  : location.href;
const installDismissed = () => Date.now() - Number(localStorage.getItem('myjoli_install_dismissed') || 0) < 7 * DAY;

function friendly(e) {
  const c = e?.code || '';
  if (c.includes('network')) return 'Network problem. Check your connection and try again.';
  if (c.includes('unauthorized-domain')) return 'Sign-in is not enabled on this website yet. Add this address in Firebase.';
  if (c.includes('permission')) return 'You do not have permission to do that.';
  if (c.includes('popup-blocked')) return 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.';
  return 'Something went wrong. Please try again.';
}

/* ---------- filtering ---------- */
function matchesFilter(j, f) {
  const hr = HOURS.find(h => h.k === f.hr);
  const q = (f.q || '').trim().toLowerCase();
  return (locMatch(j, f.town))
    && (f.jt === 'All' || j.jt === f.jt)
    && (!hr || (j.hrs && hr.f(Number(j.hrs))))
    && (!q || [j.title, j.shop, j.desc, j.town].join(' ').toLowerCase().includes(q));
}

function visibleJobs() {
  const list = S.jobs.filter(j => matchesFilter(j, S.filter));
  if (S.filter.sort === 'pay') return list.sort((a, b) => payNum(b) - payNum(a));
  return list.sort((a, b) => createdMs(b) - createdMs(a));
}

function activeChips() {
  const f = S.filter, out = [];
  if (f.town !== 'All') out.push({ k: 'town', label: locLabel(f.town) });
  if (f.jt !== 'All') out.push({ k: 'jt', label: f.jt });
  if (f.hr !== 'All') out.push({ k: 'hr', label: HOURS.find(h => h.k === f.hr).l });
  if (f.sort === 'pay') out.push({ k: 'sort', label: 'Highest pay' });
  return out;
}

function countDraft() {
  return S.jobs.filter(j => matchesFilter(j, { ...S.draft, q: S.filter.q })).length;
}

/* ---------- data ---------- */
function watchJobs() {
  onSnapshot(
    query(collection(db, 'jobs')),
    snap => {
      S.jobs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      S.ready = true;
      refresh();
    },
    () => { S.ready = true; toast('Could not load vacancies. Check your connection.'); }
  );
}

async function ensureUser(uid) {
  const ref = doc(db, 'users', uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) await setDoc(ref, { createdAt: serverTimestamp() });
}

/* ---------- rendering ---------- */
function render() {
  document.body.dataset.mode = S.mode || 'seek';
  const banner = inAppBrowser() ? inAppBannerHTML() : '';
  if (!S.mode) {
    $('app').innerHTML = banner + chooserHTML();
  } else {
    $('app').innerHTML = banner + (S.mode === 'hire' ? hireHTML() : seekHTML()) + dockHTML();
  }
  // Overlays sit outside the page so they are always centred on the screen.
  $('overlay-root').innerHTML =
    (S.modal ? modalHTML() : '') +
    (S.switchPrompt ? switchPromptHTML() : '') +
    (S.tour && S.mode ? tourHTML() : '') +
    (S.toast ? toastHTML() : '');
}

// Live data updates must not close an open sheet or wipe the search box.
function refresh() {
  if (S.modal || (S.tour && S.mode)) return;
  if (S.mode === 'seek' && S.tab === 'find' && $('results')) {
    $('bar').innerHTML = barHTML();
    $('results').innerHTML = resultsHTML();
  } else {
    render();
  }
}

function toast(msg) {
  S.toast = msg;
  render();
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => { S.toast = ''; render(); }, 2400);
}
const toastHTML = () => `<div class="toast" role="status">${esc(S.toast)}</div>`;

function accountChip() {
  return S.user
    ? `<button class="link-btn sm" data-act="account" aria-label="Account">${esc((S.user.displayName || S.user.email || 'Account').split(' ')[0])}</button>`
    : `<button class="link-btn sm" data-act="signin">Sign in</button>`;
}

function modeSwitchHTML() {
  return `<div class="mode-switch" role="tablist" aria-label="Choose what you are here to do">
    <button role="tab" aria-selected="${S.mode === 'seek'}" data-act="mode" data-v="seek">Find work</button>
    <button role="tab" aria-selected="${S.mode === 'hire'}" data-act="mode" data-v="hire">Hire staff</button>
  </div>`;
}

function chooserHTML() {
  return `<section class="chooser">
    <div class="brand big"><img src="logo.svg" alt="" width="44" height="44">MyJoli</div>
    <h1>What brings you here?</h1>
    <p class="sub">Choose one. You can switch at the top of the screen later.</p>
    <button class="choice" data-act="choose" data-v="seek">
      <span class="choice-title">I'm looking for work</span>
      <span class="choice-sub">Browse part-time and full-time vacancies near you. Free.</span>
    </button>
    <button class="choice hire" data-act="choose" data-v="hire">
      <span class="choice-title">I'm hiring staff</span>
      <span class="choice-sub">Post a vacancy for your shop or business. Free.</span>
    </button>
  </section>`;
}

function jobRow(j) {
  if (S.expanded === j.id && isOwn(j)) return ownCardHTML(j);
  if (S.expanded === j.id && !isOwn(j)) return jobCardHTML(j);
  const own = isOwn(j);
  const pt = j.jt === 'Part-time';
  const name = j.title || j.shop || 'Vacancy';
  const pay = j.pay ? `Rs ${esc(j.pay)}<small>${esc(j.unit || '')}</small>` : `<small>Pay not stated</small>`;
  return `
  <button class="job" data-act="${own ? 'manage' : 'open'}" data-id="${esc(j.id)}" aria-label="${esc(name)}, ${esc(j.town)}" style="--c:${colorFor(name)}">
    <span class="mono" aria-hidden="true">${esc(initials(name))}</span>
    <span class="meta">
      <span class="name">${esc(name)}${own ? '<em>Yours</em>' : ''}</span>
      ${j.title && j.shop ? `<span class="desc">${esc(j.shop)}</span>` : ''}
      <span class="desc">${esc(j.desc)}</span>
      <span class="tags">${j.jt ? `<span class="tag ${pt ? 'pt' : ''}">${esc(j.jt)}</span> · ` : ''}${j.hrs ? `<span class="tag">${esc(j.hrs)} hrs a day</span> · ` : ''}<span class="tag">${esc(j.town)}</span></span>
    </span>
    <span class="pay">${pay}</span>
  </button>`;
}

// Your own vacancy, expanded in place with its stats and a Remove button.
function ownCardHTML(j) {
  const name = j.title || j.shop || 'Vacancy';
  return `
  <article class="job-card" id="job-${esc(j.id)}" style="--c:${colorFor(name)}">
    <button class="job-head" data-act="manage" data-id="${esc(j.id)}" aria-expanded="true">
      <span class="mono" aria-hidden="true">${esc(initials(name))}</span>
      <span class="meta">
        <span class="name">${esc(name)}<em>Yours</em></span>
        ${j.shop ? `<span class="desc">${esc(j.shop)}</span>` : ''}
        <span class="tags">${esc(j.town)}${j.jt ? ' · ' + esc(j.jt) : ''}</span>
      </span>
      <span class="pay">${j.pay ? `Rs ${esc(j.pay)}<small>${esc(j.unit || '')}</small>` : '<small>Not stated</small>'}</span>
    </button>
    <div class="job-body">
      <div class="facts">
        <div><b>${j.views || 0}</b><span>views</span></div>
        <div><b>Live</b><span>status</span></div>
        <div><b>Free</b><span>plan</span></div>
      </div>
      <div class="group"><div class="field stack"><span class="sub small">About the work</span><p class="body">${esc(j.desc)}</p></div></div>
      <button class="btn danger" data-act="remove" data-id="${esc(j.id)}">Remove vacancy</button>
    </div>
  </article>`;
}

// The open vacancy, shown as a card in the same place in the list.
function jobCardHTML(j) {
  const name = j.title || j.shop || 'Vacancy';
  const rows = [
    j.jt && ['Job type', esc(j.jt)],
    j.hrs && ['Hours', `${esc(j.hrs)} a day`],
    ['Pay', j.pay ? `Rs ${esc(j.pay)} ${esc(j.unit || '')}` : 'Not stated'],
    ['Town', esc(j.town)]
  ].filter(Boolean);
  const contacted = S.contact && S.contact.id === j.id;
  let action;
  if (contacted) {
    const wa = `https://wa.me/91${S.contact.phone}?text=${encodeURIComponent(WA_TEXT)}`;
    action = `<a class="btn green" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>
      <a class="btn ghost" href="tel:+91${S.contact.phone}">Call ${esc(mask(S.contact.phone))}</a>`;
  } else if (S.user) {
    action = `<button class="btn" data-act="contact" data-id="${esc(j.id)}">Contact shop</button>`;
  } else {
    action = `<button class="btn" data-act="google" data-pending="contact" data-id="${esc(j.id)}" ${S.signing ? 'disabled' : ''}>${S.signing ? 'Signing in…' : 'Continue with Google to contact'}</button>`;
  }
  return `
  <article class="job-card" id="job-${esc(j.id)}" style="--c:${colorFor(name)}">
    <button class="job-head" data-act="open" data-id="${esc(j.id)}" aria-expanded="true">
      <span class="mono" aria-hidden="true">${esc(initials(name))}</span>
      <span class="meta">
        <span class="name">${esc(name)}</span>
        ${j.shop ? `<span class="desc">${esc(j.shop)}</span>` : ''}
        <span class="tags">${esc(j.town)}${j.jt ? ' · ' + esc(j.jt) : ''}</span>
      </span>
      <span class="pay">${j.pay ? `Rs ${esc(j.pay)}<small>${esc(j.unit || '')}</small>` : '<small>Not stated</small>'}</span>
    </button>
    <div class="job-body">
      <div class="group">${rows.map(([l, v]) => `<div class="field"><span>${l}</span><span>${v}</span></div>`).join('')}</div>
      <div class="group"><div class="field stack"><span class="sub small">About the work</span><p class="body">${esc(j.desc)}</p></div></div>
      ${errorHTML()}
      ${action}
      ${!S.user && !contacted ? '<p class="sub small center">Browsing is free. Sign in only when you want the shop’s number.</p>' : ''}
      <button class="linkbtn full" data-act="report" data-id="${esc(j.id)}">Report this listing</button>
    </div>
  </article>`;
}

/* ---------- job seeker screens ---------- */
function seekHTML() {
  if (S.tab === 'account') return accountPageHTML();
  return `
  <header class="top">
    <div class="topbar">
      <span class="brand"><img src="logo.svg" alt="" width="26" height="26">MyJoli</span>
      ${seekTopbarRight()}
    </div>
    ${modeSwitchHTML()}
  </header>
  <p class="eyebrow">Job seeker · free</p>
  <h1>Vacancies</h1>
  <p class="sub">Part-time and full-time work at local shops across Kerala.</p>
  <label class="search">
    <input id="q" type="search" placeholder="Search by shop, work or town" value="${esc(S.filter.q)}" aria-label="Search vacancies">
  </label>
  <div class="bar" id="bar">${barHTML()}</div>
  <div id="results">${resultsHTML()}</div>`;
}

function seekTopbarRight() {
  return `<div class="topbar-right">
    ${accountChip()}
    <div class="menu-wrap">
      <button class="icon-btn" data-act="menu" aria-label="More options" aria-expanded="${S.menuOpen}">${ICON.more}</button>
      ${S.menuOpen ? menuHTML() : ''}
    </div>
  </div>`;
}

function menuHTML() {
  return `<div class="menu" role="menu">
    <button role="menuitem" data-act="menu-go" data-v="find">Vacancies</button>
    <button role="menuitem" data-act="menu-go" data-v="account">Account</button>
    <button role="menuitem" data-act="menu-switch">Switch to hiring</button>
    ${isStandalone() || inAppBrowser() ? '' : '<button role="menuitem" data-act="install-help">Install app</button>'}
  </div>`;
}

function accountPageHTML() {
  const right = S.mode === 'hire' ? accountChip() : seekTopbarRight();
  return `
  <header class="top">
    <div class="topbar">
      <span class="brand"><img src="logo.svg" alt="" width="26" height="26">MyJoli</span>
      ${right}
    </div>
    ${modeSwitchHTML()}
  </header>
  <p class="eyebrow">Account</p>
  <h1>${S.user ? 'You' : 'Sign in'}</h1>
  <p class="sub">${S.user ? esc(S.user.email || S.user.displayName || 'Signed in') : 'Sign in with Google to contact shops.'}</p>
  ${S.user
    ? '<button class="btn ghost" data-act="signout">Sign out</button>'
    : '<button class="btn" data-act="google">Continue with Google</button>'}
  ${errorHTML()}
  ${isStandalone() || inAppBrowser() ? '' : '<button class="option" data-act="install-help">Install app <span class="mut">Home screen</span></button>'}`;
}

function errorHTML() {
  return S.signErr ? `<div class="error" role="alert">${esc(S.signErr)}</div>` : '';
}

function installCardHTML() {
  if (isStandalone() || installDismissed() || inAppBrowser()) return '';
  return `<div class="install-card">
    <div class="install-text"><b>Install MyJoli</b><span>Open it from your home screen, like an app.</span></div>
    <button class="btn sm" data-act="install">Install</button>
    <button class="x-btn" data-act="dismiss-install" aria-label="Dismiss">×</button>
  </div>`;
}

function barHTML() {
  const n = visibleJobs().length;
  const chips = activeChips();
  const count = S.ready ? plural(n, 'vacancy', 'vacancies') : 'Loading…';
  return `
  ${installCardHTML()}
  <div class="toolbar">
    <button class="link-btn" data-act="open-filters" aria-expanded="${S.filtersOpen}">Filters${chips.length ? `<sup>${chips.length}</sup>` : ''}</button>
    <span class="count" aria-live="polite">${count}</span>
  </div>
  ${S.filtersOpen ? `<div class="filter-card" id="filter-panel">${filterPanelInner()}</div>` : ''}
  ${chips.length ? `
    <div class="active-row" aria-label="Active filters">
      ${chips.map(c => `<button class="token" data-act="remove-filter" data-k="${c.k}" aria-label="Remove ${esc(c.label)}">${esc(c.label)}<span aria-hidden="true">×</span></button>`).join('')}
      <button class="link-btn sm" data-act="clear">Clear all</button>
    </div>` : ''}`;
}

function resultsHTML() {
  if (!S.ready) return '<div class="list"><div class="skel"></div><div class="skel"></div></div>';
  const list = visibleJobs();
  if (!list.length) {
    return `<div class="empty"><b>No vacancies match</b>Try another town, or clear the filters.<br><br><button class="linkbtn" data-act="clear">Clear filters</button></div>`;
  }
  return `<div class="list">${list.map(jobRow).join('')}</div>`;
}

/* ---------- hiring screens ---------- */
function hireHTML() {
  if (S.tab === 'account') return accountPageHTML();
  return `
  <header class="top">
    <div class="topbar">
      <span class="brand"><img src="logo.svg" alt="" width="26" height="26">MyJoli</span>
      ${accountChip()}
    </div>
    ${modeSwitchHTML()}
  </header>
  <p class="eyebrow">Hiring staff · free</p>
  <h1>My vacancies</h1>
  <p class="sub">Posting is free. Vacancies stay up until you remove them.</p>
  ${hireBody()}`;
}

function hireBody() {
  if (!S.user) {
    return `<div class="signin-box">
      <b>Sign in with Google to post</b>
      <span>Your shop phone number is shown only to job seekers who sign in.</span>
      <button class="btn" data-act="google" data-pending="post">Continue with Google</button>
      ${errorHTML()}
    </div>`;
  }
  const list = myJobs();
  if (!list.length) {
    return `<div class="empty"><b>No vacancy yet</b>Post one and workers in your town can contact you.<br><br><button class="btn sm" data-act="post">Post a vacancy</button></div>`;
  }
  const views = list.reduce((s, j) => s + (j.views || 0), 0);
  return `
  <div class="facts">
    <div><b>${list.length}</b><span>live</span></div>
    <div><b>${views}</b><span>views</span></div>
    <div><b>Free</b><span>plan</span></div>
  </div>
  <div class="sec">Your listings</div>
  <div class="list">${list.map(jobRow).join('')}</div>`;
}

/* ---------- bottom navigation ---------- */
function dockHTML() {
  if (S.mode !== 'hire') return '';
  if (S.mode === 'hire') {
    return `<nav class="dock dock-hire" aria-label="Hiring navigation">
      <div class="seg">
        <button role="tab" aria-selected="${S.tab === 'mine'}" data-act="tab" data-v="mine">${ICON.mine}<span>My vacancies</span></button>
      </div>
      <button class="fab" data-act="post" aria-label="Post a new vacancy">${ICON.plus}<span>Post vacancy</span></button>
    </nav>`;
  }
  return `<nav class="dock" aria-label="Job seeker navigation">
    <div class="seg" role="tablist">
      <button role="tab" aria-selected="${S.tab === 'find'}" data-act="tab" data-v="find">${ICON.find}<span>Vacancies</span></button>
      <button role="tab" aria-selected="${S.tab === 'account'}" data-act="tab" data-v="account">${ICON.account}<span>Account</span></button>
    </div>
  </nav>`;
}

/* ---------- sheets ---------- */
function sheetHead(title) {
  return `<div class="sheet-head"><h2>${title}</h2><button class="close" data-act="close" aria-label="Close">✕</button></div>`;
}

const SHEETS = {
  contact: contactSheet, post: postSheet, signin: signinSheet, manage: manageSheet,
  report: reportSheet, install: installSheet, openbrowser: openBrowserSheet
};

function sheetBody() {
  const fn = SHEETS[S.modal?.t];
  return '<div class="grab"></div>' + (fn ? fn() : '');
}

function modalHTML() {
  return `<div class="overlay" data-overlay>
    <div class="sheet" role="dialog" aria-modal="true" data-sheet aria-label="${esc(S.modal.t)}">${sheetBody()}</div>
  </div>`;
}

// Repaints only the open sheet, so draft choices do not replay the slide-up animation.
function paintSheet() {
  const el = document.querySelector('[data-sheet]');
  if (el) el.innerHTML = sheetBody();
}

function radioRow(k, v, checked, label) {
  return `<button class="row-radio" role="radio" aria-checked="${checked}" data-act="draft" data-k="${k}" data-v="${esc(v)}">
    <span>${esc(label)}</span><span class="tick" aria-hidden="true">${checked ? '✓' : ''}</span>
  </button>`;
}

function filterPanelInner() {
  const d = S.draft || S.filter;
  const n = countDraft();
  return `
    <div class="filter-head"><b>Filters</b><button class="link-btn sm" data-act="close-filters">Close</button></div>
    <div class="fsec">Location</div>
    <div class="group">
      <div class="field"><label for="fl">Area</label><select id="fl">
        <option value="All" ${d.town === 'All' ? 'selected' : ''}>All Kerala</option>
        ${Object.entries(DISTRICTS).map(([dist, ts]) => `<optgroup label="${esc(dist)}">
          <option value="D:${esc(dist)}" ${d.town === 'D:' + dist ? 'selected' : ''}>Whole ${esc(dist)} district</option>
          ${ts.map(t => `<option value="T:${esc(t)}" ${d.town === 'T:' + t ? 'selected' : ''}>${esc(t)}</option>`).join('')}
        </optgroup>`).join('')}
      </select></div>
    </div>
    <div class="fsec">Job type</div>
    <div class="seg big" role="radiogroup" aria-label="Job type">
      ${[['All', 'Any'], ['Part-time', 'Part-time'], ['Full-time', 'Full-time']].map(([v, l]) =>
        `<button role="radio" aria-checked="${d.jt === v}" data-act="draft" data-k="jt" data-v="${v}">${l}</button>`).join('')}
    </div>
    <div class="fsec">Hours a day</div>
    <div class="group" role="radiogroup" aria-label="Hours a day">
      ${radioRow('hr', 'All', d.hr === 'All', 'Any hours')}
      ${HOURS.map(h => radioRow('hr', h.k, d.hr === h.k, h.l)).join('')}
    </div>
    <div class="fsec">Sort by</div>
    <div class="group" role="radiogroup" aria-label="Sort by">
      ${radioRow('sort', 'new', d.sort === 'new', 'Newest first')}
      ${radioRow('sort', 'pay', d.sort === 'pay', 'Highest pay')}
    </div>
    <div class="filter-actions">
      <button class="btn ghost" data-act="reset-draft">Reset</button>
      <button class="btn" data-act="apply-filters">${n ? `Show ${plural(n, 'vacancy', 'vacancies')}` : 'No matches'}</button>
    </div>`;
}

function jobSheet() {
  const j = findJob(S.modal.id);
  if (!j) return sheetHead('Vacancy unavailable') + '<p class="sub">This vacancy has been removed.</p>';
  const cta = S.user
    ? `<button class="btn" data-act="contact" data-id="${esc(j.id)}">Contact shop</button>`
    : `<button class="btn" data-act="google" data-pending="contact" data-id="${esc(j.id)}" ${S.signing ? 'disabled' : ''}>${S.signing ? 'Signing in…' : 'Continue with Google to contact'}</button>`;
  const rows = [
    j.jt && ['Job type', esc(j.jt)],
    j.hrs && ['Hours', `${esc(j.hrs)} a day`],
    ['Pay', j.pay ? `Rs ${esc(j.pay)} ${esc(j.unit || '')}` : 'Not stated'],
    ['Town', esc(j.town)]
  ].filter(Boolean);
  return `${sheetHead(esc(j.title || j.shop || 'Vacancy'))}
    ${j.shop ? `<p class="sub">${esc(j.shop)}</p>` : ''}
    <div class="group">${rows.map(([l, v]) => `<div class="field"><span>${l}</span><span>${v}</span></div>`).join('')}</div>
    <div class="group"><div class="field stack"><span class="sub small">About the work</span><p class="body">${esc(j.desc)}</p></div></div>
    ${S.user ? '' : '<p class="sub small center">Browsing is free. Sign in only when you want the shop’s number.</p>'}
    ${errorHTML()}
    <div class="sheet-footer">${cta}</div>
    <button class="linkbtn full" data-act="report" data-id="${esc(j.id)}">Report this listing</button>`;
}

function contactSheet() {
  const c = S.contact;
  const job = findJob(c.id) || { shop: 'the shop' };
  const wa = `https://wa.me/91${c.phone}?text=${encodeURIComponent(WA_TEXT)}`;
  return `${sheetHead('Contact ' + esc(job.shop))}
    <p class="sub">Reach out directly, and mention that you saw the vacancy on MyJoli.</p>
    <a class="btn green" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>
    <a class="btn ghost" href="tel:+91${c.phone}">Call ${esc(mask(c.phone))}</a>`;
}

function signinSheet() {
  return `${sheetHead('Sign in')}
    <p class="sub">Google sign-in is quick and free. Your number stays private from other visitors.</p>
    <button class="btn" data-act="google">Continue with Google</button>
    ${errorHTML()}`;
}

function postSheet() {
  const hrsOptions = Array.from({ length: 12 }, (_, i) => `<option>${i + 1}</option>`).join('');
  return `${sheetHead('New vacancy')}
    <p class="sub">Free. Stays up until you remove it. Only the job title, phone, taluk and description are required.</p>
    <div class="group">
      <div class="field"><label for="f_title">Job title</label><input id="f_title" placeholder="e.g. Shop helper"></div>
      <div class="field"><label for="f_shop">Shop name <span class="mut">(optional)</span></label><input id="f_shop" autocomplete="organization" placeholder="Optional"></div>
      <div class="field"><label for="f_phone">Phone</label><span><span class="prefix">+91</span><input id="f_phone" type="tel" inputmode="numeric" maxlength="10" placeholder="10-digit number" style="width:150px;text-align:left"></span></div>
      <div class="field"><label for="f_town">Taluk</label><select id="f_town">${Object.entries(DISTRICTS).map(([dist, ts]) => `<optgroup label="${esc(dist)}">${ts.map(t => `<option>${esc(t)}</option>`).join('')}</optgroup>`).join('')}</select></div>
      <div class="field"><label for="f_jt">Job type <span class="mut">(optional)</span></label><select id="f_jt"><option value="">Not stated</option><option>Part-time</option><option>Full-time</option></select></div>
      <div class="field"><label for="f_hrs">Hours a day <span class="mut">(optional)</span></label><select id="f_hrs"><option value="">Not stated</option>${hrsOptions}</select></div>
      <div class="field"><label for="f_pay">Pay (Rs) <span class="mut">(optional)</span></label><input id="f_pay" inputmode="numeric" placeholder="Optional"></div>
      <div class="field"><label for="f_unit">Paid <span class="mut">(optional)</span></label><select id="f_unit"><option value="">Not stated</option><option>per day</option><option>per hour</option><option>per month</option></select></div>
    </div>
    <div class="group"><div class="field stack"><label for="f_desc" class="sub small">About the work</label><textarea id="f_desc" rows="3" placeholder="What will the worker do?"></textarea></div></div>
    <div class="error" id="post-err">${esc(S.post.err)}</div>
    <button class="btn" data-act="submit-post" id="post-btn">Publish vacancy</button>`;
}

function manageSheet() {
  const j = findJob(S.modal.id);
  if (!j || !isOwn(j)) return sheetHead('Vacancy unavailable') + '<p class="sub">This vacancy has been removed.</p>';
  return `${sheetHead(esc(j.title || j.shop || 'Vacancy'))}
    <p class="sub">${esc(j.town)}${j.jt ? ' · ' + esc(j.jt) : ''}</p>
    <div class="facts">
      <div><b>${j.views || 0}</b><span>views</span></div>
      <div><b>Live</b><span>status</span></div>
      <div><b>Free</b><span>plan</span></div>
    </div>
    <div class="group"><div class="field stack"><span class="sub small">About the work</span><p class="body">${esc(j.desc)}</p></div></div>
    <button class="btn danger" data-act="remove" data-id="${esc(j.id)}">Remove vacancy</button>`;
}

function reportSheet() {
  return sheetHead('Report listing') +
    ['Fake or spam', 'Asks for money', 'Unsafe or abusive']
      .map(r => `<button class="option" data-act="report-send" data-v="${esc(r)}">${esc(r)}</button>`).join('');
}

function switchHireSheet() {
  return `${sheetHead('Switch to hiring?')}
    <p class="sub">You will see tools for posting vacancies. Your job search is not affected.</p>
    <button class="btn" data-act="confirm-hire">Switch to hiring</button>
    <button class="btn ghost" data-act="close">Keep looking for work</button>`;
}

function installSheet() {
  const ios = isIOS();
  const steps = ios
    ? [['Tap the Share button', 'In Safari, at the bottom of the screen.'],
       ['Choose “Add to Home Screen”', 'Scroll the list if you do not see it.'],
       ['Tap Add', 'MyJoli appears on your home screen.']]
    : [['Open the browser menu', 'Tap the ⋮ menu in Chrome or your browser.'],
       ['Choose “Install app”', 'Or “Add to Home screen” on older versions.'],
       ['Tap Install', 'MyJoli opens in its own window.']];
  return `${sheetHead('Install MyJoli')}
    <p class="sub">Add MyJoli to your home screen for quick access. It works like an app.</p>
    <div class="group">${steps.map(([t, d], i) => `<div class="field stack"><b>${i + 1}. ${esc(t)}</b><div class="sub small">${esc(d)}</div></div>`).join('')}</div>
    ${ios ? '<p class="sub small">On iPhone, installing works from Safari only.</p>' : ''}`;
}

function switchPromptHTML() {
  return `<div class="overlay center-overlay" data-switch-backdrop>
    <section class="notice-card floating" role="dialog" aria-modal="true" aria-label="Switch to hiring">
      <b>Switch to hiring?</b>
      <span>You will see tools for posting vacancies. Your job search is not affected.</span>
      <div class="notice-actions">
        <button class="btn sm" data-act="confirm-hire">Switch to hiring</button>
        <button class="btn ghost sm" data-act="cancel-switch">Keep looking</button>
      </div>
    </section>
  </div>`;
}

function inAppBannerHTML() {
  return `<div class="inapp" role="note">
    <div class="inapp-text"><b>Sign-in needs your browser</b>
      <span>${isAndroid() ? 'Tap Open to continue in Chrome.' : 'Tap ··· at the top, then “Open in Safari”.'}</span></div>
    ${isAndroid() ? `<a class="btn sm" href="${esc(browserHref())}">Open</a>` : ''}
  </div>`;
}

function openBrowserSheet() {
  return `${sheetHead('Open in your browser')}
    <p class="sub">Google does not allow sign-in inside Instagram or Facebook. Open MyJoli in Chrome or Safari, then sign in. Browsing works here too.</p>
    ${isAndroid()
      ? `<a class="btn" href="${esc(browserHref())}">Open in Chrome</a>`
      : `<div class="group">
          <div class="field stack"><b>1. Tap the ··· at the top right</b></div>
          <div class="field stack"><b>2. Choose “Open in Safari”</b><div class="sub small">Then sign in there.</div></div>
        </div>`}
    <button class="btn ghost" data-act="copy-link">Copy link instead</button>`;
}

function tourHTML() {
  const s = TOUR[S.tourStep];
  const last = S.tourStep === TOUR.length - 1;
  return `<div class="overlay tour" role="dialog" aria-modal="true" aria-label="Welcome tour">
    <div class="tour-card">
      <div class="dots">${TOUR.map((_, i) => `<span class="${i === S.tourStep ? 'on' : ''}"></span>`).join('')}</div>
      <h2>${s.h}</h2>
      <p class="sub" style="margin-top:8px;font-size:16px">${s.p}</p>
      <div class="row-btns">
        <button class="linkbtn" data-act="tour-skip">Skip</button>
        <button class="btn sm" data-act="tour-next">${last ? 'Get started' : 'Next'}</button>
      </div>
    </div></div>`;
}

/* ---------- actions ---------- */
function setMode(m) {
  S.mode = m;
  S.tab = m === 'hire' ? 'mine' : 'find';
  S.modal = null;
  localStorage.setItem('myjoli_mode', m);
  render();
}

function openJob(id) {
  const j = findJob(id);
  if (!j || isOwn(j)) return;
  S.signErr = '';
  S.expanded = S.expanded === id ? null : id;
  render();
  if (S.expanded) {
    if (!S.viewed.has(id)) {
      S.viewed.add(id);
      updateDoc(doc(db, 'jobs', id), { views: increment(1) }).catch(() => {});
    }
    requestAnimationFrame(() => document.getElementById('job-' + id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }
}

function openManage(id) {
  S.expanded = S.expanded === id ? null : id;
  render();
  if (S.expanded) requestAnimationFrame(() => document.getElementById('job-' + id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
}

function openFilters() {
  if (S.filtersOpen) return closeFilters();
  S.draft = { ...S.filter };
  S.filtersOpen = true;
  render();
}

function closeFilters() {
  S.filtersOpen = false;
  S.draft = null;
  render();
}

// Repaints only the filter card, so choices do not flicker the results.
function paintFilterPanel() {
  const el = document.getElementById('filter-panel');
  if (el) el.innerHTML = filterPanelInner();
}

function applyFilters() {
  S.filter = { ...S.filter, ...S.draft };
  S.draft = null;
  S.filtersOpen = false;
  render();
}

// Shows the shop's number. Nothing is recorded: WhatsApp and call are plain links.
async function openContact(id) {
  try {
    const snap = await getDoc(doc(db, 'contacts', id));
    if (!snap.exists()) return toast('Contact details are not available for this vacancy.');
    S.contact = { id, phone: snap.data().phone };
    render();
  } catch (e) {
    toast(friendly(e));
  }
}

function startPost() {
  if (!S.user) {
    S.signErr = '';
    S.modal = { t: 'signin', pending: 'post' };
    return render();
  }
  S.post = { err: '' };
  S.modal = { t: 'post' };
  render();
}

async function submitPost() {
  const v = id => ($(id)?.value ?? '').trim();
  const title = v('f_title');
  const shop = v('f_shop');
  const phone = v('f_phone');
  const desc = v('f_desc');
  const pay = v('f_pay').replace(/^rs\.?\s*/i, '');
  let err = '';
  if (title.length < 3) err = 'Add a job title, for example Shop helper.';
  else if (!/^[6-9]\d{9}$/.test(phone)) err = 'Enter a valid 10-digit phone number.';
  else if (pay && !/^\d+$/.test(pay)) err = 'Pay must be a number, or leave it empty.';
  else if (desc.length < 10) err = 'Describe the work in at least 10 characters.';
  if (err) { $('post-err').textContent = err; return; }

  $('post-btn').disabled = true;
  try {
    const ref = doc(collection(db, 'jobs'));
    await setDoc(ref, {
      title, shop, town: v('f_town'), jt: v('f_jt'),
      hrs: v('f_hrs') ? Number(v('f_hrs')) : null,
      pay, unit: v('f_unit'), desc,
      ownerUid: S.user.uid, views: 0, createdAt: serverTimestamp()
    });
    await setDoc(doc(db, 'contacts', ref.id), { ownerUid: S.user.uid, phone });
    S.modal = null;
    S.tab = 'mine';
    toast('Vacancy published.');
  } catch (e) {
    $('post-btn').disabled = false;
    $('post-err').textContent = friendly(e);
  }
}

async function removeJob(id) {
  if (!confirm('Remove this vacancy? It will disappear for everyone.')) return;
  try {
    await deleteDoc(doc(db, 'contacts', id));
    await deleteDoc(doc(db, 'jobs', id));
    S.modal = null;
    S.expanded = null;
    toast('Vacancy removed.');
  } catch (e) {
    toast(friendly(e));
  }
}

async function sendReport(reason) {
  try {
    await addDoc(collection(db, 'reports'), {
      jobId: S.modal.id, reason, reporter: S.user.uid, createdAt: serverTimestamp()
    });
    S.modal = null;
    toast('Thanks. We will review this listing.');
  } catch (e) {
    toast(friendly(e));
  }
}

/*
 * One Google sign-in function for every entry point.
 * It is called straight from the tap, so the browser allows the pop-up.
 * `pending` says what to open after sign-in: 'contact', 'post', or nothing.
 */
async function googleSignIn(pending = null, id = null) {
  if (inAppBrowser()) { S.modal = { t: 'openbrowser' }; return render(); }
  if (S.signing) return;
  S.signing = true;
  S.signErr = '';
  render();
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    await ensureUser(cred.user.uid);
    S.signing = false;
    if (pending === 'contact' && id) return openContact(id);
    if (pending === 'post') { S.modal = null; return startPost(); }
    S.modal = null;
    toast('Signed in.');
  } catch (e) {
    S.signing = false;
    if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return render();
    S.signErr = friendly(e);
    render();
  }
}

async function handleInstall() {
  S.menuOpen = false;
  if (S.installEvt) {
    const evt = S.installEvt;
    S.modal = null;
    S.installEvt = null;
    evt.prompt();
    await evt.userChoice.catch(() => {});
    return render();
  }
  S.modal = { t: 'install' };
  render();
}

function finishTour() {
  localStorage.setItem('myjoli_tour', 'done');
  S.tour = false;
  render();
}

/* ---------- event handling ---------- */
document.addEventListener('click', async e => {
  if (e.target.matches('[data-switch-backdrop]')) {
    S.switchPrompt = false;
    return render();
  }
  if (e.target.matches('[data-overlay]')) {
    if (S.modal?.t === 'filters') S.draft = null;
    S.modal = null;
    return render();
  }
  if (S.menuOpen && !e.target.closest('.menu-wrap')) {
    S.menuOpen = false;
    render();
  }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act: a, id, v, k, pending } = el.dataset;

  switch (a) {
    case 'choose':
      setMode(v);
      S.tour = localStorage.getItem('myjoli_tour') !== 'done';
      return render();
    case 'mode':
      if (v === 'hire' && S.mode !== 'hire') { S.switchPrompt = true; return render(); }
      return setMode(v);
    case 'confirm-hire':
      S.switchPrompt = false;
      return setMode('hire');
    case 'cancel-switch':
      S.switchPrompt = false;
      return render();
    case 'tab':
      S.tab = v; return render();
    case 'post':
      return startPost();
    case 'open-filters':
      return openFilters();
    case 'draft':
      S.draft[k] = v;
      return paintFilterPanel();
    case 'reset-draft':
      S.draft = { ...DEFAULT_FILTER };
      return paintFilterPanel();
    case 'close-filters':
      return closeFilters();
    case 'apply-filters':
      return applyFilters();
    case 'remove-filter':
      S.filter[k] = DEFAULT_FILTER[k];
      return render();
    case 'clear':
      S.filter = { ...DEFAULT_FILTER, q: '' };
      S.tab = 'find';
      return render();
    case 'open':
      return openJob(id);
    case 'manage':
      return openManage(id);
    case 'contact':
      return openContact(id);
    case 'close':
      if (S.modal?.t === 'filters') S.draft = null;
      S.modal = null;
      return render();
    case 'signin':
      S.signErr = '';
      S.modal = { t: 'signin' };
      return render();
    case 'google':
      return googleSignIn(pending || null, id || null);
    case 'submit-post':
      return submitPost();
    case 'report':
      if (!S.user) { S.signErr = ''; S.modal = { t: 'signin' }; return render(); }
      S.modal = { t: 'report', id };
      return render();
    case 'report-send':
      return sendReport(v);
    case 'remove':
      return removeJob(id);
    case 'install':
    case 'install-help':
      return handleInstall();
    case 'dismiss-install':
      localStorage.setItem('myjoli_install_dismissed', String(Date.now()));
      return refresh();
    case 'signout':
      await signOut(auth);
      S.modal = null;
      return toast('Signed out.');
    case 'tour-next':
      S.tourStep++;
      if (S.tourStep >= TOUR.length) return finishTour();
      return render();
    case 'menu':
      S.menuOpen = !S.menuOpen;
      return render();
    case 'menu-go':
      S.menuOpen = false;
      S.tab = v;
      return render();
    case 'menu-switch':
      S.menuOpen = false;
      S.tab = 'find';
      S.switchPrompt = true;
      return render();
    case 'copy-link':
      try {
        await navigator.clipboard.writeText(location.href);
        return toast('Link copied. Paste it in your browser.');
      } catch {
        return toast('Copy the address from your browser bar.');
      }
    case 'tour-skip':
      return finishTour();
  }
});

document.addEventListener('input', e => {
  if (e.target.id !== 'q') return;
  S.filter.q = e.target.value;
  if (S.ready && $('bar')) {
    $('bar').innerHTML = barHTML();
    $('results').innerHTML = resultsHTML();
  }
});

document.addEventListener('change', e => {
  if (e.target.id !== 'fl' || !S.draft) return;
  S.draft.town = e.target.value;
  paintFilterPanel();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && S.switchPrompt) {
    S.switchPrompt = false;
    return render();
  }
  if (e.key === 'Escape' && S.modal) {
    if (S.modal.t === 'filters') S.draft = null;
    S.modal = null;
    render();
  }
});

/* ---------- boot ---------- */
let lastScrollY = 0;
window.addEventListener('scroll', () => {
  const y = window.scrollY;
  if (y > lastScrollY + 8 && y > 120) document.body.classList.add('dock-hidden');
  else if (y < lastScrollY - 8) document.body.classList.remove('dock-hidden');
  lastScrollY = Math.max(0, y);
}, { passive: true });

onAuthStateChanged(auth, user => {
  S.user = user;
  refresh();
});

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  S.installEvt = e;
  refresh();
});
window.addEventListener('appinstalled', () => {
  S.installEvt = null;
  S.modal = null;
  toast('MyJoli is installed. Find it on your home screen.');
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

watchJobs();
render();
