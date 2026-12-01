/* ═══════════════════════════════════════════════════════
   LAMWIRE — sync.js
   End-to-end encrypted cloud sync.
   · Notes are encrypted on this device (AES-256-GCM) before they leave it.
     The server stores only ciphertext and never sees the password or the key.
   · Password → PBKDF2-SHA256 (600k) → HKDF → an auth key (sent, hashed again by the server)
     and a wrap key (never sent) that encrypts a random vault key.
   · A recovery key (160 random bits) wraps the same vault key, for a forgotten password.
   · Each note is one item ("n:<id>"); folders+settings and tags are two more ("meta:*").
     Changes are found by comparing against the last synced state ("shadow").
   ═══════════════════════════════════════════════════════ */

const LwCrypto = {
    enc: new TextEncoder(),
    dec: new TextDecoder(),
    ITER: 600000,

    b64(buf) {
        const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
        let s = '';
        for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
        return btoa(s);
    },
    unb64(s) {
        const bin = atob(s);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    },
    rand(n) { return crypto.getRandomValues(new Uint8Array(n)); },

    async pbkdf2(password, salt, iter) {
        const key = await crypto.subtle.importKey('raw', this.enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
        return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
    },
    async hkdf(ikm, info) {
        const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
        return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: this.enc.encode(info) }, key, 256));
    },
    aesKey(raw, extractable = false) {
        return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt']);
    },
    async seal(key, bytes) {
        const iv = this.rand(12);
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
        const out = new Uint8Array(iv.length + ct.length);
        out.set(iv); out.set(ct, iv.length);
        return this.b64(out);
    },
    async open(key, b64) {
        const raw = this.unb64(b64);
        return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, key, raw.subarray(12)));
    },
    async sealJSON(key, obj) { return this.seal(key, this.enc.encode(JSON.stringify(obj))); },
    async openJSON(key, b64) { return JSON.parse(this.dec.decode(await this.open(key, b64))); },

    // Password → { auth (base64, sent to server), wrap (AES key, stays here) }
    async fromPassword(password, saltB64, iter) {
        const master = await this.pbkdf2(password, this.unb64(saltB64), iter);
        const auth = this.b64(await this.hkdf(master, 'lamwire-auth-v1'));
        const wrap = await this.aesKey(await this.hkdf(master, 'lamwire-wrap-v1'));
        return { auth, wrap };
    },
    // Recovery key (already 160 random bits, so no slow KDF is needed)
    async fromRecovery(code) {
        const bytes = this.base32Decode(code);
        if (!bytes || bytes.length !== 20) throw new Error('bad_recovery');
        const master = await this.hkdf(bytes, 'lamwire-recovery-v1');
        const rauth = this.b64(await this.hkdf(master, 'lamwire-rauth-v1'));
        const rwrap = await this.aesKey(await this.hkdf(master, 'lamwire-rwrap-v1'));
        return { rauth, rwrap };
    },

    B32: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',
    base32(bytes) {
        let bits = 0, val = 0, out = '';
        for (const b of bytes) {
            val = (val << 8) | b; bits += 8;
            while (bits >= 5) { out += this.B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
        }
        if (bits > 0) out += this.B32[(val << (5 - bits)) & 31];
        return out;
    },
    base32Decode(s) {
        const clean = String(s).toUpperCase().replace(/[^A-Z2-7]/g, '');
        if (clean.length !== 32) return null;
        let bits = 0, val = 0; const out = [];
        for (const ch of clean) {
            val = (val << 5) | this.B32.indexOf(ch); bits += 5;
            if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
        }
        return new Uint8Array(out);
    },
    newRecoveryCode() { return this.base32(this.rand(20)).match(/.{4}/g).join('-'); },
};

// The vault key is kept as a non-extractable CryptoKey in IndexedDB: page scripts can use it, nobody can read it out
const LwKeyStore = {
    _db() {
        return new Promise((res, rej) => {
            const r = indexedDB.open('lamwire', 1);
            r.onupgradeneeded = () => r.result.createObjectStore('keys');
            r.onsuccess = () => res(r.result);
            r.onerror = () => rej(r.error);
        });
    },
    async get(name) {
        const db = await this._db();
        return new Promise((res, rej) => {
            const q = db.transaction('keys').objectStore('keys').get(name);
            q.onsuccess = () => res(q.result || null); q.onerror = () => rej(q.error);
        });
    },
    async set(name, value) {
        const db = await this._db();
        return new Promise((res, rej) => {
            const tx = db.transaction('keys', 'readwrite');
            value == null ? tx.objectStore('keys').delete(name) : tx.objectStore('keys').put(value, name);
            tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
        });
    },
};

class LwApiError extends Error {
    constructor(code, status) { super(code); this.code = code; this.status = status; }
}

const Sync = {
    KEY: 'lamwire_cloud',
    DEFAULT_SERVER: '',   // a desktop build can preset it: LAMWIRE_SERVER=https://… (tools/build-desktop.mjs)
    MIN_PASSWORD: 10,
    state: null,       // { server, username, token, rev, lastSync, shadow }
    vault: null,       // CryptoKey
    status: 'off',     // off | syncing | synced | offline | error | signedout
    _running: false,
    _again: false,
    _timer: null,
    _applying: false,

    // ── setup ──
    async init() {
        try { this.state = JSON.parse(localStorage.getItem(this.KEY) || 'null'); } catch (e) { this.state = null; }
        this.hookSaves();
        this.renderStatus();
        if (!this.state?.token) return;
        try { this.vault = await LwKeyStore.get('vault'); } catch (e) { this.vault = null; }
        if (!this.vault) { this.setStatus('signedout'); return; }
        this.start();
    },

    connected() { return !!(this.state?.token && this.vault); },

    persist() {
        try { localStorage.setItem(this.KEY, JSON.stringify(this.state)); } catch (e) { console.error('Sync state not saved', e); }
    },

    // Every local save schedules a sync (pulled changes are saved without re-triggering)
    hookSaves() {
        if (this._hooked) return;
        this._hooked = true;
        const wrap = (obj) => {
            const orig = obj.save.bind(obj);
            obj.save = (...a) => { const r = orig(...a); if (!this._applying) this.schedule(); return r; };
            obj._saveRaw = orig;
        };
        wrap(DB); wrap(TagDB);
    },

    schedule(ms = 1500) {
        if (!this.connected()) return;
        clearTimeout(this._timer);
        this._timer = setTimeout(() => this.syncNow(), ms);
    },

    // ── HTTP ──
    async api(action, body, { method, server, token } = {}) {
        const base = (server || this.state?.server || '').replace(/\/+$/, '');
        const headers = {};
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        const tok = token !== undefined ? token : this.state?.token;
        if (tok) headers.Authorization = 'Bearer ' + tok;
        let res;
        try {
            res = await fetch(base + '/api/' + action, {
                method: method || (body !== undefined ? 'POST' : 'GET'),
                headers, body: body !== undefined ? JSON.stringify(body) : undefined,
                cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
            });
        } catch (e) { throw new LwApiError('offline', 0); }
        let data = null;
        try { data = await res.json(); } catch (e) { }
        if (!res.ok) throw new LwApiError(data?.error || 'http_' + res.status, res.status);
        return data;
    },

    // Is there a Lamwire server at this address?
    async probe(server) {
        try {
            const s = await this.api('status', undefined, { server, token: null });
            return s && s.app === 'lamwire' ? s : null;
        } catch (e) { return null; }
    },

    // ── account ──
    async register(server, username, password) {
        const salt = LwCrypto.b64(LwCrypto.rand(16));
        const { auth, wrap } = await LwCrypto.fromPassword(password, salt, LwCrypto.ITER);
        const vaultRaw = LwCrypto.rand(32);
        const recovery = LwCrypto.newRecoveryCode();
        const { rauth, rwrap } = await LwCrypto.fromRecovery(recovery);
        const r = await this.api('register', {
            username, salt, iter: LwCrypto.ITER, auth,
            vk: await LwCrypto.seal(wrap, vaultRaw),
            rvk: await LwCrypto.seal(rwrap, vaultRaw),
            rauth,
        }, { server, token: null });
        await this.adopt(server, username, r.token, vaultRaw);
        vaultRaw.fill(0);
        return recovery;
    },

    async login(server, username, password, totp) {
        const pre = await this.api('prelogin', { username }, { server, token: null });
        const { auth, wrap } = await LwCrypto.fromPassword(password, pre.salt, pre.iter);
        const r = await this.api('login', totp ? { username, auth, totp } : { username, auth }, { server, token: null });
        let vaultRaw;
        try { vaultRaw = await LwCrypto.open(wrap, r.vk); }
        catch (e) { throw new LwApiError('bad_credentials', 401); }
        await this.adopt(server, username, r.token, vaultRaw);
        vaultRaw.fill(0);
    },

    // Forgotten password: recovery key → vault key → new password
    async recover(server, username, code, newPassword) {
        let keys;
        try { keys = await LwCrypto.fromRecovery(code); } catch (e) { throw new LwApiError('bad_recovery', 400); }
        const r = await this.api('recover', { username, rauth: keys.rauth }, { server, token: null });
        let vaultRaw;
        try { vaultRaw = await LwCrypto.open(keys.rwrap, r.rvk); }
        catch (e) { throw new LwApiError('bad_credentials', 401); }
        await this.setPassword(server, r.token, newPassword, vaultRaw);
        await this.adopt(server, username, r.token, vaultRaw);
        vaultRaw.fill(0);
    },

    async changePassword(current, next, totp) {
        const { server, username, token } = this.state;
        const pre = await this.api('prelogin', { username }, { server, token: null });
        const { auth, wrap } = await LwCrypto.fromPassword(current, pre.salt, pre.iter);
        const r = await this.api('login', totp ? { username, auth, totp } : { username, auth }, { server, token: null });   // also proves the current password
        const vaultRaw = await LwCrypto.open(wrap, r.vk);
        await this.setPassword(server, r.token, next, vaultRaw);
        vaultRaw.fill(0);
        this.state.token = r.token;   // the new session survives; every other one was signed out
        this.persist();
        try { await this.api('logout', {}, { token }); } catch (e) { }
    },

    async setPassword(server, token, password, vaultRaw) {
        const salt = LwCrypto.b64(LwCrypto.rand(16));
        const { auth, wrap } = await LwCrypto.fromPassword(password, salt, LwCrypto.ITER);
        await this.api('password', { salt, iter: LwCrypto.ITER, auth, vk: await LwCrypto.seal(wrap, vaultRaw) }, { server, token });
    },

    async adopt(server, username, token, vaultRaw) {
        this.vault = await LwCrypto.aesKey(vaultRaw, false);
        await LwKeyStore.set('vault', this.vault);
        const sameAccount = this.state && this.state.server === server && this.state.username === username;
        this.state = sameAccount
            ? { ...this.state, token }
            : { server, username, token, rev: 0, lastSync: null, shadow: {}, initial: true };
        this.persist();
    },

    async signOut(wipeLocal) {
        try { if (this.state?.token) await this.api('logout', {}); } catch (e) { }
        clearTimeout(this._timer);
        this.vault = null;
        await LwKeyStore.set('vault', null);
        localStorage.removeItem(this.KEY);
        this.state = null;
        if (wipeLocal) {
            DB.clearCache();
            localStorage.removeItem('lamwire_last');
            location.reload();
            return;
        }
        this.setStatus('off');
    },

    // ── sync engine ──
    hash(obj) {
        const s = JSON.stringify(obj);
        let h = 0x811c9dc5;
        for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
        return (h >>> 0).toString(16) + ':' + s.length;
    },

    localItems() {
        const m = new Map();
        AppState.notes.forEach(n => m.set('n:' + n.id, n));
        m.set('meta:folders', { folders: AppState.folders, settings: AppState.settings });
        m.set('meta:tags', { tags: TagDB.tags });
        return m;
    },

    async syncNow() {
        if (!this.connected()) return;
        if (this._running) { this._again = true; return; }
        this._running = true;
        this.setStatus('syncing');
        try {
            do {
                this._again = false;
                if (typeof App !== 'undefined' && AppState.unsavedChanges) App.flushPendingSave?.();
                await this.pull();
                const rejected = await this.push();
                if (rejected) await this.pull();
                if (this.state.initial) {
                    delete this.state.initial;
                    if (!AppState.folders.length) { AppState.folders = DB.defaults().folders; DB.save(); }
                }
                this.state.lastSync = new Date().toISOString();
                this.persist();
            } while (this._again);
            this.setStatus('synced');
        } catch (e) {
            console.warn('Sync failed:', e);
            if (e.code === 'no_session') { this.state.token = null; this.persist(); this.setStatus('signedout'); }
            else this.setStatus(e.code === 'offline' ? 'offline' : 'error', e.code);
        } finally {
            this._running = false;
        }
    },

    async pull() {
        const st = this.state;
        let since = st.rev || 0, more = true, changed = false;
        const conflicts = [];
        while (more) {
            const r = await this.api('sync?since=' + since);
            for (const it of r.items) { if (await this.applyRemote(it, conflicts)) changed = true; }
            since = r.rev; more = !!r.more;
        }
        st.rev = since;
        if (changed) this.afterRemoteChanges(conflicts);
    },

    // Returns true if local data changed
    async applyRemote(it, conflicts) {
        const sh = this.state.shadow;
        const id = it.id, s = sh[id];
        if (s && s.rev >= it.rev) return false;     // our own push, or already applied
        const items = this.localItems();
        const local = items.get(id);
        const localDirty = local ? (!s || s.h !== this.hash(local)) : !!(s && !s.d);
        const isNote = id.startsWith('n:');
        const activeBusy = isNote && local && local.id === AppState.activeNoteId &&
            (AppState.unsavedChanges || document.activeElement?.closest?.('.editor-area, #editor-title'));

        if (it.deleted) {
            if (local && (localDirty || activeBusy)) { sh[id] = { ...(s || {}), rev: it.rev, t: it.updatedAt, d: true, h: null }; return false; }
            sh[id] = { h: null, t: it.updatedAt, rev: it.rev, d: true };
            if (!local || !isNote) return false;
            AppState.notes = AppState.notes.filter(n => 'n:' + n.id !== id);
            return true;
        }

        let obj;
        try { obj = await LwCrypto.openJSON(this.vault, it.data); }
        catch (e) { console.warn('Could not decrypt item', id); return false; }
        if (local && this.hash(local) === this.hash(obj)) { sh[id] = { h: this.hash(obj), t: it.updatedAt, rev: it.rev }; return false; }

        if (isNote) {
            if (local && (localDirty || activeBusy) && this.hash(local) !== this.hash(obj)) {
                const localNewer = (Date.parse(local.updatedAt) || 0) > it.updatedAt;
                if (localNewer || activeBusy) {
                    // Keep ours (it is pushed next); keep theirs as a copy so nothing is lost
                    conflicts.push(this.conflictCopy(obj));
                    sh[id] = { h: s ? s.h : null, t: it.updatedAt, rev: it.rev };
                    return true;
                }
                conflicts.push(this.conflictCopy(local));
            }
            const i = AppState.notes.findIndex(n => 'n:' + n.id === id);
            if (i >= 0) AppState.notes[i] = obj; else AppState.notes.push(obj);
            sh[id] = { h: this.hash(obj), t: it.updatedAt, rev: it.rev };
            return true;
        }

        if (id === 'meta:folders') {
            const folders = localDirty ? this.mergeByName(obj.folders, AppState.folders) : (obj.folders || []);
            AppState.folders = folders;
            AppState.settings = obj.settings || AppState.settings;
        } else if (id === 'meta:tags') {
            TagDB.tags = localDirty ? this.mergeByName(obj.tags, TagDB.tags) : (obj.tags || []);
        } else return false;
        sh[id] = { h: this.hash(obj), t: it.updatedAt, rev: it.rev };
        return true;
    },

    mergeByName(remote, local) {
        const out = [...(remote || [])];
        (local || []).forEach(x => { if (x && x.name && !out.find(y => y.name === x.name)) out.push(x); });
        return out;
    },

    conflictCopy(note) {
        return { ...note, id: genId(), title: _t('cloud.conflictTitle', { title: note.title }), pinned: false, updatedAt: now() };
    },

    afterRemoteChanges(conflicts) {
        conflicts.forEach(c => AppState.notes.push(c));
        AppState.notes.forEach(n => { if (n.folder && !AppState.folders.find(f => f.name === n.folder)) AppState.folders.push({ name: n.folder, color: '#e67e22' }); });
        this._applying = true;
        try { DB.save(); TagDB.save(); } finally { this._applying = false; }
        if (conflicts.length) { this.schedule(300); Toast.show(_t('cloud.conflicts', { n: conflicts.length }), 'info', 6000); }
        if (typeof App === 'undefined' || !App._booted) return;
        App.renderSidebar(); App.updateStats();
        const active = AppState.activeNoteId;
        const editing = AppState.unsavedChanges || document.activeElement?.closest?.('.editor-area, #editor-title');
        if (active && !AppState.notes.find(n => n.id === active)) {
            AppState.activeNoteId = null;
            App.setViewMode('graph');
        } else if (active && !editing && AppState.viewMode !== 'graph') {
            App.openNote(active, { fromHistory: true });
        }
        if (AppState.viewMode === 'graph') App.initializeGraph();
    },

    // Returns true if the server rejected anything (a newer version is waiting there)
    async push() {
        const sh = this.state.shadow;
        const items = this.localItems();
        const out = [];
        const t0 = Date.now();
        const stamp = (s) => Math.max(t0, (s?.t || 0) + 1);
        for (const [id, obj] of items) {
            const s = sh[id], h = this.hash(obj);
            if (!s || s.d || s.h !== h) out.push({ id, obj, h, t: stamp(s) });
        }
        Object.keys(sh).forEach(id => { if (!items.has(id) && !sh[id].d && id.startsWith('n:')) out.push({ id, del: true, t: stamp(sh[id]) }); });
        if (!out.length) return false;

        let rejected = false;
        let batch = [], size = 0;
        const flush = async () => {
            if (!batch.length) return;
            const r = await this.api('push', { items: batch.map(b => b.payload) });
            const byId = new Map(batch.map(b => [b.id, b]));
            r.accepted.forEach(a => { const b = byId.get(a.id); sh[a.id] = b.del ? { h: null, t: b.t, rev: a.rev, d: true } : { h: b.h, t: b.t, rev: a.rev }; });
            if (r.rejected.length) rejected = true;
            // If nobody else wrote in between, our revisions follow on directly: skip re-downloading them
            const revs = r.accepted.map(a => a.rev).sort((x, y) => x - y);
            if (revs.length && revs[0] === (this.state.rev || 0) + 1 && revs.every((v, i) => v === revs[0] + i)) this.state.rev = revs[revs.length - 1];
            this.persist();
            batch = []; size = 0;
        };
        for (const o of out) {
            const payload = o.del
                ? { id: o.id, updatedAt: o.t, deleted: true }
                : { id: o.id, updatedAt: o.t, data: await LwCrypto.sealJSON(this.vault, o.obj) };
            batch.push({ ...o, payload });
            size += payload.data ? payload.data.length : 50;
            if (size > 4 * 1024 * 1024 || batch.length >= 200) await flush();
        }
        await flush();
        return rejected;
    },

    // ── status bar ──
    setStatus(s, detail) { this.status = s; this.statusDetail = detail; this.renderStatus(); },

    renderStatus() {
        let el = document.getElementById('status-cloud');
        if (!el) {
            const anchor = document.getElementById('status-save');
            if (!anchor) return;
            el = document.createElement('button');
            el.id = 'status-cloud';
            el.type = 'button';
            el.className = 'status-item status-cloud';
            el.addEventListener('click', () => this.openModal());
            anchor.after(el);
        }
        const map = {
            off: ['fa-cloud', 'cloud.statusOff'],
            syncing: ['fa-rotate fa-spin', 'cloud.statusSyncing'],
            synced: ['fa-cloud', 'cloud.statusSynced'],
            offline: ['fa-plug-circle-xmark', 'cloud.statusOffline'],
            error: ['fa-triangle-exclamation', 'cloud.statusError'],
            signedout: ['fa-lock', 'cloud.statusSignedOut'],
        };
        const [icon, key] = map[this.status] || map.off;
        el.dataset.state = this.status;
        el.innerHTML = `<i class="fa-solid ${icon}"></i> ${_t(key)}`;
        el.title = this.state?.lastSync ? _t('cloud.lastSync', { time: formatDate(this.state.lastSync) }) : _t('cloud.title');
    },

    // QR code for the authenticator app (library loaded only when needed)
    QR_LIB: 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js',
    async qrSvg(text) {
        if (!window.qrcode) {
            await new Promise((res, rej) => {
                const el = document.createElement('script');
                el.src = this.QR_LIB; el.onload = res; el.onerror = rej;
                document.head.appendChild(el);
            });
        }
        const qr = window.qrcode(0, 'M');
        qr.addData(text); qr.make();
        return qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
    },

    // ── dialogs ──
    async openModal(view) {
        if (!view) view = this.connected() ? 'account' : 'signin';
        const server = this.state?.server || (await this.guessServer());
        const user = esc(this.state?.username || '');
        const field = (id, label, type = 'text', value = '', extra = '') =>
            `<label class="cloud-field"><span>${label}</span><input id="${id}" type="${type}" value="${value}" ${extra}></label>`;
        let body = '', footer = '';
        const note = `<p class="cloud-note"><i class="fa-solid fa-shield-halved"></i> ${_t('cloud.e2eNote')}</p>`;

        const totpField = (hidden) => `<div id="cloud-totp-wrap" ${hidden ? 'hidden' : ''}>${field('cloud-totp', _t('cloud.totpCode'), 'text', '', 'inputmode="numeric" autocomplete="one-time-code" maxlength="7" spellcheck="false"')}</div>`;

        if (view === 'account') {
            let acct = null;
            try { acct = await this.api('account'); this.account = acct; } catch (e) { }
            const two = acct ? `
              <div class="cloud-2fa">
                <div><i class="fa-solid fa-mobile-screen-button"></i> ${_t('cloud.totpTitle')}: <b>${_t(acct.totp ? 'cloud.totpOn' : 'cloud.totpOff')}</b></div>
                <button class="btn btn-secondary btn-sm" onclick="Sync.openModal('${acct.totp ? 'totp-off' : 'totp-setup'}')">${_t(acct.totp ? 'cloud.totpDisable' : 'cloud.totpEnable')}</button>
              </div>` : '';
            body = `
              <div class="cloud-account">
                <div><i class="fa-solid fa-user"></i> <b>${user}</b></div>
                <div class="cloud-muted">${esc(this.state.server)}</div>
                <div class="cloud-muted">${this.state.lastSync ? _t('cloud.lastSync', { time: formatDate(this.state.lastSync) }) : ''}</div>
              </div>${two}${note}
              <label class="cloud-check"><input type="checkbox" id="cloud-wipe"> ${_t('cloud.wipeOnSignOut')}</label>`;
            footer = `
              <button class="btn btn-secondary" onclick="Sync.openModal('password')"><i class="fa-solid fa-key"></i> ${_t('cloud.changePassword')}</button>
              <button class="btn btn-secondary" onclick="Sync.signOut(document.getElementById('cloud-wipe').checked).then(() => Modal.close())"><i class="fa-solid fa-right-from-bracket"></i> ${_t('cloud.signOut')}</button>
              <button class="btn btn-primary" onclick="Modal.close(); Sync.syncNow()"><i class="fa-solid fa-rotate"></i> ${_t('cloud.syncNow')}</button>`;
        } else if (view === 'signin' || view === 'register') {
            const reg = view === 'register';
            const local = DB._getCache();
            const hasOwnNotes = !!(local && local._userEdited && (local.notes || []).length);
            body = `
              ${this.status === 'signedout' ? `<p class="cloud-warn">${_t('cloud.sessionEnded')}</p>` : ''}
              ${field('cloud-server', _t('cloud.server'), 'url', esc(server), 'spellcheck="false" placeholder="https://notes.example.com"')}
              ${field('cloud-user', _t('cloud.username'), 'text', user, 'autocomplete="username" spellcheck="false" autocapitalize="off"')}
              ${field('cloud-pass', _t('cloud.password'), 'password', '', `autocomplete="${reg ? 'new-password' : 'current-password'}"`)}
              ${reg ? field('cloud-pass2', _t('cloud.password2'), 'password', '', 'autocomplete="new-password"') : totpField(true)}
              ${hasOwnNotes && !reg && !this.state?.token ? `<label class="cloud-check"><input type="checkbox" id="cloud-merge" checked> ${_t('cloud.mergeLocal', { n: local.notes.length })}</label>` : ''}
              <p class="cloud-error" id="cloud-error"></p>
              ${note}
              ${reg ? `<p class="cloud-muted">${_t('cloud.registerHint')}</p>` : `<p class="cloud-links"><a href="#" onclick="Sync.openModal('register'); return false;">${_t('cloud.createAccount')}</a> · <a href="#" onclick="Sync.openModal('recover'); return false;">${_t('cloud.forgot')}</a></p>`}`;
            footer = `
              ${reg ? `<button class="btn btn-secondary" onclick="Sync.openModal('signin')">${_t('common.back')}</button>` : `<button class="btn btn-secondary" onclick="Modal.close()">${_t('common.cancel')}</button>`}
              <button class="btn btn-primary" id="cloud-go" onclick="Sync.submit('${view}')"><i class="fa-solid fa-${reg ? 'user-plus' : 'right-to-bracket'}"></i> ${_t(reg ? 'cloud.createAccount' : 'cloud.signIn')}</button>`;
        } else if (view === 'recover') {
            body = `
              ${field('cloud-server', _t('cloud.server'), 'url', esc(server), 'spellcheck="false" placeholder="https://notes.example.com"')}
              ${field('cloud-user', _t('cloud.username'), 'text', user, 'autocomplete="username" spellcheck="false" autocapitalize="off"')}
              ${field('cloud-code', _t('cloud.recoveryKey'), 'text', '', 'spellcheck="false" autocomplete="off" placeholder="XXXX-XXXX-…"')}
              ${field('cloud-pass', _t('cloud.newPassword'), 'password', '', 'autocomplete="new-password"')}
              ${field('cloud-pass2', _t('cloud.password2'), 'password', '', 'autocomplete="new-password"')}
              <p class="cloud-error" id="cloud-error"></p>`;
            footer = `
              <button class="btn btn-secondary" onclick="Sync.openModal('signin')">${_t('common.back')}</button>
              <button class="btn btn-primary" id="cloud-go" onclick="Sync.submit('recover')"><i class="fa-solid fa-life-ring"></i> ${_t('cloud.resetPassword')}</button>`;
        } else if (view === 'password') {
            body = `
              ${field('cloud-cur', _t('cloud.currentPassword'), 'password', '', 'autocomplete="current-password"')}
              ${field('cloud-pass', _t('cloud.newPassword'), 'password', '', 'autocomplete="new-password"')}
              ${field('cloud-pass2', _t('cloud.password2'), 'password', '', 'autocomplete="new-password"')}
              ${totpField(!this.account?.totp)}
              <p class="cloud-error" id="cloud-error"></p>
              <p class="cloud-muted">${_t('cloud.passwordHint')}</p>`;
            footer = `
              <button class="btn btn-secondary" onclick="Sync.openModal('account')">${_t('common.back')}</button>
              <button class="btn btn-primary" id="cloud-go" onclick="Sync.submit('password')"><i class="fa-solid fa-key"></i> ${_t('cloud.changePassword')}</button>`;
        } else if (view === 'totp-setup') {
            let setup;
            try { setup = await this.api('totp-setup', {}); }
            catch (e) { Toast.show(_t('cloud.errGeneric', { code: e.code }), 'error'); return; }
            let qr = '';
            try { qr = await this.qrSvg(setup.uri); } catch (e) { qr = ''; }
            body = `
              <p>${_t('cloud.totpSetupIntro')}</p>
              ${qr ? `<div class="cloud-qr">${qr}</div>` : ''}
              <p class="cloud-muted">${_t('cloud.totpManual')}</p>
              <div class="cloud-secret">${setup.secret.match(/.{1,4}/g).join(' ')}</div>
              ${totpField(false)}
              <p class="cloud-error" id="cloud-error"></p>
              <p class="cloud-muted">${_t('cloud.totpHint')}</p>`;
            footer = `
              <button class="btn btn-secondary" onclick="Sync.openModal('account')">${_t('common.back')}</button>
              <button class="btn btn-primary" id="cloud-go" onclick="Sync.submit('totp-enable')"><i class="fa-solid fa-shield-halved"></i> ${_t('cloud.totpEnable')}</button>`;
        } else if (view === 'totp-off') {
            body = `
              <p>${_t('cloud.totpOffIntro')}</p>
              ${totpField(false)}
              <p class="cloud-error" id="cloud-error"></p>`;
            footer = `
              <button class="btn btn-secondary" onclick="Sync.openModal('account')">${_t('common.back')}</button>
              <button class="btn btn-primary" id="cloud-go" onclick="Sync.submit('totp-disable')"><i class="fa-solid fa-shield"></i> ${_t('cloud.totpDisable')}</button>`;
        }
        Modal.open({ title: '<i class="fa-solid fa-cloud" title="' + esc(_t('cloud.title')) + '"></i>', body: `<div class="cloud-form">${body}</div>`, footer });
        const first = document.querySelector('.cloud-form input:not([value]), .cloud-form input[value=""]');
        (first || document.querySelector('.cloud-form input'))?.focus();
        document.querySelector('.cloud-form')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') document.getElementById('cloud-go')?.click(); });
    },

    showRecovery(code) {
        Modal.open({
            title: '<i class="fa-solid fa-life-ring"></i> ' + _t('cloud.recoveryTitle'),
            body: `<div class="cloud-form">
              <p>${_t('cloud.recoveryIntro')}</p>
              <div class="cloud-recovery" id="cloud-recovery">${code}</div>
              <button class="btn btn-secondary" onclick="navigator.clipboard.writeText(document.getElementById('cloud-recovery').textContent).then(() => Toast.show(_t('cloud.copied'), 'success'))"><i class="fa-regular fa-copy"></i> ${_t('cloud.copy')}</button>
              <p class="cloud-warn">${_t('cloud.recoveryWarn')}</p>
              <label class="cloud-check"><input type="checkbox" id="cloud-saved" onchange="document.getElementById('cloud-done').disabled = !this.checked"> ${_t('cloud.recoverySaved')}</label>
            </div>`,
            footer: `<button class="btn btn-primary" id="cloud-done" disabled onclick="Modal.close()"><i class="fa-solid fa-check"></i> ${_t('common.done')}</button>`,
        });
    },

    async guessServer() {
        if (/^https?:$/.test(location.protocol) && await this.probe(location.origin)) return location.origin;
        return this.DEFAULT_SERVER;
    },

    async submit(view) {
        const v = (id) => document.getElementById(id)?.value ?? '';
        const errEl = document.getElementById('cloud-error');
        const btn = document.getElementById('cloud-go');
        const fail = (key, vars) => { if (errEl) errEl.textContent = _t(key, vars); if (btn) btn.disabled = false; };
        const server = v('cloud-server').trim().replace(/\/+$/, '') || this.state?.server;
        const username = v('cloud-user').trim() || this.state?.username;
        const pass = v('cloud-pass');
        const totp = v('cloud-totp').replace(/\s/g, '');
        if (view === 'totp-enable' || view === 'totp-disable') {
            if (!/^\d{6}$/.test(totp)) return fail('cloud.totpNeeded');
            if (btn) btn.disabled = true;
            try {
                await this.api(view, { code: totp });
                Toast.show(_t(view === 'totp-enable' ? 'cloud.totpEnabled' : 'cloud.totpDisabled'), 'success');
                this.openModal('account');
            } catch (e) { fail(e.code === 'bad_totp' ? 'cloud.err_bad_totp' : 'cloud.errGeneric', { code: e.code }); }
            return;
        }
        if (view !== 'signin' && view !== 'account') {
            if (pass.length < this.MIN_PASSWORD) return fail('cloud.errShort', { n: this.MIN_PASSWORD });
            if (pass !== v('cloud-pass2')) return fail('cloud.errMismatch');
        }
        if (view !== 'password') {
            if (!/^https:\/\//.test(server) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(server)) return fail('cloud.errHttps');
            if (!/^[A-Za-z0-9._-]{3,64}$/.test(username)) return fail('cloud.errUsername');
        }
        if (btn) btn.disabled = true;
        if (errEl) errEl.textContent = _t('cloud.working');
        // Merge this device's own notes into the account (new accounts always take them); sample notes are dropped
        const local = DB._getCache();
        const hasOwnNotes = !!(local && local._userEdited && (local.notes || []).length);
        const merge = view === 'register' ? hasOwnNotes : (document.getElementById('cloud-merge')?.checked ?? false);
        try {
            if (view === 'register') {
                const code = await this.register(server, username, pass);
                this.prepareFirstSync(merge);
                this.showRecovery(code);
            } else if (view === 'signin') {
                await this.login(server, username, pass, totp);
                this.prepareFirstSync(merge);
                Modal.close();
                Toast.show(_t('cloud.signedIn'), 'success');
            } else if (view === 'recover') {
                await this.recover(server, username, v('cloud-code'), pass);
                this.prepareFirstSync(true);
                Modal.close();
                Toast.show(_t('cloud.passwordChanged'), 'success');
            } else if (view === 'password') {
                await this.changePassword(v('cloud-cur'), pass, totp);
                Modal.close();
                Toast.show(_t('cloud.passwordChanged'), 'success');
                return;
            }
            this.start();
        } catch (e) {
            const code = e.code || 'unknown';
            if (code === 'totp_required') {
                const wrap = document.getElementById('cloud-totp-wrap');
                if (wrap) { wrap.hidden = false; document.getElementById('cloud-totp').focus(); }
                return fail('cloud.totpNeeded');
            }
            const known = ['bad_totp', 'bad_credentials', 'too_many_attempts', 'registration_closed', 'user_exists', 'offline', 'bad_recovery', 'not_configured'];
            fail(known.includes(code) ? 'cloud.err_' + code : 'cloud.errGeneric', { code });
        }
    },

    // First sync on this device: either merge local notes into the account, or replace them with the account's
    prepareFirstSync(merge) {
        if (!this.state?.initial || merge) return;
        const local = DB._getCache();
        if (local && local._userEdited && (local.notes || []).length) {
            // Not merging, but never silently lose notes: keep a backup in this browser
            try { localStorage.setItem('lamwire_backup_before_sync', JSON.stringify({ at: now(), notes: AppState.notes, folders: AppState.folders, tags: TagDB.tags })); } catch (e) { }
        }
        AppState.notes = [];
        AppState.folders = [];
        TagDB.tags = [];
        this._applying = true;
        try { DB.save(); TagDB.save(); } finally { this._applying = false; }
    },

    start() {
        if (!this._listening) {
            this._listening = true;
            window.addEventListener('online', () => this.syncNow());
            document.addEventListener('visibilitychange', () => { if (!document.hidden) this.syncNow(); });
            setInterval(() => { if (!document.hidden) this.syncNow(); }, 45000);
        }
        this.syncNow();
    },
};
