import {
  auth, db, googleProvider, RecaptchaVerifier, signInWithPhoneNumber, signInWithPopup,
  onAuthStateChanged, signOut, collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  query, where, onSnapshot, increment, Timestamp, serverTimestamp
} from './firebase-config.js';

const DAY = 86400000;
const TOWNS = ['Thiruvananthapuram', 'Kollam', 'Alappuzha', 'Kottayam', 'Kochi', 'Thrissur', 'Palakkad', 'Malappuram', 'Kozhikode', 'Kannur'];
const HOURS = [
  { k: 'lt4', l: 'Under 4 hrs', f: h => h < 4 },
  { k: '4to8', l: '4 to 8 hrs', f: h => h >= 4 && h <= 8 },
  { k: 'gt8', l: 'Over 8 hrs', f: h => h > 8 }
];
const DEFAULT_FILTER = { town: 'All', jt: 'All', hr: 'All', sort: 'new' };
const COLORS = ['#6D4AFF', '#A855F7', '#D946EF', '#0EA5E9', '#14B8A6', '#F59E0B'];
const WA_TEXT = 'Hi, I saw your vacancy on MyJoli and would like to apply.';
const TOUR = [
  { h: 'Two sides, one app', p: 'Find work to browse and apply. Hire staff to post a vacancy. Switch at the top at any time.' },
  { h: 'Filter in seconds', p: 'Tap Filters to choose town, job type, hours and sort order.' },
  { h: 'Apply directly', p: 'Sign in with Google, then WhatsApp or call the shop.' },
  { h: 'Hiring staff?', p: 'Sign in with your mobile number to post. Your first 30 days are free.' }
];

const S = {
  user: null, ready: false,
  jobs: [], mine: [],
  mode: localStorage.getItem('myjoli_mode') === 'hire' ? 'hire' : 'seek',
  tab: null,
  filter: { ...DEFAULT_FILTER, q: '' },
  draft: null,
  modal: null, pendingJob: null, contact: null,
  sign: { step: 'choose', phone: '', err: '' },
  post: { err: '' },
  confirmation: null,
  toast: '',
  tour: localStorage.getItem('myjoli_tour') !== 'done', tourStep: 0,
  installEvt: null,
  applied: new Set(JSON.parse(localStorage.getItem('myjoli_applied') || '[]'))
};
S.tab = S.mode === 'hire' ? 'mine' : 'find';

/* ---------- helpers ---------- */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = n => String(n).split(' ').filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const colorFor = n => COLORS[[...String(n)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const msLeft = j => (j.expiresAt?.toMillis?.() ?? 0) - Date.now();
const daysLeft = j => Math.max(0, Math.ceil(msLeft(j) / DAY));
const mask = p => p.slice(0, 2) + ' ••• ••' + p.slice(-2);
const isOwn = j => !!(S.user && j.ownerUid === S.user.uid);
const findJob = id => S.jobs.find(j => j.id === id) || S.mine.find(j => j.id === id);
const createdMs = j => j.createdAt?.toMillis?.() ?? Date.now();
const payNum = j => Number(String(j.pay).replace(/[^\d.]/g, '')) || 0;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installDismissed = () => Date.now() - Number(localStorage.getItem('myjoli_install_dismissed') || 0) < 7 * DAY;

function installCardHTML() {
  if (isStandalone() || installDismissed()) return '';
  return `<div class="install-card">
    <div class="install-text"><b>Install MyJoli</b><span>Open it from your home screen, like an app.</span></div>
    <button class="btn sm" data-act="install">Install</button>
    <button class="x-btn" data-act="dismiss-install" aria-label="Dismiss">×</button>
  </div>`;
}

function friendly(e) {
  const c = e?.code || '';
  if (c.includes('too-many-requests')) return 'Too many attempts. Please wait a while and try again.';
  if (c.includes('invalid-phone')) return 'That mobile number does not look right.';
  if (c.includes('network')) return 'Network problem. Check your connection and try again.';
  if (c.includes('unauthorized-domain')) return 'Sign-in is not enabled on this website yet.';
  if (c.includes('invalid-verification')) return 'That code did not match. Try again.';
  if (c.includes('permission')) return 'You do not have permission to do that.';
  return 'Something went wrong. Please try again.';
}

/* ---------- filtering ---------- */
function matchesFilter(j, f) {
  const hr = HOURS.find(h => h.k === f.hr);
  const q = (f.q || '').trim().toLowerCase();
  return (f.town === 'All' || j.town === f.town)
    && (f.jt === 'All' || j.jt === f.jt)
    && (!hr || hr.f(Number(j.hrs)))
    && (!q || [j.shop, j.desc, j.town].join(' ').toLowerCase().includes(q));
}

function visibleJobs() {
  const list = S.jobs.filter(j => matchesFilter(j, S.filter));
  if (S.filter.sort === 'pay') return list.sort((a, b) => payNum(b) - payNum(a));
  return list.sort((a, b) => createdMs(b) - createdMs(a));
}

function activeChips() {
  const f = S.filter, out = [];
  if (f.town !== 'All') out.push({ k: 'town', label: f.town });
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
    query(collection(db, 'jobs'), where('expiresAt', '>', Timestamp.now())),
    snap => {
      S.jobs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      S.ready = true;
      refresh();
    },
    () => { S.ready = true; toast('Could not load vacancies. Check your connection.'); }
  );
}

let unsubMine = null;
function watchMine(uid) {
  unsubMine?.();
  unsubMine = onSnapshot(
    query(collection(db, 'jobs'), where('ownerUid', '==', uid)),
    snap => { S.mine = snap.docs.map(d => ({ id: d.id, ...d.data() })); refresh(); },
    () => {}
  );
}

async function ensureUser(uid, role) {
  const ref = doc(db, 'users', uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) await setDoc(ref, { role, createdAt: serverTimestamp() });
}

/* ---------- rendering ---------- */
function render() {
  document.body.dataset.mode = S.mode;
  const page = S.mode === 'hire' ? hireHTML() : seekHTML();
  $('app').innerHTML =
    page +
    dockHTML() +
    (S.modal ? modalHTML() : '') +
    (S.tour ? tourHTML() : '') +
    (S.toast ? `<div class="toast" role="status">${esc(S.toast)}</div>` : '');
}

// Live data updates should not close an open sheet or wipe the search box.
function refresh() {
  if (S.modal || S.tour) return;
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

function accountChip() {
  return S.user
    ? `<button class="link-btn sm" data-act="account" aria-label="Account">${esc((S.user.displayName || S.user.phoneNumber || 'Account').split(' ')[0])}</button>`
    : `<button class="link-btn sm" data-act="signin">Sign in</button>`;
}

function jobRow(j) {
  const applied = S.applied.has(j.id);
  const own = isOwn(j);
  const pt = j.jt === 'Part-time';
  return `
  <button class="job" data-act="open" data-id="${esc(j.id)}" aria-label="${esc(j.shop)}, ${esc(j.jt)}, Rs ${esc(j.pay)} ${esc(j.unit)}, ${esc(j.town)}" style="--c:${colorFor(j.shop)}">
    <span class="mono" aria-hidden="true">${esc(initials(j.shop))}</span>
    <span class="meta">
      <span class="name">${esc(j.shop)}${own ? '<em>Yours</em>' : ''}</span>
      <span class="desc">${esc(j.desc)}</span>
      <span class="tags">
        <span class="tag ${pt ? 'pt' : ''}">${esc(j.jt)}</span> · <span class="tag">${esc(j.hrs)} hrs a day</span> · <span class="tag">${esc(j.town)}</span>${applied ? ' · <span class="tag ok">Applied</span>' : ''}
      </span>
    </span>
    <span class="pay">Rs ${esc(j.pay)}<small>${esc(j.unit)}</small></span>
  </button>`;
}

function barHTML() {
  const n = visibleJobs().length;
  const chips = activeChips();
  const count = S.ready ? plural(n, 'vacancy', 'vacancies') : 'Loading…';
  return `
  ${installCardHTML()}
  <div class="toolbar">
    <button class="link-btn" data-act="open-filters" aria-haspopup="dialog">Filters${chips.length ? `<sup>${chips.length}</sup>` : ''}</button>
    <span class="count" aria-live="polite">${count}</span>
  </div>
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
    return `<div class="list"><div class="empty">
      <b>No vacancies match</b>
      Try another town, or clear the filters.<br><br>
      <button class="linkbtn" data-act="clear">Clear filters</button>
    </div></div>`;
  }
  return `<div class="list">${list.map(jobRow).join('')}</div>`;
}

function seekHTML() {
  const applied = S.tab === 'applied';
  return `
  <header class="top">
    <div class="topbar">
      <span class="brand"><img src="logo.svg" alt="" width="26" height="26">MyJoli</span>
      ${accountChip()}
    </div>
    ${modeSwitchHTML()}
  </header>
  ${applied ? `
    <p class="eyebrow">For job seekers</p>
    <h1>Applied</h1>
    <p class="sub">Shops you have contacted. Tap a vacancy to reach them again.</p>
    ${appliedHTML()}`
  : `
    <p class="eyebrow">For job seekers</p>
    <h1>Find work</h1>
    <p class="sub">Part-time and full-time work at local shops across Kerala.</p>
    <label class="search">
      <input id="q" type="search" placeholder="Search by shop, work or town" value="${esc(S.filter.q)}" aria-label="Search vacancies">
    </label>
    <div class="bar" id="bar">${barHTML()}</div>
    <div id="results">${resultsHTML()}</div>`}`;
}

function appliedHTML() {
  const list = S.jobs.filter(j => S.applied.has(j.id));
  if (!list.length) {
    return `<div class="empty"><b>No applications yet</b>Vacancies you contact will appear here.</div>`;
  }
  return `<div class="list">${list.map(jobRow).join('')}</div>`;
}

function hireHTML() {
  const pricing = S.tab === 'pricing';
  return `
  <header class="top">
    <div class="topbar">
      <span class="brand"><img src="logo.svg" alt="" width="26" height="26">MyJoli</span>
      ${accountChip()}
    </div>
    ${modeSwitchHTML()}
  </header>
  <p class="eyebrow">For shops and employers</p>
  <h1>${pricing ? 'Pricing' : 'My vacancy'}</h1>
  ${pricing ? pricingHTML() : shopBody()}`;
}

function shopBody() {
  if (!S.user) {
    return `<p class="sub">Sign in with your mobile number to post a vacancy. Workers never see your number until they sign in.</p>
      <div class="empty"><button class="btn sm" data-act="signin">Sign in with mobile</button></div>`;
  }
  if (!S.mine.length) {
    return `<p class="sub">Post one vacancy and workers in your town can apply. Your first 30 days are free.</p>
      <div class="empty"><b>No vacancy yet</b><button class="btn sm" data-act="post">Post a vacancy</button></div>`;
  }
  const j = S.mine.slice().sort((a, b) => (b.expiresAt?.toMillis?.() ?? 0) - (a.expiresAt?.toMillis?.() ?? 0))[0];
  const active = msLeft(j) > 0;
  const d = daysLeft(j);
  const pct = Math.round(Math.min(1, d / 30) * 100);
  return `
  <div class="status">
    <div class="track" aria-hidden="true"><i style="width:${pct}%"></i></div>
    <p><b>${active ? 'Live' : 'Expired'}</b> · ${active ? `${d} days left` : 'hidden from workers'}. Then Rs 49 a month.</p>
  </div>
  <div class="facts">
    <div><b>${j.views || 0}</b><span>views</span></div>
    <div><b>${j.applies || 0}</b><span>applications</span></div>
    <div><b>${d}</b><span>days left</span></div>
  </div>
  <div class="sec">Your vacancy</div>
  <div class="list">${jobRow(j)}</div>
  <div class="sec">Manage</div>
  <div class="list">
    <button class="job action" data-act="renew" data-id="${esc(j.id)}"><span class="blue">${active ? 'Pay early' : 'Renew listing'}</span></button>
    <button class="job action" data-act="remove" data-id="${esc(j.id)}"><span class="red">Remove vacancy</span></button>
  </div>`;
}

function pricingHTML() {
  return `
  <div class="pricing group">
    <div class="field"><span>Posting a vacancy</span><span>Free for 30 days</span></div>
    <div class="field"><span>After 30 days</span><span>Rs 49 a month</span></div>
    <div class="field"><span>Longer plan</span><span>3 months, Rs 129</span></div>
    <div class="field"><span>Job seekers</span><span>Free, always</span></div>
  </div>
  <p class="pricing-note">Your mobile number is shared only with job seekers who sign in. Listings are reviewed when reported.</p>`;
}

const ICON = {
  find: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  applied: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4h12v17l-6-4-6 4z"/></svg>',
  mine: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="3"/><path d="M9 7V5a2 2 0 012-2h2a2 2 0 012 2v2"/></svg>',
  pricing: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/></svg>'
};
function dockHTML() {
  const tabs = S.mode === 'hire'
    ? [['mine', 'My vacancy', 'mine'], ['pricing', 'Pricing', 'pricing']]
    : [['find', 'Vacancies', 'find'], ['applied', 'Applied', 'applied']];
  const label = S.mode === 'hire' ? 'Shop navigation' : 'Job seeker navigation';
  return `<nav class="dock" aria-label="${label}">
    <div class="seg" role="tablist">
      ${tabs.map(([v, l, icon]) => `<button role="tab" aria-selected="${S.tab === v}" data-act="tab" data-v="${v}">${ICON[icon]}<span>${l}</span></button>`).join('')}
    </div>
  </nav>`;
}

/* ---------- sheets ---------- */
function sheetHead(title) {
  return `<div class="sheet-head"><h2>${title}</h2><button class="close" data-act="close" aria-label="Close">✕</button></div>`;
}

const SHEETS = {
  job: jobSheet, contact: contactSheet, post: postSheet, signin: signinSheet,
  report: reportSheet, renew: renewSheet, account: accountSheet, filters: filtersSheet, install: installSheet
};

function sheetBody() {
  const fn = SHEETS[S.modal?.t];
  return '<div class="grab"></div>' + (fn ? fn() : '');
}

function modalHTML() {
  const wide = S.modal.t === 'filters' ? ' aria-label="Filters"' : '';
  return `<div class="overlay" data-overlay>
    <div class="sheet" role="dialog" aria-modal="true" data-sheet${wide}>${sheetBody()}</div>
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

function filtersSheet() {
  const d = S.draft;
  const n = countDraft();
  return `${sheetHead('Filters')}
    <div class="fsec">Town</div>
    <div class="group" role="radiogroup" aria-label="Town">
      ${['All', ...TOWNS].map(t => radioRow('town', t, d.town === t, t === 'All' ? 'All towns' : t)).join('')}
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
    <div class="sheet-footer">
      <button class="btn ghost" data-act="reset-draft">Reset</button>
      <button class="btn" data-act="apply-filters">${n ? `Show ${plural(n, 'vacancy', 'vacancies')}` : 'No matches'}</button>
    </div>`;
}

function jobSheet() {
  const j = findJob(S.modal.id);
  if (!j) return sheetHead('Vacancy unavailable') + '<p class="sub">This vacancy may have expired.</p>';
  let cta;
  if (!S.user) cta = `<button class="btn" data-act="apply" data-id="${esc(j.id)}">Sign in to apply</button>`;
  else if (S.applied.has(j.id)) cta = `<div class="btn green" aria-disabled="true">Applied</div>`;
  else cta = `<button class="btn" data-act="apply" data-id="${esc(j.id)}">Apply now</button>`;
  return `${sheetHead(esc(j.shop))}
    <p class="sub">${esc(j.town)} · Rs ${esc(j.pay)} ${esc(j.unit)}</p>
    <div class="group">
      <div class="field"><span>Job type</span><span>${esc(j.jt)}</span></div>
      <div class="field"><span>Hours</span><span>${esc(j.hrs)} a day</span></div>
      <div class="field"><span>Pay</span><span>Rs ${esc(j.pay)} ${esc(j.unit)}</span></div>
    </div>
    <div class="group"><div class="field stack"><span class="sub small">About the work</span><p class="body">${esc(j.desc)}</p></div></div>
    ${cta}
    <button class="linkbtn full" data-act="report" data-id="${esc(j.id)}">Report this listing</button>`;
}

function contactSheet() {
  const c = S.contact;
  const job = findJob(c.id) || { shop: 'the shop' };
  const wa = `https://wa.me/91${c.phone}?text=${encodeURIComponent(WA_TEXT)}`;
  return `${sheetHead('Contact ' + esc(job.shop))}
    <p class="sub">Reach out directly, and mention that you saw the vacancy on MyJoli.</p>
    <a class="btn green" href="${wa}" target="_blank" rel="noopener" data-act="applied" data-id="${esc(c.id)}">WhatsApp</a>
    <a class="btn ghost" href="tel:+91${c.phone}" data-act="applied" data-id="${esc(c.id)}">Call ${esc(mask(c.phone))}</a>`;
}

function postSheet() {
  return `${sheetHead('Post a vacancy')}
    <p class="sub">Free for 30 days, then Rs 49 a month. Your number is only shown to signed-in job hunters.</p>
    <div class="group">
      <div class="field"><label for="f_shop">Shop name</label><input id="f_shop" autocomplete="organization" placeholder="Your shop"></div>
      <div class="field"><label for="f_town">Town</label><select id="f_town">${TOWNS.map(t => `<option>${esc(t)}</option>`).join('')}</select></div>
      <div class="field"><label for="f_jt">Job type</label><select id="f_jt"><option>Part-time</option><option>Full-time</option></select></div>
      <div class="field"><label for="f_hrs">Hours a day</label><select id="f_hrs">${Array.from({ length: 12 }, (_, i) => `<option ${i + 1 === 8 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></div>
      <div class="field"><label for="f_pay">Pay (Rs)</label><input id="f_pay" inputmode="numeric" placeholder="500"></div>
      <div class="field"><label for="f_unit">Paid</label><select id="f_unit"><option>per day</option><option>per hour</option><option>per month</option></select></div>
    </div>
    <div class="group"><div class="field stack"><label for="f_desc" class="sub small">About the work</label><textarea id="f_desc" rows="3" placeholder="What will the worker do?"></textarea></div></div>
    <div class="error" id="post-err">${esc(S.post.err)}</div>
    <button class="btn" data-act="submit-post" id="post-btn">Publish vacancy</button>`;
}

function signinSheet() {
  const st = S.sign;
  if (st.step === 'code') {
    return `${sheetHead('Enter the code')}
      <p class="sub">We sent a 6-digit code to +91 ${esc(mask(st.phone))}.</p>
      <div class="group"><div class="field"><label for="code">Code</label><input id="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="6-digit code"></div></div>
      <div class="error">${esc(st.err)}</div>
      <button class="btn" data-act="verify">Verify and continue</button>
      <div class="center"><button class="linkbtn" data-act="sign-back">Change number</button></div>`;
  }
  if (st.step === 'phone') {
    return `${sheetHead('Sign in to post')}
      <p class="sub">For shops only. Your number is never shown publicly.</p>
      <div class="group"><div class="field"><label for="phone">Mobile</label><span><span class="prefix">+91</span><input id="phone" type="tel" inputmode="numeric" maxlength="10" placeholder="10-digit number" autocomplete="tel-national" value="${esc(st.phone)}" style="width:150px;text-align:left"></span></div></div>
      <div class="error">${esc(st.err)}</div>
      <button class="btn" data-act="send-code">Send code</button>
      <div class="center"><button class="linkbtn" data-act="close">Cancel</button></div>`;
  }
  return `${sheetHead('Sign in to apply')}
    <p class="sub">Use Google so shops can see who applied. Your number stays private.</p>
    <button class="btn" data-act="google">Continue with Google</button>
    <div class="error">${esc(st.err)}</div>`;
}

function reportSheet() {
  return sheetHead('Report listing') +
    ['Fake or spam', 'Asks for money', 'Unsafe or abusive']
      .map(r => `<button class="option" data-act="report-send" data-v="${esc(r)}">${esc(r)}</button>`).join('');
}

function renewSheet() {
  return `${sheetHead('Renew listing')}
    <button class="option" data-act="pay" data-v="1">1 month <span class="mut">Rs 49</span></button>
    <button class="option" data-act="pay" data-v="3">3 months <span class="mut">Rs 129</span></button>
    <p class="sub small">Online payments are not connected yet. This will open UPI checkout once payments are live.</p>`;
}

function accountSheet() {
  const iosHint = /iphone|ipad/i.test(navigator.userAgent) && !matchMedia('(display-mode: standalone)').matches;
  return `${sheetHead('Account')}
    ${isStandalone() ? '' : '<button class="option" data-act="install-help">Install app <span class="mut">Home screen</span></button>'}
    <div class="group"><div class="field"><span>Signed in as</span><span>${esc(S.user?.phoneNumber || S.user?.email || 'Guest')}</span></div></div>
    ${iosHint ? '<p class="sub small">To install: tap Share, then “Add to Home Screen”.</p>' : ''}
    ${S.user ? '<button class="btn ghost" data-act="signout">Sign out</button>' : '<button class="btn" data-act="signin">Sign in</button>'}`;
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

async function handleInstall() {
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
function openJob(id) {
  const j = findJob(id);
  if (!j) return;
  if (isOwn(j)) return;
  S.modal = { t: 'job', id };
  render();
  updateDoc(doc(db, 'jobs', id), { views: increment(1) }).catch(() => {});
}

function openFilters() {
  S.draft = { ...S.filter };
  S.modal = { t: 'filters' };
  render();
}

function applyFilters() {
  S.filter = { ...S.filter, ...S.draft };
  S.draft = null;
  S.modal = null;
  render();
}

async function applyFlow(id) {
  if (!S.user) {
    S.pendingJob = id;
    S.sign = { step: 'choose', phone: '', err: '' };
    S.modal = { t: 'signin' };
    return render();
  }
  try {
    const snap = await getDoc(doc(db, 'contacts', id));
    if (!snap.exists()) return toast('Contact details are not available for this vacancy.');
    S.contact = { id, phone: snap.data().phone };
    S.modal = { t: 'contact' };
    render();
  } catch (e) {
    toast(friendly(e));
  }
}

function markApplied(id) {
  S.applied.add(id);
  localStorage.setItem('myjoli_applied', JSON.stringify([...S.applied]));
  updateDoc(doc(db, 'jobs', id), { applies: increment(1) }).catch(() => {});
  refresh();
}

function startPost() {
  S.mode = 'hire';
  S.tab = 'mine';
  if (!S.user) {
    S.pendingJob = null;
    S.sign = { step: 'phone', phone: '', err: '' };
    S.modal = { t: 'signin' };
    return render();
  }
  if (!S.user.phoneNumber) return toast('Posting needs a mobile sign-in. Sign out, then sign in with your phone.');
  if (S.mine.some(j => msLeft(j) > 0)) return toast('You already have a live vacancy.');
  S.post = { err: '' };
  S.modal = { t: 'post' };
  render();
}

async function submitPost() {
  const v = id => ($(id)?.value ?? '').trim();
  const shop = v('f_shop');
  const desc = v('f_desc');
  const pay = v('f_pay').replace(/^rs\.?\s*/i, '');
  let err = '';
  if (!shop) err = 'Add your shop name.';
  else if (!/^\d+$/.test(pay)) err = 'Enter the pay as a number, for example 500.';
  else if (desc.length < 10) err = 'Describe the work in at least 10 characters.';
  if (err) { $('post-err').textContent = err; return; }

  $('post-btn').disabled = true;
  try {
    const ref = doc(collection(db, 'jobs'));
    await setDoc(ref, {
      shop, town: v('f_town'), jt: v('f_jt'), hrs: Number(v('f_hrs')), pay, unit: v('f_unit'), desc,
      ownerUid: S.user.uid, views: 0, applies: 0,
      createdAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 30 * DAY)
    });
    await setDoc(doc(db, 'contacts', ref.id), {
      ownerUid: S.user.uid,
      phone: S.user.phoneNumber.replace(/^\+91/, '')
    });
    S.modal = null;
    toast('Vacancy live. Your 30 free days have started.');
  } catch (e) {
    $('post-btn').disabled = false;
    $('post-err').textContent = friendly(e);
  }
}

async function removeJob(id) {
  if (!confirm('Remove this vacancy?')) return;
  try {
    await deleteDoc(doc(db, 'contacts', id));
    await deleteDoc(doc(db, 'jobs', id));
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

function finishSignIn(msg) {
  const pend = S.pendingJob;
  S.pendingJob = null;
  S.sign = { step: 'choose', phone: '', err: '' };
  S.modal = pend && S.mode === 'seek' ? { t: 'job', id: pend } : null;
  toast(msg);
}

async function googleSignIn() {
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    await ensureUser(cred.user.uid, 'worker');
    finishSignIn('Signed in. Browse and apply for free.');
  } catch (e) {
    if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return;
    S.sign.err = friendly(e);
    render();
  }
}

function resetVerifier() {
  try { window.verifier?.clear(); } catch {}
  window.verifier = null;
}

async function sendCode() {
  const p = ($('phone')?.value ?? '').trim();
  S.sign.phone = p;
  if (!/^[6-9]\d{9}$/.test(p)) {
    S.sign.err = 'Enter a valid 10-digit mobile number.';
    return render();
  }
  try {
    if (!window.verifier) window.verifier = new RecaptchaVerifier(auth, 'recaptcha', { size: 'invisible' });
    S.confirmation = await signInWithPhoneNumber(auth, '+91' + p, window.verifier);
    S.sign.step = 'code';
    S.sign.err = '';
    render();
  } catch (e) {
    resetVerifier();
    S.sign.err = friendly(e);
    render();
  }
}

async function verifyCode() {
  const code = ($('code')?.value ?? '').trim();
  if (!/^\d{6}$/.test(code)) { S.sign.err = 'Enter the 6-digit code.'; return render(); }
  try {
    const cred = await S.confirmation.confirm(code);
    await ensureUser(cred.user.uid, 'shop');
    finishSignIn('Signed in. You can post a vacancy now.');
  } catch (e) {
    S.sign.err = friendly(e);
    render();
  }
}

function finishTour() {
  localStorage.setItem('myjoli_tour', 'done');
  S.tour = false;
  render();
}

/* ---------- event handling ---------- */
document.addEventListener('click', async e => {
  if (e.target.matches('[data-overlay]')) {
    if (S.modal?.t === 'filters') S.draft = null;
    S.modal = null;
    return render();
  }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act: a, id, v, k } = el.dataset;

  switch (a) {
    case 'mode':
      S.mode = v;
      S.tab = v === 'hire' ? 'mine' : 'find';
      S.modal = null;
      localStorage.setItem('myjoli_mode', v);
      return render();
    case 'tab':
      S.tab = v; return render();
    case 'open-filters':
      return openFilters();
    case 'draft':
      S.draft[k] = v;
      return paintSheet();
    case 'reset-draft':
      S.draft = { ...DEFAULT_FILTER };
      return paintSheet();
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
    case 'apply':
      return applyFlow(id);
    case 'applied':
      return markApplied(id);
    case 'close':
      if (S.modal?.t === 'filters') S.draft = null;
      S.modal = null;
      return render();
    case 'signin':
      S.sign = { step: S.mode === 'hire' ? 'phone' : 'choose', phone: '', err: '' };
      S.modal = { t: 'signin' };
      return render();
    case 'google':
      return googleSignIn();
    case 'sign-back':
      if (S.sign.step === 'code') { S.sign.step = 'phone'; S.sign.err = ''; return paintSheet(); }
      S.modal = null; return render();
    case 'send-code':
      return sendCode();
    case 'verify':
      return verifyCode();
    case 'post':
      return startPost();
    case 'submit-post':
      return submitPost();
    case 'report':
      if (!S.user) return toast('Sign in to report a listing.');
      S.modal = { t: 'report', id };
      return render();
    case 'report-send':
      return sendReport(v);
    case 'renew':
      S.modal = { t: 'renew', id };
      return render();
    case 'pay':
      return toast('Online payments are not connected yet.');
    case 'remove':
      return removeJob(id);
    case 'account':
      S.modal = { t: 'account' };
      return render();
    case 'signout':
      await signOut(auth);
      S.modal = null;
      return toast('Signed out.');
    case 'install':
    case 'install-help':
      return handleInstall();
    case 'dismiss-install':
      localStorage.setItem('myjoli_install_dismissed', String(Date.now()));
      return refresh();
    case 'tour-next':
      S.tourStep++;
      if (S.tourStep >= TOUR.length) return finishTour();
      return render();
    case 'tour-skip':
      return finishTour();
  }
});

document.addEventListener('input', e => {
  if (e.target.id !== 'q') return;
  S.filter.q = e.target.value;
  if (S.ready) {
    $('bar').innerHTML = barHTML();
    $('results').innerHTML = resultsHTML();
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && S.modal) {
    if (S.modal.t === 'filters') S.draft = null;
    S.modal = null;
    render();
  }
});

/* ---------- boot ---------- */
onAuthStateChanged(auth, user => {
  S.user = user;
  if (user) watchMine(user.uid);
  else { unsubMine?.(); S.mine = []; }
  refresh();
});

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  S.installEvt = e;
  refresh();
});
window.addEventListener('appinstalled', () => { S.installEvt = null; S.modal = null; toast('MyJoli is installed. Find it on your home screen.'); });

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

watchJobs();
render();

function modeSwitchHTML() {
  return `<div class="mode-switch" role="tablist" aria-label="Choose what you want to do">
    <button role="tab" aria-selected="${S.mode === 'seek'}" data-act="mode" data-v="seek">Find work</button>
    <button role="tab" aria-selected="${S.mode === 'hire'}" data-act="mode" data-v="hire">Hire staff</button>
  </div>`;
}
