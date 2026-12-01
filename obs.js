/* ═══════════════════════════════════════════════════════
   LAMWIRE — obs.js
   Core Application Logic
   ═══════════════════════════════════════════════════════ */

// ── State ──
const AppState = {
    notes: [],
    folders: [],
    settings: {},
    activeNoteId: null,
    activeFolder: null,
    viewMode: 'graph', // 'edit' | 'preview' | 'split' | 'graph'
    sidebarVisible: true,
    commandPaletteOpen: false,
    searchQuery: '',
    unsavedChanges: false,
    navHistory: [],   // açılan notların id'leri (geri/ileri)
    navIndex: -1,
};

// ── Helpers ──
const $ = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];
const genId = () => 'note_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const now = () => new Date().toISOString();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const formatDate = (d) => {
    const date = new Date(d);
    if (isNaN(date)) return '';
    // Seçili dile göre: en → "Apr 15, 2026, 13:00", tr → "15 Nis 2026 13:00"
    return date.toLocaleString(I18N.locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
};

// Türkçe büyük/küçük harf: "İLGİLİ" → "ilgili" (toLowerCase "i̇lgi̇li̇" verir)
const trLower = (s) => String(s ?? '').toLocaleLowerCase('tr');
const unesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
// Etiket adı: küçük harf, # yok, boşluk yerine tire
const normalizeTag = (s) => trLower(s).replace(/^#/, '').trim().replace(/\s+/g, '-');

// Bağlantı adresi güvenli mi? javascript:, vbscript: vb. engellenir.
const safeUrl = (url, { image = false } = {}) => {
    const u = String(url).replace(/[\u0000-\u0020\u007f]/g, '');
    if (/^(https?:|mailto:|#|\/|\.)/i.test(u)) return u;
    if (image && /^data:image\//i.test(u)) return u;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) return u; // göreli adres
    return '#';
};

/* ═══════ WIKI-LINKS — [[Not]] · [[Not|takma ad]] · [[Not#başlık]] ═══════ */
const WikiLinks = {
    RE: /\[\[([^\[\]\n]+?)\]\]/g,

    parse(inner) {
        const pipe = inner.indexOf('|');
        const head = pipe >= 0 ? inner.slice(0, pipe) : inner;
        const alias = pipe >= 0 ? inner.slice(pipe + 1).trim() : '';
        const target = head.split('#')[0].trim();
        return { target, display: alias || head.trim() };
    },

    // Kod bloklarının ve satır içi kodun aralıkları: içlerindeki [[...]] bağlantı sayılmaz
    _codeRanges(text) {
        const ranges = [];
        let pos = 0, fenceStart = -1;
        for (const line of text.split('\n')) {
            if (/^\s*(```|~~~)/.test(line)) {
                if (fenceStart < 0) fenceStart = pos;
                else { ranges.push([fenceStart, pos + line.length]); fenceStart = -1; }
            }
            pos += line.length + 1;
        }
        if (fenceStart >= 0) ranges.push([fenceStart, text.length]);
        for (const m of text.matchAll(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g)) ranges.push([m.index, m.index + m[0].length]);
        return ranges;
    },

    _inCode(ranges, index) {
        return ranges.some(([a, b]) => index >= a && index < b);
    },

    // Bir metindeki tüm bağlantılar: [{ target, index, length }] (kod içindekiler hariç)
    all(content) {
        const text = String(content || '');
        const code = this._codeRanges(text);
        return [...text.matchAll(this.RE)]
            .filter(m => !this._inCode(code, m.index))
            .map(m => ({ target: this.parse(m[1]).target, index: m.index, length: m[0].length }))
            .filter(l => l.target);
    },

    find(title) {
        const k = trLower(String(title).trim());
        return AppState.notes.find(n => trLower(n.title) === k) || null;
    },

    firstLinkTo(content, title) {
        const k = trLower(title);
        return this.all(content).find(l => trLower(l.target) === k) || null;
    },

    linksTo(content, title) { return !!this.firstLinkTo(content, title); },

    // Yeniden adlandırma: takma ad ve #başlık korunur
    rename(content, oldTitle, newTitle) {
        const k = trLower(oldTitle);
        const text = String(content || '');
        const code = this._codeRanges(text);
        return text.replace(this.RE, (full, inner, offset) => {
            if (this._inCode(code, offset)) return full;   // kod örneklerine dokunma
            const pipe = inner.indexOf('|');
            const head = pipe >= 0 ? inner.slice(0, pipe) : inner;
            const hash = head.indexOf('#');
            const target = (hash >= 0 ? head.slice(0, hash) : head).trim();
            if (trLower(target) !== k) return full;
            return '[[' + newTitle + (hash >= 0 ? head.slice(hash) : '') + (pipe >= 0 ? inner.slice(pipe) : '') + ']]';
        });
    },
};

/* ═══════════════════════════════════════
   NOTES DB — database.json as source
   ═══════════════════════════════════════ */
const DB = {
    STORAGE_KEY: 'lambda_notes_db',

    async load() {
        const cached = this._getCache();
        if (cached && cached._userEdited) return cached;

        try {
            const res = await fetch((I18N.lang === 'tr' ? 'database.tr.json' : 'database.json') + '?' + Date.now());
            if (res.ok) {
                const data = await res.json();
                return data;
            }
        } catch (e) { console.warn('database.json yüklenemedi'); }

        if (cached) return cached;
        return this.defaults();
    },

    _getCache() {
        try {
            const raw = localStorage.getItem(this.STORAGE_KEY);
            if (raw) return JSON.parse(raw);
        } catch (e) { }
        return null;
    },

    save() {
        try {
            localStorage.setItem(this.STORAGE_KEY, JSON.stringify({
                notes: AppState.notes,
                folders: AppState.folders,
                settings: AppState.settings,
                _userEdited: true,
            }));
            const st = document.getElementById('status-save');
            if (st && st.style.color) { st.style.color = ''; st.textContent = _t('status.saved'); }
            return true;
        } catch (e) {
            // Genelde QuotaExceededError: tarayıcı depolaması (~5 MB) doldu
            console.error('Kaydedilemedi:', e);
            const t = Date.now();
            if (!this._lastErrToast || t - this._lastErrToast > 8000) {
                this._lastErrToast = t;
                Toast.show(_t('db.full'), 'error', 7000);
            }
            const st = document.getElementById('status-save');
            if (st) { st.textContent = _t('status.saveFailed'); st.style.color = 'var(--accent-red, #e74c3c)'; }
            return false;
        }
    },

    defaults() {
        return {
            notes: [],
            folders: [{ name: _t('folder.default'), color: '#e67e22' }],
            settings: { theme: 'lambda', fontSize: 16, lineHeight: 1.75, autoSave: true },
        };
    },

    exportJSON() {
        const data = {
            notes: AppState.notes,
            folders: AppState.folders,
            settings: AppState.settings,
            tags: TagDB.tags,
        };
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = _t('db.backupName', { date: new Date().toISOString().slice(0, 10) }); a.click();
        URL.revokeObjectURL(url);
        Toast.show(_t('db.exported'), 'success');
    },

    // Yedek dosyasını mevcut verilerle birleştirir (aynı id → daha yeni olan kalır)
    async importJSON(file) {
        let data;
        try { data = JSON.parse(await file.text()); }
        catch (e) { Toast.show(_t('db.badJson'), 'error'); return; }
        if (!data || !Array.isArray(data.notes)) { Toast.show(_t('db.notBackup'), 'error'); return; }

        const valid = data.notes.filter(n => n && typeof n.title === 'string' && typeof n.content === 'string');
        if (!confirm(_t('db.importConfirm', { n: valid.length }))) return;

        let added = 0, updated = 0;
        valid.forEach(n => {
            const note = { tags: [], pinned: false, folder: _t('folder.default'), createdAt: now(), updatedAt: now(), ...n };
            if (!note.id) note.id = genId();
            const i = AppState.notes.findIndex(x => x.id === note.id);
            if (i < 0) { AppState.notes.push(note); added++; }
            else if (new Date(note.updatedAt) > new Date(AppState.notes[i].updatedAt)) { AppState.notes[i] = note; updated++; }
        });
        (data.folders || []).forEach(f => { if (f && f.name && !AppState.folders.find(x => x.name === f.name)) AppState.folders.push(f); });
        AppState.notes.forEach(n => { if (!AppState.folders.find(f => f.name === n.folder)) AppState.folders.push({ name: n.folder, color: '#e67e22' }); });
        (data.tags || []).forEach(t => { if (t && t.name && !TagDB.tags.find(x => x.name === t.name)) TagDB.tags.push(t); });
        TagDB.syncFromNotes(); TagDB.save();

        if (!this.save()) return;
        App.renderSidebar(); App.updateStats();
        if (AppState.viewMode === 'graph') App.initializeGraph();
        Toast.show(_t('db.imported', { added, updated }), 'success', 4000);
    },

    clearCache() {
        localStorage.removeItem(this.STORAGE_KEY);
        localStorage.removeItem(TagDB.STORAGE_KEY);
    }
};

/* ═══════════════════════════════════════
   TAG DB — tag.json as source
   ═══════════════════════════════════════ */
const TagDB = {
    STORAGE_KEY: 'lambda_tags_db',
    tags: [],

    async load() {
        const cached = this._getCache();
        if (cached && cached._userEdited) {
            this.tags = cached.tags || [];
        } else {
            try {
                const res = await fetch((I18N.lang === 'tr' ? 'tag.tr.json' : 'tag.json') + '?' + Date.now());
                if (res.ok) {
                    const data = await res.json();
                    this.tags = data.tags || [];
                }
            } catch (e) {
                console.warn('tag.json yüklenemedi');
                this.tags = [];
            }
        }

        // Auto-sync: ensure every tag used in notes exists in catalog
        this.syncFromNotes();
    },

    _getCache() {
        try {
            const raw = localStorage.getItem(this.STORAGE_KEY);
            if (raw) return JSON.parse(raw);
        } catch (e) { }
        return null;
    },

    save() {
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify({
            tags: this.tags,
            _userEdited: true,
        }));
    },

    syncFromNotes() {
        let changed = false;
        AppState.notes.forEach(n => {
            noteTags(n).forEach(tagName => {
                const clean = String(tagName).toLowerCase().replace(/^#/, '').trim();
                if (!clean) return;
                if (!this.tags.find(t => t.name === clean)) {
                    this.tags.push({ name: clean, color: '#e67e22' });
                    changed = true;
                }
            });
        });
        if (changed) this.save();
    },

    addTag(name, color = '#e67e22') {
        const clean = trLower(name).replace(/^#/, '').trim();
        if (!clean) return null;
        if (this.tags.find(t => t.name === clean)) return null;
        const tag = { name: clean, color };
        this.tags.push(tag);
        this.save();
        return tag;
    },

    getTagCount(name) {
        return AppState.notes.filter(n => noteTags(n).includes(name)).length;
    },

    getAllTagsWithCount() {
        return this.tags
            .map(t => ({ ...t, count: this.getTagCount(t.name) }))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    },

    exportJSON() {
        const blob = new Blob([JSON.stringify({ tags: this.tags }, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'tag.json'; a.click();
        URL.revokeObjectURL(url);
    }
};

/* ═══════ TOAST ═══════ */
const Toast = {
    show(message, type = 'info', duration = 2500) {
        const container = $('#toast-container');
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        const icons = { success: 'fa-check', error: 'fa-xmark', info: 'fa-circle-info' };
        toast.innerHTML = `<i class="fa-solid ${icons[type] || 'fa-circle-info'} toast-icon"></i>${esc(message)}`;
        container.appendChild(toast);
        setTimeout(() => {
            toast.classList.add('toast-out');
            setTimeout(() => toast.remove(), 200);
        }, duration);
    }
};

/* ═══════ MODAL SYSTEM ═══════ */
const Modal = {
    _currentOnConfirm: null,
    _isOpen: false,

    open({ title = '', body = '', footer = null, size = 'md', onConfirm = null }) {
        $('#modal-title').innerHTML = title;
        $('#modal-body').innerHTML = body;
        $('#modal-footer').innerHTML = footer !== null ? footer : `
      <button class="btn btn-secondary" onclick="Modal.close()">${_t('common.cancel')}</button>
      <button class="btn btn-primary" onclick="Modal.confirm()">${_t('common.ok')}</button>
    `;
        const modal = $('#modal');
        modal.classList.toggle('modal-lg', size === 'lg');
        $('#modal-overlay').classList.add('visible');
        this._currentOnConfirm = onConfirm;
        this._isOpen = true;
    },

    close() {
        $('#modal-overlay').classList.remove('visible');
        this._currentOnConfirm = null;
        this._isOpen = false;
    },

    confirm() {
        if (typeof this._currentOnConfirm === 'function') {
            const result = this._currentOnConfirm();
            if (result !== false) this.close();
        } else {
            this.close();
        }
    }
};

/* ═══════ LOCAL GRAPH ═══════ */
const LocalGraph = {
    simulation: null,

    build(noteId) {
        const note = AppState.notes.find(n => n.id === noteId);
        if (!note) return { nodes: [], links: [] };

        const nodes = [{ id: note.id, title: note.title, type: 'center' }];
        const links = [];
        const added = new Set([note.id]);

        // Outgoing [[links]]
        for (const l of WikiLinks.all(note.content)) {
            const target = WikiLinks.find(l.target);
            if (!target || target.id === note.id) continue;
            if (!added.has(target.id)) {
                nodes.push({ id: target.id, title: target.title, type: 'linked' });
                added.add(target.id);
            }
            links.push({ source: note.id, target: target.id });
        }

        // Incoming backlinks
        AppState.notes.forEach(n => {
            if (n.id === noteId) return;
            if (WikiLinks.linksTo(n.content, note.title)) {
                if (!added.has(n.id)) {
                    nodes.push({ id: n.id, title: n.title, type: 'backlink' });
                    added.add(n.id);
                }
                links.push({ source: n.id, target: note.id });
            }
        });

        // Tags
        noteTags(note).forEach(tag => {
            const tid = 'tag__' + tag;
            if (!added.has(tid)) {
                nodes.push({ id: tid, title: '#' + tag, type: 'tag' });
                added.add(tid);
            }
            links.push({ source: note.id, target: tid });
        });

        return { nodes, links };
    },

    render(noteId) {
        const container = $('#local-graph-body');
        if (!container) return;
        container.innerHTML = '';
        if (this.simulation) { this.simulation.stop(); this.simulation = null; }

        const { nodes, links } = this.build(noteId);

        if (nodes.length <= 1) {
            container.innerHTML = `<div class="local-graph-empty">${_t('localGraph.empty')}</div>`;
            return;
        }

        const W = container.offsetWidth || 320;
        const H = 220;
        const css = n => getComputedStyle(document.body).getPropertyValue(n).trim();
        const lineColor = css('--border-primary') || '#2a2d35';

        const svg = d3.select(container).append('svg')
            .attr('width', W).attr('height', H)
            .style('background', 'transparent');

        svg.append('defs').append('marker')
            .attr('id', 'lg-arr').attr('viewBox', '0 -4 8 8')
            .attr('refX', 16).attr('refY', 0)
            .attr('markerWidth', 4).attr('markerHeight', 4)
            .attr('orient', 'auto')
            .append('path').attr('d', 'M0,-4L8,0L0,4').attr('fill', lineColor);

        const linkEl = svg.append('g').selectAll('line')
            .data(links).enter().append('line')
            .attr('stroke', lineColor).attr('stroke-width', 1.5)
            .attr('marker-end', 'url(#lg-arr)');

        const colors = { center: css('--graph-folder'), linked: css('--accent-light'), backlink: css('--accent-dark'), tag: css('--graph-tag') };
        const radii  = { center: 11, linked: 7, backlink: 7, tag: 5 };

        const nodeEl = svg.append('g').selectAll('g')
            .data(nodes).enter().append('g')
            .style('cursor', d => d.type !== 'tag' ? 'pointer' : 'default')
            .on('click', (_, d) => { if (d.type !== 'tag') App.openNote(d.id); });

        nodeEl.append('circle')
            .attr('r', d => radii[d.type] || 7)
            .attr('fill', d => colors[d.type] || '#7f8c8d')
            .attr('stroke', d => d.type === 'center' ? css('--border-accent') : 'none')
            .attr('stroke-width', 2);

        nodeEl.append('text')
            .attr('dy', d => -(radii[d.type] || 7) - 5)
            .attr('text-anchor', 'middle')
            .attr('font-size', d => d.type === 'center' ? 11 : 10)
            .attr('fill', d => d.type === 'center' ? css('--text-primary') : css('--text-tertiary'))
            .attr('font-family', 'DM Sans, sans-serif')
            .text(d => d.title.length > 18 ? d.title.slice(0, 16) + '…' : d.title);

        this.simulation = d3.forceSimulation(nodes)
            .force('link', d3.forceLink(links).id(d => d.id).distance(65))
            .force('charge', d3.forceManyBody().strength(-180))
            .force('center', d3.forceCenter(W / 2, H / 2))
            .force('collision', d3.forceCollide(18))
            .on('tick', () => {
                linkEl
                    .attr('x1', d => d.source.x).attr('y1', d => d.source.y)
                    .attr('x2', d => d.target.x).attr('y2', d => d.target.y);
                nodeEl.attr('transform', d =>
                    `translate(${Math.max(15, Math.min(W - 15, d.x))},${Math.max(20, Math.min(H - 15, d.y))})`);
            });
    },

    stop() {
        if (this.simulation) { this.simulation.stop(); this.simulation = null; }
    }
};

/* ═══════ FRONTMATTER PARSER ═══════ */
const Frontmatter = {
    parse(content) {
        if (!content || !content.startsWith('---')) return { meta: null, body: content };
        const end = content.indexOf('\n---', 3);
        if (end === -1) return { meta: null, body: content };
        const block = content.slice(4, end).trim();
        const meta = {};
        block.split('\n').forEach(line => {
            const colon = line.indexOf(':');
            if (colon === -1) return;
            const key = line.slice(0, colon).trim();
            let value = line.slice(colon + 1).trim();
            if (value.startsWith('[') && value.endsWith(']')) {
                value = value.slice(1, -1).split(',').map(v => v.trim()).filter(Boolean);
            }
            if (key) meta[key] = value;
        });
        return { meta, body: content.slice(end + 4).trimStart() };
    },

    renderPanel(meta) {
        if (!meta || !Object.keys(meta).length) return '';
        const rows = Object.entries(meta).map(([k, v]) => {
            const val = Array.isArray(v)
                ? v.map(t => `<span class="fm-tag">${esc(t)}</span>`).join('')
                : `<span>${esc(v)}</span>`;
            return `<div class="fm-row"><span class="fm-key">${esc(k)}</span><div class="fm-val">${val}</div></div>`;
        }).join('');
        return `<div class="fm-panel"><div class="fm-panel-title"><i class="fa-solid fa-sliders"></i> ${_t('md.properties')}</div>${rows}</div>`;
    },

    template() {
        const d = new Date();
        const pad = n => String(n).padStart(2, '0');
        return `---\ntitle: \ndate: ${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}\ntags: []\naliases: []\n---\n\n`;
    }
};

/* ═══════ SATIR İÇİ ETİKETLER: metindeki #etiket ═══════ */
const InlineTags = {
    // "#" boşluk/satır başı/parantezden sonra gelmeli ve harfle başlamalı:
    // "# Başlık", "&#39;", "url#anchor", "[[Not#başlık]]" etiket sayılmaz
    RE: /(^|[\s(])#([\p{L}_][\p{L}\p{N}_\-/]*)/gmu,
    _cache: new Map(),

    extract(content) {
        const key = String(content || '');
        if (this._cache.has(key)) return this._cache.get(key);
        const text = key
            .replace(/^---\n[\s\S]*?\n---/, ' ')
            .replace(/```[\s\S]*?```/g, ' ')
            .replace(/`[^`\n]*`/g, ' ')
            .replace(/\[[^\]\n]*\]\([^)\s]*\)/g, ' ');
        const tags = [...new Set([...text.matchAll(this.RE)].map(m => trLower(m[2]).replace(/[\/-]+$/, '')).filter(Boolean))];
        if (this._cache.size > 500) this._cache.clear();
        this._cache.set(key, tags);
        return tags;
    },
};

// Notun tüm etiketleri: elle eklenenler + metindeki #etiketler
const noteTags = (n) => [...new Set([...(n.tags || []), ...InlineTags.extract(n.content)])];

/* ═══════ MARKDOWN PARSER ═══════ */
const Markdown = {
    parse(text) {
        if (!text) return '';
        text = String(text).replace(/\r\n?/g, '\n').replace(/\u0000/g, '');
        let frontmatterHtml = '';
        if (text.startsWith('---')) {
            const { meta, body } = Frontmatter.parse(text);
            if (meta) { frontmatterHtml = Frontmatter.renderPanel(meta); text = body; }
        }
        let html = this.escapeHtml(text);

        // Kod parçaları ve hazır HTML "stash"e alınır: sonraki kurallar içlerine dokunmaz
        const stash = [];
        const hold = (h, block = false) => `\u0000${block ? 'B' : 'I'}${stash.push(h) - 1}\u0000`;

        html = html.replace(/```([\w+-]*)[^\n]*\n([\s\S]*?)```/g, (_, lang, code) => {
            const label = lang ? `<span class="code-lang">${lang}</span>` : '';
            return hold(`<pre>${label}<code>${code.replace(/\n$/, '')}</code></pre>`, true);
        });
        // `` `iç içe` `` (çift backtick) → içinde tek backtick olabilen kod
        html = html.replace(/``([^\n]+?)``/g, (_, c) => hold(`<code>${c.replace(/^ (.*) $/, '$1')}</code>`));
        html = html.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${c}</code>`));

        // Görseller, bağlantılar, wiki-link'ler
        html = html.replace(/!\[([^\]\n]*)\]\(([^)\s]+)\)/g, (_, alt, src) =>
            hold(`<img src="${safeUrl(src, { image: true })}" alt="${alt}" class="md-image">`));
        html = html.replace(WikiLinks.RE, (_, inner) => {
            // Kaçırılmış metinde "&#39;" içindeki # başlık ayırıcı sanılmasın: önce çöz
            const raw = unesc(inner);
            const { target, display } = WikiLinks.parse(raw);
            const exists = !!WikiLinks.find(target);
            const title = exists ? '' : ` title="${this.escapeHtml(_t('md.unresolved'))}"`;
            const label = this.escapeHtml(raw.includes('|') ? display : display.replace(/#/g, ' › '));
            return hold(`<a class="internal-link${exists ? '' : ' unresolved'}" data-note="${this.escapeHtml(target)}"${title}>${this.inline(label)}</a>`);
        });
        html = html.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, label, href) =>
            hold(`<a href="${safeUrl(href)}" target="_blank" rel="noopener noreferrer">${this.inline(label)}</a>`));
        html = html.replace(/(^|[\s(])(https?:\/\/[^\s<]+?)(?=[.,;:!?)]*(?:\s|$))/gm, (_, pre, url) =>
            pre + hold(`<a href="${safeUrl(url)}" target="_blank" rel="noopener noreferrer">${url}</a>`));

        // Satır içi #etiketler
        html = html.replace(InlineTags.RE, (_, pre, tag) =>
            pre + hold(`<a class="inline-tag" data-tag="${trLower(tag)}" title="${this.escapeHtml(_t('md.tagTitle'))}">#${tag}</a>`));

        // Blok kuralları
        html = html.replace(/^(#{1,6}) (.+)$/gm, (_, h, t) => `<h${h.length}>${t}</h${h.length}>`);
        html = html.replace(/^(?:-{3,}|\*{3,})$/gm, '<hr>');
        html = this.renderTables(html);
        html = this.renderLists(html);
        html = html.replace(/^&gt; ?(.*)$/gm, '<blockquote>$1</blockquote>');
        html = html.replace(/<\/blockquote>\n<blockquote>/g, '<br>');

        html = this.inline(html);

        html = html.split('\n\n').map(block => {
            block = block.trim();
            if (!block) return '';
            if (/^(<(h[1-6]|ul|ol|li|hr|blockquote|pre|div|table|p)\b|\u0000B)/i.test(block)) return block;
            return `<p>${block.replace(/\n/g, '<br>')}</p>`;
        }).join('\n');

        while (/\u0000[BI]\d+\u0000/.test(html)) {
            html = html.replace(/\u0000[BI](\d+)\u0000/g, (_, i) => stash[+i]);
        }
        return frontmatterHtml + html;
    },

    // Kalın / italik / üstü çizili. "2*3*4" ve "degisken_adi" italik olmaz.
    inline(s) {
        return s
            .replace(/\*\*(?=\S)(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/(^|[^\w*])\*(?=[^\s*])([^*\n]*?[^\s*])?\*(?![\w*])/g, (m, pre, body) =>
                body === undefined ? m : `${pre}<em>${body}</em>`)
            .replace(/~~(.+?)~~/g, '<del>$1</del>');
    },

    renderTables(src) {
        const lines = src.split('\n');
        const out = [];
        const isRow = l => /^\s*\|.*\|\s*$/.test(l);
        const isSep = l => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l) && l.includes('|');
        const cells = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
        for (let i = 0; i < lines.length; i++) {
            if (isRow(lines[i]) && i + 1 < lines.length && isSep(lines[i + 1])) {
                const head = cells(lines[i]);
                const aligns = cells(lines[i + 1]).map(c =>
                    c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : '');
                const cell = (tag, c, j) => `<${tag}${aligns[j] ? ` style="text-align:${aligns[j]}"` : ''}>${c}</${tag}>`;
                const rows = [];
                i += 2;
                while (i < lines.length && isRow(lines[i])) rows.push(cells(lines[i++]));
                i--;
                out.push(`<div class="table-wrap"><table><thead><tr>${head.map((c, j) => cell('th', c, j)).join('')}</tr></thead>` +
                    `<tbody>${rows.map(r => `<tr>${r.map((c, j) => cell('td', c, j)).join('')}</tr>`).join('')}</tbody></table></div>`);
            } else {
                out.push(lines[i]);
            }
        }
        return out.join('\n');
    },

    // -, *, + ve 1. listeleri; girinti ile iç içe; - [ ] görevler
    renderLists(src) {
        const lines = src.split('\n');
        const re = /^([ \t]*)([-*+]|\d+[.)])[ \t]+(.*)$/;
        const out = [];
        let i = 0;
        while (i < lines.length) {
            if (!re.test(lines[i])) { out.push(lines[i++]); continue; }
            const items = [];
            while (i < lines.length && re.test(lines[i])) {
                const m = lines[i].match(re);
                items.push({ indent: m[1].replace(/\t/g, '  ').length, ordered: /\d/.test(m[2]), text: m[3] });
                i++;
            }
            out.push(this.buildList(items));
        }
        return out.join('\n');
    },

    buildList(items) {
        let html = '';
        const stack = [];
        items.forEach(it => {
            const tag = it.ordered ? 'ol' : 'ul';
            while (stack.length > 1 && it.indent < stack[stack.length - 1].indent) html += `</li></${stack.pop().tag}>`;
            const top = stack[stack.length - 1];
            if (!top || it.indent > top.indent) {
                html += `<${tag}>`;
                stack.push({ indent: it.indent, tag });
            } else {
                html += '</li>';
                if (top.tag !== tag) { html += `</${top.tag}><${tag}>`; top.tag = tag; }
            }
            const task = it.text.match(/^\[([ xX])\][ \t]*(.*)$/);
            if (task) {
                const done = task[1] !== ' ';
                html += `<li class="task-item"><span class="task-checkbox${done ? ' checked' : ''}"></span><span class="task-text${done ? ' done' : ''}">${task[2]}</span>`;
            } else {
                html += `<li>${it.text}`;
            }
        });
        while (stack.length) html += `</li></${stack.pop().tag}>`;
        return html;
    },

    escapeHtml(t) {
        return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },

    extractPreview(content, len = 80) {
        return content
            .replace(/#{1,6} /g, '').replace(/\*\*(.+?)\*\*/g, '$1')
            .replace(/\*(.+?)\*/g, '$1').replace(/`(.+?)`/g, '$1')
            .replace(/\[(.+?)\]\(.+?\)/g, '$1')
            .replace(WikiLinks.RE, (_, inner) => WikiLinks.parse(inner).display)
            .replace(/^[-*] /gm, '').replace(/\n/g, ' ').trim().slice(0, len);
    }
};

/* ═══════ EDITOR WRAPPER ═══════ */
const Editor = {
    _cm: null,

    init() {
        if (!window.CodeMirror || this._cm) return;
        const ta = $('#editor-textarea');
        if (!ta) return;
        this._cm = CodeMirror.fromTextArea(ta, {
            mode: { name: 'markdown', highlightFormatting: true, strikethrough: true },
            theme: 'lambda',
            lineWrapping: true,
            indentWithTabs: false,
            tabSize: 2,
            extraKeys: {
                'Tab': cm => cm.replaceSelection('  '),
                'Enter': 'newlineAndIndentContinueMarkdownList',
            },
        });
        this._cm.setSize('100%', null);

        // [[ yazınca not önerisi
        this._cm.on('inputRead', (cm) => App.maybeShowLinkHint(cm));
        LivePreview.attach(this._cm);
        this._cm.addKeyMap({
            'Alt-Left': () => App.goBack(),
            'Alt-Right': () => App.goForward(),
        });
    },

    getValue() {
        return this._cm ? this._cm.getValue() : ($('#editor-textarea')?.value ?? '');
    },

    setValue(val) {
        if (this._cm) {
            // Eski fold işaretlerini hemen temizle (base64 flash önlenir)
            this._cm.getDoc().getAllMarks().forEach(m => { if (m._isImageFold) m.clear(); });
            this._cm.setValue(val ?? '');
            return;
        }
        const ta = $('#editor-textarea');
        if (ta) ta.value = val ?? '';
    },

    focus() {
        if (this._cm) { this._cm.focus(); return; }
        $('#editor-textarea')?.focus();
    },

    setCursor(charIndex) {
        if (!this._cm) return;
        const pos = this._cm.posFromIndex(charIndex);
        this._cm.setCursor(pos);
        this._cm.scrollIntoView(pos);
    },

    insertAtCursor(text) {
        if (this._cm) { this._cm.replaceSelection(text); return; }
        App.insertAtCursor($('#editor-textarea'), text);
    },

    on(event, fn) { this._cm?.on(event, fn); },

    refresh() { this._cm?.refresh(); LivePreview.schedule(); },

    foldImages() {
        if (!this._cm) return;
        const doc = this._cm.getDoc();

        // Önceki fold işaretlerini temizle
        doc.getAllMarks().forEach(m => { if (m._isImageFold) m.clear(); });

        const content = doc.getValue();
        const pattern = /!\[([^\]]*)\]\((data:image\/[^\s)]{20,})\)/g;
        let match;

        while ((match = pattern.exec(content)) !== null) {
            const altText = match[1] || _t('img.alt');
            const dataUrl = match[2];
            const from = doc.posFromIndex(match.index);
            const to = doc.posFromIndex(match.index + match[0].length);

            const widget = this._createImageWidget(altText, dataUrl);
            const mark = doc.markText(from, to, {
                replacedWith: widget,
                handleMouseEvents: true,
            });
            mark._isImageFold = true;
            widget.addEventListener('click', () => mark.clear());
        }
    },

    _createImageWidget(altText, dataUrl) {
        const span = document.createElement('span');
        span.className = 'cm-image-fold';
        span.title = _t('img.showCode');

        const thumb = document.createElement('img');
        thumb.src = dataUrl;
        thumb.className = 'cm-image-fold-thumb';

        const label = document.createElement('span');
        label.className = 'cm-image-fold-label';
        label.textContent = `📷 ${altText || _t('img.alt')}`;

        span.appendChild(thumb);
        span.appendChild(label);
        return span;
    },
};

/* ══════════════════════════════════════
   MAIN APP
   ══════════════════════════════════════ */
/* ══════════════════════════════════════
   CANLI ÖNİZLEME (Live Preview)
   İmlecin olduğu satır(lar) ham markdown; diğer satırlarda işaretler gizlenir,
   linkler / görevler / madde işaretleri / çizgiler biçimli görünür.
   Metin değişmez: sadece CodeMirror işaretleri (markText) kullanılır.
   ══════════════════════════════════════ */
const LivePreview = {
    enabled: true,
    _cm: null,
    _active: new Set(),     // ham gösterilen satırlar (imleç/seçim)
    _done: new WeakSet(),   // işlenmiş satırlar (CodeMirror satır nesneleri)
    _stale: true,           // editör gizliyken biriken iş: görünür olunca baştan çiz
    _pending: null,
    _queued: false,

    // Artımlı çalışır: imleç hareketinde sadece eski/yeni aktif satırlar,
    // yazarken sadece değişen satırlar, açılışta sadece ekrandaki satırlar işlenir.
    attach(cm) {
        this._cm = cm;
        cm.on('change', (_, change) => this.onChanges([change]));   // aynı çizim turunda temizle
        cm.on('cursorActivity', () => this.queue('cursor'));
        cm.on('refresh', () => this.queue(this._stale ? 'full' : 'visible'));
        const scroller = cm.getWrapperElement().closest('.editor-container');
        scroller?.addEventListener('scroll', () => this.queue('visible'), { passive: true });
        // Ctrl/Cmd + tık: markdown linkini yeni sekmede aç
        cm.getWrapperElement().addEventListener('mousedown', (e) => this.onMouseDown(e), true);
    },

    setEnabled(on) {
        this.enabled = !!on;
        this._cm?.getWrapperElement().classList.toggle('lp-on', this.enabled);
        this.queue('full');
    },

    schedule() { this.queue('visible'); },
    render() { this._queued = false; this._pending = null; this.run('full'); },

    // Bir sonraki karede çalıştır; sekme arka plandaysa rAF durur, zamanlayıcı yedek
    queue(kind) {
        if (!this._cm) return;
        const rank = { visible: 0, cursor: 1, full: 2 };
        if (!this._pending || rank[kind] > rank[this._pending]) this._pending = kind;
        if (this._queued) return;
        this._queued = true;
        const go = () => {
            if (!this._queued) return;
            this._queued = false;
            const k = this._pending;
            this._pending = null;
            this.run(k);
        };
        requestAnimationFrame(go);
        setTimeout(go, 80);
    },

    onChanges(changes) {
        if (!this.enabled || !this._cm) return;
        const cm = this._cm;
        const blockLine = /^\s*(```|~~~)|^---$/;     // kod çiti / frontmatter: sonraki satırları etkiler
        for (const ch of changes) {
            if (ch.origin === 'setValue' || ch.text.some(t => blockLine.test(t)) || (ch.removed || []).some(t => blockLine.test(t))) {
                this.queue('full');
                return;
            }
            const from = ch.from.line, to = Math.min(cm.lastLine(), from + ch.text.length - 1);
            for (let l = from; l <= to; l++) {
                this._invalidate(l);
                // Üzerinde yazılan (aktif) satır zaten ham kalır: tekrar işleme turu açma
                if (ch.text.length === 1 && this._active.has(l)) this._done.add(cm.getLineHandle(l));
            }
        }
        this.queue('cursor');
    },

    run(kind) {
        const cm = this._cm;
        if (!cm) return;
        if (!this.enabled) {
            if (kind === 'full') cm.operation(() => this.clearAll());
            return;
        }
        if (!cm.getWrapperElement().offsetParent) { this._stale = true; return; }
        if (kind !== 'full' && !this._stale && !this._hasWork()) return;   // boş tur açma
        cm.operation(() => {
            if (kind === 'full' || this._stale) {
                this.clearAll();
                this._done = new WeakSet();
                this._active = new Set();
                this._stale = false;
            }
            const now = this._activeLines();
            for (const l of this._active) if (!now.has(l) && l <= cm.lastLine()) this._invalidate(l);
            for (const l of now) if (!this._active.has(l)) this._invalidate(l);
            this._active = now;
            this._decorateVisible();
        });
    },

    clearAll() {
        this._cm.getAllMarks().forEach(m => { if (m._lp) m.clear(); });
    },

    // Aktif satırlar değişti mi ya da görünür alanda işlenmemiş satır var mı?
    _hasWork() {
        const cm = this._cm, now = this._activeLines();
        if (now.size !== this._active.size) return true;
        for (const l of now) if (!this._active.has(l)) return true;
        const { from, to } = this._visibleRange();
        for (let l = from; l < to; l++) if (!this._done.has(cm.getLineHandle(l))) return true;
        return false;
    },

    _invalidate(l) {
        const cm = this._cm;
        if (l < 0 || l > cm.lastLine()) return;
        cm.findMarks({ line: l, ch: 0 }, { line: l, ch: cm.getLine(l).length }).forEach(m => { if (m._lp) m.clear(); });
        this._done.delete(cm.getLineHandle(l));
    },

    _activeLines() {
        const set = new Set();
        for (const r of this._cm.listSelections()) {
            const a = r.anchor.line, h = r.head.line;
            for (let l = Math.min(a, h); l <= Math.max(a, h); l++) set.add(l);
        }
        return set;
    },

    // Kaydırma kutusunda görünen satırlar (+ üst/alt pay). Editör yüksekliği
    // otomatik olduğundan CodeMirror'ın kendi viewport'u tüm belgeyi kapsar.
    _visibleRange() {
        const cm = this._cm, wrap = cm.getWrapperElement(), sc = wrap.closest('.editor-container');
        if (!sc) return { from: 0, to: cm.lineCount() };
        const offset = wrap.getBoundingClientRect().top - sc.getBoundingClientRect().top;
        const top = -offset - 600, bottom = -offset + sc.clientHeight + 600;
        return {
            from: Math.max(0, cm.lineAtHeight(top, 'local')),
            to: Math.min(cm.lineCount(), cm.lineAtHeight(bottom, 'local') + 1),
        };
    },

    _decorateVisible() {
        const cm = this._cm;
        const { from, to } = this._visibleRange();
        let inFence = false, inFm = cm.getLine(0) === '---';
        for (let l = 0; l < to; l++) {
            const text = cm.getLine(l);
            let skip = false;
            if (inFm) { if (l > 0 && text === '---') inFm = false; skip = true; }
            else if (/^\s*(```|~~~)/.test(text)) { inFence = !inFence; skip = true; }
            else if (inFence) skip = true;
            if (l < from) continue;
            const h = cm.getLineHandle(l);
            if (this._done.has(h)) continue;
            this._done.add(h);
            if (skip || !text || this._active.has(l)) continue;
            this.decorateLine(cm, l, text);
        }
    },

    _mark(cm, line, from, to, opts) {
        try {
            const m = cm.markText({ line, ch: from }, { line, ch: to }, opts);
            m._lp = true;
            return m;
        } catch (e) { return null; }   // çakışan işaret: o parçayı ham bırak
    },
    _hide(cm, line, from, to) {
        if (to > from) this._mark(cm, line, from, to, { collapsed: true });
    },
    _widget(cm, line, from, to, el) {
        return this._mark(cm, line, from, to, { replacedWith: el, handleMouseEvents: false });
    },

    decorateLine(cm, l, text) {
        const covered = [];                      // regex ile işlenen aralıklar
        const isCovered = (a, b) => covered.some(([x, y]) => a < y && b > x);

        // 1) Görseller: dokunma (base64 katlama ayrı çalışıyor)
        for (const m of text.matchAll(/!\[[^\]]*\]\([^)]*\)/g)) covered.push([m.index, m.index + m[0].length]);

        // 2) Yatay çizgi
        if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(text)) {
            const hr = document.createElement('span');
            hr.className = 'cm-lp-hr';
            this._widget(cm, l, 0, text.length, hr);
            return;
        }

        // 3) Madde işareti ve görev kutusu
        const list = text.match(/^(\s*)([-*+])( +)(\[([ xX])\]( |$))?/);
        if (list) {
            const start = list[1].length;
            if (list[4]) {
                const done = list[5] !== ' ';
                const box = document.createElement('span');
                box.className = 'cm-lp-check' + (done ? ' checked' : '');
                box.title = done ? _t('task.markUndone') : _t('task.markDone');
                const bracket = start + list[2].length + list[3].length;   // "[" konumu
                // Konum tıklama anında işaretten okunur: üstüne satır eklense de doğru satır değişir
                let boxMark = null;
                box.addEventListener('mousedown', (e) => {
                    e.preventDefault(); e.stopPropagation();
                    const pos = boxMark?.find();
                    if (!pos) return;
                    const ch = pos.from.ch + (bracket - start) + 1;
                    cm.replaceRange(done ? ' ' : 'x', { line: pos.from.line, ch }, { line: pos.from.line, ch: ch + 1 }, '+lp-toggle');
                });
                boxMark = this._widget(cm, l, start, list[0].length, box);
                if (done) this._mark(cm, l, list[0].length, text.length, { className: 'cm-lp-done' });
            } else {
                const dot = document.createElement('span');
                dot.className = 'cm-lp-bullet';
                dot.textContent = '•';
                this._widget(cm, l, start, start + list[2].length + list[3].length, dot);
            }
            covered.push([0, list[0].length]);
        }

        // 4) Alıntı işareti
        const quote = text.match(/^(\s*)(>+ ?)/);
        if (quote) {
            this._hide(cm, l, quote[1].length, quote[0].length);
            covered.push([0, quote[0].length]);
        }

        // 5) Satır içi kod: zemin
        const codeRanges = [];
        // Aynı sayıda backtick ile kapanan kod: `x` ve `` `içinde backtick` ``
        for (const m of text.matchAll(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g)) {
            const a = m.index + m[1].length, b = m.index + m[0].length - m[1].length;
            codeRanges.push([m.index, m.index + m[0].length]);
            this._mark(cm, l, a, b, { className: 'cm-lp-code' });
        }
        const inCode = (a, b) => codeRanges.some(([x, y]) => a < y && b > x);

        // 6) Wiki-link: tıklanabilir bağlantı olarak göster
        for (const m of text.matchAll(WikiLinks.RE)) {
            const a = m.index, b = a + m[0].length;
            if (inCode(a, b) || isCovered(a, b)) continue;
            const { target, display } = WikiLinks.parse(m[1]);
            const exists = !!WikiLinks.find(target);
            const link = document.createElement('span');
            link.className = 'internal-link cm-lp-wiki' + (exists ? '' : ' unresolved');
            link.textContent = m[1].includes('|') ? display : display.replace(/#/g, ' › ');
            link.title = exists ? _t('note.open', { title: target }) : _t('note.missing', { title: target });
            link.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); App.openNoteByTitle(target); });
            this._widget(cm, l, a, b, link);
            covered.push([a, b]);
        }

        // 7) Satır içi #etiket
        for (const m of text.matchAll(InlineTags.RE)) {
            const a = m.index + m[1].length, b = m.index + m[0].length;
            if (inCode(a, b) || isCovered(a, b)) continue;
            this._mark(cm, l, a, b, { className: 'cm-lp-tag' });
        }

        // 8) Biçim işaretleri: # başlık, ** * ~~ `, [metin](adres)
        const tokens = cm.getLineTokens(l, true);
        for (let i = 0; i < tokens.length; i++) {
            const t = tokens[i], type = t.type || '';
            if (!type.includes('formatting') || isCovered(t.start, t.end)) continue;
            if (/formatting-(list|task|quote|image)/.test(type)) continue;
            if (/formatting-(header|strong|em|strikethrough|code)\b/.test(type)) {
                this._hide(cm, l, t.start, t.end);
            } else if (type.includes('formatting-link-string')) {
                // "(adres)": açılış parantezinden kapanışa kadar gizle
                if (t.string === '(') {
                    let j = i + 1;
                    while (j < tokens.length && !(tokens[j].string === ')' && (tokens[j].type || '').includes('formatting-link-string'))) j++;
                    const end = j < tokens.length ? tokens[j].end : t.end;
                    this._hide(cm, l, t.start, end);
                    i = j;
                }
            } else if (type.includes('formatting-link')) {
                this._hide(cm, l, t.start, t.end);   // [ ve ]
            }
        }
    },

    // Ctrl/Cmd + tık ile [metin](adres) linkini aç
    onMouseDown(e) {
        if (!this.enabled || !(e.ctrlKey || e.metaKey)) return;
        const cm = this._cm;
        const pos = cm.coordsChar({ left: e.clientX, top: e.clientY }, 'window');
        const text = cm.getLine(pos.line) || '';
        for (const m of text.matchAll(/\[([^\]\n]+)\]\(([^)\s]+)\)/g)) {
            if (pos.ch >= m.index && pos.ch <= m.index + m[0].length) {
                e.preventDefault(); e.stopPropagation();
                const url = safeUrl(m[2]);
                if (url !== '#') window.open(url, '_blank', 'noopener');
                return;
            }
        }
    },
};

/* ══════════════════════════════════════
   GÖRÜNÜM AYARLARI — tema, vurgu rengi, yazı tipi, boyut, satır genişliği
   ══════════════════════════════════════ */
const Appearance = {
    KEY: 'lamwire_appearance',
    DEFAULTS: { theme: 'dark', accent: 'orange', font: 'sans', size: 16.5, width: 'medium', editorMode: 'live', lang: 'en' },
    // Renklerin hepsi iki temada da en az 4.5:1 kontrastta (CSS: body[data-accent])
    ACCENTS: {
        orange: { label: 'Orange',  dark: '#e67e22', light: '#c2410c' },
        blue:   { label: 'Blue',    dark: '#5b9cf0', light: '#1f5fb8' },
        green:  { label: 'Green',   dark: '#4cb782', light: '#1d7a4e' },
        purple: { label: 'Purple',  dark: '#a78bfa', light: '#6d4bd1' },
        rose:   { label: 'Rose',    dark: '#f07a9a', light: '#b8325a' },
    },
    FONTS: {
        sans:  { label: 'Sans',  stack: 'var(--font-sans)' },
        serif: { label: 'Serif', stack: "'Iowan Old Style', 'Charter', Georgia, serif" },
        mono:  { label: 'Mono',  stack: 'var(--font-mono)' },
    },
    WIDTHS: {
        narrow: { label: 'Narrow', value: '680px' },
        medium: { label: 'Medium', value: '880px' },
        wide:   { label: 'Wide',  value: '1100px' },
        full:   { label: 'Full',  value: '100%' },
    },
    THEMES: ['dark', 'light', 'system'],
    EDITOR_MODES: {
        live:   { label: 'Live preview' },
        source: { label: 'Source' },
    },
    SIZE_MIN: 14,
    SIZE_MAX: 22,
    state: null,
    _mq: null,

    load() {
        let saved = {};
        try { saved = JSON.parse(localStorage.getItem(this.KEY) || '{}') || {}; } catch (e) { saved = {}; }
        if (!saved.theme) {
            // Eski tema anahtarından devral
            const legacy = localStorage.getItem('lamwire_theme') ?? localStorage.getItem('monk_theme');
            if (legacy === 'light' || legacy === 'dark') saved.theme = legacy;
        }
        this.state = { ...this.DEFAULTS, ...saved };
        this.sanitize();
        this._mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
        this._mq?.addEventListener?.('change', () => { if (this.state.theme === 'system') this.apply(); });
        this.apply();
    },

    sanitize() {
        const s = this.state, d = this.DEFAULTS;
        if (!this.THEMES.includes(s.theme)) s.theme = d.theme;
        if (!this.ACCENTS[s.accent]) s.accent = d.accent;
        if (!this.FONTS[s.font]) s.font = d.font;
        if (!this.WIDTHS[s.width]) s.width = d.width;
        if (!this.EDITOR_MODES[s.editorMode]) s.editorMode = d.editorMode;
        if (!I18N.LANGS[s.lang]) s.lang = d.lang;
        const size = Number(s.size);
        s.size = Number.isFinite(size) ? Math.min(this.SIZE_MAX, Math.max(this.SIZE_MIN, Math.round(size * 2) / 2)) : d.size;
    },

    isLight() {
        return this.state.theme === 'light' || (this.state.theme === 'system' && !!this._mq?.matches);
    },

    save() {
        try {
            localStorage.setItem(this.KEY, JSON.stringify(this.state));
            localStorage.setItem('lamwire_theme', this.isLight() ? 'light' : 'dark');
        } catch (e) { /* depolama doluysa ayar kaydedilemez, görünüm yine uygulanır */ }
    },

    set(key, value) {
        const prevLang = this.state.lang;
        this.state[key] = value;
        this.sanitize();
        this.save();
        // Dil değişince sayfayı yenile: bütün metinler yeni dilde kurulur
        if (key === 'lang' && this.state.lang !== prevLang) { location.reload(); return; }
        this.apply();
    },

    reset() {
        this.state = { ...this.DEFAULTS, lang: this.state.lang };   // dil sıfırlanmaz
        this.save();
        this.apply();
    },

    apply() {
        const b = document.body;
        const before = (b.classList.contains('light') ? 'l' : 'd') + (b.dataset.accent || '');
        b.classList.toggle('light', this.isLight());
        if (this.state.accent === 'orange') delete b.dataset.accent;
        else b.dataset.accent = this.state.accent;
        // body üzerinde tanımlanır: :root'taki varsayılanları ezer
        b.style.setProperty('--editor-font', this.FONTS[this.state.font].stack);
        b.style.setProperty('--editor-font-size', this.state.size + 'px');
        b.style.setProperty('--content-width', this.WIDTHS[this.state.width].value);
        if (typeof App !== 'undefined') App._applyThemeIcon(this.isLight());
        LivePreview.setEnabled(this.state.editorMode === 'live');
        Editor.refresh();
        const after = (b.classList.contains('light') ? 'l' : 'd') + (b.dataset.accent || '');
        // Grafikler renklerini çizim anında alır: tema/renk değiştiyse yeniden çiz
        if (before !== after && typeof App !== 'undefined' && App._booted) {
            if (AppState.viewMode === 'graph') App.initializeGraph();
            App.renderLocalGraph();
        }
    },
};

const App = {

    async init() {
        const data = await DB.load();
        AppState.notes = data.notes || [];
        AppState.folders = data.folders || [];
        AppState.settings = data.settings || {};

        await TagDB.load();

        this.renderSidebar();
        this.bindEvents();
        this.loadTheme();
        this.updateStats();
        this.updateToolbarState();

        // Mobilde sidebar kapalı başlasın
        if (window.innerWidth <= 768) {
            AppState.sidebarVisible = false;
            $('.sidebar').classList.add('collapsed');
        }

        // Son açık not varsa onunla, yoksa graph ile başla
        if (!this.restoreLastNote()) this.setViewMode('graph');
        this.updateNavButtons();
        this._booted = true;
    },

    bindEvents() {
        // Search
        $('#search-input').addEventListener('input', (e) => {
            AppState.searchQuery = e.target.value;
            this.renderNoteList();
        });

        // Esc'e basıldığında [[ önerisi açık mıydı? CodeMirror listeyi olay bize
        // ulaşmadan kapatır; bu yüzden yakalama (capture) aşamasında, ondan önce bakılır.
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') this._escClosedHint = !!document.querySelector('.CodeMirror-hints');
        }, true);

        // Keyboard shortcuts
        document.addEventListener('keydown', (e) => {
            const mod = e.ctrlKey || e.metaKey;
            if (mod && e.key === 'k') { e.preventDefault(); this.toggleCommandPalette(); }
            if (mod && e.key === 'n') { e.preventDefault(); this.createNewNote(); }
            if (mod && e.key === 's') { e.preventDefault(); this.saveCurrentNote(); }
            if (mod && e.key === 'e') { e.preventDefault(); this.cycleViewMode(); }
            if (mod && e.key === 'b') { e.preventDefault(); this.toggleSidebar(); }
            if (mod && e.key === 'g') { e.preventDefault(); this.setViewMode('graph'); }
            if (mod && e.key === 'd') { e.preventDefault(); this.openDailyNote(); }
            // Alt+←/→: notlar arasında geri/ileri (editörün içini CodeMirror kendisi yönetir)
            if (e.altKey && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.target.closest?.('.CodeMirror')) {
                e.preventDefault();
                e.key === 'ArrowLeft' ? this.goBack() : this.goForward();
            }
            if (mod && e.shiftKey && e.key === 'L') { e.preventDefault(); this.toggleTheme(); }
            if (mod && e.shiftKey && (e.key === 'F' || e.key === 'f')) { e.preventDefault(); this.toggleFocusMode(); }
            if (mod && e.key === ',') { e.preventDefault(); this.showAppearanceModal(); }
            if (e.key === 'Escape') {
                if (Modal._isOpen) { Modal.close(); return; }
                if (AppState.commandPaletteOpen) { this.closeCommandPalette(); return; }
                // Odak modundan çık (açık bir [[ önerisi varsa önce o kapanır)
                if (document.body.classList.contains('focus-mode') && !this._escClosedHint) {
                    this.toggleFocusMode(false);
                    return;
                }
                this.closeContextMenu();
            }
        });

        // Command palette
        $('#command-input').addEventListener('input', (e) => this.filterCommandResults(e.target.value));
        $('#command-input').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') this.executeSelectedCommand();
            if (e.key === 'ArrowDown') this.navigateCommand(1);
            if (e.key === 'ArrowUp') this.navigateCommand(-1);
        });

        document.addEventListener('click', () => this.closeContextMenu());
        $('#command-palette-overlay').addEventListener('click', (e) => {
            if (e.target === e.currentTarget) this.closeCommandPalette();
        });
        $('#modal-overlay').addEventListener('click', (e) => {
            if (e.target === e.currentTarget) Modal.close();
        });

        // Toolbar
        $('#btn-sidebar').addEventListener('click', () => this.toggleSidebar());
        $('#btn-nav-back').addEventListener('click', () => this.goBack());
        $('#btn-nav-forward').addEventListener('click', () => this.goForward());
        // Farenin yan tuşları (geri/ileri)
        window.addEventListener('mouseup', (e) => {
            if (e.button === 3) { e.preventDefault(); this.goBack(); }
            if (e.button === 4) { e.preventDefault(); this.goForward(); }
        });
        $('#btn-edit').addEventListener('click', () => this.setViewMode('edit'));
        $('#btn-preview').addEventListener('click', () => this.setViewMode('preview'));
        $('#btn-split')?.addEventListener('click', () => this.setViewMode('split'));
        $('#btn-graph').addEventListener('click', () => this.setViewMode('graph'));
        $('#btn-delete').addEventListener('click', () => this.deleteCurrentNote());
        $('#btn-pin').addEventListener('click', () => this.togglePinCurrentNote());
        $('#btn-export').addEventListener('click', () => DB.exportJSON());
        $('#btn-new-note-toolbar').addEventListener('click', () => this.createNewNote());
        $('#btn-daily-note').addEventListener('click', () => this.openDailyNote());
        $('#btn-theme').addEventListener('click', () => this.toggleTheme());
        $('#btn-appearance').addEventListener('click', () => this.showAppearanceModal());
        $('#btn-focus').addEventListener('click', () => this.toggleFocusMode());
        $('#focus-exit').addEventListener('click', () => this.toggleFocusMode(false));
        // Odak modunda çıkış düğmesi sadece fare hareket edince görünür
        let focusUiTimer;
        document.addEventListener('mousemove', () => {
            if (!document.body.classList.contains('focus-mode')) return;
            document.body.classList.add('focus-ui-visible');
            clearTimeout(focusUiTimer);
            focusUiTimer = setTimeout(() => document.body.classList.remove('focus-ui-visible'), 1800);
        });

        // Sidebar buttons
        $('#btn-new-note').addEventListener('click', () => this.createNewNote());
        $('#btn-new-folder').addEventListener('click', () => this.showCreateFolderModal());

        // Folder select in editor
        $('#meta-folder-select').addEventListener('change', (e) => {
            this.changeCurrentNoteFolder(e.target.value);
        });

        // Auto-save
        const titleInput = $('#editor-title');

        const triggerAutoSave = () => {
            AppState.unsavedChanges = true;
            this.updateStatusBar();
            clearTimeout(this._autoSaveTimer);
            this._autoSaveTimer = setTimeout(() => this.saveCurrentNote(), 1500);
            if (AppState.viewMode === 'split' || AppState.viewMode === 'preview') {
                this.renderPreview();
            }
        };

        titleInput.addEventListener('input', triggerAutoSave);
        // Başlıkta Enter → metne geç
        titleInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.isComposing) {
                e.preventDefault();
                Editor.focus();
                Editor.setCursor(0);
            }
        });

        // Sekme kapanırken / arka plana geçerken bekleyen kaydı yaz
        window.addEventListener('beforeunload', () => this.flushPendingSave());
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') this.flushPendingSave();
        });

        // Önizlemedeki wiki-link tıklamaları (inline onclick yerine: tırnak/XSS sorunu yok)
        $('#preview-content').addEventListener('click', (e) => {
            const tag = e.target.closest('.inline-tag');
            if (tag) { e.preventDefault(); this.searchTag(tag.dataset.tag); return; }
            const link = e.target.closest('.internal-link');
            if (!link) return;
            e.preventDefault();
            this.openNoteByTitle(link.dataset.note);
        });

        // Yedek içe aktarma
        $('#import-file-input').addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) await DB.importJSON(file);
        });

        // CodeMirror başlat
        Editor.init();

        // İçerik değişimi → otomatik kayıt (setValue çağrısını atla)
        Editor.on('change', (_, change) => {
            if (change.origin !== 'setValue') triggerAutoSave();
        });

        // Resim yapıştırma (Ctrl+V)
        Editor.on('paste', (_, e) => {
            const items = e.clipboardData?.items;
            if (!items) return;
            for (const item of items) {
                if (item.type.startsWith('image/')) {
                    e.preventDefault();
                    this.insertImageFromFile(item.getAsFile());
                    return;
                }
            }
        });

        // Resim sürükle-bırak
        Editor.on('drop', (_, e) => {
            const file = [...(e.dataTransfer?.files || [])].find(f => f.type.startsWith('image/'));
            if (!file) return;
            e.preventDefault();
            this.insertImageFromFile(file);
        });
    },

    // ══════════════════════════════
    //  VIEW MODE — inline everything
    // ══════════════════════════════
    setViewMode(mode) {
        AppState.viewMode = mode;
        if (mode === 'graph' && document.body.classList.contains('focus-mode')) this.toggleFocusMode(false);
        this.updateToolbarState();
        this.rememberLastNote();

        const emptyState = $('#empty-state');
        const editorPane = $('#editor-pane');
        const previewPane = $('#preview-pane');
        const graphPane = $('#graph-pane');

        // Always hide all first
        emptyState.style.display = 'none';
        editorPane.style.display = 'none';
        previewPane.classList.remove('visible');
        graphPane.classList.remove('visible');

        // Stop graph sim if leaving graph mode
        if (mode !== 'graph' && Graph.simulation) {
            Graph.simulation.stop();
            Graph.hideTooltip();
        }
        if (mode !== 'graph' && Graph3D.active) Graph3D.deactivate(false);   // 3D çizimi tamamen durur

        if (mode === 'graph') {
            graphPane.classList.add('visible');
            this.initializeGraph();
            return;
        }

        // For non-graph modes: show empty state if no active note
        if (!AppState.activeNoteId) {
            emptyState.style.display = 'flex';
            return;
        }

        if (mode === 'edit') {
            editorPane.style.display = 'flex';
            requestAnimationFrame(() => { Editor.refresh(); Editor.foldImages(); });
        } else if (mode === 'preview') {
            previewPane.classList.add('visible');
            this.renderPreview();
        } else if (mode === 'split') {
            editorPane.style.display = 'flex';
            previewPane.classList.add('visible');
            this.renderPreview();
            requestAnimationFrame(() => { Editor.refresh(); Editor.foldImages(); });
        }
    },

    initializeGraph() {
        Graph.container = $('#graph-canvas');
        setTimeout(() => {
            Graph.updateDimensions();
            Graph.buildGraphData();
            Graph.createSVG();
            Graph.createSimulation();
            Graph.render();
            Graph.bindEvents();
            Graph.updateStatsBar();
            if (Graph3D.enabled) Graph3D.activate();
        }, 80);
    },

    // Ctrl+E: düzenleme ↔ okuma görünümü
    cycleViewMode() {
        this.setViewMode(AppState.viewMode === 'edit' ? 'preview' : 'edit');
    },

    updateToolbarState() {
        $('#btn-edit').classList.toggle('active', AppState.viewMode === 'edit');
        $('#btn-preview').classList.toggle('active', AppState.viewMode === 'preview');
        $('#btn-split')?.classList.toggle('active', AppState.viewMode === 'split');
        $('#btn-graph').classList.toggle('active', AppState.viewMode === 'graph');
    },

    renderPreview() {
        const title = $('#editor-title').value.trim();
        const body  = Editor.getValue();
        // İçerik zaten bir "# Başlık" ile başlıyorsa başlığı ikinci kez basma
        const first = body.replace(/^---\n[\s\S]*?\n---\n?/, '').split('\n').find(l => l.trim()) || '';
        const titleHtml = title && !/^#\s/.test(first.trim()) ? `<h1>${esc(title)}</h1>` : '';
        $('#preview-content').innerHTML = titleHtml + Markdown.parse(body);
    },

    // ══════════════════════════════
    //  SIDEBAR
    // ══════════════════════════════
    renderSidebar() {
        this.renderFolderList();
        this.renderNoteList();
    },

    renderFolderList() {
        const container = $('#folder-list');
        const counts = {};
        AppState.notes.forEach(n => { counts[n.folder] = (counts[n.folder] || 0) + 1; });

        let html = `
      <div class="folder-item ${!AppState.activeFolder ? 'active' : ''}" onclick="App.selectFolder(null)">
        <i class="fa-solid fa-folder-open folder-icon"></i>
        <span class="folder-name">${_t('sidebar.allNotes')}</span>
        <span class="folder-count">${AppState.notes.length}</span>
      </div>`;

        AppState.folders.forEach(f => {
            html += `
        <div class="folder-item ${AppState.activeFolder === f.name ? 'active' : ''}"
             onclick="App.selectFolder('${esc(f.name)}')"
             oncontextmenu="App.showFolderContextMenu(event, '${esc(f.name)}')"
             ondragover="App.onFolderDragOver(event)"
             ondragenter="App.onFolderDragEnter(event, this)"
             ondragleave="App.onFolderDragLeave(event, this)"
             ondrop="App.onFolderDrop(event, '${esc(f.name)}')">
          <i class="fa-solid fa-folder folder-icon" style="color:${f.color || '#e67e22'};${f.hiddenInGraph ? 'opacity:0.4;' : ''}"></i>
          <span class="folder-name" style="${f.hiddenInGraph ? 'opacity:0.45;' : ''}">${esc(f.name)}</span>
          ${f.hiddenInGraph ? '<i class="fa-solid fa-eye-slash" style="margin-left:auto;font-size:10px;opacity:0.4;"></i>' : ''}
          <span class="folder-count">${counts[f.name] || 0}</span>
        </div>`;
        });

        container.innerHTML = html;
    },

    renderNoteList() {
        const container = $('#note-list');
        let notes = [...AppState.notes];

        if (AppState.activeFolder) notes = notes.filter(n => n.folder === AppState.activeFolder);

        if (AppState.searchQuery) {
            const q = trLower(AppState.searchQuery.trim());
            if (/^#\S/.test(q)) {
                // "#proje" → bu etiketi (veya proje/alt etiketlerini) taşıyan notlar
                const t = q.slice(1);
                notes = notes.filter(n => noteTags(n).some(x => x.startsWith(t)));
            } else {
                notes = notes.filter(n =>
                    trLower(n.title).includes(q) ||
                    trLower(n.content).includes(q) ||
                    noteTags(n).some(t => trLower(t).includes(q))
                );
            }
        }

        // Sort newest-first, pinned at top
        notes.sort((a, b) => {
            if (a.pinned && !b.pinned) return -1;
            if (!a.pinned && b.pinned) return 1;
            return new Date(b.updatedAt) - new Date(a.updatedAt);
        });

        if (!notes.length) {
            container.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:13px;font-style:italic;">
        ${AppState.searchQuery ? _t('sidebar.noResults') : _t('sidebar.noNotes')}</div>`;
            return;
        }

        container.innerHTML = notes.map(n => `
      <div class="note-item ${n.id === AppState.activeNoteId ? 'active' : ''}"
           draggable="true"
           onclick="App.openNote('${n.id}')"
           oncontextmenu="App.showNoteContextMenu(event, '${n.id}')"
           ondragstart="App.onNoteDragStart(event, '${n.id}')"
           ondragend="App.onNoteDragEnd(event)">
        <div class="note-title-row">
          ${n.pinned ? '<i class="fa-solid fa-thumbtack note-pin-icon"></i>' : ''}
          <span class="note-item-title">${esc(n.title)}</span>
        </div>
        <span class="note-item-preview">${esc(Markdown.extractPreview(n.content))}</span>
        <div class="note-item-meta">
          <span class="note-item-date">${formatDate(n.updatedAt)}</span>
          <div class="note-item-tags">
            ${noteTags(n).slice(0, 2).map(t => `<span class="note-item-tag">#${esc(t)}</span>`).join('')}
          </div>
        </div>
      </div>`).join('');
    },

    // ══════════════════════════════
    //  NOTES
    // ══════════════════════════════
    // Bekleyen otomatik kaydı hemen yaz (not değişmeden ÖNCE çağrılmalı)
    flushPendingSave() {
        clearTimeout(this._autoSaveTimer);
        this._autoSaveTimer = null;
        if (AppState.unsavedChanges) this.saveCurrentNote();
    },

    cancelPendingSave() {
        clearTimeout(this._autoSaveTimer);
        this._autoSaveTimer = null;
        AppState.unsavedChanges = false;
    },

    openNote(id, { fromHistory = false } = {}) {
        const note = AppState.notes.find(n => n.id === id);
        if (!note) return;
        if (id !== AppState.activeNoteId) this.flushPendingSave();

        if (!fromHistory) this.pushHistory(id);
        AppState.activeNoteId = id;
        AppState.unsavedChanges = false;

        // Mobilde sidebar'ı kapat
        if (window.innerWidth <= 768 && AppState.sidebarVisible) this.toggleSidebar();

        // İçeriği ÖNCE yükle, sonra view'ı geçir (preview eski içerikle render olmaz)
        const fromGraph = AppState.viewMode === 'graph';
        this.showEditor(note);
        if (fromGraph) this.setViewMode('preview');

        this.renderNoteList();
        this.updateStatusBar();
        this.updateNavButtons();
        this.rememberLastNote();
    },

    // ══════════════════════════════
    //  GERİ / İLERİ GEZİNME
    // ══════════════════════════════
    pushHistory(id) {
        const h = AppState.navHistory;
        if (h[AppState.navIndex] === id) return;
        h.splice(AppState.navIndex + 1);          // ileri geçmişi at
        h.push(id);
        if (h.length > 100) h.shift();
        AppState.navIndex = h.length - 1;
    },

    // dir: -1 geri, +1 ileri. Silinmiş notları atlar.
    _navigate(dir) {
        const h = AppState.navHistory;
        for (let i = AppState.navIndex + dir; i >= 0 && i < h.length; i += dir) {
            if (h[i] !== AppState.activeNoteId && AppState.notes.some(n => n.id === h[i])) {
                AppState.navIndex = i;
                this.openNote(h[i], { fromHistory: true });
                return true;
            }
        }
        return false;
    },

    goBack() { return this._navigate(-1); },
    goForward() { return this._navigate(1); },

    _canNavigate(dir) {
        const h = AppState.navHistory;
        for (let i = AppState.navIndex + dir; i >= 0 && i < h.length; i += dir) {
            if (h[i] !== AppState.activeNoteId && AppState.notes.some(n => n.id === h[i])) return true;
        }
        return false;
    },

    updateNavButtons() {
        const back = $('#btn-nav-back'), fwd = $('#btn-nav-forward');
        if (back) back.disabled = !this._canNavigate(-1);
        if (fwd) fwd.disabled = !this._canNavigate(1);
    },

    // Son açık not ve görünüm: sayfa yenilenince geri gelsin
    rememberLastNote() {
        try {
            localStorage.setItem('lamwire_last', JSON.stringify({ id: AppState.activeNoteId, mode: AppState.viewMode }));
        } catch (e) { /* depolama doluysa önemli değil */ }
    },

    restoreLastNote() {
        try {
            const last = JSON.parse(localStorage.getItem('lamwire_last') || 'null');
            if (!last || !last.id || !AppState.notes.some(n => n.id === last.id)) return false;
            const mode = ['edit', 'preview', 'split'].includes(last.mode) ? last.mode : 'preview';
            this.setViewMode(mode);
            this.openNote(last.id);
            return true;
        } catch (e) { return false; }
    },

    // ══════════════════════════════
    //  [[ BAĞLANTI ÖNERİSİ
    // ══════════════════════════════
    _linkQuery(cm) {
        const cur = cm.getCursor();
        const m = cm.getLine(cur.line).slice(0, cur.ch).match(/\[\[([^\[\]|#\n]*)$/);
        return m ? { cur, typed: m[1] } : null;
    },

    maybeShowLinkHint(cm) {
        if (!cm.showHint || (cm.state.completionActive)) return;
        if (!this._linkQuery(cm)) return;
        cm.showHint({
            hint: (c) => this.linkHint(c),
            completeSingle: false,
            closeCharacters: /[\]\n]/,   // boşluk öneriyi kapatmasın: başlıklar çok kelimeli
        });
    },

    linkHint(cm) {
        const lq = this._linkQuery(cm);
        if (!lq) return null;
        const { cur, typed } = lq;
        const line = cm.getLine(cur.line);
        const q = trLower(typed.trim());
        const hasClose = line.slice(cur.ch).startsWith(']]');
        const from = CodeMirror.Pos(cur.line, cur.ch - typed.length);
        const to = CodeMirror.Pos(cur.line, cur.ch + (hasClose ? 2 : 0));

        const ranked = AppState.notes
            .filter(n => n.id !== AppState.activeNoteId)
            .map(n => {
                const t = trLower(n.title);
                const score = !q ? 1 : t.startsWith(q) ? 0 : t.includes(q) ? 1 : -1;
                return { n, score };
            })
            .filter(x => x.score >= 0)
            .sort((a, b) => a.score - b.score || new Date(b.n.updatedAt) - new Date(a.n.updatedAt))
            .slice(0, 10);

        const list = ranked.map(({ n }) => ({
            text: n.title + ']]',
            render: (el) => {
                el.innerHTML = `<span class="hint-title">${esc(n.title)}</span><span class="hint-folder">${esc(n.folder)}</span>`;
            },
        }));
        const clean = typed.trim();
        if (clean && !WikiLinks.find(clean)) {
            list.push({
                text: clean + ']]',
                render: (el) => {
                    el.innerHTML = `<span class="hint-title hint-new"><i class="fa-solid fa-plus"></i> "${esc(clean)}"</span><span class="hint-folder">${_t('hint.newNote')}</span>`;
                },
            });
        }
        return list.length ? { list, from, to } : null;
    },

    // Sidebar aramasını "#etiket" ile doldurur
    searchTag(tag) {
        const input = $('#search-input');
        input.value = '#' + tag;
        AppState.searchQuery = input.value;
        this.renderNoteList();
        if (!AppState.sidebarVisible) this.toggleSidebar();
        Toast.show(_t('tag.listed', { tag }), 'info');
    },

    openNoteByTitle(title) {
        const clean = String(title || '').trim();
        if (!clean) return;
        const note = WikiLinks.find(clean);
        if (note) { this.openNote(note.id); return; }
        // Obsidian gibi: olmayan nota giden bağlantı tıklanınca not oluşturulur
        const current = AppState.notes.find(n => n.id === AppState.activeNoteId);
        this.createNewNote(current?.folder, clean);
    },

    showEditor(note) {
        $('#editor-title').value = note.title;
        Editor.setValue(note.content); // marks anında temizlenir (setValue içinde)
        $('#meta-date').textContent = formatDate(note.updatedAt);
        this.populateFolderSelect(note.folder);
        this.renderTags(note.tags || []);
        this.updateToolbarState();
        $('#toolbar-title').textContent = note.title;
        this.renderBacklinks();
        this.renderLocalGraph();

        const editorPane = $('#editor-pane');
        const previewPane = $('#preview-pane');
        const emptyState = $('#empty-state');
        emptyState.style.display = 'none';

        if (AppState.viewMode === 'edit') {
            editorPane.style.display = 'flex';
            previewPane.classList.remove('visible');
            requestAnimationFrame(() => { Editor.refresh(); Editor.foldImages(); });
        } else if (AppState.viewMode === 'preview') {
            editorPane.style.display = 'none';
            previewPane.classList.add('visible');
            this.renderPreview();
        } else if (AppState.viewMode === 'split') {
            editorPane.style.display = 'flex';
            previewPane.classList.add('visible');
            this.renderPreview();
            requestAnimationFrame(() => { Editor.refresh(); Editor.foldImages(); });
        }
    },

    populateFolderSelect(currentFolder) {
        const select = $('#meta-folder-select');
        select.innerHTML = AppState.folders
            .map(f => `<option value="${esc(f.name)}" ${f.name === currentFolder ? 'selected' : ''}>${esc(f.name)}</option>`)
            .join('');
    },

    changeCurrentNoteFolder(newFolder) {
        if (!AppState.activeNoteId) return;
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note || note.folder === newFolder) return;
        note.folder = newFolder;
        note.updatedAt = now();
        DB.save();
        this.renderSidebar();
        Toast.show(_t('note.moved', { folder: newFolder }), 'success');
    },

    createNewNote(folder, title = _t('note.new')) {
        this.flushPendingSave();
        const target = folder || AppState.activeFolder || (AppState.folders[0]?.name) || _t('folder.default');

        if (!AppState.folders.find(f => f.name === target)) {
            AppState.folders.push({ name: target, color: '#e67e22' });
        }

        const note = {
            id: genId(),
            title,
            content: '',
            folder: target,
            tags: [],
            createdAt: now(),
            updatedAt: now(),
            pinned: false,
        };

        AppState.notes.unshift(note);
        DB.save();
        this.renderSidebar();
        this.updateStats();

        // Önizleme/graph modunda başlık alanı gizli: düzenlemeye geç
        if (AppState.viewMode !== 'edit' && AppState.viewMode !== 'split') this.setViewMode('edit');
        this.openNote(note.id);
        Toast.show(title === _t('note.new') ? _t('note.created') : _t('note.createdNamed', { title }), 'success');

        setTimeout(() => {
            if (title === _t('note.new')) { const t = $('#editor-title'); t.focus(); t.select(); }
            else Editor.focus();
        }, 100);
    },

    saveCurrentNote() {
        if (!AppState.activeNoteId) return;
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) return;

        clearTimeout(this._autoSaveTimer);
        this._autoSaveTimer = null;

        const oldTitle = note.title;
        // Başlık geçici olarak boşken bağlantıları "İsimsiz Not"a çevirme: eski başlık kalsın
        note.title = $('#editor-title').value.trim() || oldTitle || _t('note.untitled');
        note.content = Editor.getValue();
        note.updatedAt = now();

        if (note.title !== oldTitle) {
            const dup = AppState.notes.find(n => n.id !== note.id && trLower(n.title) === trLower(note.title));
            if (dup) Toast.show(_t('note.duplicateTitle', { title: note.title }), 'error', 4000);
        }

        const updatedCount = this.updateLinksForRename(oldTitle, note.title);
        if (updatedCount > 0) {
            Toast.show(_t('note.linksUpdated', { n: updatedCount }), 'info');
        }

        AppState.unsavedChanges = false;
        DB.save();
        const tagKey = noteTags(note).join('|');
        if (tagKey !== this._lastTagKey) {
            this._lastTagKey = tagKey;
            this.renderTags(note.tags || []);
            TagDB.syncFromNotes();
            this.updateStats();
            this.renderLocalGraph();
        }
        this.renderNoteList();
        this.updateStatusBar();
        this.renderBacklinks();
        $('#toolbar-title').textContent = note.title;
    },

    deleteCurrentNote() {
        if (!AppState.activeNoteId) return;
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note || !confirm(_t('note.deleteConfirm', { title: note.title }))) return;
        this.cancelPendingSave();

        AppState.notes = AppState.notes.filter(n => n.id !== AppState.activeNoteId);
        AppState.activeNoteId = null;
        DB.save();
        this.renderSidebar();
        this.updateStats();
        this.setViewMode(AppState.viewMode);
        Toast.show(_t('note.deleted'), 'info');
    },

    deleteNote(id) {
        const note = AppState.notes.find(n => n.id === id);
        if (!note || !confirm(_t('note.deleteConfirm', { title: note.title }))) return;
        if (AppState.activeNoteId === id) this.cancelPendingSave();
        AppState.notes = AppState.notes.filter(n => n.id !== id);
        if (AppState.activeNoteId === id) { AppState.activeNoteId = null; this.setViewMode(AppState.viewMode); }
        DB.save(); this.renderSidebar(); this.updateStats();
        Toast.show(_t('note.deleted'), 'info');
    },

    duplicateNote(id) {
        const note = AppState.notes.find(n => n.id === id);
        if (!note) return;
        const dup = { ...note, id: genId(), title: note.title + _t('note.copySuffix'), createdAt: now(), updatedAt: now(), pinned: false, tags: [...(note.tags || [])] };
        AppState.notes.push(dup);
        DB.save(); this.renderSidebar(); this.openNote(dup.id);
        Toast.show(_t('note.duplicated'), 'success');
    },

    togglePinCurrentNote() {
        if (!AppState.activeNoteId) return;
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) return;
        note.pinned = !note.pinned;
        DB.save(); this.renderNoteList();
        Toast.show(note.pinned ? _t('note.pinned') : _t('note.unpinned'), 'info');
    },

    togglePinNote(id) {
        const note = AppState.notes.find(n => n.id === id);
        if (!note) return;
        note.pinned = !note.pinned;
        DB.save(); this.renderNoteList();
    },

    moveNoteToFolder(id, folder) {
        const note = AppState.notes.find(n => n.id === id);
        if (!note) return;
        note.folder = folder; note.updatedAt = now();
        DB.save(); this.renderSidebar();
        if (AppState.activeNoteId === id) this.populateFolderSelect(folder);
        Toast.show(_t('note.moved', { folder }), 'success');
    },

    // ══════════════════════════════
    //  FOLDERS — modal-based
    // ══════════════════════════════
    selectFolder(name) {
        AppState.activeFolder = name;
        this.renderFolderList();
        this.renderNoteList();
    },

    showCreateFolderModal() {
        Modal.open({
            title: '<i class="fa-solid fa-folder-plus"></i> ' + _t('folder.newTitle'),
            body: `
        <div class="form-group">
          <label class="form-label">${_t('folder.nameLabel')}</label>
          <input type="text" class="form-input" id="modal-folder-name"
                 placeholder="${_t('folder.namePlaceholder')}" autocomplete="off">
          <div class="form-help">${_t('folder.nameHelp')}</div>
        </div>
      `,
            footer: `
        <button class="btn btn-secondary" onclick="Modal.close()">
          <i class="fa-solid fa-xmark"></i> ${_t('common.cancel')}
        </button>
        <button class="btn btn-primary" onclick="Modal.confirm()">
          <i class="fa-solid fa-plus"></i> ${_t('common.create')}
        </button>
      `,
            onConfirm: () => this.confirmCreateFolder(),
        });
        setTimeout(() => {
            const inp = $('#modal-folder-name');
            if (inp) {
                inp.focus();
                inp.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') Modal.confirm();
                });
            }
        }, 100);
    },

    confirmCreateFolder() {
        const input = $('#modal-folder-name');
        if (!input) return false;
        const name = input.value.trim();

        if (!name) {
            Toast.show(_t('folder.nameRequired'), 'error');
            input.focus();
            return false;
        }
        if (AppState.folders.find(f => f.name === name)) {
            Toast.show(_t('folder.exists'), 'error');
            return false;
        }

        AppState.folders.push({ name, color: '#e67e22' });
        DB.save();
        this.renderFolderList();
        this.updateStats();
        Toast.show(_t('folder.created', { name }), 'success');
        return true; // close modal
    },

    showRenameFolderModal(oldName) {
        Modal.open({
            title: '<i class="fa-solid fa-pen-to-square"></i> ' + _t('folder.renameTitle'),
            body: `
        <div class="form-group">
          <label class="form-label">${_t('folder.renameLabel')}</label>
          <input type="text" class="form-input" id="modal-folder-rename" value="${esc(oldName)}" autocomplete="off">
        </div>
      `,
            footer: `
        <button class="btn btn-secondary" onclick="Modal.close()">${_t('common.cancel')}</button>
        <button class="btn btn-primary" onclick="Modal.confirm()">${_t('common.save')}</button>
      `,
            onConfirm: () => this.confirmRenameFolder(oldName),
        });
        setTimeout(() => {
            const inp = $('#modal-folder-rename');
            if (inp) {
                inp.focus(); inp.select();
                inp.addEventListener('keydown', e => { if (e.key === 'Enter') Modal.confirm(); });
            }
        }, 100);
    },

    confirmRenameFolder(oldName) {
        const input = $('#modal-folder-rename');
        if (!input) return false;
        const newName = input.value.trim();
        if (!newName) { Toast.show(_t('folder.nameRequired'), 'error'); return false; }
        if (newName === oldName) return true;
        if (AppState.folders.find(f => f.name === newName)) {
            Toast.show(_t('folder.exists'), 'error'); return false;
        }
        const folder = AppState.folders.find(f => f.name === oldName);
        if (folder) folder.name = newName;
        AppState.notes.forEach(n => { if (n.folder === oldName) n.folder = newName; });
        if (AppState.activeFolder === oldName) AppState.activeFolder = newName;
        DB.save(); this.renderSidebar();
        if (AppState.activeNoteId) {
            const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
            if (note) this.populateFolderSelect(note.folder);
        }
        Toast.show(_t('folder.renamed'), 'success');
        return true;
    },

    moveFolderUp(name) {
        this.closeContextMenu();
        const idx = AppState.folders.findIndex(f => f.name === name);
        if (idx <= 0) return;
        [AppState.folders[idx - 1], AppState.folders[idx]] = [AppState.folders[idx], AppState.folders[idx - 1]];
        DB.save(); this.renderSidebar();
    },

    moveFolderDown(name) {
        this.closeContextMenu();
        const idx = AppState.folders.findIndex(f => f.name === name);
        if (idx < 0 || idx >= AppState.folders.length - 1) return;
        [AppState.folders[idx], AppState.folders[idx + 1]] = [AppState.folders[idx + 1], AppState.folders[idx]];
        DB.save(); this.renderSidebar();
    },

    toggleFolderGraphVisibility(name) {
        this.closeContextMenu();
        const folder = AppState.folders.find(f => f.name === name);
        if (!folder) return;
        folder.hiddenInGraph = !folder.hiddenInGraph;
        DB.save();
        this.renderSidebar();
        if (AppState.viewMode === 'graph') Graph.refresh();
        Toast.show(
            folder.hiddenInGraph
                ? _t('folder.hidden', { name })
                : _t('folder.shown', { name }),
            'info'
        );
    },

    setFolderColor(name) {
        this.closeContextMenu();
        const folder  = AppState.folders.find(f => f.name === name);
        const current = folder?.color || '#e67e22';
        Modal.open({
            title: `<i class="fa-solid fa-palette" style="color:${current};margin-right:8px;"></i> ${_t('folder.colorTitle', { name: esc(name) })}`,
            body: `
                <div style="display:flex;flex-direction:column;gap:14px;">
                    <p style="color:var(--text-secondary);font-size:13px;line-height:1.5;">
                        ${_t('folder.colorHelp')}
                    </p>
                    <div style="display:flex;align-items:center;gap:10px;">
                        <div id="folder-color-preview" style="width:34px;height:34px;border-radius:8px;background:${current};border:2px solid var(--border-primary);flex-shrink:0;transition:background 150ms;"></div>
                        <input type="text" id="folder-color-input" class="modal-input"
                               value="${current}" placeholder="#e67e22" spellcheck="false"
                               style="font-family:var(--font-mono);flex:1;letter-spacing:1px;">
                    </div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                        ${['#e67e22','#e74c3c','#e91e63','#9b59b6','#3498db','#1abc9c','#27ae60','#53FC18','#f1c40f','#f5f0e8','#95a5a6']
                            .map(c => `<button onclick="document.getElementById('folder-color-input').value='${c}';document.getElementById('folder-color-preview').style.background='${c}';" style="width:24px;height:24px;border-radius:50%;background:${c};border:2px solid transparent;cursor:pointer;transition:transform 100ms;" onmouseover="this.style.transform='scale(1.2)'" onmouseout="this.style.transform='scale(1)'"></button>`).join('')}
                    </div>
                </div>`,
            onConfirm: () => this.applyFolderColor(name)
        });
        setTimeout(() => {
            const inp  = document.getElementById('folder-color-input');
            const prev = document.getElementById('folder-color-preview');
            if (inp && prev) {
                inp.addEventListener('input', () => {
                    const v = inp.value.trim();
                    if (/^#[0-9a-fA-F]{3,8}$/.test(v)) prev.style.background = v;
                });
                inp.focus(); inp.select();
            }
        }, 80);
    },

    applyFolderColor(name) {
        const inp = document.getElementById('folder-color-input');
        if (!inp) return false;
        const color = inp.value.trim();
        if (!/^#[0-9a-fA-F]{3,8}$/.test(color)) {
            Toast.show(_t('folder.colorInvalid'), 'error');
            return false;
        }
        const folder = AppState.folders.find(f => f.name === name);
        if (folder) folder.color = color;
        DB.save(); this.renderSidebar();
        Toast.show(_t('folder.colorUpdated'), 'success');
    },

    deleteFolder(name) {
        if (!confirm(_t('folder.deleteConfirm', { name }))) return;
        const fallback = AppState.folders.find(f => f.name !== name)?.name || _t('folder.default');
        if (!AppState.folders.find(f => f.name === fallback) && fallback === _t('folder.default')) {
            AppState.folders.push({ name: _t('folder.default'), color: '#e67e22' });
        }
        AppState.notes.forEach(n => { if (n.folder === name) n.folder = fallback; });
        AppState.folders = AppState.folders.filter(f => f.name !== name);
        if (AppState.activeFolder === name) AppState.activeFolder = null;
        DB.save(); this.renderSidebar(); this.updateStats();
        Toast.show(_t('folder.deleted'), 'info');
    },

    // ══════════════════════════════
    //  TAGS — modal picker
    // ══════════════════════════════
    renderTags(tags) {
        const c = $('#tag-container');
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        const inline = note ? InlineTags.extract(note.content).filter(t => !(tags || []).includes(t)) : [];
        c.innerHTML = (tags || []).map(t =>
            `<span class="tag-badge">#${esc(t)}<i class="fa-solid fa-xmark tag-remove" onclick="App.removeTag('${esc(t)}')"></i></span>`
        ).join('') + inline.map(t =>
            `<span class="tag-badge inline" title="${esc(_t('tag.inlineTitle'))}">#${esc(t)}</span>`
        ).join('') + `
      <button class="tag-add-btn" onclick="App.showTagPickerModal()">
        <i class="fa-solid fa-plus"></i> ${_t('tag.add')}
      </button>
    `;
    },

    showTagPickerModal() {
        if (!AppState.activeNoteId) return;
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) return;

        Modal.open({
            title: '<i class="fa-solid fa-tags"></i> ' + _t('tag.pickerTitle'),
            size: 'md',
            body: `
        <div class="form-group">
          <input type="text" class="form-input" id="tag-picker-input"
                 placeholder="${_t('tag.pickerPlaceholder')}" autocomplete="off">
          <div class="form-help">${_t('tag.pickerHelp')}</div>
        </div>
        <div class="tag-picker-section">
          <div class="tag-picker-section-title">
            ${_t('tag.onNote')} (<span id="tag-picker-selected-count">${(note.tags || []).length}</span>)
          </div>
          <div class="tag-picker-list" id="tag-picker-selected"></div>
        </div>
        <div class="tag-picker-section">
          <div class="tag-picker-section-title">${_t('tag.all')}</div>
          <div class="tag-picker-list" id="tag-picker-all"></div>
        </div>
      `,
            footer: `
        <button class="btn btn-secondary" onclick="Modal.close()">
          <i class="fa-solid fa-check"></i> ${_t('common.close')}
        </button>
      `,
            onConfirm: () => true,
        });

        this.renderTagPickerSelected();
        this.renderTagPickerAll('');

        setTimeout(() => {
            const inp = $('#tag-picker-input');
            if (inp) {
                inp.focus();
                inp.addEventListener('input', (e) => this.renderTagPickerAll(e.target.value));
                inp.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        const q = e.target.value.trim();
                        if (!q) return;
                        this.addNoteTag(q);
                        e.target.value = '';
                        this.renderTagPickerAll('');
                    }
                });
            }
        }, 80);
    },

    renderTagPickerSelected() {
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) return;
        const container = $('#tag-picker-selected');
        if (!container) return;
        if (!(note.tags || []).length) {
            container.innerHTML = `<span class="tag-picker-empty">${_t('tag.none')}</span>`;
        } else {
            container.innerHTML = note.tags.map(t =>
                `<span class="tag-chip selected" onclick="App.toggleNoteTag('${esc(t)}')">
          #${esc(t)} <i class="fa-solid fa-xmark"></i>
        </span>`
            ).join('');
        }
        const countEl = $('#tag-picker-selected-count');
        if (countEl) countEl.textContent = (note.tags || []).length;
    },

    renderTagPickerAll(filter) {
        const container = $('#tag-picker-all');
        if (!container) return;
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) return;

        const q = trLower(filter || '').trim();
        const all = TagDB.getAllTagsWithCount().filter(t => !q || trLower(t.name).includes(q));

        if (!all.length && q) {
            const cleanQ = q.replace(/^#/, '');
            container.innerHTML = `
        <div class="tag-create-hint" onclick="App.toggleNoteTag('${esc(cleanQ)}'); $('#tag-picker-input').value=''; App.renderTagPickerAll('');">
          <i class="fa-solid fa-plus"></i>
          <span>${_t('tag.createHint', { tag: esc(cleanQ) })}</span>
        </div>`;
            return;
        }

        if (!all.length) {
            container.innerHTML = `<span class="tag-picker-empty">${_t('tag.noneAtAll')}</span>`;
            return;
        }

        container.innerHTML = all.map(t => {
            const selected = (note.tags || []).includes(t.name);
            return `<span class="tag-chip ${selected ? 'selected' : ''}" onclick="App.toggleNoteTag('${esc(t.name)}')">
        #${esc(t.name)} <span class="tag-count">${t.count}</span>
      </span>`;
        }).join('');
    },

    // Yazarak eklenen etiket: varsa kaldırmaz, sadece bildirir
    addNoteTag(tagName) {
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) return;
        const clean = normalizeTag(tagName);
        if (!clean) return;
        if ((note.tags || []).includes(clean)) { Toast.show(_t('tag.already', { tag: clean }), 'info'); return; }
        this.toggleNoteTag(clean);
    },

    toggleNoteTag(tagName) {
        if (!AppState.activeNoteId) return;
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) return;
        const clean = trLower(tagName).replace(/^#/, '').trim();
        if (!clean) return;

        note.tags = note.tags || [];
        if (note.tags.includes(clean)) {
            note.tags = note.tags.filter(t => t !== clean);
        } else {
            note.tags.push(clean);
            if (!TagDB.tags.find(t => t.name === clean)) TagDB.addTag(clean);
        }
        note.updatedAt = now();
        DB.save();
        this.renderTags(note.tags);
        this.renderNoteList();
        this.updateStats();
        this.renderLocalGraph();

        // refresh picker if open
        if (Modal._isOpen) {
            this.renderTagPickerSelected();
            const inp = $('#tag-picker-input');
            this.renderTagPickerAll(inp ? inp.value : '');
        }
    },

    removeTag(tag) {
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) return;
        note.tags = (note.tags || []).filter(t => t !== tag);
        note.updatedAt = now();
        DB.save();
        this.renderTags(note.tags);
        this.renderNoteList();
        this.updateStats();
        this.renderLocalGraph();
    },

    // ══════════════════════════════
    //  SIDEBAR TOGGLE
    // ══════════════════════════════
    toggleSidebar() {
        AppState.sidebarVisible = !AppState.sidebarVisible;
        $('.sidebar').classList.toggle('collapsed', !AppState.sidebarVisible);
        const overlay = $('#sidebar-overlay');
        if (overlay) overlay.classList.toggle('visible', AppState.sidebarVisible && window.innerWidth <= 768);
        if (AppState.viewMode === 'graph') {
            setTimeout(() => {
                if (Graph.container && Graph.svg) {
                    Graph.updateDimensions();
                    Graph.resize();
                }
            }, 380);
        }
    },

    // ══════════════════════════════
    //  COMMAND PALETTE
    // ══════════════════════════════
    toggleCommandPalette() {
        AppState.commandPaletteOpen ? this.closeCommandPalette() : this.openCommandPalette();
    },

    openCommandPalette() {
        AppState.commandPaletteOpen = true;
        $('#command-palette-overlay').classList.add('visible');
        const input = $('#command-input');
        input.value = '';
        this.renderCommandResults('');
        input.focus();
        requestAnimationFrame(() => input.focus());
    },

    closeCommandPalette() {
        AppState.commandPaletteOpen = false;
        $('#command-palette-overlay').classList.remove('visible');
    },

    renderCommandResults(query) {
        const container = $('#command-results');
        let items = [];
        const q = trLower(query.trim());

        AppState.notes.filter(n =>
            trLower(n.title).includes(q) || trLower(n.content).includes(q)
        ).slice(0, 6).forEach(n => {
            items.push({
                icon: n.pinned ? 'fa-thumbtack' : 'fa-file-lines', title: n.title, desc: n.folder,
                action: () => { this.openNote(n.id); this.closeCommandPalette(); }
            });
        });

        const cmds = [
            { match: 'new note yeni not', icon: 'fa-plus', title: _t('cmd.newNote'), desc: _t('cmd.newNote.d'), key: 'Ctrl+N', action: () => { this.createNewNote(); this.closeCommandPalette(); } },
            { match: 'daily note today günlük not bugün', icon: 'fa-calendar-day', title: _t('cmd.daily'), desc: _t('cmd.daily.d'), key: 'Ctrl+D', action: () => { this.openDailyNote(); this.closeCommandPalette(); } },
            { match: 'properties frontmatter add özellik ekle', icon: 'fa-sliders', title: _t('cmd.props'), desc: _t('cmd.props.d'), action: () => { this.insertFrontmatter(); this.closeCommandPalette(); } },
            { match: 'appearance settings theme color accent font size width language görünüm ayarlar tema renk vurgu yazı tipi boyut genişlik dil', icon: 'fa-sliders', title: _t('cmd.appearance'), desc: _t('cmd.appearance.d'), key: 'Ctrl+,', action: () => { this.closeCommandPalette(); this.showAppearanceModal(); } },
            { match: 'cloud sync account login sign in password server bulut senkron hesap giriş parola sunucu', icon: 'fa-cloud', title: _t('cmd.cloud'), desc: _t('cmd.cloud.d'), action: () => { this.closeCommandPalette(); Sync.openModal(); } },
            { match: 'source mode live preview markdown raw editor kaynak modu canlı önizleme ham editör', icon: 'fa-code', title: Appearance.state.editorMode === 'live' ? _t('cmd.toSource') : _t('cmd.toLive'), desc: _t('cmd.source.d'), action: () => { this.closeCommandPalette(); Appearance.set('editorMode', Appearance.state.editorMode === 'live' ? 'source' : 'live'); Toast.show(Appearance.state.editorMode === 'live' ? _t('cmd.liveToast') : _t('cmd.sourceToast'), 'info'); } },
            { match: 'split view side by side bölünmüş görünüm yan yana önizleme', icon: 'fa-table-columns', title: _t('cmd.split'), desc: _t('cmd.split.d'), action: () => { this.setViewMode('split'); this.closeCommandPalette(); } },
            { match: 'focus mode zen distraction free writing odak modu dikkat sade yazma', icon: 'fa-expand', title: _t('cmd.focus'), desc: _t('cmd.focus.d'), key: 'Ctrl+Shift+F', action: () => { this.closeCommandPalette(); this.toggleFocusMode(); } },
            { match: 'back previous note geri git önceki not', icon: 'fa-arrow-left', title: _t('cmd.back'), desc: _t('cmd.back.d'), key: 'Alt+←', action: () => { this.closeCommandPalette(); this.goBack(); } },
            { match: 'forward next note ileri git sonraki not', icon: 'fa-arrow-right', title: _t('cmd.forward'), desc: _t('cmd.forward.d'), key: 'Alt+→', action: () => { this.closeCommandPalette(); this.goForward(); } },
            { match: 'new folder yeni klasör', icon: 'fa-folder-plus', title: _t('cmd.newFolder'), desc: _t('cmd.newFolder.d'), action: () => { this.closeCommandPalette(); this.showCreateFolderModal(); } },
            { match: 'graph view connections grafik bağlantı', icon: 'fa-diagram-project', title: _t('cmd.graph'), desc: _t('cmd.graph.d'), key: 'Ctrl+G', action: () => { this.setViewMode('graph'); this.closeCommandPalette(); } },
            { match: 'tags manage etiket', icon: 'fa-tags', title: _t('cmd.tags'), desc: _t('cmd.tags.d'), action: () => { this.closeCommandPalette(); this.showTagPickerModal(); } },
            { match: 'export backup download dışa aktar yedek', icon: 'fa-download', title: _t('cmd.export'), desc: _t('cmd.export.d'), action: () => { DB.exportJSON(); this.closeCommandPalette(); } },
            { match: 'import restore backup load içe aktar yedek yükle geri yükle', icon: 'fa-upload', title: _t('cmd.import'), desc: _t('cmd.import.d'), action: () => { this.closeCommandPalette(); $('#import-file-input').click(); } },
            { match: 'reset data cache sıfırla önbellek', icon: 'fa-arrows-rotate', title: _t('cmd.reset'), desc: _t('cmd.reset.d'), action: () => { this.resetData(); this.closeCommandPalette(); } },
        ];

        cmds.forEach(c => {
            if (!q || c.match.includes(q) || trLower(c.title).includes(q)) {
                items.push({ icon: c.icon, title: c.title, desc: c.desc, shortcut: c.key, action: c.action });
            }
        });

        container.innerHTML = items.map((item, i) => `
      <div class="command-item ${i === 0 ? 'selected' : ''}" data-index="${i}">
        <i class="fa-solid ${item.icon} command-item-icon"></i>
        <div class="command-item-info">
          <div class="command-item-title">${esc(item.title)}</div>
          <div class="command-item-desc">${esc(item.desc)}</div>
        </div>
        ${item.shortcut ? `<span class="command-item-shortcut">${esc(item.shortcut)}</span>` : ''}
      </div>`).join('');

        this._commandActions = items.map(i => i.action);
        this._commandIdx = 0;

        $$('.command-item', container).forEach((el, i) => {
            el.addEventListener('click', () => { if (this._commandActions[i]) this._commandActions[i](); });
            el.addEventListener('mouseenter', () => {
                $$('.command-item', container).forEach(e => e.classList.remove('selected'));
                el.classList.add('selected'); this._commandIdx = i;
            });
        });
    },

    filterCommandResults(q) { this.renderCommandResults(q); },

    navigateCommand(dir) {
        const items = $$('#command-results .command-item');
        if (!items.length) return;
        items[this._commandIdx]?.classList.remove('selected');
        this._commandIdx = (this._commandIdx + dir + items.length) % items.length;
        items[this._commandIdx]?.classList.add('selected');
        items[this._commandIdx]?.scrollIntoView({ block: 'nearest' });
    },

    executeSelectedCommand() {
        if (this._commandActions?.[this._commandIdx]) this._commandActions[this._commandIdx]();
    },

    // ══════════════════════════════
    //  CONTEXT MENUS
    // ══════════════════════════════
    showNoteContextMenu(e, noteId) {
        e.preventDefault(); e.stopPropagation();
        const menu = $('#context-menu');
        const note = AppState.notes.find(n => n.id === noteId);
        if (!note) return;

        const folderOpts = AppState.folders
            .filter(f => f.name !== note.folder)
            .map(f => `<div class="context-menu-item" onclick="App.moveNoteToFolder('${noteId}','${esc(f.name)}')"><i class="fa-solid fa-folder"></i> ${_t('ctx.moveTo', { folder: esc(f.name) })}</div>`)
            .join('');

        menu.innerHTML = `
      <div class="context-menu-item" onclick="App.openNote('${noteId}')"><i class="fa-solid fa-file-lines"></i> ${_t('ctx.open')}</div>
      <div class="context-menu-item" onclick="App.togglePinNote('${noteId}')"><i class="fa-solid fa-thumbtack"></i> ${note.pinned ? _t('ctx.unpin') : _t('ctx.pin')}</div>
      <div class="context-menu-item" onclick="App.duplicateNote('${noteId}')"><i class="fa-solid fa-copy"></i> ${_t('ctx.duplicate')}</div>
      ${folderOpts ? `<div class="context-menu-divider"></div>${folderOpts}` : ''}
      <div class="context-menu-divider"></div>
      <div class="context-menu-item danger" onclick="App.deleteNote('${noteId}')"><i class="fa-solid fa-trash"></i> ${_t('ctx.delete')}</div>`;

        this.positionContextMenu(menu, e);
    },

    showFolderContextMenu(e, folderName) {
        e.preventDefault(); e.stopPropagation();
        const menu   = $('#context-menu');
        const idx    = AppState.folders.findIndex(f => f.name === folderName);
        const folder = AppState.folders[idx];
        const canUp      = idx > 0;
        const canDown    = idx < AppState.folders.length - 1;
        const isHidden   = folder?.hiddenInGraph;
        menu.innerHTML = `
      <div class="context-menu-item" onclick="App.createNewNote('${esc(folderName)}')"><i class="fa-solid fa-plus"></i> ${_t('ctx.newNote')}</div>
      <div class="context-menu-item" onclick="App.showRenameFolderModal('${esc(folderName)}')"><i class="fa-solid fa-pen-to-square"></i> ${_t('ctx.rename')}</div>
      <div class="context-menu-item" onclick="App.setFolderColor('${esc(folderName)}')"><i class="fa-solid fa-palette"></i> ${_t('ctx.color')}</div>
      <div class="context-menu-item" onclick="App.toggleFolderGraphVisibility('${esc(folderName)}')"><i class="fa-solid fa-${isHidden ? 'eye' : 'eye-slash'}"></i> ${isHidden ? _t('ctx.showGraph') : _t('ctx.hideGraph')}</div>
      <div class="context-menu-divider"></div>
      <div class="context-menu-item${canUp ? '' : ' disabled'}" onclick="${canUp ? `App.moveFolderUp('${esc(folderName)}')` : ''}"><i class="fa-solid fa-arrow-up"></i> ${_t('ctx.moveUp')}</div>
      <div class="context-menu-item${canDown ? '' : ' disabled'}" onclick="${canDown ? `App.moveFolderDown('${esc(folderName)}')` : ''}"><i class="fa-solid fa-arrow-down"></i> ${_t('ctx.moveDown')}</div>
      <div class="context-menu-divider"></div>
      <div class="context-menu-item danger" onclick="App.deleteFolder('${esc(folderName)}')"><i class="fa-solid fa-trash"></i> ${_t('ctx.deleteFolder')}</div>`;
        this.positionContextMenu(menu, e);
    },

    positionContextMenu(menu, e) {
        menu.style.left = e.clientX + 'px';
        menu.style.top = e.clientY + 'px';
        menu.classList.add('visible');
        requestAnimationFrame(() => {
            const r = menu.getBoundingClientRect();
            if (r.right > window.innerWidth) menu.style.left = (window.innerWidth - r.width - 10) + 'px';
            if (r.bottom > window.innerHeight) menu.style.top = (window.innerHeight - r.height - 10) + 'px';
        });
    },

    closeContextMenu() { $('#context-menu').classList.remove('visible'); },

    // ══════════════════════════════
    //  THEME TOGGLE
    // ══════════════════════════════
    toggleTheme() {
        // "Sistem" seçiliyken de basınca o an görünenin tersine sabitlenir
        const next = Appearance.isLight() ? 'dark' : 'light';
        Appearance.set('theme', next);
        Toast.show(next === 'light' ? _t('theme.lightToast') : _t('theme.darkToast'), 'info');
    },

    // ══════════════════════════════
    //  GÖRÜNÜM PANELİ
    // ══════════════════════════════
    showAppearanceModal() {
        Modal.open({
            title: '<i class="fa-solid fa-sliders"></i> ' + _t('ap.title'),
            body: '<div id="ap-body"></div>',
            footer: `
        <button class="btn btn-secondary" onclick="App.resetAppearance()">
          <i class="fa-solid fa-rotate-left"></i> ${_t('ap.reset')}
        </button>
        <button class="btn btn-primary" onclick="Modal.close()">
          <i class="fa-solid fa-check"></i> ${_t('common.done')}
        </button>`,
        });
        this.renderAppearanceBody();
    },

    renderAppearanceBody() {
        const el = $('#ap-body');
        if (!el) return;
        const st = Appearance.state;
        const light = Appearance.isLight();
        const seg = (key, options) => `<div class="ap-seg" role="radiogroup">${Object.entries(options).map(([k, o]) =>
            `<button type="button" role="radio" aria-checked="${st[key] === k}" class="${st[key] === k ? 'active' : ''}"
                     onclick="App.setAppearance('${key}','${k}')">${o.html || esc(o.label)}</button>`).join('')}</div>`;
        const themes = {
            dark:   { html: '<i class="fa-solid fa-moon"></i> ' + _t('ap.dark') },
            light:  { html: '<i class="fa-solid fa-sun"></i> ' + _t('ap.light') },
            system: { html: '<i class="fa-solid fa-desktop"></i> ' + _t('ap.system') },
        };
        const fonts = Object.fromEntries(Object.entries(Appearance.FONTS).map(([k, f]) =>
            [k, { html: `<span class="ap-font-sample" style="font-family:${f.stack}">Aa</span> ${f.label}` }]));
        const swatches = Object.entries(Appearance.ACCENTS).map(([k, a]) =>
            `<button type="button" class="ap-swatch ${st.accent === k ? 'active' : ''}" aria-pressed="${st.accent === k}"
                     onclick="App.setAppearance('accent','${k}')">
                <span class="dot" style="background:${light ? a.light : a.dark}"></span>${_t('accent.' + k)}
             </button>`).join('');
        // Grafik renkleri: yalnız şu anki temanın paletleri (koyu ve açık ayrı saklanır)
        if (!Graph._prefsLoaded) { Graph.loadPrefs(); Graph._prefsLoaded = true; }
        const gTheme = light ? 'light' : 'dark';
        const css = n => getComputedStyle(document.body).getPropertyValue(n).trim();
        const gOpts = { default: { note: css('--graph-note'), folder: css('--graph-folder'), tag: css('--graph-tag') }, ...GRAPH_PALETTES[gTheme] };
        const gCur = Graph.palettes[gTheme];
        const gpals = Object.entries(gOpts).map(([k, c]) =>
            `<button type="button" class="ap-gpal ${gCur === k ? 'active' : ''}" aria-pressed="${gCur === k}"
                     onclick="App.setGraphPalette('${gTheme}','${k}')">
                <span class="ap-gpal-prev"><i style="background:${c.folder}"></i><i style="background:${c.note}"></i><i style="background:${c.tag}"></i></span>${_t('gpal.' + k)}
             </button>`).join('');

        el.innerHTML = `
      <div class="ap-section"><div class="ap-label">${_t('ap.theme')}</div>${seg('theme', themes)}</div>
      <div class="ap-section"><div class="ap-label">${_t('ap.accent')}</div><div class="ap-swatches">${swatches}</div></div>
      <div class="ap-section">
        <div class="ap-label">${_t('ap.graphColors')}</div><div class="ap-gpals">${gpals}</div>
        <div class="ap-hint">${_t(light ? 'ap.graphColorsHintLight' : 'ap.graphColorsHintDark')}</div>
      </div>
      <div class="ap-section">
        <div class="ap-label">${_t('ap.editor')}</div>${seg('editorMode', {
            live:   { html: '<i class="fa-solid fa-wand-magic-sparkles"></i> ' + _t('ap.live') },
            source: { html: '<i class="fa-solid fa-code"></i> ' + _t('ap.source') },
        })}
        <div class="ap-hint">${_t('ap.editorHint')}</div>
      </div>
      <div class="ap-section"><div class="ap-label">${_t('ap.font')}</div>${seg('font', fonts)}</div>
      <div class="ap-section">
        <div class="ap-label">${_t('ap.size')} <span class="ap-value" id="ap-size-val">${st.size}px</span></div>
        <input type="range" class="ap-range" id="ap-size" min="${Appearance.SIZE_MIN}" max="${Appearance.SIZE_MAX}" step="0.5"
               value="${st.size}" oninput="App.setAppearance('size', this.value, true)">
        <div class="ap-range-ends"><span>${Appearance.SIZE_MIN}px</span><span>${Appearance.SIZE_MAX}px</span></div>
      </div>
      <div class="ap-section">
        <div class="ap-label">${_t('ap.width')}</div>${seg('width', Object.fromEntries(Object.keys(Appearance.WIDTHS).map(k => [k, { label: _t('width.' + k) }])))}
        <div class="ap-hint">${_t('ap.widthHint')}</div>
      </div>
      <div class="ap-section">
        <div class="ap-label">${_t('ap.language')}</div>${seg('lang', Object.fromEntries(Object.entries(I18N.LANGS).map(([k, label]) => [k, { label }])))}
        <div class="ap-hint">${_t('ap.languageHint')}</div>
      </div>`;
    },

    // live: kaydırıcı sürüklenirken paneli yeniden çizme (kaydırıcı elden kaçmasın)
    setAppearance(key, value, live = false) {
        Appearance.set(key, key === 'size' ? Number(value) : value);
        if (live) {
            const v = $('#ap-size-val');
            if (v) v.textContent = Appearance.state.size + 'px';
            return;
        }
        this.renderAppearanceBody();
    },

    setGraphPalette(theme, id) {
        Graph.setPalette(theme, id);
        this.renderAppearanceBody();
    },

    resetAppearance() {
        Appearance.reset();
        Graph.setPalette('dark', 'default');
        Graph.setPalette('light', 'default');
        this.renderAppearanceBody();
        Toast.show(_t('ap.resetToast'), 'info');
    },

    // ══════════════════════════════
    //  ODAK MODU
    // ══════════════════════════════
    toggleFocusMode(force) {
        const on = force ?? !document.body.classList.contains('focus-mode');
        if (on) {
            if (!AppState.activeNoteId) { Toast.show(_t('focus.needNote'), 'info'); return; }
            if (AppState.viewMode === 'graph') this.setViewMode('edit');
            document.body.classList.add('focus-mode');
            Toast.show(_t('focus.on'), 'info', 1800);
            requestAnimationFrame(() => {
                Editor.refresh();
                if (AppState.viewMode !== 'preview') Editor.focus();
            });
        } else {
            document.body.classList.remove('focus-mode', 'focus-ui-visible');
            requestAnimationFrame(() => Editor.refresh());
        }
        $('#btn-focus')?.classList.toggle('active', document.body.classList.contains('focus-mode'));
    },

    _applyThemeIcon(isLight) {
        const btn = $('#btn-theme');
        if (!btn) return;
        const i = btn.querySelector('i');
        i.className = isLight ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
        btn.title = isLight ? _t('tb.themeDark') : _t('tb.themeLight');
    },

    loadTheme() {
        Appearance.load();   // tema + vurgu + yazı tipi + boyut + genişlik
    },

    // ══════════════════════════════
    //  STATS / STATUS
    // ══════════════════════════════
    updateStats() {
        $('#stat-notes').textContent = AppState.notes.length;
        $('#stat-folders').textContent = AppState.folders.length;
        const used = new Set();
        AppState.notes.forEach(n => noteTags(n).forEach(t => used.add(t)));
        $('#stat-tags').textContent = used.size;
    },

    updateStatusBar() {
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) { $('#status-words').textContent = _t('status.words', { n: 0 }); $('#status-chars').textContent = _t('status.chars', { n: 0 }); $('#status-save').textContent = ''; return; }
        const content = Editor.getValue();
        const words = content.trim().split(/\s+/).filter(Boolean).length;
        $('#status-words').textContent = _t('status.words', { n: words });
        $('#status-chars').textContent = _t('status.chars', { n: content.length });
        $('#status-save').textContent = AppState.unsavedChanges ? _t('status.unsaved') : _t('status.saved');
        // Kaydedildi: vurgu rengi; kaydedilmemiş: soluk
        $('#status-save').style.color = AppState.unsavedChanges ? 'var(--text-tertiary)' : 'var(--accent-primary)';
    },

    resetData() {
        if (!confirm(_t('db.resetConfirm'))) return;
        DB.clearCache();
        location.reload();
    },

    toggleSection(header) {
        header.classList.toggle('collapsed');
        const items = header.nextElementSibling;
        items.style.maxHeight = header.classList.contains('collapsed') ? '0' : items.scrollHeight + 'px';
    },

    // ══════════════════════════════
    //  FRONTMATTER
    // ══════════════════════════════
    insertFrontmatter() {
        if (!AppState.activeNoteId) return;
        if (Editor.getValue().startsWith('---')) {
            Toast.show(_t('fm.exists'), 'info');
            return;
        }
        Editor.setValue(Frontmatter.template() + Editor.getValue());
        const titlePos = Editor.getValue().indexOf('title: ') + 7;
        Editor.focus();
        Editor.setCursor(titlePos);
        Toast.show(_t('fm.added'), 'success');
    },

    // ══════════════════════════════
    //  IMAGE PASTE / DROP
    // ══════════════════════════════
    async insertImageFromFile(file) {
        if (!file || !AppState.activeNoteId) return;
        Toast.show(_t('img.processing'), 'info', 1500);
        const result = await this.compressImage(file);
        const altName = (file.name || _t('img.alt')).replace(/\.[^.]+$/, '');
        Editor.insertAtCursor(`![${altName}](${result.dataUrl})`);
        requestAnimationFrame(() => Editor.foldImages());
        const savedPct = Math.round((1 - result.compressedSize / result.originalSize) * 100);
        const sizeLabel = result.compressedSize > 1048576
            ? `${(result.compressedSize / 1048576).toFixed(1)} MB`
            : `${Math.round(result.compressedSize / 1024)} KB`;
        const savings = savedPct > 5 ? _t('img.smaller', { pct: savedPct }) : '';
        Toast.show(_t('img.added', { w: result.width, h: result.height, size: sizeLabel, savings }), 'success', 3500);
    },

    compressImage(file, maxDim = 1920, quality = 0.85) {
        return new Promise((resolve) => {
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                URL.revokeObjectURL(url);
                let { width, height } = img;

                // Boyut küçültme (en-boy oranını koruyarak)
                if (width > maxDim || height > maxDim) {
                    if (width >= height) {
                        height = Math.round(height * maxDim / width);
                        width = maxDim;
                    } else {
                        width = Math.round(width * maxDim / height);
                        height = maxDim;
                    }
                }

                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                canvas.getContext('2d').drawImage(img, 0, 0, width, height);

                // PNG şeffaflık içerebilir → PNG tut, fotoğraflar → JPEG
                const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
                const dataUrl = canvas.toDataURL(mime, quality);

                resolve({
                    dataUrl,
                    width,
                    height,
                    originalSize: file.size,
                    compressedSize: Math.round(dataUrl.length * 0.75),
                });
            };
            img.src = url;
        });
    },

    insertAtCursor(textarea, text) {
        const s = textarea.selectionStart;
        const e = textarea.selectionEnd;
        textarea.value = textarea.value.slice(0, s) + text + textarea.value.slice(e);
        textarea.selectionStart = textarea.selectionEnd = s + text.length;
        textarea.dispatchEvent(new Event('input'));
    },

    // ══════════════════════════════
    //  LINK UPDATE ON RENAME
    // ══════════════════════════════
    updateLinksForRename(oldTitle, newTitle) {
        if (!oldTitle || oldTitle === newTitle) return 0;
        let count = 0;
        AppState.notes.forEach(n => {
            if (n.id === AppState.activeNoteId) return;
            const updated = WikiLinks.rename(n.content, oldTitle, newTitle);
            if (updated !== n.content) {
                n.content = updated;
                n.updatedAt = now();
                count++;
            }
        });
        return count;
    },

    // ══════════════════════════════
    //  DRAG & DROP
    // ══════════════════════════════
    _dragNoteId: null,

    onNoteDragStart(e, noteId) {
        this._dragNoteId = noteId;
        e.dataTransfer.effectAllowed = 'move';
        e.currentTarget.classList.add('dragging');
    },

    onNoteDragEnd(e) {
        this._dragNoteId = null;
        e.currentTarget.classList.remove('dragging');
        $$('.folder-item.drag-over').forEach(el => el.classList.remove('drag-over'));
    },

    onFolderDragOver(e) {
        if (!this._dragNoteId) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
    },

    onFolderDragEnter(e, el) {
        if (!this._dragNoteId) return;
        e.preventDefault();
        el.classList.add('drag-over');
    },

    onFolderDragLeave(e, el) {
        if (el.contains(e.relatedTarget)) return;
        el.classList.remove('drag-over');
    },

    onFolderDrop(e, folderName) {
        e.preventDefault();
        $$('.folder-item.drag-over').forEach(el => el.classList.remove('drag-over'));
        if (!this._dragNoteId) return;
        const note = AppState.notes.find(n => n.id === this._dragNoteId);
        this._dragNoteId = null;
        if (!note || note.folder === folderName) return;
        note.folder = folderName;
        note.updatedAt = now();
        DB.save();
        this.renderSidebar();
        if (AppState.activeNoteId === note.id) this.populateFolderSelect(folderName);
        Toast.show(`"${note.title}" → ${folderName}`, 'success');
    },

    // ══════════════════════════════
    //  DAILY NOTES
    // ══════════════════════════════
    openDailyNote() {
        this.flushPendingSave();
        const d = new Date();
        const pad = n => String(n).padStart(2, '0');
        const title = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        const folderName = _t('folder.daily');

        const existing = AppState.notes.find(n => n.title === title && n.folder === folderName);
        if (existing) {
            this.openNote(existing.id);
            Toast.show(_t('daily.opened', { title }), 'info');
            return;
        }

        if (!AppState.folders.find(f => f.name === folderName)) {
            AppState.folders.push({ name: folderName, color: '#e67e22' });
        }

        const heading = d.toLocaleDateString(I18N.locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

        const note = {
            id: genId(),
            title,
            content: `# ${heading}\n\n## ${_t('daily.agenda')}\n\n- \n\n## ${_t('daily.notes')}\n\n\n\n## ${_t('daily.todo')}\n\n- [ ] \n`,
            folder: folderName,
            tags: [_t('daily.tag')],
            createdAt: now(),
            updatedAt: now(),
            pinned: false,
        };

        AppState.notes.unshift(note);
        DB.save();
        this.renderSidebar();
        this.updateStats();
        this.openNote(note.id);
        Toast.show(_t('daily.created', { title }), 'success');

        setTimeout(() => {
            const pos = Editor.getValue().indexOf('- \n') + 2;
            Editor.focus();
            Editor.setCursor(pos);
        }, 120);
    },

    // ══════════════════════════════
    //  LOCAL GRAPH
    // ══════════════════════════════
    renderLocalGraph() {
        const panel = $('#local-graph-panel');
        if (!panel) return;
        if (!AppState.activeNoteId) { panel.style.display = 'none'; LocalGraph.stop(); return; }
        panel.style.display = 'block';
        const header = panel.querySelector('.local-graph-header');
        if (header && !header.classList.contains('collapsed')) {
            requestAnimationFrame(() => LocalGraph.render(AppState.activeNoteId));
        }
    },

    toggleLocalGraph(header) {
        header.classList.toggle('collapsed');
        const body = header.nextElementSibling;
        const collapsed = header.classList.contains('collapsed');
        body.style.maxHeight = collapsed ? '0' : '220px';
        if (collapsed) { LocalGraph.stop(); }
        else { setTimeout(() => LocalGraph.render(AppState.activeNoteId), 50); }
    },

    // ══════════════════════════════
    //  BACKLINKS
    // ══════════════════════════════
    getBacklinks(noteId) {
        const note = AppState.notes.find(n => n.id === noteId);
        if (!note) return [];
        return AppState.notes.filter(n => n.id !== noteId && WikiLinks.linksTo(n.content, note.title));
    },

    renderBacklinks() {
        const panel = $('#backlinks-panel');
        const list = $('#backlinks-list');
        const countEl = $('#backlinks-count');
        if (!panel || !list) return;

        if (!AppState.activeNoteId) {
            panel.style.display = 'none';
            return;
        }

        panel.style.display = 'block';
        const activeNote = AppState.notes.find(n => n.id === AppState.activeNoteId);
        const backlinks = this.getBacklinks(AppState.activeNoteId);
        countEl.textContent = backlinks.length;

        if (!backlinks.length) {
            list.innerHTML = `<div class="backlinks-empty">${_t('backlinks.empty')}</div>`;
            return;
        }

        list.innerHTML = backlinks.map(n => {
            const l = WikiLinks.firstLinkTo(n.content, activeNote.title);
            const context = l
                ? n.content.slice(Math.max(0, l.index - 40), l.index + l.length + 40).replace(/\n/g, ' ').trim()
                : Markdown.extractPreview(n.content);
            return `
            <div class="backlink-item" onclick="App.openNote('${n.id}')">
                <div class="backlink-title">
                    <i class="fa-solid fa-file-lines"></i>
                    <span>${esc(n.title)}</span>
                    <span class="backlink-folder">${esc(n.folder)}</span>
                </div>
                <div class="backlink-context">${esc(context)}</div>
            </div>`;
        }).join('');
    },

    toggleBacklinks(header) {
        header.classList.toggle('collapsed');
        const list = header.nextElementSibling;
        const isCollapsed = header.classList.contains('collapsed');
        list.style.maxHeight = isCollapsed ? '0' : list.scrollHeight + 'px';
        list.style.overflow = isCollapsed ? 'hidden' : 'auto';
    }
};

// ── Init ──
document.addEventListener('DOMContentLoaded', async () => {
    await App.init();
    if (typeof Sync !== 'undefined') Sync.init();   // bulut senkronu (sync.js)
});