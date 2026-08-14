/* ═══════════════════════════════════════════════════════
   LAMBDA — obs.js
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
};

// ── Helpers ──
const $ = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];
const genId = () => 'note_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const now = () => new Date().toISOString();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const formatDate = (d) => {
    const date = new Date(d);
    const p = n => String(n).padStart(2, '0');
    return `${p(date.getDate())}.${p(date.getMonth() + 1)}.${date.getFullYear()} ${p(date.getHours())}:${p(date.getMinutes())}`;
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
            const res = await fetch('database.json?' + Date.now());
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
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify({
            notes: AppState.notes,
            folders: AppState.folders,
            settings: AppState.settings,
            _userEdited: true,
        }));
    },

    defaults() {
        return {
            notes: [],
            folders: [{ name: 'Notlar', color: '#e67e22' }],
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
        a.href = url; a.download = 'lambda_backup.json'; a.click();
        URL.revokeObjectURL(url);
        Toast.show('Yedek indirildi', 'success');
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
                const res = await fetch('tag.json?' + Date.now());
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
            (n.tags || []).forEach(tagName => {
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
        const clean = String(name).toLowerCase().replace(/^#/, '').trim();
        if (!clean) return null;
        if (this.tags.find(t => t.name === clean)) return null;
        const tag = { name: clean, color };
        this.tags.push(tag);
        this.save();
        return tag;
    },

    getTagCount(name) {
        return AppState.notes.filter(n => (n.tags || []).includes(name)).length;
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
      <button class="btn btn-secondary" onclick="Modal.close()">İptal</button>
      <button class="btn btn-primary" onclick="Modal.confirm()">Tamam</button>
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
        const outPattern = /\[\[([^\]]+)\]\]/g;
        let m;
        while ((m = outPattern.exec(note.content)) !== null) {
            const target = AppState.notes.find(n => n.title === m[1]);
            if (!target) continue;
            if (!added.has(target.id)) {
                nodes.push({ id: target.id, title: target.title, type: 'linked' });
                added.add(target.id);
            }
            links.push({ source: note.id, target: target.id });
        }

        // Incoming backlinks
        const escaped = note.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        AppState.notes.forEach(n => {
            if (n.id === noteId) return;
            if (new RegExp(`\\[\\[${escaped}\\]\\]`, 'i').test(n.content)) {
                if (!added.has(n.id)) {
                    nodes.push({ id: n.id, title: n.title, type: 'backlink' });
                    added.add(n.id);
                }
                links.push({ source: n.id, target: note.id });
            }
        });

        // Tags
        (note.tags || []).forEach(tag => {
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
            container.innerHTML = '<div class="local-graph-empty">Bu notun henüz bağlantısı yok</div>';
            return;
        }

        const W = container.offsetWidth || 320;
        const H = 220;

        const svg = d3.select(container).append('svg')
            .attr('width', W).attr('height', H)
            .style('background', 'transparent');

        svg.append('defs').append('marker')
            .attr('id', 'lg-arr').attr('viewBox', '0 -4 8 8')
            .attr('refX', 16).attr('refY', 0)
            .attr('markerWidth', 4).attr('markerHeight', 4)
            .attr('orient', 'auto')
            .append('path').attr('d', 'M0,-4L8,0L0,4').attr('fill', '#2a2d35');

        const linkEl = svg.append('g').selectAll('line')
            .data(links).enter().append('line')
            .attr('stroke', '#2a2d35').attr('stroke-width', 1.5)
            .attr('marker-end', 'url(#lg-arr)');

        const colors = { center: '#e67e22', linked: '#f39c12', backlink: '#d35400', tag: '#7f8c8d' };
        const radii  = { center: 11, linked: 7, backlink: 7, tag: 5 };

        const nodeEl = svg.append('g').selectAll('g')
            .data(nodes).enter().append('g')
            .style('cursor', d => d.type !== 'tag' ? 'pointer' : 'default')
            .on('click', (_, d) => { if (d.type !== 'tag') App.openNote(d.id); });

        nodeEl.append('circle')
            .attr('r', d => radii[d.type] || 7)
            .attr('fill', d => colors[d.type] || '#7f8c8d')
            .attr('stroke', d => d.type === 'center' ? '#f5b041' : 'none')
            .attr('stroke-width', 2);

        nodeEl.append('text')
            .attr('dy', d => -(radii[d.type] || 7) - 5)
            .attr('text-anchor', 'middle')
            .attr('font-size', d => d.type === 'center' ? 11 : 10)
            .attr('fill', d => d.type === 'center' ? '#f5f0e8' : '#8a8275')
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
        return `<div class="fm-panel"><div class="fm-panel-title"><i class="fa-solid fa-sliders"></i> Özellikler</div>${rows}</div>`;
    },

    template() {
        const d = new Date();
        const pad = n => String(n).padStart(2, '0');
        return `---\ntitle: \ndate: ${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}\ntags: []\naliases: []\n---\n\n`;
    }
};

/* ═══════ MARKDOWN PARSER ═══════ */
const Markdown = {
    parse(text) {
        if (!text) return '';
        let frontmatterHtml = '';
        if (text.startsWith('---')) {
            const { meta, body } = Frontmatter.parse(text);
            if (meta) { frontmatterHtml = Frontmatter.renderPanel(meta); text = body; }
        }
        let html = this.escapeHtml(text);

        html = html.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
            const label = lang ? `<span class="code-lang">${lang}</span>` : '';
            return `<pre>${label}<code>${code.trim()}</code></pre>`;
        });

        html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

        html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
        html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
        html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');
        html = html.replace(/^---$/gm, '<hr>');
        html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
        html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
        html = html.replace(/~~(.+?)~~/g, '<del>$1</del>');

        html = html.replace(/^- \[x\] (.+)$/gm,
            '<li class="task-item"><span class="task-checkbox checked"></span><span class="task-text done">$1</span></li>');
        html = html.replace(/^- \[ \] (.+)$/gm,
            '<li class="task-item"><span class="task-checkbox"></span><span class="task-text">$1</span></li>');

        html = html.replace(/^- (.+)$/gm, '<li>$1</li>');
        html = html.replace(/(<li(?! class="task).*<\/li>\n?)+/g, m => `<ul>${m}</ul>`);
        html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');

        html = html.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');
        html = html.replace(/<\/blockquote>\n<blockquote>/g, '\n');

        html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1" class="md-image">');
        html = html.replace(/\[\[(.+?)\]\]/g,
            '<a class="internal-link" data-note="$1" onclick="App.openNoteByTitle(\'$1\')">$1</a>');
        html = html.replace(/\[(.+?)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
        // Auto-link bare URLs not already inside href="..."
        html = html.replace(/(?<![">=(])(https?:\/\/[^\s<>"()]+)/g,
            '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');

        html = html.split('\n\n').map(block => {
            block = block.trim();
            if (!block) return '';
            if (/^<[hupob]|^<li|^<hr|^<blockquote|^<pre/i.test(block)) return block;
            return `<p>${block.replace(/\n/g, '<br>')}</p>`;
        }).join('\n');

        return frontmatterHtml + html;
    },

    escapeHtml(t) {
        return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    },

    extractPreview(content, len = 80) {
        return content
            .replace(/#{1,3} /g, '').replace(/\*\*(.+?)\*\*/g, '$1')
            .replace(/\*(.+?)\*/g, '$1').replace(/`(.+?)`/g, '$1')
            .replace(/\[(.+?)\]\(.+?\)/g, '$1').replace(/\[\[(.+?)\]\]/g, '$1')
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
            mode: 'markdown',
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

    refresh() { this._cm?.refresh(); },

    foldImages() {
        if (!this._cm) return;
        const doc = this._cm.getDoc();

        // Önceki fold işaretlerini temizle
        doc.getAllMarks().forEach(m => { if (m._isImageFold) m.clear(); });

        const content = doc.getValue();
        const pattern = /!\[([^\]]*)\]\((data:image\/[^\s)]{20,})\)/g;
        let match;

        while ((match = pattern.exec(content)) !== null) {
            const altText = match[1] || 'görsel';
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
        span.title = 'Tıkla: tam kodu göster';

        const thumb = document.createElement('img');
        thumb.src = dataUrl;
        thumb.className = 'cm-image-fold-thumb';

        const label = document.createElement('span');
        label.className = 'cm-image-fold-label';
        label.textContent = `📷 ${altText || 'görsel'}`;

        span.appendChild(thumb);
        span.appendChild(label);
        return span;
    },
};

/* ══════════════════════════════════════
   MAIN APP
   ══════════════════════════════════════ */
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

        // Boot in graph mode
        this.setViewMode('graph');
    },

    bindEvents() {
        // Search
        $('#search-input').addEventListener('input', (e) => {
            AppState.searchQuery = e.target.value;
            this.renderNoteList();
        });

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
            if (mod && e.shiftKey && e.key === 'L') { e.preventDefault(); this.toggleTheme(); }
            if (e.key === 'Escape') {
                if (Modal._isOpen) { Modal.close(); return; }
                this.closeCommandPalette();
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
        $('#btn-edit').addEventListener('click', () => this.setViewMode('edit'));
        $('#btn-preview').addEventListener('click', () => this.setViewMode('preview'));
        $('#btn-split').addEventListener('click', () => this.setViewMode('split'));
        $('#btn-graph').addEventListener('click', () => this.setViewMode('graph'));
        $('#btn-delete').addEventListener('click', () => this.deleteCurrentNote());
        $('#btn-pin').addEventListener('click', () => this.togglePinCurrentNote());
        $('#btn-export').addEventListener('click', () => DB.exportJSON());
        $('#btn-new-note-toolbar').addEventListener('click', () => this.createNewNote());
        $('#btn-daily-note').addEventListener('click', () => this.openDailyNote());
        $('#btn-theme').addEventListener('click', () => this.toggleTheme());

        // Sidebar buttons
        $('#btn-new-note').addEventListener('click', () => this.createNewNote());
        $('#btn-new-folder').addEventListener('click', () => this.showCreateFolderModal());

        // Folder select in editor
        $('#meta-folder-select').addEventListener('change', (e) => {
            this.changeCurrentNoteFolder(e.target.value);
        });

        // Auto-save
        const titleInput = $('#editor-title');
        let autoSaveTimer;

        const triggerAutoSave = () => {
            AppState.unsavedChanges = true;
            this.updateStatusBar();
            clearTimeout(autoSaveTimer);
            autoSaveTimer = setTimeout(() => this.saveCurrentNote(), 1500);
            if (AppState.viewMode === 'split' || AppState.viewMode === 'preview') {
                this.renderPreview();
            }
        };

        titleInput.addEventListener('input', triggerAutoSave);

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
        this.updateToolbarState();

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
        }, 80);
    },

    cycleViewMode() {
        const modes = ['edit', 'preview', 'split', 'graph'];
        const idx = modes.indexOf(AppState.viewMode);
        this.setViewMode(modes[(idx + 1) % modes.length]);
    },

    updateToolbarState() {
        $('#btn-edit').classList.toggle('active', AppState.viewMode === 'edit');
        $('#btn-preview').classList.toggle('active', AppState.viewMode === 'preview');
        $('#btn-split').classList.toggle('active', AppState.viewMode === 'split');
        $('#btn-graph').classList.toggle('active', AppState.viewMode === 'graph');
    },

    renderPreview() {
        const title = $('#editor-title').value.trim();
        const body  = Editor.getValue();
        const md    = title ? `# ${title}\n\n${body}` : body;
        $('#preview-content').innerHTML = Markdown.parse(md);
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
        <span class="folder-name">Tüm Notlar</span>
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
            const q = AppState.searchQuery.toLowerCase();
            notes = notes.filter(n =>
                n.title.toLowerCase().includes(q) ||
                n.content.toLowerCase().includes(q) ||
                (n.tags || []).some(t => t.toLowerCase().includes(q))
            );
        }

        // Sort newest-first, pinned at top
        notes.sort((a, b) => {
            if (a.pinned && !b.pinned) return -1;
            if (!a.pinned && b.pinned) return 1;
            return new Date(b.updatedAt) - new Date(a.updatedAt);
        });

        if (!notes.length) {
            container.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:13px;font-style:italic;">
        ${AppState.searchQuery ? 'Sonuç bulunamadı' : 'Henüz not yok'}</div>`;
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
            ${(n.tags || []).slice(0, 2).map(t => `<span class="note-item-tag">#${esc(t)}</span>`).join('')}
          </div>
        </div>
      </div>`).join('');
    },

    // ══════════════════════════════
    //  NOTES
    // ══════════════════════════════
    openNote(id) {
        const note = AppState.notes.find(n => n.id === id);
        if (!note) return;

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
    },

    openNoteByTitle(title) {
        const note = AppState.notes.find(n => n.title === title);
        if (note) this.openNote(note.id);
        else Toast.show(`"${title}" bulunamadı`, 'error');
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
        Toast.show(`"${newFolder}" klasörüne taşındı`, 'success');
    },

    createNewNote(folder) {
        const target = folder || AppState.activeFolder || (AppState.folders[0]?.name) || 'Notlar';

        if (!AppState.folders.find(f => f.name === target)) {
            AppState.folders.push({ name: target, color: '#e67e22' });
        }

        const note = {
            id: genId(),
            title: 'Yeni Not',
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

        if (AppState.viewMode === 'graph') this.setViewMode('edit');
        this.openNote(note.id);
        Toast.show('Yeni not oluşturuldu', 'success');

        setTimeout(() => {
            const t = $('#editor-title');
            t.focus(); t.select();
        }, 100);
    },

    saveCurrentNote() {
        if (!AppState.activeNoteId) return;
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) return;

        const oldTitle = note.title;
        note.title = $('#editor-title').value.trim() || 'İsimsiz Not';
        note.content = Editor.getValue();
        note.updatedAt = now();

        const updatedCount = this.updateLinksForRename(oldTitle, note.title);
        if (updatedCount > 0) {
            Toast.show(`${updatedCount} notta bağlantı güncellendi`, 'info');
        }

        AppState.unsavedChanges = false;
        DB.save();
        this.renderNoteList();
        this.updateStatusBar();
        this.renderBacklinks();
        $('#toolbar-title').textContent = note.title;
    },

    deleteCurrentNote() {
        if (!AppState.activeNoteId) return;
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note || !confirm(`"${note.title}" notunu silmek istediğinize emin misiniz?`)) return;

        AppState.notes = AppState.notes.filter(n => n.id !== AppState.activeNoteId);
        AppState.activeNoteId = null;
        DB.save();
        this.renderSidebar();
        this.updateStats();
        this.setViewMode(AppState.viewMode);
        Toast.show('Not silindi', 'info');
    },

    deleteNote(id) {
        const note = AppState.notes.find(n => n.id === id);
        if (!note || !confirm(`"${note.title}" notunu silmek istediğinize emin misiniz?`)) return;
        AppState.notes = AppState.notes.filter(n => n.id !== id);
        if (AppState.activeNoteId === id) { AppState.activeNoteId = null; this.setViewMode(AppState.viewMode); }
        DB.save(); this.renderSidebar(); this.updateStats();
        Toast.show('Not silindi', 'info');
    },

    duplicateNote(id) {
        const note = AppState.notes.find(n => n.id === id);
        if (!note) return;
        const dup = { ...note, id: genId(), title: note.title + ' (Kopya)', createdAt: now(), updatedAt: now(), pinned: false, tags: [...(note.tags || [])] };
        AppState.notes.push(dup);
        DB.save(); this.renderSidebar(); this.openNote(dup.id);
        Toast.show('Not kopyalandı', 'success');
    },

    togglePinCurrentNote() {
        if (!AppState.activeNoteId) return;
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) return;
        note.pinned = !note.pinned;
        DB.save(); this.renderNoteList();
        Toast.show(note.pinned ? 'Not sabitlendi' : 'Sabitleme kaldırıldı', 'info');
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
        Toast.show(`"${folder}" klasörüne taşındı`, 'success');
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
            title: '<i class="fa-solid fa-folder-plus"></i> Yeni Klasör Oluştur',
            body: `
        <div class="form-group">
          <label class="form-label">Klasör Adı</label>
          <input type="text" class="form-input" id="modal-folder-name"
                 placeholder="Örn: Projeler, Günlük, Kodlama" autocomplete="off">
          <div class="form-help">Klasörünüz notlarınızı organize etmek için kullanılır.</div>
        </div>
      `,
            footer: `
        <button class="btn btn-secondary" onclick="Modal.close()">
          <i class="fa-solid fa-xmark"></i> İptal
        </button>
        <button class="btn btn-primary" onclick="Modal.confirm()">
          <i class="fa-solid fa-plus"></i> Oluştur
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
            Toast.show('Klasör adı gerekli', 'error');
            input.focus();
            return false;
        }
        if (AppState.folders.find(f => f.name === name)) {
            Toast.show('Bu isimde klasör zaten var', 'error');
            return false;
        }

        AppState.folders.push({ name, color: '#e67e22' });
        DB.save();
        this.renderFolderList();
        this.updateStats();
        Toast.show(`"${name}" klasörü oluşturuldu`, 'success');
        return true; // close modal
    },

    showRenameFolderModal(oldName) {
        Modal.open({
            title: '<i class="fa-solid fa-pen-to-square"></i> Klasörü Yeniden Adlandır',
            body: `
        <div class="form-group">
          <label class="form-label">Yeni Klasör Adı</label>
          <input type="text" class="form-input" id="modal-folder-rename" value="${esc(oldName)}" autocomplete="off">
        </div>
      `,
            footer: `
        <button class="btn btn-secondary" onclick="Modal.close()">İptal</button>
        <button class="btn btn-primary" onclick="Modal.confirm()">Kaydet</button>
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
        if (!newName) { Toast.show('İsim gerekli', 'error'); return false; }
        if (newName === oldName) return true;
        if (AppState.folders.find(f => f.name === newName)) {
            Toast.show('Bu isimde klasör zaten var', 'error'); return false;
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
        Toast.show('Klasör yeniden adlandırıldı', 'success');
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
                ? `"${name}" grafikten gizlendi`
                : `"${name}" grafikte gösterildi`,
            'info'
        );
    },

    setFolderColor(name) {
        this.closeContextMenu();
        const folder  = AppState.folders.find(f => f.name === name);
        const current = folder?.color || '#e67e22';
        Modal.open({
            title: `<i class="fa-solid fa-palette" style="color:${current};margin-right:8px;"></i> Klasör Rengi — ${esc(name)}`,
            body: `
                <div style="display:flex;flex-direction:column;gap:14px;">
                    <p style="color:var(--text-secondary);font-size:13px;line-height:1.5;">
                        Hex renk kodu girin. Klasör ikonu o renge boyatır.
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
            Toast.show('Geçersiz renk kodu — örn: #e67e22', 'error');
            return false;
        }
        const folder = AppState.folders.find(f => f.name === name);
        if (folder) folder.color = color;
        DB.save(); this.renderSidebar();
        Toast.show('Klasör rengi güncellendi', 'success');
    },

    deleteFolder(name) {
        if (!confirm(`"${name}" klasörünü silmek istediğinize emin misiniz?\nİçindeki notlar ilk klasöre taşınacak.`)) return;
        const fallback = AppState.folders.find(f => f.name !== name)?.name || 'Notlar';
        if (!AppState.folders.find(f => f.name === fallback) && fallback === 'Notlar') {
            AppState.folders.push({ name: 'Notlar', color: '#e67e22' });
        }
        AppState.notes.forEach(n => { if (n.folder === name) n.folder = fallback; });
        AppState.folders = AppState.folders.filter(f => f.name !== name);
        if (AppState.activeFolder === name) AppState.activeFolder = null;
        DB.save(); this.renderSidebar(); this.updateStats();
        Toast.show('Klasör silindi', 'info');
    },

    // ══════════════════════════════
    //  TAGS — modal picker
    // ══════════════════════════════
    renderTags(tags) {
        const c = $('#tag-container');
        c.innerHTML = (tags || []).map(t =>
            `<span class="tag-badge">#${esc(t)}<i class="fa-solid fa-xmark tag-remove" onclick="App.removeTag('${esc(t)}')"></i></span>`
        ).join('') + `
      <button class="tag-add-btn" onclick="App.showTagPickerModal()">
        <i class="fa-solid fa-plus"></i> etiket
      </button>
    `;
    },

    showTagPickerModal() {
        if (!AppState.activeNoteId) return;
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) return;

        Modal.open({
            title: '<i class="fa-solid fa-tags"></i> Etiketleri Yönet',
            size: 'md',
            body: `
        <div class="form-group">
          <input type="text" class="form-input" id="tag-picker-input"
                 placeholder="Ara veya Enter ile yeni etiket oluştur..." autocomplete="off">
          <div class="form-help">Mevcut etiketlerden seçin veya yeni oluşturun.</div>
        </div>
        <div class="tag-picker-section">
          <div class="tag-picker-section-title">
            Bu Notta (<span id="tag-picker-selected-count">${(note.tags || []).length}</span>)
          </div>
          <div class="tag-picker-list" id="tag-picker-selected"></div>
        </div>
        <div class="tag-picker-section">
          <div class="tag-picker-section-title">Tüm Etiketler</div>
          <div class="tag-picker-list" id="tag-picker-all"></div>
        </div>
      `,
            footer: `
        <button class="btn btn-secondary" onclick="Modal.close()">
          <i class="fa-solid fa-check"></i> Kapat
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
                        const q = e.target.value.trim().toLowerCase().replace(/^#/, '');
                        if (!q) return;
                        this.toggleNoteTag(q);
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
            container.innerHTML = '<span class="tag-picker-empty">Henüz etiket eklenmemiş</span>';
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

        const q = (filter || '').toLowerCase().trim();
        const all = TagDB.getAllTagsWithCount().filter(t => !q || t.name.includes(q));

        if (!all.length && q) {
            const cleanQ = q.replace(/^#/, '');
            container.innerHTML = `
        <div class="tag-create-hint" onclick="App.toggleNoteTag('${esc(cleanQ)}'); $('#tag-picker-input').value=''; App.renderTagPickerAll('');">
          <i class="fa-solid fa-plus"></i>
          <span>Enter ile <strong>#${esc(cleanQ)}</strong> etiketini oluştur</span>
        </div>`;
            return;
        }

        if (!all.length) {
            container.innerHTML = '<span class="tag-picker-empty">Hiç etiket yok</span>';
            return;
        }

        container.innerHTML = all.map(t => {
            const selected = (note.tags || []).includes(t.name);
            return `<span class="tag-chip ${selected ? 'selected' : ''}" onclick="App.toggleNoteTag('${esc(t.name)}')">
        #${esc(t.name)} <span class="tag-count">${t.count}</span>
      </span>`;
        }).join('');
    },

    toggleNoteTag(tagName) {
        if (!AppState.activeNoteId) return;
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) return;
        const clean = String(tagName).toLowerCase().replace(/^#/, '').trim();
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
        input.value = ''; input.focus();
        this.renderCommandResults('');
    },

    closeCommandPalette() {
        AppState.commandPaletteOpen = false;
        $('#command-palette-overlay').classList.remove('visible');
    },

    renderCommandResults(query) {
        const container = $('#command-results');
        let items = [];
        const q = query.toLowerCase();

        AppState.notes.filter(n =>
            n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q)
        ).slice(0, 6).forEach(n => {
            items.push({
                icon: n.pinned ? 'fa-thumbtack' : 'fa-file-lines', title: n.title, desc: n.folder,
                action: () => { this.openNote(n.id); this.closeCommandPalette(); }
            });
        });

        const cmds = [
            { match: 'yeni not', icon: 'fa-plus', title: 'Yeni Not', desc: 'Not oluştur', key: 'Ctrl+N', action: () => { this.createNewNote(); this.closeCommandPalette(); } },
            { match: 'günlük not bugün', icon: 'fa-calendar-day', title: 'Günlük Not', desc: 'Bugünün notunu aç veya oluştur', key: 'Ctrl+D', action: () => { this.openDailyNote(); this.closeCommandPalette(); } },
            { match: 'özellik frontmatter properties ekle', icon: 'fa-sliders', title: 'Özellikler Ekle', desc: 'Nota YAML frontmatter bloğu ekle', action: () => { this.insertFrontmatter(); this.closeCommandPalette(); } },
            { match: 'yeni klasör', icon: 'fa-folder-plus', title: 'Yeni Klasör', desc: 'Klasör oluştur', action: () => { this.closeCommandPalette(); this.showCreateFolderModal(); } },
            { match: 'graph', icon: 'fa-diagram-project', title: 'Graph Görünümü', desc: 'Bağlantıları görselleştir', key: 'Ctrl+G', action: () => { this.setViewMode('graph'); this.closeCommandPalette(); } },
            { match: 'etiket', icon: 'fa-tags', title: 'Etiketleri Yönet', desc: 'Aktif notun etiketlerini düzenle', action: () => { this.closeCommandPalette(); this.showTagPickerModal(); } },
            { match: 'dışa aktar', icon: 'fa-download', title: 'Dışa Aktar', desc: 'JSON yedek indir', action: () => { DB.exportJSON(); this.closeCommandPalette(); } },
            { match: 'sıfırla', icon: 'fa-arrows-rotate', title: 'Verileri Sıfırla', desc: 'Önbelleği temizle', action: () => { this.resetData(); this.closeCommandPalette(); } },
        ];

        cmds.forEach(c => {
            if (!query || c.match.includes(q) || c.title.toLowerCase().includes(q)) {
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
            .map(f => `<div class="context-menu-item" onclick="App.moveNoteToFolder('${noteId}','${esc(f.name)}')"><i class="fa-solid fa-folder"></i> ${esc(f.name)}'a Taşı</div>`)
            .join('');

        menu.innerHTML = `
      <div class="context-menu-item" onclick="App.openNote('${noteId}')"><i class="fa-solid fa-file-lines"></i> Aç</div>
      <div class="context-menu-item" onclick="App.togglePinNote('${noteId}')"><i class="fa-solid fa-thumbtack"></i> ${note.pinned ? 'Sabitlemeyi Kaldır' : 'Sabitle'}</div>
      <div class="context-menu-item" onclick="App.duplicateNote('${noteId}')"><i class="fa-solid fa-copy"></i> Kopyala</div>
      ${folderOpts ? `<div class="context-menu-divider"></div>${folderOpts}` : ''}
      <div class="context-menu-divider"></div>
      <div class="context-menu-item danger" onclick="App.deleteNote('${noteId}')"><i class="fa-solid fa-trash"></i> Sil</div>`;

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
      <div class="context-menu-item" onclick="App.createNewNote('${esc(folderName)}')"><i class="fa-solid fa-plus"></i> Yeni Not</div>
      <div class="context-menu-item" onclick="App.showRenameFolderModal('${esc(folderName)}')"><i class="fa-solid fa-pen-to-square"></i> Yeniden Adlandır</div>
      <div class="context-menu-item" onclick="App.setFolderColor('${esc(folderName)}')"><i class="fa-solid fa-palette"></i> Renk Değiştir</div>
      <div class="context-menu-item" onclick="App.toggleFolderGraphVisibility('${esc(folderName)}')"><i class="fa-solid fa-${isHidden ? 'eye' : 'eye-slash'}"></i> Grafikte ${isHidden ? 'Göster' : 'Gizle'}</div>
      <div class="context-menu-divider"></div>
      <div class="context-menu-item${canUp ? '' : ' disabled'}" onclick="${canUp ? `App.moveFolderUp('${esc(folderName)}')` : ''}"><i class="fa-solid fa-arrow-up"></i> Yukarı Taşı</div>
      <div class="context-menu-item${canDown ? '' : ' disabled'}" onclick="${canDown ? `App.moveFolderDown('${esc(folderName)}')` : ''}"><i class="fa-solid fa-arrow-down"></i> Aşağı Taşı</div>
      <div class="context-menu-divider"></div>
      <div class="context-menu-item danger" onclick="App.deleteFolder('${esc(folderName)}')"><i class="fa-solid fa-trash"></i> Klasörü Sil</div>`;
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
        const isLight = document.body.classList.toggle('light');
        localStorage.setItem('monk_theme', isLight ? 'light' : 'dark');
        this._applyThemeIcon(isLight);
        Toast.show(isLight ? 'Açık tema' : 'Koyu tema', 'info');
    },

    _applyThemeIcon(isLight) {
        const btn = $('#btn-theme');
        if (!btn) return;
        const i = btn.querySelector('i');
        i.className = isLight ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
        btn.title = isLight ? 'Koyu Tema (Ctrl+Shift+L)' : 'Açık Tema (Ctrl+Shift+L)';
    },

    loadTheme() {
        const saved = localStorage.getItem('monk_theme');
        if (saved === 'light') {
            document.body.classList.add('light');
            this._applyThemeIcon(true);
        }
    },

    // ══════════════════════════════
    //  STATS / STATUS
    // ══════════════════════════════
    updateStats() {
        $('#stat-notes').textContent = AppState.notes.length;
        $('#stat-folders').textContent = AppState.folders.length;
        const used = new Set();
        AppState.notes.forEach(n => (n.tags || []).forEach(t => used.add(t)));
        $('#stat-tags').textContent = used.size;
    },

    updateStatusBar() {
        const note = AppState.notes.find(n => n.id === AppState.activeNoteId);
        if (!note) { $('#status-words').textContent = '0 kelime'; $('#status-chars').textContent = '0 karakter'; $('#status-save').textContent = ''; return; }
        const content = Editor.getValue();
        const words = content.trim().split(/\s+/).filter(Boolean).length;
        $('#status-words').textContent = `${words} kelime`;
        $('#status-chars').textContent = `${content.length} karakter`;
        $('#status-save').textContent = AppState.unsavedChanges ? '● Kaydedilmemiş' : '✓ Kaydedildi';
        $('#status-save').style.color = AppState.unsavedChanges ? 'var(--accent-primary)' : 'var(--color-green)';
    },

    resetData() {
        if (!confirm('Önbellek temizlenecek ve database.json + tag.json\'dan yeniden yüklenecek. Emin misiniz?')) return;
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
            Toast.show('Bu notda zaten özellikler bloğu var', 'info');
            return;
        }
        Editor.setValue(Frontmatter.template() + Editor.getValue());
        const titlePos = Editor.getValue().indexOf('title: ') + 7;
        Editor.focus();
        Editor.setCursor(titlePos);
        Toast.show('Özellikler bloğu eklendi', 'success');
    },

    // ══════════════════════════════
    //  IMAGE PASTE / DROP
    // ══════════════════════════════
    async insertImageFromFile(file) {
        if (!file || !AppState.activeNoteId) return;
        Toast.show('Resim işleniyor...', 'info', 1500);
        const result = await this.compressImage(file);
        const altName = (file.name || 'resim').replace(/\.[^.]+$/, '');
        Editor.insertAtCursor(`![${altName}](${result.dataUrl})`);
        requestAnimationFrame(() => Editor.foldImages());
        const savedPct = Math.round((1 - result.compressedSize / result.originalSize) * 100);
        const sizeLabel = result.compressedSize > 1048576
            ? `${(result.compressedSize / 1048576).toFixed(1)} MB`
            : `${Math.round(result.compressedSize / 1024)} KB`;
        const savings = savedPct > 5 ? ` · -%${savedPct} küçültüldü` : '';
        Toast.show(`Resim eklendi · ${result.width}×${result.height} · ${sizeLabel}${savings}`, 'success', 3500);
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
        const escaped = oldTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pattern = new RegExp(`\\[\\[${escaped}\\]\\]`, 'g');
        let count = 0;
        AppState.notes.forEach(n => {
            if (n.id === AppState.activeNoteId) return;
            const updated = n.content.replace(pattern, `[[${newTitle}]]`);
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
        const d = new Date();
        const pad = n => String(n).padStart(2, '0');
        const title = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        const folderName = 'Günlük';

        const existing = AppState.notes.find(n => n.title === title && n.folder === folderName);
        if (existing) {
            this.openNote(existing.id);
            Toast.show(`${title} açıldı`, 'info');
            return;
        }

        if (!AppState.folders.find(f => f.name === folderName)) {
            AppState.folders.push({ name: folderName, color: '#e67e22' });
        }

        const weekdays = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
        const months = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

        const note = {
            id: genId(),
            title,
            content: `# ${weekdays[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}\n\n## Gündem\n\n- \n\n## Notlar\n\n\n\n## Yapılacaklar\n\n- [ ] \n`,
            folder: folderName,
            tags: ['günlük'],
            createdAt: now(),
            updatedAt: now(),
            pinned: false,
        };

        AppState.notes.unshift(note);
        DB.save();
        this.renderSidebar();
        this.updateStats();
        this.openNote(note.id);
        Toast.show(`${title} günlük notu oluşturuldu`, 'success');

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
        const escaped = note.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pattern = new RegExp(`\\[\\[${escaped}\\]\\]`, 'i');
        return AppState.notes.filter(n => n.id !== noteId && pattern.test(n.content));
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
            list.innerHTML = '<div class="backlinks-empty">Bu nota bağlantı veren not yok</div>';
            return;
        }

        const escaped = activeNote.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const ctxPattern = new RegExp(`.{0,40}\\[\\[${escaped}\\]\\].{0,40}`, 'i');

        list.innerHTML = backlinks.map(n => {
            const match = n.content.match(ctxPattern);
            const context = match
                ? match[0].replace(new RegExp(`\\[\\[${escaped}\\]\\]`, 'i'), `[[${activeNote.title}]]`)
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
document.addEventListener('DOMContentLoaded', () => App.init());