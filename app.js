
// ── CONFIGURE ─────────────────────────────────────────────────
const firebaseConfig = {
  apiKey:            "AIzaSyA06crWT_q1TaM7sDsJB8h7S69h_y0Isl0",
  authDomain:        "orbit-ai-server.firebaseapp.com",
  projectId:         "orbit-ai-server",
  storageBucket:     "orbit-ai-server.firebasestorage.app",
  messagingSenderId: "830786896130",
  appId:             "1:830786896130:web:626dbfe1a24cd6e3f9c21b",
  measurementId:     "G-M99SC1MS70"
};

// ── backend ──────────────────────────────
const BACKEND = "https://littendekitten-orbit-backend.hf.space";
// ─────────────────────────────────────────────────────────────
  
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db   = firebase.firestore();

let user          = null;
let activeSid     = null;
let sessions      = [];
let unsubSessions = null;
let unsubMessages = null;
let isBusy        = false;
let renameTarget  = null;
let deleteTarget  = null;

let sidebarOpen = true;
let selectedModel = "0.02"; // Global state for the active model version

function isMobile() { return window.innerWidth <= 640; }

function initSidebar() {
  sidebarOpen = !isMobile();
  applySidebarState();
}

function toggleSidebar() {
  sidebarOpen = !sidebarOpen;
  applySidebarState();
}

function applySidebarState() {
  const wrap = document.getElementById('sidebarWrap');
  const sb   = document.getElementById('sidebar');
  const bd   = document.getElementById('sidebarBackdrop');

  if (isMobile()) {
    wrap.classList.remove('collapsed');
    sb.classList.toggle('is-open', sidebarOpen);
    bd.classList.toggle('visible', sidebarOpen);
  } else {
    sb.classList.remove('is-open');
    bd.classList.remove('visible');
    wrap.classList.toggle('collapsed', !sidebarOpen);
  }
}

document.getElementById('sidebarToggleBtn').onclick   = toggleSidebar;
document.getElementById('sidebarCollapseBtn').onclick = toggleSidebar;
document.getElementById('sidebarBackdrop').onclick    = () => {
  sidebarOpen = false;
  applySidebarState();
};

let resizeDebounce;
window.addEventListener('resize', () => {
  clearTimeout(resizeDebounce);
  resizeDebounce = setTimeout(() => {
    if (!isMobile()) {
      document.getElementById('sidebar').classList.remove('is-open');
      document.getElementById('sidebarBackdrop').classList.remove('visible');
    }
    applySidebarState();
  }, 120);
});

// Listener for switching the model via the menu
document.getElementById('modelSelect').onchange = function() {
  selectedModel = this.value;
  toast(`Model switched to SpaceStar ${selectedModel}`);
};

// ── STARS ─────────────────────────────────────────────────────
;(function stars() {
  const cv = document.getElementById('stars');
  const ctx = cv?.getContext?.('2d');
  if (!cv || !ctx) return;

  let stars = [];
  let frame = 0;
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  function resize() {
    cv.width = window.innerWidth;
    cv.height = window.innerHeight;
  }

  function make(count) {
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * cv.width,
      y: Math.random() * cv.height,
      r: Math.random() * 1.1 + 0.2,
      a: Math.random() * 0.65 + 0.08,
      sp: Math.random() * 0.007 + 0.002,
      ph: Math.random() * Math.PI * 2,
    }));
  }

  function paint(time) {
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const star of stars) {
      ctx.beginPath();
      ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(190,185,255,${star.a * (0.45 + 0.55 * Math.sin(time * star.sp + star.ph))})`;
      ctx.fill();
    }
  }

  function animate(time) {
    paint(time);
    if (!motionQuery.matches) frame = requestAnimationFrame(animate);
  }

  function applyMotionPreference() {
    cancelAnimationFrame(frame);
    if (motionQuery.matches) paint(0);
    else frame = requestAnimationFrame(animate);
  }

  resize();
  make(160);
  applyMotionPreference();
  window.addEventListener('resize', () => {
    resize();
    make(160);
    applyMotionPreference();
  }, { passive: true });

  if (motionQuery.addEventListener) motionQuery.addEventListener('change', applyMotionPreference);
  else if (motionQuery.addListener) motionQuery.addListener(applyMotionPreference);
})();

// ── AUTH ──────────────────────────────────────────────────────
auth.onAuthStateChanged(u => {
  if (u) { user = u; enterApp(); }
  else    { user = null; enterLogin(); }
});

document.getElementById('googleBtn').onclick = async () => {
  try {
    await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
  } catch (e) {
    toast('Sign-in failed: ' + e.message, true);
  }
};

document.getElementById('signOutBtn').onclick = async () => {
  cleanup();
  await auth.signOut();
};

function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active', 'visible'));
  const el = document.getElementById(id);
  el.classList.add('active');
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('visible')));
}

function enterLogin() {
  cleanup();
  document.getElementById('msgInner').innerHTML = '';
  document.getElementById('sessionsList').innerHTML = '<div class="sb-label">Chats</div>';
  show('loginScreen');
}

function enterApp() {
  document.getElementById('userName').textContent  = user.displayName || 'User';
  document.getElementById('userEmail').textContent = user.email || '';
  document.getElementById('userAvatar').src =
    user.photoURL ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(user.displayName || 'U')}&background=7857ff&color=fff`;
  show('appScreen');
  initSidebar();
  watchSessions();
}

function cleanup() {
  if (unsubSessions) { unsubSessions(); unsubSessions = null; }
  if (unsubMessages) { unsubMessages(); unsubMessages = null; }
  activeSid = null; sessions = [];
}

// ── SESSIONS ──────────────────────────────────────────────────
function watchSessions() {
  if (unsubSessions) unsubSessions();
  unsubSessions = db
    .collection(`users/${user.uid}/sessions`)
    .orderBy('updatedAt', 'desc')
    .onSnapshot(snap => {
      sessions = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderSidebar();
      if (activeSid && !sessions.find(s => s.id === activeSid)) {
        resetChat();
        if (sessions.length) pickSession(sessions[0].id);
      }
    }, err => toast('Session sync error: ' + err.message, true));
}

function renderSidebar() {
  const list = document.getElementById('sessionsList');
  list.innerHTML = '<div class="sb-label">Chats</div>';

  if (!sessions.length) {
    const em = document.createElement('div');
    em.className = 'sb-empty';
    em.textContent = 'No chats yet.';
    list.appendChild(em);
    return;
  }

  for (const s of sessions) {
    const el = document.createElement('div');
    el.className = 'session-item' + (s.id === activeSid ? ' active' : '');
    el.dataset.id = s.id;

    el.innerHTML = `
      <svg class="s-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
      </svg>
      <span class="s-name" title="${esc(s.name || 'Untitled')}">${esc(s.name || 'Untitled')}</span>
      <div class="s-actions">
        <button class="s-btn ren" title="Rename" aria-label="Rename chat">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/>
            <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/>
          </svg>
        </button>
        <button class="s-btn del" title="Delete" aria-label="Delete chat">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a1 1 0 011-1h4a1 1 0 011 1v2"/>
          </svg>
        </button>
      </div>`;

    el.addEventListener('click', e => {
      if (!e.target.closest('.s-actions')) pickSession(s.id);
    });
    el.querySelector('.ren').addEventListener('click', e => {
      e.stopPropagation(); openRename(s.id, s.name || 'Untitled');
    });
    el.querySelector('.del').addEventListener('click', e => {
      e.stopPropagation(); openDelete(s.id);
    });

    list.appendChild(el);
  }
}

function pickSession(sid) {
  if (activeSid === sid) {
    if (isMobile()) { sidebarOpen = false; applySidebarState(); }
    return;
  }
  if (unsubMessages) { unsubMessages(); unsubMessages = null; }
  activeSid = sid;

  document.querySelectorAll('.session-item').forEach(el =>
    el.classList.toggle('active', el.dataset.id === sid)
  );

  const s = sessions.find(x => x.id === sid);
  document.getElementById('currentChatName').textContent = s?.name || 'Untitled';
  document.getElementById('msgInner').innerHTML = '';
  document.getElementById('emptyState').classList.remove('hidden');

  if (isMobile()) { sidebarOpen = false; applySidebarState(); }
  watchMessages(sid);
}

function resetChat() {
  if (unsubMessages) { unsubMessages(); unsubMessages = null; }
  activeSid = null;
  document.getElementById('currentChatName').textContent = 'Select a chat';
  document.getElementById('msgInner').innerHTML = '';
  document.getElementById('emptyState').classList.remove('hidden');
}

// ── MESSAGES ──────────────────────────────────────────────────
function watchMessages(sid) {
  unsubMessages = db
    .collection(`users/${user.uid}/sessions/${sid}/messages`)
    .orderBy('timestamp', 'asc')
    .onSnapshot(snap => {
      if (sid !== activeSid) return;
      const inner = document.getElementById('msgInner');

      if (!snap.docs.length) {
        inner.innerHTML = '';
        document.getElementById('emptyState').classList.remove('hidden');
        return;
      }

      document.getElementById('emptyState').classList.add('hidden');

      const existing = new Set([...inner.children].map(e => e.dataset.id));
      snap.docs.forEach(doc => {
        if (!existing.has(doc.id)) {
          inner.appendChild(buildMsg(doc.id, doc.data()));
        }
      });

      scrollBottom();
    }, err => toast('Message sync error: ' + err.message, true));
}

// ── THINK BLOCKS ──────────────────────────────────────────────
let _thinkIdx = 0;

function buildThinkBlock(rawContent) {
  const id    = 'think-' + (++_thinkIdx);
  const words = rawContent.split(/\s+/).filter(Boolean).length;
  // Safe-escape the thought content then apply light markdown
  const inner = rawContent
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');

  return `
    <div class="think-wrap" id="${id}">
      <button class="think-toggle" aria-expanded="false" onclick="toggleThink('${id}')">
        <span class="think-icon">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2a7 7 0 017 7c0 2.6-1.4 4.9-3.5 6.2L15 17H9l-.5-1.8C6.4 13.9 5 11.6 5 9a7 7 0 017-7z"/>
            <path d="M9 21h6M10 17v4M14 17v4"/>
          </svg>
        </span>
        <span class="think-label">Thinking<span class="think-count">&nbsp;·&nbsp;${words} words</span></span>
        <svg class="think-arrow" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <path d="M6 9l6 6 6-6"/>
        </svg>
      </button>
      <div class="think-body">
        <div class="think-inner">${inner}</div>
      </div>
    </div>`;
}

function toggleThink(id) {
  const wrap = document.getElementById(id);
  if (!wrap) return;
  const isOpen = wrap.classList.toggle('is-open');
  wrap.querySelector('.think-toggle')?.setAttribute('aria-expanded', String(isOpen));
}

function buildMsg(id, data) {
  const div = document.createElement('div');
  div.className = `msg ${data.role}`;
  div.dataset.id = id;

  const label = data.role === 'user' ? 'You' : 'Orbit';
  const icon  = data.role === 'assistant'
    ? `<svg width="11" height="11" viewBox="0 0 80 80" fill="none"><circle cx="40" cy="40" r="28" stroke="currentColor" stroke-width="3" fill="none" opacity="0.5"/><circle cx="40" cy="40" r="10" fill="currentColor"/></svg>`
    : '';

  let content   = data.content || '';
  let thinkHtml = '';

  // Extract <denk>...</denk> reasoning blocks from assistant messages
  // and render them as professional collapsible think blocks
  if (data.role === 'assistant') {
    content = content.replace(/<denk>([\s\S]*?)<\/denk>/gi, (_, thought) => {
      thinkHtml += buildThinkBlock(thought.trim());
      return '';
    }).trim();
  }

  div.innerHTML = `
    <div class="msg-label">${icon}${label}</div>
    <div class="msg-bubble">${thinkHtml}${md(content)}</div>`;
  return div;
}

// Globale kopieer-functie voor codeblokken
function copyCode(btn) {
  const container = btn?.closest?.('.code-block-container');
  const codeEl = container?.querySelector('code');
  if (!codeEl) return;
  
  const text = codeEl.textContent;
  navigator.clipboard.writeText(text).then(() => {
    btn.textContent = 'Copied!';
    btn.style.borderColor = 'var(--teal)';
    btn.style.color = 'var(--teal)';
    setTimeout(() => {
      btn.textContent = 'Copy';
      btn.style.borderColor = 'rgba(255, 255, 255, 0.12)';
      btn.style.color = 'var(--text-dim)';
    }, 2000);
  }).catch(err => {
    console.error('Kopiëren mislukt:', err);
  });
}

function md(raw) {
  return raw
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    // Genereert een container met een ingebouwde copy button voor codeblokken
    .replace(/```([\s\S]*?)```/g, (match, code) => {
      return `<div class="code-block-container">
                <button class="copy-code-btn" onclick="copyCode(this)">Copy</button>
                <pre><code>${code}</code></pre>
              </div>`;
    })
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/\n/g, '<br>');
}
function esc(s) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function scrollBottom() {
  const el = document.getElementById('messagesArea');
  if (el) el.scrollTop = el.scrollHeight;
}

// ── NEW CHAT ──────────────────────────────────────────────────
document.getElementById('newChatBtn').onclick = createChat;

async function createChat() {
  if (!user) return;
  try {
    const ref = await db.collection(`users/${user.uid}/sessions`).add({
      name: 'New Chat',
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
    pickSession(ref.id);
  } catch (e) { toast('Could not create chat: ' + e.message, true); }
}

// ── SEND ──────────────────────────────────────────────────────
document.getElementById('sendBtn').onclick = send;
document.getElementById('msgInput').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
});
document.getElementById('msgInput').addEventListener('input', function () {
  this.style.height = 'auto';
  this.style.height = Math.min(this.scrollHeight, 160) + 'px';
  document.getElementById('sendBtn').disabled = !this.value.trim() || isBusy;
});

async function send() {
  const inp  = document.getElementById('msgInput');
  const text = inp.value.trim();
  if (!text || isBusy) return;

  if (!activeSid) await createChat();
  if (!activeSid) return;

  inp.value = ''; inp.style.height = 'auto';
  document.getElementById('sendBtn').disabled = true;
  isBusy = true;

  const uid = user.uid;
  const sid = activeSid;

  try {
    // Memory: earlier messages of this chat (read before saving the new one)
    const past = await db.collection(`users/${uid}/sessions/${sid}/messages`).orderBy('timestamp').get();
    const history = past.docs.map(d => d.data())
      .filter(m => m.content && !m.content.startsWith('⚠️'))
      .map(m => ({ role: m.role, content: m.content.replace(/<denk>[\s\S]*?<\/denk>/g, '').trim() }));

    // Save the user message to Firestore
    await db.collection(`users/${uid}/sessions/${sid}/messages`).add({
      role: 'user', content: text,
      timestamp: firebase.firestore.FieldValue.serverTimestamp(),
    });

    // Auto-name the chat on first message
    const s = sessions.find(x => x.id === sid);
    const nameUpdate = (s?.name === 'New Chat')
      ? { name: text.slice(0, 45) + (text.length > 45 ? '…' : ''), updatedAt: firebase.firestore.FieldValue.serverTimestamp() }
      : { updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
    await db.doc(`users/${uid}/sessions/${sid}`).update(nameUpdate);
    if (nameUpdate.name) document.getElementById('currentChatName').textContent = nameUpdate.name;

    document.getElementById('emptyState').classList.add('hidden');
    showTyping();

    let reply = '';
    // No text after 6 seconds: say which model is waking up
    const wakeName = `Orbit SpaceStar ${selectedModel}`;
    const wakeTimer = setTimeout(() => {
      const dots = document.querySelector('#typing .typing');
      if (dots && sid === activeSid) dots.insertAdjacentHTML('afterend', `<div id="wakeNote">${wakeName} is waking up...</div>`);
    }, 6000);

    try {
      const ctrl = new AbortController();
      const t    = null; // no time limit
      const res  = await fetch(`${BACKEND}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Pass the prompt and model version to the backend
        body: JSON.stringify({ prompt: text, version: selectedModel, effort: document.getElementById('effortSelect').value, history, stream: true, today: new Date().toString() }),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      if (!res.ok) throw new Error(`Server returned ${res.status}`);

      // ── LIVE RESPONSE ─────────────────────────────────────
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '', data = null;
      const smooth = smoothText(sid);
      const handle = line => {
        if (!line.trim()) return;           // keep-alive
        const msg = JSON.parse(line);
        if (msg.ready) {                    // model is awake
          clearTimeout(wakeTimer);
          document.getElementById('wakeNote')?.remove();
        }
        else if (msg.done) data = msg.done;
        else if (msg.response !== undefined) data = msg; // older server
        else {
          smooth.push(msg.t.replace(/<\/?denk>/g, ''));
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split('\n');
        buffer = done ? '' : lines.pop();
        lines.forEach(handle);
        if (done) break;
      }
      if (!data) throw new Error('The answer was cut off');
      await smooth.finish();
      reply = (data.response || '')
        .replace(/<\|(?:end|user|assistant|thought)\|>/g, '')
        .trim();
      // ──────────────────────────────────────────────────────

    } catch (err) {
      reply = err.name === 'AbortError'
        ? '⚠️ Orbit is taking a while to wake up. Please try again in a moment.'
        : `⚠️ Could not reach the Orbit server: ${err.message}`;
    }

    clearTimeout(wakeTimer);

    // Remove the streaming bubble, then persist the full reply to Firestore
    hideTyping();

    await db.collection(`users/${uid}/sessions/${sid}/messages`).add({
      role: 'assistant', content: reply,
      timestamp: firebase.firestore.FieldValue.serverTimestamp(),
    });

  } catch (e) {
    hideTyping();
    toast('Error: ' + e.message, true);
  } finally {
    isBusy = false;
    inp.dispatchEvent(new Event('input'));
  }
}

// ── TYPING ────────────────────────────────────────────────────
function showTyping() {
  const inner = document.getElementById('msgInner');
  const el = document.createElement('div');
  el.id = 'typing';
  el.className = 'msg assistant';
  el.innerHTML = `
    <div class="msg-label">
      <svg width="11" height="11" viewBox="0 0 80 80" fill="none"><circle cx="40" cy="40" r="28" stroke="currentColor" stroke-width="3" fill="none" opacity="0.5"/><circle cx="40" cy="40" r="10" fill="currentColor"/></svg>
      Orbit
    </div>
    <div class="msg-bubble">
      <div class="typing"><div class="dot"></div><div class="dot"></div><div class="dot"></div></div>
    </div>`;
  inner.appendChild(el);
  scrollBottom();
}
function hideTyping() { document.getElementById('typing')?.remove(); }

// ── RENAME ────────────────────────────────────────────────────
document.getElementById('editTitleBtn').onclick = () => {
  if (activeSid) {
    const s = sessions.find(x => x.id === activeSid);
    openRename(activeSid, s?.name || '');
  }
};

function openRename(sid, current) {
  renameTarget = sid;
  document.getElementById('renameInput').value = current;
  openOverlay('renameOverlay');
  setTimeout(() => document.getElementById('renameInput').select(), 60);
}

document.getElementById('renameCancelBtn').onclick = () => closeOverlay('renameOverlay');
document.getElementById('renameOverlay').onclick   = e => { if (e.target.id === 'renameOverlay') closeOverlay('renameOverlay'); };
document.getElementById('renameInput').onkeydown   = e => {
  if (e.key === 'Enter')  document.getElementById('renameSaveBtn').click();
  if (e.key === 'Escape') closeOverlay('renameOverlay');
};

document.getElementById('renameSaveBtn').onclick = async () => {
  const name = document.getElementById('renameInput').value.trim();
  if (!name || !renameTarget) { closeOverlay('renameOverlay'); return; }
  try {
    await db.doc(`users/${user.uid}/sessions/${renameTarget}`).update({ name });
    if (renameTarget === activeSid)
      document.getElementById('currentChatName').textContent = name;
    closeOverlay('renameOverlay');
  } catch (e) { toast('Rename failed: ' + e.message, true); }
};

// ── DELETE ────────────────────────────────────────────────────
function openDelete(sid) {
  deleteTarget = sid;
  openOverlay('deleteOverlay');
}

document.getElementById('deleteCancelBtn').onclick  = () => closeOverlay('deleteOverlay');
document.getElementById('deleteOverlay').onclick    = e => { if (e.target.id === 'deleteOverlay') closeOverlay('deleteOverlay'); };
document.getElementById('deleteConfirmBtn').onclick = async () => {
  if (!deleteTarget) { closeOverlay('deleteOverlay'); return; }
  const sid = deleteTarget;
  closeOverlay('deleteOverlay');
  try {
    const msgs = await db.collection(`users/${user.uid}/sessions/${sid}/messages`).get();
    const batch = db.batch();
    msgs.forEach(d => batch.delete(d.ref));
    batch.delete(db.doc(`users/${user.uid}/sessions/${sid}`));
    await batch.commit();

    if (activeSid === sid) {
      if (unsubMessages) { unsubMessages(); unsubMessages = null; }
      activeSid = null;
      document.getElementById('msgInner').innerHTML = '';
      document.getElementById('emptyState').classList.remove('hidden');
      document.getElementById('currentChatName').textContent = 'Select a chat';
    }
  } catch (e) { toast('Delete failed: ' + e.message, true); }
};

// ── OVERLAYS ──────────────────────────────────────────────────
function openOverlay(id)  { document.getElementById(id)?.classList.add('open'); }
function closeOverlay(id) { document.getElementById(id)?.classList.remove('open'); }

// ── TOAST ─────────────────────────────────────────────────────
let toastTimer;
function toast(msg, isErr = false) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.className   = 'show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, 3800);
}

// ── STARTER BUTTONS ──
(() => {
  const empty = document.getElementById('emptyState');
  const box = document.createElement('div');
  box.className = 'starters';
  for (const text of ['Tell me a joke', 'Tell me something about space', 'Give me a story idea']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.onclick = () => {
      const inp = document.getElementById('msgInput');
      inp.value = text;
      inp.dispatchEvent(new Event('input'));
      inp.focus();
    };
    box.appendChild(b);
  }
  empty.appendChild(box);
})();

// ── SMOOTH TEXT ───────────────────────────────────────────────
// Reveals incoming text a few letters at a time, fading each piece in.
function smoothText(sid) {
  let pending = '', timer = null, started = false, done = null;
  const stop = () => { clearInterval(timer); timer = null; if (done) done(); };
  const tick = () => {
    const bubble = document.querySelector('#typing .msg-bubble');
    if (!bubble || sid !== activeSid || document.hidden) { if (done) return stop(); if (!bubble || sid !== activeSid) return; }
    if (!pending) return stop();
    if (!started) { bubble.textContent = ''; bubble.style.whiteSpace = 'pre-wrap'; started = true; }
    const n = Math.max(1, Math.ceil(pending.length / 25));
    const piece = document.createElement('span');
    piece.className = 'fade-in';
    piece.textContent = pending.slice(0, n);
    pending = pending.slice(n);
    bubble.appendChild(piece);
    scrollBottom();
  };
  return {
    push(text) { pending += text; if (!timer) timer = setInterval(tick, 30); },
    finish() {
      if (!timer || document.hidden) { stop(); return Promise.resolve(); }
      return new Promise(resolve => { done = resolve; });
    },
  };
}

// ── SPEECH TO TEXT ────────────────────────────────────────────
// Click to talk, click again to stop. Nothing is sent automatically.
(() => {
  const mic = document.getElementById('micBtn');
  const inp = document.getElementById('msgInput');
  let recorder = null, live = null;
  const show = text => { inp.value = text; inp.dispatchEvent(new Event('input')); };

  if (!mic || !inp) return;

  mic.onclick = async () => {
    if (recorder) { recorder.stop(); return; }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      mic.textContent = '🚫';
      mic.title = 'Audio recording is not supported in this browser';
      return;
    }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { mic.textContent = '🚫'; mic.title = 'Allow the microphone in your browser'; return; }
    const before = inp.value.trim() ? inp.value.trim() + ' ' : '';
    const chunks = [];
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = e => chunks.push(e.data);
    recorder.onstop = async () => {
      live?.abort(); live = null; recorder = null;
      stream.getTracks().forEach(t => t.stop());
      mic.textContent = '⏳'; mic.disabled = true;
      try {
        const res = await fetch(`${BACKEND}/transcribe`, { method: 'POST', body: new Blob(chunks) });
        const data = await res.json();
        if (data.text) show(before + data.text);   // accurate text replaces the preview
        else mic.title = data.error || 'Nothing heard';
      } catch { mic.title = 'Speech server not reachable'; }
      mic.textContent = '🎤'; mic.disabled = false; inp.focus();
    };
    recorder.start();
    mic.textContent = '⏹';
    // Rough live preview, if the browser supports it
    const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (Rec) {
      live = new Rec();
      live.continuous = true; live.interimResults = true; live.lang = navigator.language || 'en-US';
      live.onresult = e => show(before + [...e.results].map(r => r[0].transcript).join(''));
      live.start();
    }
  };
})();
