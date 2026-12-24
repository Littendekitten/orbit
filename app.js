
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
const PENDING_JOB_KEY = 'orbit.pendingGeneration.v1';
const JOB_POLL_INTERVAL = 1100;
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
let activeJobControl = null;
let resumeJobPromise = null;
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
      if (!resumeJobPromise) {
        resumeJobPromise = resumePendingJob().finally(() => { resumeJobPromise = null; });
      }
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

// ── GENERATED FILE ARTIFACTS ──────────────────────────────────
// Fenced code is represented as a compact file card. Source is kept verbatim
// in memory so copy/download never depends on rendered DOM whitespace.
const orbitArtifacts = new Map();
let activeArtifactId = null;
let artifactPreviousFocus = null;

const ARTIFACT_TYPES = {
  html: { ext: 'html', name: 'index.html', mime: 'text/html' },
  xml: { ext: 'xml', name: 'document.xml', mime: 'application/xml' },
  svg: { ext: 'svg', name: 'image.svg', mime: 'image/svg+xml' },
  css: { ext: 'css', name: 'styles.css', mime: 'text/css' },
  js: { ext: 'js', name: 'script.js', mime: 'text/javascript' },
  javascript: { ext: 'js', name: 'script.js', mime: 'text/javascript' },
  ts: { ext: 'ts', name: 'script.ts', mime: 'text/plain' },
  typescript: { ext: 'ts', name: 'script.ts', mime: 'text/plain' },
  jsx: { ext: 'jsx', name: 'App.jsx', mime: 'text/jsx' },
  tsx: { ext: 'tsx', name: 'App.tsx', mime: 'text/plain' },
  py: { ext: 'py', name: 'main.py', mime: 'text/x-python' },
  python: { ext: 'py', name: 'main.py', mime: 'text/x-python' },
  json: { ext: 'json', name: 'data.json', mime: 'application/json' },
  jsonl: { ext: 'jsonl', name: 'data.jsonl', mime: 'application/x-ndjson' },
  md: { ext: 'md', name: 'README.md', mime: 'text/markdown' },
  markdown: { ext: 'md', name: 'README.md', mime: 'text/markdown' },
  sh: { ext: 'sh', name: 'script.sh', mime: 'text/x-shellscript' },
  bash: { ext: 'sh', name: 'script.sh', mime: 'text/x-shellscript' },
  sql: { ext: 'sql', name: 'query.sql', mime: 'text/plain' },
  yaml: { ext: 'yaml', name: 'config.yaml', mime: 'text/yaml' },
  yml: { ext: 'yml', name: 'config.yml', mime: 'text/yaml' },
  toml: { ext: 'toml', name: 'config.toml', mime: 'text/plain' },
  java: { ext: 'java', name: 'Main.java', mime: 'text/x-java-source' },
  rust: { ext: 'rs', name: 'main.rs', mime: 'text/plain' },
  rs: { ext: 'rs', name: 'main.rs', mime: 'text/plain' },
  go: { ext: 'go', name: 'main.go', mime: 'text/plain' },
  c: { ext: 'c', name: 'main.c', mime: 'text/plain' },
  cpp: { ext: 'cpp', name: 'main.cpp', mime: 'text/plain' },
  csharp: { ext: 'cs', name: 'Program.cs', mime: 'text/plain' },
  cs: { ext: 'cs', name: 'Program.cs', mime: 'text/plain' },
  text: { ext: 'txt', name: 'notes.txt', mime: 'text/plain' },
  txt: { ext: 'txt', name: 'notes.txt', mime: 'text/plain' },
};

function artifactId() {
  return (window.crypto?.randomUUID?.() || `artifact-${Date.now()}-${Math.random().toString(16).slice(2)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '');
}

function safeFilename(value, fallback) {
  const clean = String(value || '').trim().replace(/[\\/\0-\x1f:*?"<>|]/g, '-').replace(/^\.+/, '');
  return clean && clean.length <= 90 ? clean : fallback;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function canPreviewStandaloneHtml(source, totalBlocks, language) {
  if (totalBlocks !== 1 || language !== 'html') return false;
  if (!/<(?:!doctype\s+html|html\b)/i.test(source)) return false;
  if (!/<\/html\s*>\s*$/i.test(source)) return false;
  // Only offer Run for a genuinely self-contained HTML document. Relative local
  // assets would be missing in the isolated preview, so those stay download-only.
  if (/<script\b[^>]*\bsrc\s*=\s*["'](?!https?:|data:|blob:|\/\/|#)/i.test(source)) return false;
  if (/<link\b[^>]*\brel\s*=\s*["']?stylesheet\b[^>]*\bhref\s*=\s*["'](?!https?:|data:|blob:|\/\/|#)/i.test(source)) return false;
  return true;
}

function parseFenceInfo(info, index) {
  const parts = String(info || '').trim().split(/\s+/).filter(Boolean);
  const first = (parts.shift() || 'text').toLowerCase();
  const type = ARTIFACT_TYPES[first] || ARTIFACT_TYPES.text;
  let requestedName = '';
  const remaining = [first, ...parts].join(' ');
  const filenameMatch = remaining.match(/(?:filename|file|title)\s*=\s*["']?([^"'\s]+)/i)
    || remaining.match(/\b([\w.-]+\.(?:html?|css|m?js|tsx?|jsx?|py|jsonl?|md|sh|sql|ya?ml|toml|java|rs|go|c|cpp|cs|txt|svg|xml))\b/i);
  if (filenameMatch) requestedName = filenameMatch[1];
  const fallbackName = type.name.replace(/^(.*?)(\.[^.]+)$/, (_, base, ext) => index > 1 ? `${base}-${index}${ext}` : `${base}${ext}`);
  return {
    language: first,
    extension: type.ext,
    mime: type.mime,
    filename: safeFilename(requestedName, fallbackName),
  };
}

function buildArtifactCard(artifact) {
  const lineCount = artifact.source ? artifact.source.split(/\r?\n/).length : 0;
  const runnable = artifact.canRun;
  return `
    <div class="orbit-artifact-card" data-artifact-card="${esc(artifact.id)}">
      <button type="button" class="orbit-artifact-open" data-artifact-open="${esc(artifact.id)}" aria-label="Open ${esc(artifact.filename)}">
        <span class="orbit-artifact-file-icon" aria-hidden="true">${artifact.extension.toUpperCase().slice(0, 4)}</span>
        <span class="orbit-artifact-meta">
          <span class="orbit-artifact-name">${esc(artifact.filename)}</span>
          <span class="orbit-artifact-detail">${esc(artifact.language.toUpperCase())} · ${lineCount.toLocaleString()} lines · ${formatBytes(new Blob([artifact.source]).size)}</span>
        </span>
        <span class="orbit-artifact-open-label">Open file <span aria-hidden="true">↗</span></span>
      </button>
      <div class="orbit-artifact-actions">
        ${runnable ? `<button type="button" class="orbit-artifact-icon-btn orbit-artifact-run" data-artifact-run="${esc(artifact.id)}" aria-label="Run ${esc(artifact.filename)}" title="Run preview" aria-label="Run preview"><span aria-hidden="true">▶</span></button>` : ''}
        <button type="button" class="orbit-artifact-icon-btn orbit-artifact-download" data-artifact-download="${esc(artifact.id)}" aria-label="Download ${esc(artifact.filename)}" title="Download"><span aria-hidden="true">↓</span></button>
      </div>
    </div>`;
}

function ensureArtifactDrawer() {
  if (document.getElementById('orbitArtifactOverlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'orbitArtifactOverlay';
  overlay.className = 'orbit-artifact-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `
    <button class="orbit-artifact-scrim" type="button" data-artifact-close aria-label="Close file viewer"></button>
    <aside class="orbit-artifact-drawer" role="dialog" aria-modal="true" aria-labelledby="orbitArtifactTitle" tabindex="-1">
      <header class="orbit-artifact-header">
        <div class="orbit-artifact-heading">
          <span class="orbit-artifact-file-icon" id="orbitArtifactType">FILE</span>
          <div class="orbit-artifact-heading-copy">
            <h2 id="orbitArtifactTitle">Generated file</h2>
            <p id="orbitArtifactSubtitle">Ready to inspect</p>
          </div>
        </div>
        <button type="button" class="orbit-artifact-close" data-artifact-close aria-label="Close file viewer">×</button>
      </header>
      <div class="orbit-artifact-toolbar">
        <div class="orbit-artifact-tabs" role="tablist" aria-label="File view">
          <button type="button" class="active" data-artifact-tab="code" role="tab" aria-selected="true">Code</button>
          <button type="button" data-artifact-tab="preview" role="tab" aria-selected="false" hidden>Preview</button>
        </div>
        <div class="orbit-artifact-toolbar-actions">
          <button type="button" data-artifact-copy class="orbit-artifact-toolbar-btn">Copy code</button>
          <button type="button" data-artifact-drawer-download class="orbit-artifact-toolbar-btn orbit-artifact-toolbar-primary">Download</button>
        </div>
      </div>
      <div class="orbit-artifact-body">
        <section class="orbit-artifact-code-view" data-artifact-view="code">
          <pre class="orbit-artifact-pre"><code id="orbitArtifactCode"></code></pre>
        </section>
        <section class="orbit-artifact-preview-view" data-artifact-view="preview" hidden>
          <div class="orbit-artifact-preview-note">Isolated local preview · scripts run in a sandbox</div>
          <iframe id="orbitArtifactFrame" title="Generated HTML preview" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
        </section>
      </div>
    </aside>`;
  document.body.appendChild(overlay);
}

function showArtifactView(view) {
  const overlay = document.getElementById('orbitArtifactOverlay');
  if (!overlay) return;
  overlay.querySelectorAll('[data-artifact-tab]').forEach(tab => {
    const active = tab.dataset.artifactTab === view;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  overlay.querySelectorAll('[data-artifact-view]').forEach(panel => {
    panel.hidden = panel.dataset.artifactView !== view;
  });
}

function openArtifact(id, view = 'code') {
  const artifact = orbitArtifacts.get(id);
  if (!artifact) return;
  ensureArtifactDrawer();
  const overlay = document.getElementById('orbitArtifactOverlay');
  artifactPreviousFocus = document.activeElement;
  activeArtifactId = id;
  document.getElementById('orbitArtifactTitle').textContent = artifact.filename;
  document.getElementById('orbitArtifactSubtitle').textContent = `${artifact.language.toUpperCase()} · ${artifact.source.split(/\r?\n/).length.toLocaleString()} lines · ${formatBytes(new Blob([artifact.source]).size)}`;
  document.getElementById('orbitArtifactType').textContent = artifact.extension.toUpperCase().slice(0, 4);
  document.getElementById('orbitArtifactCode').textContent = artifact.source;
  const previewTab = overlay.querySelector('[data-artifact-tab="preview"]');
  previewTab.hidden = !artifact.canRun;
  const runButton = overlay.querySelector('[data-artifact-drawer-run]');
  if (runButton) runButton.remove();
  const previewFrame = document.getElementById('orbitArtifactFrame');
  if (artifact.canRun && previewFrame) {
    // srcdoc keeps generated HTML isolated from Orbit's authenticated origin.
    previewFrame.srcdoc = artifact.source;
  } else if (previewFrame) {
    previewFrame.srcdoc = '';
  }
  showArtifactView(view === 'preview' && artifact.canRun ? 'preview' : 'code');
  overlay.classList.add('open');
  overlay.setAttribute('aria-hidden', 'false');
  document.body.classList.add('orbit-artifact-open');
  overlay.querySelector('.orbit-artifact-drawer')?.focus({ preventScroll: true });
}

function closeArtifact() {
  const overlay = document.getElementById('orbitArtifactOverlay');
  if (!overlay) return;
  overlay.classList.remove('open');
  overlay.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('orbit-artifact-open');
  const frame = document.getElementById('orbitArtifactFrame');
  if (frame) frame.srcdoc = '';
  activeArtifactId = null;
  artifactPreviousFocus?.focus?.({ preventScroll: true });
}

function downloadArtifact(id) {
  const artifact = orbitArtifacts.get(id);
  if (!artifact) return;
  const blob = new Blob([artifact.source], { type: `${artifact.mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = artifact.filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function copyArtifact(id, button) {
  const artifact = orbitArtifacts.get(id);
  if (!artifact) return;
  try {
    await navigator.clipboard.writeText(artifact.source);
  } catch (error) {
    const area = document.createElement('textarea');
    area.value = artifact.source;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    if (!copied) throw error;
  }
  if (button) {
    const original = button.textContent;
    button.textContent = 'Copied';
    button.classList.add('is-copied');
    setTimeout(() => {
      button.textContent = original;
      button.classList.remove('is-copied');
    }, 1400);
  }
}

function renderPlainMarkdown(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/\n/g, '<br>');
}

function md(raw) {
  const source = String(raw || '');
  const fence = /```([^\r\n`]*)\r?\n([\s\S]*?)(```|$)/g;
  const found = [...source.matchAll(fence)];

  // Some coding models omit markdown fences around a complete HTML document.
  // Detect only a full document (not an incidental HTML snippet) and present it
  // as a file card instead of dumping the source into the chat transcript.
  if (!found.length) {
    const rawHtml = /(^|\n)(\s*(?:<!doctype\s+html|<html\b)[\s\S]*)$/i.exec(source);
    if (rawHtml) {
      const prefix = source.slice(0, rawHtml.index).trim();
      const htmlSource = rawHtml[2].replace(/^\s+/, '').replace(/\s+$/, '');
      if (prefix.length <= 420) {
        const info = parseFenceInfo('html', 1);
        const artifact = {
          id: artifactId(), filename: 'index.html', extension: 'html',
          language: 'html', mime: 'text/html', source: htmlSource, complete: /<\/html\s*>\s*$/i.test(htmlSource), canRun: false
        };
        artifact.canRun = artifact.complete && canPreviewStandaloneHtml(artifact.source, 1, 'html');
        orbitArtifacts.set(artifact.id, artifact);
        return `${renderPlainMarkdown(prefix)}${prefix ? '<br>' : ''}${buildArtifactCard(artifact)}`;
      }
    }
    return renderPlainMarkdown(source);
  }

  const blocks = found.map((match, index) => {
    const prefix = source.slice(0, match.index);
    const headingMatch = prefix.match(/(?:^|\n)\s{0,3}#{1,4}\s+`?([\w.-]+\.(?:html?|css|m?js|tsx?|jsx?|py|jsonl?|md|sh|sql|ya?ml|toml|java|rs|go|c|cpp|cs|txt|svg|xml))`?\s*$/i);
    const info = parseFenceInfo(match[1], index + 1);
    if (headingMatch) info.filename = safeFilename(headingMatch[1], info.filename);
    // Remove only the fence's final delimiter newline. All inner line breaks,
    // tabs and indentation remain byte-for-byte as generated.
    const code = match[2].replace(/\r?\n$/, '');
    const artifact = {
      id: artifactId(),
      filename: info.filename,
      extension: info.extension,
      language: info.language,
      mime: info.mime,
      source: code,
      canRun: false,
    };
    return { match, artifact };
  });

  const htmlCanRun = blocks.length === 1 && canPreviewStandaloneHtml(
    blocks[0].artifact.source,
    blocks.length,
    blocks[0].artifact.language
  );
  if (htmlCanRun) blocks[0].artifact.canRun = true;

  let output = '';
  let cursor = 0;
  for (const block of blocks) {
    const start = block.match.index;
    output += renderPlainMarkdown(source.slice(cursor, start));
    orbitArtifacts.set(block.artifact.id, block.artifact);
    output += buildArtifactCard(block.artifact);
    cursor = start + block.match[0].length;
  }
  output += renderPlainMarkdown(source.slice(cursor));
  return output;
}

// One delegated handler keeps file controls cheap even when a chat contains
// many artifacts. Download/run controls are handled before the open-card action.
document.addEventListener('click', event => {
  const download = event.target.closest('[data-artifact-download], [data-artifact-drawer-download]');
  if (download) {
    event.preventDefault();
    event.stopPropagation();
    const id = download.dataset.artifactDownload || activeArtifactId;
    downloadArtifact(id);
    return;
  }
  const run = event.target.closest('[data-artifact-run]');
  if (run) {
    event.preventDefault();
    event.stopPropagation();
    openArtifact(run.dataset.artifactRun, 'preview');
    return;
  }
  const open = event.target.closest('[data-artifact-open]');
  if (open) {
    event.preventDefault();
    openArtifact(open.dataset.artifactOpen, 'code');
    return;
  }
  const copy = event.target.closest('[data-artifact-copy]');
  if (copy && activeArtifactId) {
    event.preventDefault();
    copyArtifact(activeArtifactId, copy).catch(error => toast(`Could not copy code: ${error.message}`, true));
    return;
  }
  const close = event.target.closest('[data-artifact-close]');
  if (close) { closeArtifact(); return; }
  const tab = event.target.closest('[data-artifact-tab]');
  if (tab && tab.dataset.artifactTab === 'preview' && activeArtifactId) {
    showArtifactView('preview');
    return;
  }
  if (tab && tab.dataset.artifactTab === 'code') showArtifactView('code');
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.getElementById('orbitArtifactOverlay')?.classList.contains('open')) {
    closeArtifact();
  }
});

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
document.getElementById('sendBtn').onclick = () => {
  if (isBusy) stopGeneration();
  else send();
};

const SEND_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M22 2L11 13M22 2L15 22l-4-9-9-4 20-7z"/></svg>`;
const STOP_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>`;

function refreshComposerButton() {
  const button = document.getElementById('sendBtn');
  const input = document.getElementById('msgInput');
  if (!button || !input) return;
  button.innerHTML = isBusy ? STOP_ICON : SEND_ICON;
  button.classList.toggle('is-stop', isBusy);
  button.setAttribute('aria-label', isBusy ? 'Stop generating' : 'Send');
  button.title = isBusy ? 'Stop generating' : 'Send message';
  button.disabled = !isBusy && !input.value.trim();
}

async function requestOrbitJobCancel(jobId) {
  if (!jobId) return;
  const response = await fetch(`${BACKEND}/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`Stop request failed (${response.status})`);
  }
  return response.ok ? response.json() : null;
}

async function stopGeneration() {
  const control = activeJobControl;
  if (!isBusy || !control || control.stopRequested) return;
  control.stopRequested = true;
  if (control.pending) {
    control.pending.stopRequested = true;
    writePendingJob(control.pending);
  }
  refreshComposerButton();
  if (!control.pending?.jobId) {
    toast('Stopping as soon as the request is accepted…');
    return;
  }
  try {
    await requestOrbitJobCancel(control.pending.jobId);
    toast('Orbit is stopping. Keeping any text already generated.');
  } catch (error) {
    console.error('Orbit cancellation request failed:', error);
    toast('Could not send the stop request. Check your connection and try again.', true);
  }
}
document.getElementById('msgInput').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
});
document.getElementById('msgInput').addEventListener('input', function () {
  this.style.height = 'auto';
  this.style.height = Math.min(this.scrollHeight, 160) + 'px';
  refreshComposerButton();
});

function readPendingJob() {
  try { return JSON.parse(localStorage.getItem(PENDING_JOB_KEY) || 'null'); }
  catch { return null; }
}

function writePendingJob(job) {
  try { localStorage.setItem(PENDING_JOB_KEY, JSON.stringify(job)); }
  catch (error) { console.warn('Could not persist Orbit job state:', error); }
}

function clearPendingJob(jobId) {
  const current = readPendingJob();
  if (!jobId || current?.jobId === jobId) {
    try { localStorage.removeItem(PENDING_JOB_KEY); } catch {}
  }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function createOrbitJob(payload) {
  const response = await fetch(`${BACKEND}/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Orbit server returned ${response.status}`);
  return response.json();
}

async function followOrbitJob(pending, smooth, onReady = () => {}) {
  let retryDelay = 900;
  let recreated = false;

  while (true) {
    let response;
    try {
      response = await fetch(
        `${BACKEND}/jobs/${encodeURIComponent(pending.jobId)}?after=${pending.lastSeq || 0}`,
        { cache: 'no-store', headers: { 'Cache-Control': 'no-cache' } }
      );
    } catch (error) {
      // A suspended phone or temporary network loss does not cancel server generation.
      await wait(retryDelay);
      retryDelay = Math.min(5000, Math.round(retryDelay * 1.5));
      continue;
    }

    if (response.status === 404 && !recreated && pending.payload) {
      // The Space may have restarted without a persistent volume. Re-submit the
      // saved request with the same client UUID rather than losing the in-progress turn.
      try {
        const created = await createOrbitJob(pending.payload);
        pending.jobId = created.job_id || pending.jobId;
        pending.lastSeq = 0;
        recreated = true;
        writePendingJob(pending);
        continue;
      } catch (error) {
        await wait(retryDelay);
        retryDelay = Math.min(5000, Math.round(retryDelay * 1.5));
        continue;
      }
    }
    if (!response.ok) {
      await wait(retryDelay);
      retryDelay = Math.min(5000, Math.round(retryDelay * 1.5));
      continue;
    }

    const data = await response.json();
    retryDelay = 900;

    for (const event of (data.events || [])) {
      pending.lastSeq = Math.max(pending.lastSeq || 0, event.seq || 0);
      if (event.ready) onReady();
      if (typeof event.t === 'string' && event.t) smooth?.push(event.t.replace(/<\/?denk>/g, ''));
      writePendingJob(pending);
    }

    if (data.status === 'completed') {
      return { response: data.response || '', jobId: pending.jobId, cancelled: false };
    }

    if (data.status === 'cancelled') {
      return { response: data.response || '', jobId: pending.jobId, cancelled: true };
    }

    if (data.status === 'interrupted') {
      pending.lastSeq = data.last_seq || pending.lastSeq || 0;
      writePendingJob(pending);
      smooth?.reset?.();
      try {
        await fetch(`${BACKEND}/jobs/${encodeURIComponent(pending.jobId)}/resume`, {
          method: 'POST', cache: 'no-store'
        });
      } catch {}
    } else if (data.status === 'failed') {
      throw new Error(data.error || 'Orbit could not complete this response.');
    }

    // Timers are throttled by mobile browsers while the screen is off. When the
    // page becomes active again, polling resumes from the last saved event number.
    await wait(document.hidden ? 2500 : JOB_POLL_INTERVAL);
  }
}

async function saveOrbitJobReply(uid, sid, jobId, reply) {
  const messageId = `orbitjob_${jobId}`;
  await db.collection(`users/${uid}/sessions/${sid}/messages`).doc(messageId).set({
    role: 'assistant',
    content: reply,
    timestamp: firebase.firestore.FieldValue.serverTimestamp(),
    generationJobId: jobId,
  }, { merge: true });
}

async function resumePendingJob() {
  const pending = readPendingJob();
  if (!pending || !user || pending.uid !== user.uid || isBusy) return;
  if (!pending.sid || !pending.jobId || !pending.payload) return;
  if (!sessions.some(session => session.id === pending.sid)) return;

  isBusy = true;
  activeJobControl = { pending, stopRequested: false };
  refreshComposerButton();
  if (activeSid !== pending.sid) pickSession(pending.sid);
  if (!document.getElementById('typing')) showTyping();
  const smooth = smoothText(pending.sid);

  try {
    const result = await followOrbitJob(pending, smooth, () => {
      document.getElementById('wakeNote')?.remove();
    });
    await smooth.finish();
    if (result.response) {
      await saveOrbitJobReply(pending.uid, pending.sid, result.jobId, result.response);
    }
    clearPendingJob(result.jobId);
    toast(result.cancelled ? 'Generation stopped.' : 'Your Orbit response has finished.');
  } catch (error) {
    console.error('Could not resume Orbit generation:', error);
    toast('Orbit is still working, but the connection could not be restored. Reopen this chat to retry.', true);
  } finally {
    hideTyping();
    isBusy = false;
    activeJobControl = null;
    refreshComposerButton();
  }
}

async function send() {
  const inp = document.getElementById('msgInput');
  const text = inp.value.trim();
  if (!text || isBusy) return;

  if (!activeSid) await createChat();
  if (!activeSid) return;

  inp.value = '';
  inp.style.height = 'auto';
  isBusy = true;
  const control = { pending: null, stopRequested: false };
  activeJobControl = control;
  refreshComposerButton();

  const uid = user.uid;
  const sid = activeSid;
  let pending = null;
  let wakeTimer = null;
  let reply = '';

  try {
    const past = await db.collection(`users/${uid}/sessions/${sid}/messages`)
      .orderBy('timestamp').get();
    const history = past.docs.map(doc => doc.data())
      .filter(message => message.content && !message.content.startsWith('⚠️'))
      .map(message => ({
        role: message.role,
        content: message.content.replace(/<denk>[\s\S]*?<\/denk>/g, '').trim()
      }));

    await db.collection(`users/${uid}/sessions/${sid}/messages`).add({
      role: 'user',
      content: text,
      timestamp: firebase.firestore.FieldValue.serverTimestamp(),
    });

    const session = sessions.find(item => item.id === sid);
    const nameUpdate = (session?.name === 'New Chat')
      ? {
          name: text.slice(0, 45) + (text.length > 45 ? '…' : ''),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }
      : { updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
    await db.doc(`users/${uid}/sessions/${sid}`).update(nameUpdate);
    if (nameUpdate.name) document.getElementById('currentChatName').textContent = nameUpdate.name;

    document.getElementById('emptyState').classList.add('hidden');
    showTyping();

    const wakeName = `Orbit SpaceStar ${selectedModel}`;
    wakeTimer = setTimeout(() => {
      const dots = document.querySelector('#typing .typing');
      if (dots && sid === activeSid && !document.getElementById('wakeNote')) {
        dots.insertAdjacentHTML('afterend', `<div id="wakeNote">${esc(wakeName)} is waking up...</div>`);
      }
    }, 6000);

    const payload = {
      prompt: text,
      version: selectedModel,
      effort: document.getElementById('effortSelect').value,
      history,
      stream: true,
      today: new Date().toString(),
    };

    const clientJobId = (window.crypto?.randomUUID)
      ? window.crypto.randomUUID()
      : `orbit-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    payload.client_job_id = clientJobId;
    pending = {
      jobId: clientJobId,
      uid,
      sid,
      prompt: text,
      model: selectedModel,
      payload,
      lastSeq: 0,
      startedAt: Date.now(),
    };
    // Persist the client-generated job ID before the POST, so a dropped response
    // can still be recovered by asking the server for this exact job.
    writePendingJob(pending);
    control.pending = pending;
    const created = await createOrbitJob(payload);
    pending.jobId = created.job_id || clientJobId;
    writePendingJob(pending);
    if (control.stopRequested) {
      pending.stopRequested = true;
      writePendingJob(pending);
      await requestOrbitJobCancel(pending.jobId);
    }

    const smooth = smoothText(sid);
    const result = await followOrbitJob(pending, smooth, () => {
      clearTimeout(wakeTimer);
      document.getElementById('wakeNote')?.remove();
    });
    clearTimeout(wakeTimer);
    await smooth.finish();

    reply = (result.response || '')
      .replace(/<\|(?:end|user|assistant|thought)\|>/g, '')
      .trim();
    if (reply) await saveOrbitJobReply(uid, sid, result.jobId, reply);
    clearPendingJob(result.jobId);
    if (result.cancelled) toast('Generation stopped.');
  } catch (error) {
    clearTimeout(wakeTimer);
    reply = `⚠️ Could not complete the Orbit request: ${error.message}`;
    hideTyping();
    // If a job ID was already saved, retain it and automatically reconnect.
    if (pending) {
      toast('Connection interrupted. Reconnecting to Orbit…', true);
      setTimeout(() => {
        if (!resumeJobPromise) {
          resumeJobPromise = resumePendingJob().finally(() => { resumeJobPromise = null; });
        }
      }, 1200);
    } else {
      await db.collection(`users/${uid}/sessions/${sid}/messages`).add({
        role: 'assistant', content: reply,
        timestamp: firebase.firestore.FieldValue.serverTimestamp(),
      });
    }
  } finally {
    clearTimeout(wakeTimer);
    hideTyping();
    isBusy = false;
    if (activeJobControl === control) activeJobControl = null;
    refreshComposerButton();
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
// Stream prose in small batches. Fenced code and raw full HTML documents are
// represented by a compact status row, so thousands of code lines never cause
// continuous layout/paint work in the conversation view.
function smoothText(sid) {
  let pending = '';
  let lineBuffer = '';
  let timer = null;
  let textNode = null;
  let statusNode = null;
  let inFence = false;
  let inRawHtml = false;
  let visibleChars = 0;
  let finished = false;
  let finishResolve = null;
  let fileCount = 0;
  const bubble = () => document.querySelector('#typing .msg-bubble');

  function ensureNodes(target) {
    if (!textNode) {
      target.textContent = '';
      target.style.whiteSpace = 'pre-wrap';
      textNode = document.createTextNode('');
      target.appendChild(textNode);
    }
  }

  function appendVisible(text, target) {
    if (!text) return;
    ensureNodes(target);
    textNode.appendData(text);
    visibleChars += text.length;
  }

  function showFileStatus(target, info) {
    ensureNodes(target);
    if (!statusNode) {
      statusNode = document.createElement('div');
      statusNode.className = 'orbit-stream-file-status';
      statusNode.setAttribute('role', 'status');
      target.appendChild(statusNode);
    }
    fileCount += 1;
    const filename = parseFenceInfo(info || 'text', fileCount).filename;
    statusNode.textContent = `Creating ${filename}…`;
  }

  function processLine(line, target) {
    const plainLine = line.replace(/\r?\n$/, '');

    if (inFence) {
      if (/^\s{0,3}```\s*$/.test(plainLine)) {
        inFence = false;
        if (statusNode) statusNode.textContent = 'File generated · preparing preview';
      }
      return;
    }

    if (inRawHtml) {
      if (/<\/html\s*>/i.test(plainLine)) {
        inRawHtml = false;
        if (statusNode) statusNode.textContent = 'File generated · preparing preview';
      }
      return;
    }

    const opener = plainLine.match(/^\s{0,3}```([^`]*)$/);
    if (opener) {
      inFence = true;
      showFileStatus(target, opener[1] || 'text');
      return;
    }

    // Also recognize an unfenced standalone HTML response. Only activate near
    // the beginning of a response to avoid hiding ordinary prose containing tags.
    if (visibleChars < 420 && /^\s*(?:<!doctype\s+html|<html\b)/i.test(plainLine)) {
      inRawHtml = true;
      showFileStatus(target, 'html');
      if (/<\/html\s*>/i.test(plainLine)) {
        inRawHtml = false;
        statusNode.textContent = 'File generated · preparing preview';
      }
      return;
    }

    appendVisible(line, target);
  }

  function processPending(target, final = false) {
    let newline;
    while ((newline = lineBuffer.indexOf('\n')) !== -1) {
      const line = lineBuffer.slice(0, newline + 1);
      lineBuffer = lineBuffer.slice(newline + 1);
      processLine(line, target);
    }
    if (lineBuffer && !inFence && !inRawHtml) {
      const candidate = /^\s{0,3}`{1,2}$/.test(lineBuffer);
      if (!candidate) {
        // If a line is the beginning of a raw HTML document, hold it until the
        // newline arrives so it can be recognized without rendering its source.
        const rawStart = /^\s*(?:<!doctype\s+html|<html\b)/i.test(lineBuffer);
        if (!rawStart) {
          appendVisible(lineBuffer, target);
          lineBuffer = '';
        }
      }
    }
    if (final && lineBuffer) {
      processLine(lineBuffer, target);
      lineBuffer = '';
    }
  }

  function flush() {
    timer = null;
    const target = bubble();
    if (!target || sid !== activeSid) {
      if (finishResolve) { finished = true; finishResolve(); finishResolve = null; }
      return;
    }
    if (pending) {
      lineBuffer += pending;
      pending = '';
      processPending(target, finished);
      if (!document.hidden) scrollBottom();
    } else if (finished) {
      processPending(target, true);
    }
    if (finished && finishResolve) {
      finishResolve();
      finishResolve = null;
    }
  }

  function schedule() {
    if (timer || finished) return;
    timer = setTimeout(flush, 75);
  }

  return {
    push(text) {
      if (finished || !text) return;
      pending += text;
      schedule();
    },
    reset() {
      pending = '';
      lineBuffer = '';
      inFence = false;
      inRawHtml = false;
      visibleChars = 0;
      textNode = null;
      statusNode = null;
      fileCount = 0;
      const target = bubble();
      if (target) target.textContent = '';
    },
    finish() {
      finished = true;
      if (timer) { clearTimeout(timer); timer = null; }
      flush();
      if ((inFence || inRawHtml) && statusNode) {
        statusNode.textContent = 'Partial file · available to download';
      }
      if (!finishResolve) return Promise.resolve();
      return new Promise(resolve => { finishResolve = resolve; });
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


// A mobile browser may suspend this page while the screen is locked. The server
// keeps the generation job; once the page is visible again, resume polling promptly.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && user && !isBusy && !resumeJobPromise && readPendingJob()) {
    resumeJobPromise = resumePendingJob().finally(() => { resumeJobPromise = null; });
  }
});
