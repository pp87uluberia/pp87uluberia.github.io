// Shared helpers used by both index.html (app.js) and exam.html (exam.js).
// Load this file BEFORE app.js / exam.js.

const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbyO_LNmdflm6qTEX9f_g8w4QjMqV8XMK0myYRcAAj9J2EbDzHemc7baIMqqxRYxugXyTw/exec';

/* ---------- Safe storage (throws in private mode / blocked storage) ---------- */
function storageGet(kind, key) {
    try { return window[kind].getItem(key); } catch (error) { return null; }
}
function storageSet(kind, key, value) {
    try { window[kind].setItem(key, value); return true; } catch (error) { return false; }
}
function storageRemove(kind, key) {
    try { window[kind].removeItem(key); } catch (error) { /* ignore */ }
}

/* ---------- Network ---------- */
// Fetches JSON with a timeout so a hung Apps Script request can't spin forever.
async function fetchJson(url, options = {}, timeoutMs = 25000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, { ...options, signal: controller.signal });
        if (!response.ok) {
            throw new Error(`HTTP error! Status: ${response.status}`);
        }
        const text = await response.text();
        try {
            return JSON.parse(text);
        } catch (parseError) {
            // Apps Script answers with an HTML page for quota/permission/deployment problems.
            throw new Error('The server sent an unexpected response (the Apps Script may be over its quota or not deployed for "Anyone"). Please try again shortly.');
        }
    } catch (error) {
        if (error && error.name === 'AbortError') {
            throw new Error('Request timed out. Please check your connection and try again.');
        }
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

/* ---------- Theme ---------- */
const VALID_THEMES = ['light', 'dark', 'system'];

function initTheme() {
    const saved = storageGet('localStorage', 'preferred-theme');
    const theme = VALID_THEMES.includes(saved) ? saved : 'system';
    const radio = document.getElementById(theme);
    if (radio) radio.checked = true;
    applyThemeAttribute(theme);
}

function setTheme(theme) {
    const validTheme = VALID_THEMES.includes(theme) ? theme : 'system';
    storageSet('localStorage', 'preferred-theme', validTheme);
    const radio = document.getElementById(validTheme);
    if (radio) radio.checked = true;

    const menuToggle = document.getElementById('menu-toggle');
    if (menuToggle) menuToggle.checked = false;

    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (document.startViewTransition && !reduceMotion) {
        document.startViewTransition(() => applyThemeAttribute(validTheme));
    } else {
        applyThemeAttribute(validTheme);
    }
}

function applyThemeAttribute(theme) {
    const validTheme = VALID_THEMES.includes(theme) ? theme : 'system';
    const container = document.querySelector('.theme-container');
    if (container) {
        container.setAttribute('data-active-theme', validTheme);
    }

    if (validTheme === 'system') {
        document.documentElement.removeAttribute('data-theme');
        document.documentElement.style.colorScheme = '';
    } else {
        document.documentElement.setAttribute('data-theme', validTheme);
        document.documentElement.style.colorScheme = validTheme;
    }
}

/* ---------- Status pill & toast ---------- */
function updateStatus(state, text) {
    const dot = document.getElementById('status-dot');
    const statusText = document.getElementById('status-text');
    if (statusText) statusText.textContent = text;
    if (!dot) return;

    dot.className = 'status-dot';
    if (state === 'connected') {
        dot.classList.add('connected');
    } else if (state === 'connecting') {
        dot.classList.add('pulse');
    } else if (state === 'demo') {
        dot.classList.add('demo');
    } else if (state === 'error') {
        dot.classList.add('error');
    }
}

let toastTimeout;
function showToast(message) {
    const box = document.getElementById('messageBox');
    document.getElementById('message').textContent = message;

    box.classList.add('show');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
        box.classList.remove('show');
    }, 3000);
}

/* ---------- Escaping ---------- */
function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}
