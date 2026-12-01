/* ═══════════════════════════════════════════════════════
   LAMWIRE — graph3d.js
   İsteğe bağlı 3D grafik (WebGL, 3d-force-graph).
   · Kütüphane sadece 3D ilk açıldığında indirilir: uygulamanın açılışı etkilenmez.
   · Veri ve davranış 2D ile aynı: Graph.buildGraphData(), aynı renkler, aynı ipucu ve bilgi paneli.
   · Akıcılık: düğümler yerine oturunca fizik durur; grafik görünmezken çizim durur;
     adlar az ve önemliden önemsize yerleşir, kamera kıpırdamıyorsa güncellenmez.
   ═══════════════════════════════════════════════════════ */

const Graph3D = {
    LIB_URL: 'https://cdn.jsdelivr.net/npm/3d-force-graph@1.80.3/dist/3d-force-graph.min.js',
    enabled: false,        // tercih: grafik 3D açılsın mı
    active: false,         // şu an 3D gösteriliyor mu
    fg: null,
    el: null,
    labelLayer: null,
    data: null,
    _libPromise: null,
    _labels: new Map(),
    _hover: null,
    _selected: null,
    _focus: null,          // vurgulanan düğüm kimlikleri (hover / seçim)
    _match: null,          // arama eşleşmeleri
    _expanded: null,
    _dirty: true,
    _raf: 0,
    _camKey: '',
    _fitted: false,
    _lastClick: { id: null, t: 0 },

    // ── Tercih ──
    loadPref() {
        try { this.enabled = !!JSON.parse(localStorage.getItem('lamwire_graph') || '{}').mode3d; } catch (e) { this.enabled = false; }
    },
    savePref() {
        try {
            const p = JSON.parse(localStorage.getItem('lamwire_graph') || '{}');
            p.mode3d = this.enabled;
            localStorage.setItem('lamwire_graph', JSON.stringify(p));
        } catch (e) { }
    },
    syncButton() {
        const btn = document.getElementById('graph-toggle-3d');
        if (!btn) return;
        btn.classList.toggle('active', this.enabled);
        btn.setAttribute('aria-pressed', String(this.enabled));
        btn.title = this.enabled ? _t('graph.view2d') : _t('graph.view3d');
    },

    // ── Kütüphane: tek sefer, gerektiğinde ──
    loadLib() {
        if (window.ForceGraph3D) return Promise.resolve();
        if (this._libPromise) return this._libPromise;
        this._libPromise = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = this.LIB_URL;
            s.async = true;
            s.onload = () => window.ForceGraph3D ? resolve() : reject(new Error('ForceGraph3D yok'));
            s.onerror = () => { this._libPromise = null; s.remove(); reject(new Error('yüklenemedi')); };
            document.head.appendChild(s);
        });
        return this._libPromise;
    },

    // ── Aç / kapa ──
    async toggle() {
        this.enabled = !this.enabled;
        this.savePref();
        this.syncButton();
        if (this.enabled) await this.activate();
        else this.deactivate(true);
    },

    async activate() {
        const wrap = document.querySelector('.graph-canvas-wrapper');
        if (!wrap) return;
        if (!this.el) {
            this.el = document.createElement('div');
            this.el.id = 'graph-3d';
            this.el.className = 'graph-3d';
            this.labelLayer = document.createElement('div');
            this.labelLayer.className = 'graph-3d-labels';
            wrap.appendChild(this.el);
            wrap.appendChild(this.labelLayer);
        }
        wrap.classList.add('is-3d');
        Graph.simulation?.stop();          // gizli 2D boşuna çalışmasın
        Graph.hideTooltip();
        Graph.renderLegend();

        if (!window.ForceGraph3D) {
            wrap.classList.add('is-loading-3d');
            try { await this.loadLib(); }
            catch (e) {
                wrap.classList.remove('is-loading-3d', 'is-3d');
                this.enabled = false; this.savePref(); this.syncButton();
                Toast.show(_t('graph.load3dFailed'), 'error', 4500);
                Graph.refresh(false);
                return;
            }
            wrap.classList.remove('is-loading-3d');
            if (!this.enabled || AppState.viewMode !== 'graph') return;   // beklerken vazgeçildi
        }
        this.active = true;
        if (!this.fg) { this._create(); await this._ready; }
        if (!this.active) return;
        this.setData();
        this.resume();
    },

    deactivate(rebuild2d) {
        this.active = false;
        this.pause();
        this._hover = this._selected = null;
        this._focus = this._match = this._expanded = null;
        document.querySelector('.graph-canvas-wrapper')?.classList.remove('is-3d', 'is-loading-3d');
        if (this.labelLayer) this.labelLayer.innerHTML = '';
        this._labels.clear();
        Graph.hideTooltip();
        Graph.updateInfoPanel(null);
        if (rebuild2d) { Graph.refresh(false); Graph.renderLegend(); }
    },

    pause() {
        cancelAnimationFrame(this._raf); this._raf = 0;
        if (this.fg) this.fg.pauseAnimation();
    },
    resume() {
        if (!this.active || !this.fg) return;
        this.fg.resumeAnimation();
        this._dirty = true;
        if (!this._raf) this._raf = requestAnimationFrame(() => this._labelLoop());
    },

    // ── Kurulum ──
    _create() {
        const fg = ForceGraph3D({ controlType: 'orbit', rendererConfig: { antialias: true, alpha: true, powerPreference: 'high-performance' } })(this.el);
        this.fg = fg;
        // Yüksek DPI ekranlarda piksel sayısını sınırla (4K'da gereksiz yük)
        try { fg.renderer().setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); } catch (e) { }

        fg.showNavInfo(false)
            .nodeId('id')
            .nodeLabel(() => '')                       // kendi ipucumuz var
            .nodeRelSize(1)
            .nodeVal(d => Math.pow(d.size * 0.6, 3))   // yarıçap ≈ 2D boyutunun %60'ı
            .nodeResolution(14)
            .nodeOpacity(0.95)
            .linkOpacity(1)                            // saydamlık renkten (rgba) gelir
            .enableNodeDrag(true)
            .warmupTicks(60)                           // ilk kare dağınık görünmesin
            .cooldownTicks(220)
            .cooldownTime(9000)
            .d3AlphaDecay(0.03)
            .d3VelocityDecay(0.35)
            .onNodeHover(n => this._onHover(n))
            .onNodeClick(n => this._onClick(n))
            .onBackgroundClick(() => this.deselect())
            .onNodeDragEnd(n => { n.fx = n.fy = n.fz = undefined; })
            .onEngineStop(() => {
                if (!this._fitted) { this._fitted = true; this.fit(800); }
                this._dirty = true; this._posDirty = true;
            })
            .onEngineTick(() => { this._dirty = true; this._posDirty = true; });

        // Kuvvetler 2D ile aynı mantık: klasör adacıkları, klasörler arası zayıf bağ
        fg.d3Force('link')
            .distance(l => l.type === 'folder' ? 40 : l.type === 'tag' ? 60 : l.cross ? 140 : 62)
            .strength(l => l.type === 'folder' ? 0.8 : l.type === 'tag' ? 0.12 : l.cross ? 0.05 : 0.32);
        fg.d3Force('charge').strength(n => n.group === 'folder' ? -520 : n.group === 'note' ? -150 : -45).distanceMax(520);

        // Boyut değişince tuval de değişsin
        if (window.ResizeObserver) {
            new ResizeObserver(() => this._resize()).observe(this.el);
        }
        this._resize();

        // Sekme gizlenince çizimi durdur
        document.addEventListener('visibilitychange', () => {
            if (!this.active) return;
            document.hidden ? this.pause() : this.resume();
        });
        this.el.addEventListener('pointerdown', () => { this._userMoved = true; });
        this._ready = this._grabThree();
    },

    // three.js sınıflarını kütüphanenin kendi nesnelerinden al (paket THREE'yi dışarı vermiyor).
    // Bunlarla bütün bağlantılar TEK çizim çağrısında çizilir: binlerce ayrı çizgi yerine bir LineSegments.
    _grabThree() {
        this.fg.graphData({ nodes: [{ id: '__a' }, { id: '__b' }], links: [{ source: '__a', target: '__b' }] });
        return new Promise(resolve => {
            let tries = 0;
            const look = () => {
                let line = null;
                this.fg.scene().traverse(o => { if (!line && o.type === 'Line' && o.geometry?.attributes?.position) line = o; });
                if (line) {
                    this._T = {
                        Line: line.constructor,
                        LineMat: line.material.constructor,
                        Geom: line.geometry.constructor,
                        Attr: line.geometry.attributes.position.constructor,
                    };
                    return resolve();
                }
                if (++tries > 40) { this._T = null; return resolve(); }   // olmazsa kütüphanenin kendi çizgileri kullanılır
                requestAnimationFrame(look);
            };
            requestAnimationFrame(look);
        });
    },

    _buildBatch() {
        const scene = this.fg.scene();
        if (this._batch) {
            scene.remove(this._batch);
            this._batch.geometry.dispose(); this._batch.material.dispose();
            this._batch = null;
        }
        if (!this._T || !this.data.links.length) return;
        const T = this._T, n = this.data.links.length;
        const g = new T.Geom();
        g.setAttribute('position', new T.Attr(new Float32Array(n * 6), 3));
        g.setAttribute('color', new T.Attr(new Float32Array(n * 6), 3));
        const m = new T.LineMat({ vertexColors: true, transparent: true, opacity: 0.2, depthWrite: false });
        const obj = new T.Line(g, m);
        obj.isLineSegments = true;          // gl.LINES: her iki nokta ayrı bir çizgi
        obj.type = 'LineSegments';
        obj.raycast = () => { };            // fare testine girmesin (hız)
        obj.frustumCulled = false;
        obj.renderOrder = -1;
        scene.add(obj);
        this._batch = obj;
        this._posDirty = true;
    },

    _updateBatchPositions() {
        const b = this._batch;
        if (!b) return;
        const a = b.geometry.attributes.position.array;
        const L = this.data.links;
        for (let i = 0, j = 0; i < L.length; i++, j += 6) {
            const s = L[i].source, t = L[i].target;
            if (typeof s !== 'object' || typeof t !== 'object' || s.x == null || t.x == null) continue;
            a[j] = s.x; a[j + 1] = s.y; a[j + 2] = s.z;
            a[j + 3] = t.x; a[j + 4] = t.y; a[j + 5] = t.z;
        }
        b.geometry.attributes.position.needsUpdate = true;
        b.geometry.computeBoundingSphere?.();
    },

    _rgb(hex) {
        const m = String(hex).trim().replace('#', '');
        const f = m.length === 3 ? m.split('').map(c => c + c).join('') : m;
        const n = parseInt(f, 16);
        return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    },

    _resize() {
        if (!this.fg || !this.el) return;
        const r = this.el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) { this.fg.width(r.width).height(r.height); this._dirty = true; }
    },

    // ── Veri: 2D'nin kurduğu düğümlerden temiz kopya ──
    setData() {
        if (!this.fg) return;
        const nodes = Graph.nodes.map(n => ({
            id: n.id, label: n.label, group: n.group, folder: n.folder, tagName: n.tagName,
            size: n.size, fs: n.fs, deg: n.deg, count: n.count, prio: n.prio, hub: n.hub,
        }));
        const id = x => (typeof x === 'object' ? x.id : x);
        const links = Graph.links.map(l => ({ source: id(l.source), target: id(l.target), type: l.type, cross: l.cross }));
        this.data = { nodes, links };
        this._byId = new Map(nodes.map(n => [n.id, n]));
        // Adı her zaman görünecek adaylar: klasörler + en çok bağlantılı notlar
        const notes = nodes.filter(n => n.group === 'note').sort((a, b) => b.prio - a.prio);
        this._always = new Set([...nodes.filter(n => n.group === 'folder').map(n => n.id), ...notes.slice(0, 14).map(n => n.id)]);
        this._order = [...nodes].sort((a, b) => b.prio - a.prio);
        this._hover = this._selected = null;
        this._focus = null;
        this._fitted = false;
        this.labelLayer.innerHTML = '';
        this._labels.clear();
        this.fg.backgroundColor(Graph.colors.bg);
        // Büyük grafikte küreler daha az üçgenle (fark edilmez, GPU rahatlar)
        this.fg.nodeResolution(nodes.length > 800 ? 8 : nodes.length > 400 ? 10 : 14);
        this.fg.graphData(this.data);
        this._buildBatch();
        this._applyStyles();
        if (Graph.searchQuery) this.filter(Graph.searchQuery);
        // Eşleşme yoksa da kamerayı makul bir yere al (ısınma bitmeden)
        setTimeout(() => { if (!this._fitted) this.fit(0); }, 60);
    },

    // ── Renkler / vurgu ──
    _hexA(hex, a) {
        const h = String(hex).trim();
        if (h.startsWith('rgba') || h.startsWith('rgb')) return h;
        const m = h.replace('#', '');
        const f = m.length === 3 ? m.split('').map(c => c + c).join('') : m;
        const n = parseInt(f, 16);
        return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
    },
    _isLit(n) {
        if (this._focus) return this._focus.has(n.id);
        if (this._expanded) return this._expanded.has(n.id);
        return true;
    },
    _linkOn(l) {
        const s = l.source.id ?? l.source, t = l.target.id ?? l.target;
        if (this._focus) return this._focus.has(s) && this._focus.has(t) && (s === this._focusId || t === this._focusId);
        if (this._expanded) return this._expanded.has(s) && this._expanded.has(t);
        return false;
    },
    _applyStyles() {
        if (!this.fg) return;
        const c = Graph.colors;
        const lightTheme = c.light;
        const base = { note: c.note, folder: c.folder, tag: c.tag };
        const hot = this._focus || this._expanded;
        const accent = this._hover && !this._selected ? c.accentHover : c.accent;
        // Toplu çizgiler: renk türe göre, saydamlık vurguya göre
        if (this._batch) {
            const normal = this._rgb(lightTheme ? '#323232' : '#f0ebe0');
            const tagc = this._rgb(lightTheme ? '#7a7a7a' : (c.tag.startsWith('#') ? c.tag : '#d9b26a'));
            const col = this._batch.geometry.attributes.color.array;
            this.data.links.forEach((l, i) => {
                const v = l.type === 'tag' ? tagc : normal;
                col.set(v, i * 6); col.set(v, i * 6 + 3);
            });
            this._batch.geometry.attributes.color.needsUpdate = true;
            this._batch.material.opacity = hot ? (lightTheme ? 0.07 : 0.045) : (lightTheme ? 0.3 : 0.2);
        }
        this.fg
            .linkVisibility(l => !this._batch || this._linkOn(l))   // toplu modda kütüphane sadece vurgulu bağlantıları çizer
            .nodeColor(n => {
                const col = base[n.group] || c.note;
                if (!hot) return col;
                if (n.id === this._focusId) return n.group === 'note' ? (lightTheme ? c.note : '#ffffff') : col;
                return this._isLit(n) ? col : this._hexA(col, lightTheme ? 0.12 : 0.1);
            })
            .linkColor(l => {
                if (this._linkOn(l)) return accent;
                if (hot) return lightTheme ? 'rgba(80,80,80,0.05)' : 'rgba(240,235,224,0.035)';
                if (l.type === 'tag') return lightTheme ? 'rgba(120,120,120,0.25)' : 'rgba(217,178,106,0.2)';
                return lightTheme ? 'rgba(50,50,50,0.28)' : 'rgba(240,235,224,0.2)';
            })
            .linkWidth(l => this._linkOn(l) ? 1.4 : 0)
            .linkDirectionalParticles(l => this._linkOn(l) ? 2 : 0)
            .linkDirectionalParticleWidth(2.2)
            .linkDirectionalParticleSpeed(0.006)
            .linkDirectionalParticleColor(() => c.accentHover);
        this._dirty = true;
    },

    _neighbors(id) {
        const ids = new Set([id]);
        for (const l of this.data.links) {
            const s = l.source.id ?? l.source, t = l.target.id ?? l.target;
            if (s === id) ids.add(t); else if (t === id) ids.add(s);
        }
        return ids;
    },
    _setFocus(node) {
        if (node) { this._focusId = node.id; this._focus = this._neighbors(node.id); }
        else { this._focusId = null; this._focus = null; }
        this._applyStyles();
    },

    // ── Fare: 2D ile aynı gecikmeler (çakma yok) ──
    _onHover(n) {
        this.el.style.cursor = n ? 'pointer' : '';
        clearTimeout(this._hoverInT); clearTimeout(this._hoverOutT);
        if (n) {
            this._hover = n;
            Graph.showTooltip(n);
            const apply = () => { if (this._hover === n) { this._hoverActive = true; this._setFocus(n); } };
            if (this._hoverActive || this._selected) apply();
            else this._hoverInT = setTimeout(apply, Graph.HOVER_IN_MS);
        } else {
            this._hover = null;
            Graph.hideTooltip();
            this._hoverOutT = setTimeout(() => {
                if (this._hover) return;
                this._hoverActive = false;
                this._setFocus(this._selected);
            }, Graph.HOVER_OUT_MS);
        }
    },

    _onClick(n) {
        const now = performance.now();
        if (this._lastClick.id === n.id && now - this._lastClick.t < 320) {
            this._lastClick = { id: null, t: 0 };
            Graph.handleDoubleClick(n);
            return;
        }
        this._lastClick = { id: n.id, t: now };
        if (this._selected?.id === n.id) { this.deselect(); return; }
        this.select(n);
    },

    select(n, fly = true) {
        this._selected = n;
        this._setFocus(n);
        Graph.updateInfoPanel(n);
        if (fly) this.flyTo(n);
    },
    deselect() {
        this._selected = null;
        this._setFocus(this._hover && this._hoverActive ? this._hover : null);
        Graph.updateInfoPanel(null);
    },

    focusNode(id) {
        const n = this._byId?.get(id);
        if (n) this.select(n);
    },

    // Kamera düğüme yumuşakça uçar; komşuları sığacak kadar uzakta durur
    flyTo(n, ms = 1000) {
        if (!this.fg || n.x == null) return;
        const nb = [...this._neighbors(n.id)].map(i => this._byId.get(i)).filter(Boolean);
        let r = 60;
        nb.forEach(m => { r = Math.max(r, Math.hypot(m.x - n.x, m.y - n.y, m.z - n.z)); });
        const dist = Math.min(900, r * 2.4 + 60);
        const len = Math.hypot(n.x, n.y, n.z) || 1;
        const cam = this.fg.camera().position;
        // Mevcut bakış yönünü koru (kafa karışmasın), sadece yaklaş
        let dx = cam.x - n.x, dy = cam.y - n.y, dz = cam.z - n.z;
        const dl = Math.hypot(dx, dy, dz) || 1;
        if (dl < 1) { dx = n.x / len; dy = n.y / len; dz = n.z / len; }
        else { dx /= dl; dy /= dl; dz /= dl; }
        this.fg.cameraPosition({ x: n.x + dx * dist, y: n.y + dy * dist, z: n.z + dz * dist }, { x: n.x, y: n.y, z: n.z }, ms);
    },

    // Sığdırma: uçtaki birkaç düğüm yüzünden her şey küçülmesin; düğümlerin %92'sine göre
    fit(ms = 600) {
        if (!this.fg || !this.data?.nodes.length) return;
        const ns = this.data.nodes.filter(n => n.x != null);
        if (!ns.length) return;
        const cx = ns.reduce((a, n) => a + n.x, 0) / ns.length;
        const cy = ns.reduce((a, n) => a + n.y, 0) / ns.length;
        const cz = ns.reduce((a, n) => a + n.z, 0) / ns.length;
        const d = ns.map(n => Math.hypot(n.x - cx, n.y - cy, n.z - cz)).sort((a, b) => a - b);
        const r = Math.max(60, d[Math.floor((d.length - 1) * 0.92)]);
        const cam = this.fg.camera();
        const W = this.el.clientWidth || 800, H = this.el.clientHeight || 600;
        const vfov = (cam.fov || 50) * Math.PI / 180;
        const hfov = 2 * Math.atan(Math.tan(vfov / 2) * (W / H));
        const dist = r / Math.sin(Math.min(vfov, hfov) / 2) * 1.0;
        const p = cam.position;
        let dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
        const l = Math.hypot(dx, dy, dz);
        if (l < 1) { dx = 0; dy = 0; dz = 1; } else { dx /= l; dy /= l; dz /= l; }
        this.fg.cameraPosition({ x: cx + dx * dist, y: cy + dy * dist, z: cz + dz * dist }, { x: cx, y: cy, z: cz }, ms);
    },
    zoomBy(f) {
        if (!this.fg) return;
        const cam = this.fg.camera().position;
        const ctl = this.fg.controls();
        const t = ctl?.target || { x: 0, y: 0, z: 0 };
        this.fg.cameraPosition({ x: t.x + (cam.x - t.x) * f, y: t.y + (cam.y - t.y) * f, z: t.z + (cam.z - t.z) * f }, { x: t.x, y: t.y, z: t.z }, 350);
    },
    reset() { this.deselect(); this.fit(700); },

    // ── Arama ──
    filter(query) {
        const q = trLower(query || '').trim();
        if (!this.data) return;
        if (!q) { this._match = this._expanded = null; this._applyStyles(); return; }
        this._match = new Set(this.data.nodes.filter(n => trLower(n.label).includes(q)).map(n => n.id));
        this._expanded = new Set(this._match);
        for (const l of this.data.links) {
            const s = l.source.id ?? l.source, t = l.target.id ?? l.target;
            if (this._match.has(s)) this._expanded.add(t);
            if (this._match.has(t)) this._expanded.add(s);
        }
        this._applyStyles();
    },

    // ── Adlar: HTML katmanı, az sayıda, çakışmasız ──
    _labelLoop() {
        this._raf = requestAnimationFrame(() => this._labelLoop());
        if (!this.fg || !this.data) return;
        const cam = this.fg.camera();
        const p = cam.position, q = cam.quaternion;
        const key = `${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)},${q.x.toFixed(4)},${q.y.toFixed(4)},${q.z.toFixed(4)}`;
        if (!this._dirty && key === this._camKey) return;   // hiçbir şey değişmedi
        this._camKey = key;
        this._dirty = false;
        if (this._posDirty) { this._posDirty = false; this._updateBatchPositions(); }
        this._layoutLabels(cam);
    },

    _layoutLabels(cam) {
        const W = this.el.clientWidth, H = this.el.clientHeight;
        const m = cam.matrixWorldInverse.elements;
        const c = Graph.colors;
        // Hangi adlar aday: odak/arama varsa onlar, yoksa her zaman görünenler
        let cand;
        if (this._focus) cand = this._order.filter(n => this._focus.has(n.id));
        else if (this._match) cand = this._order.filter(n => this._match.has(n.id) || (n.group === 'folder' && this._expanded.has(n.id)));
        else cand = this._order.filter(n => this._always.has(n.id));
        cand = cand.slice(0, 60);

        const boxes = [];
        const used = new Set();
        const hit = (b) => boxes.some(o => b.x1 < o.x2 && b.x2 > o.x1 && b.y1 < o.y2 && b.y2 > o.y1);
        // Seçili / üstündeki düğüm her zaman önce
        if (this._focusId) {
            const i = cand.findIndex(n => n.id === this._focusId);
            if (i > 0) cand.unshift(cand.splice(i, 1)[0]);
        }
        for (const n of cand) {
            if (n.x == null) continue;
            const zc = m[2] * n.x + m[6] * n.y + m[10] * n.z + m[14];
            if (zc > -1) continue;                       // kameranın arkasında
            const depth = -zc;
            const s = this.fg.graph2ScreenCoords(n.x, n.y, n.z);
            if (s.x < -50 || s.y < -20 || s.x > W + 50 || s.y > H + 20) continue;
            const scale = Math.max(0.88, Math.min(1.3, 600 / depth));
            const fs = (n.group === 'folder' ? 13 : n.group === 'tag' ? 10 : 12) * scale;
            const w = n.label.length * fs * 0.56 + 6, h = fs * 1.35;
            const r = n.size * 0.6 * Math.min(2, 520 / depth);
            const b = { x1: s.x - w / 2, x2: s.x + w / 2, y1: s.y + r + 2, y2: s.y + r + 2 + h };
            const isFocus = n.id === this._focusId;
            if (!isFocus && hit(b)) continue;
            boxes.push(b);
            used.add(n.id);
            let el = this._labels.get(n.id);
            if (!el) {
                el = document.createElement('div');
                el.className = 'g3-label g3-' + n.group;
                el.textContent = n.label;
                this.labelLayer.appendChild(el);
                this._labels.set(n.id, el);
            }
            const fade = Math.max(0.35, Math.min(1, 900 / depth));
            el.style.transform = `translate(${(b.x1).toFixed(1)}px, ${(b.y1).toFixed(1)}px)`;
            el.style.fontSize = fs.toFixed(1) + 'px';
            el.style.opacity = (isFocus ? 1 : fade).toFixed(2);
            el.classList.toggle('g3-focus', isFocus);
            el.style.display = '';
        }
        for (const [id, el] of this._labels) if (!used.has(id)) el.style.display = 'none';
    },
};
