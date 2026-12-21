// Admin page for posting vacancies on behalf of shops. Not linked from the public app.
import {
  auth, db, googleProvider, signInWithPopup, onAuthStateChanged, signOut,
  collection, doc, getDoc, setDoc, deleteDoc, onSnapshot, serverTimestamp
} from './firebase-config.js';
import { DISTRICTS } from './locations.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let user = null;
let isAdmin = false;
let jobs = [];
let stopJobs = null;
let message = '';

const talukOptions = () => Object.entries(DISTRICTS).map(([dist, ts]) =>
  `<optgroup label="${esc(dist)}">${ts.map(t => `<option>${esc(t)}</option>`).join('')}</optgroup>`).join('');

function signedOut() {
  return `<h1>Admin</h1>
    <p class="sub">Sign in with the dedicated MyJoli admin Google account.</p>
    <button class="btn" data-act="signin">Continue with Google</button>
    <div class="error">${esc(message)}</div>`;
}

function notAdmin() {
  return `<h1>Not authorised</h1>
    <p class="sub">This Google account is not on the admin list. Copy the ID below and add it in Firestore under the admins collection.</p>
    <div class="group"><div class="field"><span>Account ID</span><span class="uid">${esc(user.uid)}</span></div></div>
    <button class="btn ghost" data-act="copy">Copy ID</button>
    <button class="btn ghost" data-act="signout">Sign out</button>
    <div class="error">${esc(message)}</div>`;
}

function dashboard() {
  const hrsOptions = Array.from({ length: 12 }, (_, i) => `<option>${i + 1}</option>`).join('');
  return `<div class="topbar"><span class="brand"><img src="logo.svg" alt="" width="26" height="26">MyJoli admin</span>
      <button class="link-btn sm" data-act="signout">Sign out</button></div>
    <h1>Post for a shop</h1>
    <p class="sub">Only the job title, phone, taluk and description are required. Fill in the rest if the shop gives it to you.</p>
    <div class="group">
      <div class="field"><label for="a_title">Job title</label><input id="a_title" placeholder="e.g. Shop helper"></div>
      <div class="field"><label for="a_shop">Shop name <span class="mut">(optional)</span></label><input id="a_shop" placeholder="Optional"></div>
      <div class="field"><label for="a_phone">Shop phone</label><span><span class="prefix">+91</span><input id="a_phone" type="tel" inputmode="numeric" maxlength="10" placeholder="10-digit number" style="width:150px;text-align:left"></span></div>
      <div class="field"><label for="a_town">Taluk</label><select id="a_town">${talukOptions()}</select></div>
      <div class="field"><label for="a_jt">Job type <span class="mut">(optional)</span></label><select id="a_jt"><option value="">Not stated</option><option>Part-time</option><option>Full-time</option></select></div>
      <div class="field"><label for="a_hrs">Hours a day <span class="mut">(optional)</span></label><select id="a_hrs"><option value="">Not stated</option>${hrsOptions}</select></div>
      <div class="field"><label for="a_pay">Pay (Rs) <span class="mut">(optional)</span></label><input id="a_pay" inputmode="numeric" placeholder="Optional"></div>
      <div class="field"><label for="a_unit">Paid <span class="mut">(optional)</span></label><select id="a_unit"><option value="">Not stated</option><option>per day</option><option>per hour</option><option>per month</option></select></div>
    </div>
    <div class="group"><div class="field stack"><label for="a_desc" class="sub small">About the work</label><textarea id="a_desc" rows="3" placeholder="What will the worker do?"></textarea></div></div>
    <div class="error" id="a_err"></div>
    <button class="btn" data-act="publish" id="a_btn">Publish vacancy</button>
    <div class="sec">All vacancies</div>
    <div id="list"></div>`;
}

function listHTML() {
  if (!jobs.length) return `<div class="empty"><b>No vacancies</b></div>`;
  return `<div class="list">${jobs.map(j => `
    <div class="job" style="cursor:default">
      <span class="meta"><span class="name">${esc(j.title || j.shop || 'Vacancy')}${j.ownerUid === user?.uid ? '<em>Admin</em>' : ''}</span>
      <span class="desc">${esc(j.town)}${j.jt ? ' · ' + esc(j.jt) : ''}${j.hrs ? ' · ' + esc(j.hrs) + ' hrs' : ''}${j.pay ? ' · Rs ' + esc(j.pay) + ' ' + esc(j.unit || '') : ''}</span></span>
      <button class="link-btn sm" data-act="remove" data-id="${esc(j.id)}">Remove</button>
    </div>`).join('')}</div>`;
}

function render() {
  const app = $('app');
  if (!user) app.innerHTML = signedOut();
  else if (!isAdmin) app.innerHTML = notAdmin();
  else {
    app.innerHTML = dashboard();
    $('list').innerHTML = listHTML();
  }
}

function watchJobs() {
  stopJobs?.();
  stopJobs = onSnapshot(collection(db, 'jobs'), snap => {
    jobs = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    if ($('list')) $('list').innerHTML = listHTML();
  });
}

async function publish() {
  const v = id => ($(id)?.value ?? '').trim();
  const title = v('a_title'), shop = v('a_shop'), phone = v('a_phone'), desc = v('a_desc');
  const pay = v('a_pay').replace(/^rs\.?\s*/i, '');
  let err = '';
  if (title.length < 3) err = 'Add a job title, for example Shop helper.';
  else if (!/^[6-9]\d{9}$/.test(phone)) err = 'Enter a valid 10-digit shop phone number.';
  else if (pay && !/^\d+$/.test(pay)) err = 'Pay must be a number, or leave it empty.';
  else if (desc.length < 10) err = 'Describe the work in at least 10 characters.';
  if (err) { $('a_err').textContent = err; return; }

  $('a_btn').disabled = true;
  try {
    const ref = doc(collection(db, 'jobs'));
    await setDoc(ref, {
      title, shop, town: v('a_town'), jt: v('a_jt'),
      hrs: v('a_hrs') ? Number(v('a_hrs')) : null,
      pay, unit: v('a_unit'), desc,
      ownerUid: user.uid, views: 0, createdAt: serverTimestamp()
    });
    await setDoc(doc(db, 'contacts', ref.id), { ownerUid: user.uid, phone });
    ['a_title', 'a_shop', 'a_phone', 'a_pay', 'a_desc'].forEach(id => { $(id).value = ''; });
    $('a_err').textContent = '';
    $('a_btn').disabled = false;
    alert(`Published: ${title}`);
  } catch (e) {
    $('a_btn').disabled = false;
    $('a_err').textContent = 'Could not publish. Check the admin rules in Firestore.';
  }
}

async function remove(id) {
  if (!confirm('Remove this vacancy for everyone?')) return;
  try {
    await deleteDoc(doc(db, 'contacts', id));
    await deleteDoc(doc(db, 'jobs', id));
  } catch (e) {
    alert('Could not remove. Check the admin rules in Firestore.');
  }
}

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  switch (el.dataset.act) {
    case 'signin':
      try {
        message = '';
        await signInWithPopup(auth, googleProvider);
      } catch (err) {
        if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') return;
        message = 'Sign-in failed. Allow pop-ups for this page and try again.';
        render();
      }
      return;
    case 'copy':
      await navigator.clipboard?.writeText(user.uid);
      alert('Account ID copied.');
      return;
    case 'signout':
      await signOut(auth);
      return;
    case 'publish':
      return publish();
    case 'remove':
      return remove(el.dataset.id);
  }
});

onAuthStateChanged(auth, async u => {
  user = u;
  isAdmin = false;
  stopJobs?.();
  if (u) {
    try {
      isAdmin = (await getDoc(doc(db, 'admins', u.uid))).exists();
    } catch {
      isAdmin = false;
    }
    if (isAdmin) watchJobs();
  }
  render();
});
