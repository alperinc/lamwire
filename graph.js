/* ═══════════════════════════════════════════════════════
   LAMWIRE — graph.js
   D3 kuvvet yönlü grafik.
   Okunabilirlik ilkeleri:
   · Marka renkleri: notlar krem (açık temada koyu gri), klasörler turuncu, etiketler kehribar;
     parlak / ışıltılı düğümler. Klasörler renkle değil konumla ayrışır (yan yana toplanır).
   · Düğüm boyutu bağlantı sayısıyla büyür: merkez notlar öne çıkar.
   · Etiketler varsayılan kapalı (düğümlerin yarısına yakını etiket olabiliyor).
   · Adlar çakışmaz: önemliden önemsize yerleştirilir, yer yoksa gizlenir;
     yakınlaştırdıkça daha fazlası görünür.
   · Aynı klasörün notları birbirine yakın durur (renkli adacıklar).
   ═══════════════════════════════════════════════════════ */

// Grafik renk paletleri: zemin her zaman temanın kendi rengi kalır, palet yalnız düğümleri boyar.
// Koyu ve açık temanın paletleri ayrıdır; her temada ayrıca 'default' (temanın kendi renkleri) seçilebilir.
const GRAPH_PALETTES = {
    dark: {
        winter: { note: '#FFF6F6', folder: '#DB1A1A', tag: '#5E9E9B' },
        cobalt: { note: '#FFF6F6', folder: '#5A7ACD', tag: '#DB1A1A' },
        ember:  { note: '#FFF6F6', folder: '#FF8400', tag: '#DB1A1A' },
        neon:   { note: '#00CAFF', folder: '#00FFDE', tag: '#3D86FF' },
    },
    light: {
        sunset: { note: '#143F6B', folder: '#F55353', tag: '#E89A20' },
        blaze:  { note: '#003049', folder: '#F77F00', tag: '#D62828' },
        violet: { note: '#190482', folder: '#7752FE', tag: '#8E8FFA' },
    },
};
const _hex = h => { h = h.replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
const _mix = (a, b, t) => { const x = _hex(a), y = _hex(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
const _rgba = (h, a) => `rgba(${_hex(h).join(',')},${a})`;

const Graph = {
    svg: null,
    simulation: null,
    container: null,
    zoom: null,
    width: 0,
    height: 0,
    nodes: [],
    links: [],
    selectedNode: null,
    hoveredNode: null,
    searchQuery: '',
    showTags: false,
    _resizeObserver: null,
    _eventsBound: false,
    _forced: new Set(),        // adı her durumda gösterilecek düğümler (odak, arama)
    _labelOrder: [],
    _userZoomed: false,
    _layoutQueued: false,
    _tickCount: 0,


    // ── Tema renkleri ──
    get colors() {
        const b = document.body;
        const light = b.classList.contains('light');
        const pid = this.palettes[light ? 'light' : 'dark'];
        const key = (light ? 'l' : 'd') + (b.dataset.accent || '') + pid;
        if (this._colorKey !== key) {
            const css = n => getComputedStyle(b).getPropertyValue(n).trim();
            this._colorCache = {
                light,
                bg: css('--bg-primary') || (light ? '#ffffff' : '#08090A'),
                text: css('--text-primary') || (light ? '#171717' : '#f0ebe0'),
                textSoft: css('--text-secondary') || (light ? '#404040' : '#c8c0b2'),
                textDim: css('--text-muted') || (light ? '#666666' : '#8a8174'),
                // Düğüm renkleri temadan (--graph-*): koyu krem/turuncu/kehribar, açık koyu gri/turuncu/gri
                note: css('--graph-note') || (light ? '#262626' : '#f5f0e8'),
                noteHover: light ? '#4a4a4a' : '#ffffff',
                noteBorder: light ? '#171717' : '#d0c8c0',
                folder: css('--graph-folder') || '#e67e22',
                folderHover: css('--accent-hover') || '#f39c12',
                folderBorder: css(light ? '--accent-dark' : '--accent-light') || '#f5b041',
                tag: css('--graph-tag') || (light ? '#a3a3a3' : '#d9b26a'),
                tagHover: light ? '#bdbdbd' : '#ecc98a',
                tagBorder: light ? '#8a8a8a' : '#d9b26a',
                accent: css('--accent-primary') || '#e67e22',
                accentHover: css('--accent-hover') || '#f39c12',
                gridDot: css('--border-subtle') || (light ? '#efefee' : '#181b22'),
                link: light ? 'rgba(60,60,60,0.22)' : 'rgba(240,235,224,0.16)',
                linkTag: light ? 'rgba(120,120,120,0.22)' : 'rgba(217,178,106,0.18)',
                linkDim: light ? 'rgba(100,100,100,0.08)' : 'rgba(240,235,224,0.04)',
            };
            const v = GRAPH_PALETTES[light ? 'light' : 'dark'][pid];
            if (v) {
                const c = this._colorCache, w = light ? '#000000' : '#ffffff';
                Object.assign(c, {
                    note: v.note, noteHover: _mix(v.note, w, 0.25), noteBorder: _mix(v.note, w, 0.15),
                    folder: v.folder, folderHover: _mix(v.folder, w, 0.2), folderBorder: _mix(v.folder, w, 0.3),
                    tag: v.tag, tagHover: _mix(v.tag, w, 0.2), tagBorder: _mix(v.tag, w, 0.15),
                    accent: v.folder, accentHover: _mix(v.folder, w, 0.2),
                    linkTag: _rgba(v.tag, light ? 0.3 : 0.25),
                });
            }
            this._paintWrapper(v || null);
            this._colorKey = key;
        }
        return this._colorCache;
    },

    nodeColor(d) {
        return this.colors[d.group] || this.colors.note;
    },

    // ── Ayarlar (etiketler aç/kapa, tema başına renk paleti) ──
    palettes: { dark: 'default', light: 'default' },
    loadPrefs() {
        let p = {};
        try { p = JSON.parse(localStorage.getItem('lamwire_graph') || '{}'); } catch (e) { }
        this.showTags = !!p.tags;
        const pal = (p.palette && typeof p.palette === 'object') ? p.palette : {};
        this.palettes = {
            dark: GRAPH_PALETTES.dark[pal.dark] ? pal.dark : 'default',
            light: GRAPH_PALETTES.light[pal.light] ? pal.light : 'default',
        };
        this.applyPalette();
    },
    savePrefs() {
        try {
            const p = JSON.parse(localStorage.getItem('lamwire_graph') || '{}');   // 3D ayarı vb. korunur
            p.tags = this.showTags; p.palette = this.palettes;
            localStorage.setItem('lamwire_graph', JSON.stringify(p));
        } catch (e) { }
    },
    // Lejant, 3D adları ve paneldeki vurgu renkleri paletle uyumlu olsun (zemin değişmez)
    _paintWrapper(v) {
        const w = document.querySelector('.graph-canvas-wrapper');
        if (!w) return;
        const VARS = { '--graph-note': 'note', '--graph-folder': 'folder', '--graph-tag': 'tag', '--accent-primary': 'folder' };
        Object.entries(VARS).forEach(([k, f]) => v ? w.style.setProperty(k, v[f]) : w.style.removeProperty(k));
        v ? w.style.setProperty('--accent-rgb', _hex(v.folder).join(',')) : w.style.removeProperty('--accent-rgb');
    },
    applyPalette() { this._colorKey = null; void this.colors; },
    // theme: 'dark' | 'light'; id: o temanın paletlerinden biri ya da 'default'
    setPalette(theme, id) {
        if (!this._prefsLoaded) { this.loadPrefs(); this._prefsLoaded = true; }
        this.palettes[theme] = GRAPH_PALETTES[theme]?.[id] ? id : 'default';
        this.savePrefs();
        this.applyPalette();
        if (typeof App !== 'undefined' && AppState?.viewMode === 'graph' && App.initializeGraph) App.initializeGraph();
    },
    toggleTags() {
        this.showTags = !this.showTags;
        this.savePrefs();
        this._syncTagButton();
        this.refresh(false);
    },
    _syncTagButton() {
        const btn = document.getElementById('graph-toggle-tags');
        if (!btn) return;
        btn.classList.toggle('active', this.showTags);
        btn.title = this.showTags ? _t('graph.hideTags') : _t('graph.showTags');
        btn.setAttribute('aria-pressed', String(this.showTags));
    },

    // ── Boyutlar ──
    updateDimensions() {
        if (!this.container) return;
        const r = this.container.getBoundingClientRect();
        this.width = Math.max(300, r.width || 800);
        this.height = Math.max(300, r.height || 600);
    },

    // ── SVG ──
    createSVG() {
        if (!this.container) return;
        d3.select(this.container).select('svg').remove();
        const c = this.colors;

        this.svg = d3.select(this.container)
            .append('svg')
            .attr('width', '100%').attr('height', '100%')
            .attr('viewBox', `0 0 ${this.width} ${this.height}`)
            .attr('preserveAspectRatio', 'xMidYMid meet')
            .style('background', 'transparent')
            .style('display', 'block');

        const defs = this.svg.append('defs');
        const glow = defs.append('filter').attr('id', 'lg-glow')
            .attr('x', '-50%').attr('y', '-50%').attr('width', '200%').attr('height', '200%');
        glow.append('feGaussianBlur').attr('stdDeviation', '3').attr('result', 'b');
        const gm = glow.append('feMerge');
        gm.append('feMergeNode').attr('in', 'b');
        gm.append('feMergeNode').attr('in', 'SourceGraphic');
        ['note', 'tag', 'folder'].forEach(g => {
            const rg = defs.append('radialGradient').attr('id', `lg-grad-${g}`).attr('cx', '35%').attr('cy', '35%');
            rg.append('stop').attr('offset', '0%').attr('stop-color', c[`${g}Hover`]);
            rg.append('stop').attr('offset', '100%').attr('stop-color', c[g]);
        });
        const glowH = defs.append('filter').attr('id', 'lg-glow-strong')
            .attr('x', '-80%').attr('y', '-80%').attr('width', '260%').attr('height', '260%');
        glowH.append('feGaussianBlur').attr('stdDeviation', '6').attr('result', 'b');
        const gmH = glowH.append('feMerge');
        gmH.append('feMergeNode').attr('in', 'b');
        gmH.append('feMergeNode').attr('in', 'SourceGraphic');

        const grid = defs.append('pattern').attr('id', 'lg-grid')
            .attr('width', 38).attr('height', 38).attr('patternUnits', 'userSpaceOnUse');
        grid.append('circle').attr('cx', 19).attr('cy', 19).attr('r', 0.6).attr('fill', c.gridDot);
        this.svg.append('rect').attr('width', '100%').attr('height', '100%')
            .attr('fill', 'url(#lg-grid)').attr('opacity', 0.55);

        this.zoomGroup = this.svg.append('g').attr('class', 'lg-zoom');
        this.linkGroup = this.zoomGroup.append('g').attr('class', 'lg-links');
        this.nodeGroup = this.zoomGroup.append('g').attr('class', 'lg-nodes');
        this.labelGroup = this.zoomGroup.append('g').attr('class', 'lg-labels');

        this._userZoomed = false;
        this.zoom = d3.zoom().scaleExtent([0.15, 5])
            .on('zoom', (e) => {
                this.zoomGroup.attr('transform', e.transform);
                if (e.sourceEvent) this._userZoomed = true;
                this.queueLabelLayout();
            });
        this.svg.call(this.zoom);

        this.svg.on('click', (e) => {
            if (e.target.tagName === 'svg' || e.target.tagName === 'rect') this.deselectAll();
        });
    },

    // ── Veri ──
    buildGraphData() {
        if (!this._prefsLoaded) { this.loadPrefs(); this._prefsLoaded = true; }
        const nodeMap = new Map();
        const links = [];
        const hiddenFolders = new Set(AppState.folders.filter(f => f.hiddenInGraph).map(f => f.name));
        const visible = AppState.notes.filter(n => !hiddenFolders.has(n.folder));

        visible.forEach(n => nodeMap.set(n.id, { id: n.id, label: n.title, group: 'note', folder: n.folder, deg: 0, count: 0 }));

        // Klasörler: sadece notu olanlar (boş klasör düğümü kalabalık yapar)
        AppState.folders.forEach(f => {
            if (f.hiddenInGraph) return;
            const count = visible.filter(n => n.folder === f.name).length;
            if (!count) return;
            nodeMap.set(`folder:${f.name}`, { id: `folder:${f.name}`, label: f.name, group: 'folder', deg: 0, count });
        });
        visible.forEach(n => {
            const fid = `folder:${n.folder}`;
            if (nodeMap.has(fid)) links.push({ source: n.id, target: fid, type: 'folder' });
        });

        // Not → not bağlantıları
        const seen = new Set();
        visible.forEach(n => {
            WikiLinks.all(n.content).forEach(l => {
                const linked = WikiLinks.find(l.target);
                if (!linked || linked.id === n.id || hiddenFolders.has(linked.folder)) return;
                const key = [n.id, linked.id].sort().join('|');
                if (seen.has(key)) return;
                seen.add(key);
                links.push({ source: n.id, target: linked.id, type: 'link', cross: n.folder !== linked.folder });
                nodeMap.get(n.id).deg++;
                nodeMap.get(linked.id).deg++;
            });
        });

        // Etiketler (açıksa)
        if (this.showTags) {
            visible.forEach(n => {
                noteTags(n).forEach(tag => {
                    const tid = `tag:${tag}`;
                    if (!nodeMap.has(tid)) nodeMap.set(tid, { id: tid, label: `#${tag}`, group: 'tag', tagName: tag, deg: 0 });
                    links.push({ source: n.id, target: tid, type: 'tag' });
                    nodeMap.get(tid).deg++;
                });
            });
        }

        // Boyut: bağlantı sayısının karekökü (merkezler belirgin, küçükler kaybolmaz)
        nodeMap.forEach(d => {
            if (d.group === 'folder') d.size = Math.min(26, 11 + Math.sqrt(d.count) * 2.6);
            else if (d.group === 'note') d.size = Math.min(22, 5 + Math.sqrt(d.deg) * 3.4);
            else d.size = Math.min(7, 3 + Math.sqrt(d.deg) * 1.2);
            d.fs = d.group === 'folder' ? 13 : d.group === 'note' ? (d.deg >= 6 ? 12.5 : 11.5) : 9.5;
            // Ad yerleşim önceliği: klasörler, sonra çok bağlantılı notlar
            // Etiket adları en sonda: not ve klasör adlarından kalan boşluğa sığdığı kadar görünür
            d.prio = d.group === 'folder' ? 1000 + d.count : d.group === 'note' ? d.deg * 10 + (d.size) : -1000 + d.deg;
        });

        this.nodes = Array.from(nodeMap.values());
        this.links = links;
        this._labelOrder = [...this.nodes].sort((a, b) => b.prio - a.prio);
        // En çok bağlantılı 3 not "merkez": adı küçük düğümlerin üstünden geçebilir (ama başka ada binmez)
        this.nodes.forEach(n => { n.hub = false; });
        this.nodes.filter(n => n.group === 'note' && n.deg >= 4).sort((a, b) => b.deg - a.deg).slice(0, 3).forEach(n => { n.hub = true; });
    },

    // ── Kuvvetler ──
    createSimulation() {
        if (this.simulation) this.simulation.stop();
        const W = this.width, H = this.height;

        this.simulation = d3.forceSimulation(this.nodes)
            // Klasör adaları: not klasörüne sıkı bağlı; klasör içi bağlantı kısa/güçlü,
            // klasörler arası uzun/zayıf; klasörler birbirini daha çok iter
            .force('link', d3.forceLink(this.links).id(d => d.id)
                .distance(d => d.type === 'folder' ? 45 : d.type === 'tag' ? 70 : d.cross ? 150 : 70)
                .strength(d => d.type === 'folder' ? 0.8 : d.type === 'tag' ? 0.12 : d.cross ? 0.06 : 0.35))
            .force('charge', d3.forceManyBody()
                .strength(d => d.group === 'folder' ? -700 : d.group === 'note' ? -200 : -60)
                .distanceMax(500))
            .force('center', d3.forceCenter(W / 2, H / 2).strength(0.04))
            .force('collision', d3.forceCollide().radius(d => d.size + (d.group === 'tag' ? 4 : 10)).strength(0.8))
            .force('x', d3.forceX(W / 2).strength(0.07))
            .force('y', d3.forceY(H / 2).strength(0.07))
            .alphaDecay(0.028)
            .velocityDecay(0.35)
            .stop();

        // Isınma: düzen ekranda sallanmadan oturur, ilk görüntü hemen düzgün
        const warm = Math.min(320, 120 + this.nodes.length * 2);
        for (let i = 0; i < warm; i++) this.simulation.tick();
    },

    // ── Çizim ──
    render() {
        const self = this;
        const c = this.colors;

        // Bağlantılar (not → klasör çizgileri çizilmez: renk zaten klasörü söylüyor)
        const drawn = this.links.filter(l => l.type !== 'folder');
        this.linkElements = this.linkGroup.selectAll('line')
            .data(drawn).enter().append('line')
            .attr('stroke', d => d.type === 'tag' ? c.linkTag : c.link)
            .attr('stroke-width', d => d.type === 'link' ? 1.2 : 0.8)
            .attr('stroke-dasharray', d => d.type === 'tag' ? '3,4' : null);

        this.nodeElements = this.nodeGroup.selectAll('g')
            .data(this.nodes).enter().append('g')
            .attr('class', d => `lg-node lg-${d.group}`)
            .style('cursor', 'pointer')
            .call(d3.drag()
                .on('start', (e, d) => this.dragStart(e, d))
                .on('drag', (e, d) => this.dragMove(e, d))
                .on('end', (e, d) => this.dragEnd(e, d)));

        this.nodeElements.append('circle').attr('class', 'lg-node-glow')
            .attr('r', d => d.size + 5)
            .attr('fill', d => this.nodeColor(d))
            .attr('opacity', 0)
            .attr('filter', 'url(#lg-glow-strong)');

        // Parlak düğüm: radyal geçiş, ince kenar, yumuşak ışıltı, sol üstte parlama noktası
        this.nodeElements.append('circle').attr('class', 'lg-node-main')
            .attr('r', d => d.size)
            .attr('fill', d => `url(#lg-grad-${d.group})`)
            .attr('stroke', d => c[`${d.group}Border`])
            .attr('stroke-width', 1.5)
            // Işıltı filtresi pahalı: kalabalık grafikte (150+ düğüm) kapalı, akıcılık öncelikli
            .attr('filter', this.nodes.length > 150 ? null : 'url(#lg-glow)');
        this.nodeElements.append('circle').attr('class', 'lg-node-inner')
            .attr('r', d => d.size * 0.3)
            .attr('cx', d => -d.size * 0.12).attr('cy', d => -d.size * 0.12)
            .attr('fill', '#ffffff').attr('opacity', 0.22)
            .attr('pointer-events', 'none');

        // Adlar: zemin renginde hale ile (çizgilerin üstünde de okunur)
        this.labelElements = this.labelGroup.selectAll('text')
            .data(this.nodes).enter().append('text')
            .attr('class', d => `lg-label lg-label-${d.group}`)
            .attr('text-anchor', 'middle')
            .attr('fill', d => d.group === 'folder' ? c.text : d.group === 'note' ? c.textSoft : c.textDim)
            .attr('font-size', d => d.fs + 'px')
            .attr('font-family', "'DM Sans', sans-serif")
            .attr('font-weight', d => d.group === 'folder' ? 700 : d.group === 'note' ? 600 : 500)
            .attr('font-style', d => d.group === 'tag' ? 'italic' : 'normal')
            .attr('stroke', c.bg).attr('stroke-width', 3.5).attr('stroke-linejoin', 'round')
            .attr('paint-order', 'stroke')
            .attr('pointer-events', 'none')
            .text(d => d.label.length > 26 ? d.label.slice(0, 25) + '…' : d.label);

        // Adların gerçek ölçüsü (yerleşim için bir kez): genişlik, taban çizgisinin üstü / altı
        // ("ç, ğ, ş" gibi uzantılar dahil; tahmin değil). Konum verilmeden ölçülür: taban çizgisi y=0.
        this.labelElements.each(function (d) {
            const bb = this.getBBox();
            d.tw = bb.width; d.ta = -bb.y; d.td = bb.height + bb.y;
        });

        this.nodeElements
            .on('mouseenter', function (_, d) { self.handleHover(d, this, true); })
            .on('mouseleave', function (_, d) { self.handleHover(d, this, false); })
            .on('click', function (ev, d) { ev.stopPropagation(); self.handleClick(d); })
            .on('dblclick', function (ev, d) { ev.stopPropagation(); self.handleDoubleClick(d); });

        this._applyPositions();
        this.renderLegend();
        this.svg.classed('lg-instant', true);
        this.fitToView(0);
        this.layoutLabels();   // ilk görüntü hemen düzgün (bir sonraki kareyi bekleme)
        requestAnimationFrame(() => requestAnimationFrame(() => this.svg && this.svg.classed('lg-instant', false)));
        this._syncTagButton();

        this._tickCount = 0;
        this.simulation.on('tick', () => {
            this._applyPositions();
            if (++this._tickCount % 8 === 0) this.queueLabelLayout();
        }).on('end', () => {
            this.layoutLabels();
            if (!this._userZoomed) this.fitToView(400);
        });
        this.simulation.alpha(0.08).restart();
    },

    // Adlar ekranda sabit boyutta kalır (haritalardaki gibi): yakınlaştırınca düğümler
    // açılır ama yazı büyümez, böylece daha çok ad sığar. Bu yüzden ofsetler 1/k ile ölçeklenir.
    _applyPositions() {
        const k = this._k || 1;
        this.linkElements
            .attr('x1', d => d.source.x).attr('y1', d => d.source.y)
            .attr('x2', d => d.target.x).attr('y2', d => d.target.y);
        this.nodeElements.attr('transform', d => `translate(${d.x},${d.y})`);
        this.labelElements
            .attr('x', d => d.lp === 'r' ? d.x + d.size + 5 / k : d.lp === 'l' ? d.x - d.size - 5 / k : d.x)
            .attr('y', d => d.lp === 't' ? d.y - d.size - 4 / k
                : (d.lp === 'r' || d.lp === 'l') ? d.y + (d.fs * 0.35) / k
                : d.y + d.size + (3 + d.fs * 0.95) / k);
    },

    // ── Ad yerleşimi: önemliden önemsize, çakışan gizlenir ──
    // Bir sonraki karede; sekme arka plandaysa rAF durur, zamanlayıcı yedek
    queueLabelLayout() {
        if (this._layoutQueued) return;
        this._layoutQueued = true;
        const go = () => {
            if (!this._layoutQueued) return;
            this._layoutQueued = false;
            this.layoutLabels();
        };
        requestAnimationFrame(go);
        setTimeout(go, 60);
    },

    layoutLabels() {
        if (!this.labelElements || !this.svg) return;
        const t = d3.zoomTransform(this.svg.node());
        const k = t.k, W = this.width, H = this.height;
        this._k = k;
        const forced = this._forced;
        const placed = [];

        // Sağ üstteki bilgi paneli açıksa onun altına ad yazma
        const panel = document.getElementById('graph-info-panel');
        if (panel && panel.classList.contains('visible') && this.container) {
            const pr = panel.getBoundingClientRect(), cr = this.container.getBoundingClientRect();
            placed.push({ x1: pr.left - cr.left - 8, x2: pr.right - cr.left, y1: pr.top - cr.top, y2: pr.bottom - cr.top + 8 });
        }
        // Lejantın altına da
        const legend = this.container?.parentElement?.querySelector('.graph-legend');
        if (legend && this.container) {
            const lr = legend.getBoundingClientRect(), cr = this.container.getBoundingClientRect();
            if (lr.width) placed.push({ x1: lr.left - cr.left - 6, x2: lr.right - cr.left + 6, y1: lr.top - cr.top - 6, y2: lr.bottom - cr.top });
        }

        const nodeBoxes = new Map();
        for (const n of this.nodes) {
            if (n.x == null) continue;
            const r = n.size * k + 2, nx = t.applyX(n.x), ny = t.applyY(n.y);
            nodeBoxes.set(n.id, { x1: nx - r, x2: nx + r, y1: ny - r, y2: ny + r });
        }
        const overNode = (b, selfId) => {
            for (const [id, nb] of nodeBoxes) if (id !== selfId && b.x1 < nb.x2 && nb.x1 < b.x2 && b.y1 < nb.y2 && nb.y1 < b.y2) return true;
            return false;
        };
        const hits = (b) => placed.some(p => b.x1 < p.x2 && p.x1 < b.x2 && b.y1 < p.y2 && p.y1 < b.y2);
        const inside = (b) => b.x1 >= 2 && b.x2 <= W - 2 && b.y1 >= 2 && b.y2 <= H - 2;   // kenardan taşma yok
        const order = forced.size ? [...this._labelOrder.filter(d => forced.has(d.id)), ...this._labelOrder.filter(d => !forced.has(d.id))] : this._labelOrder;

        for (const d of order) {
            d.showLabel = false;
            if (d.x == null) continue;
            const isForced = forced.has(d.id);
            if (this._focusOnly && !isForced) continue;   // odak dışı: ad yok
            const fs = d.fs, sx = t.applyX(d.x), sy = t.applyY(d.y);
            const w = d.tw || d.label.length * 6.5, r = d.size * k;
            const ta = d.ta || fs * 0.95, td = d.td || fs * 0.3, pad = 1.5;
            // Kutular, _applyPositions'taki gerçek taban çizgisi konumlarından kurulur
            const box = (x1, x2, base) => ({ x1: x1 - pad, x2: x2 + pad, y1: base - ta - pad, y2: base + td + pad });
            const baseB = sy + r + 3 + fs * 0.95, baseT = sy - r - 4, baseS = sy + fs * 0.35;
            // Aday konumlar: alt, üst, sağ, sol (ilk boş olan seçilir)
            const cands = [
                ['b', box(sx - w / 2, sx + w / 2, baseB)],
                ['t', box(sx - w / 2, sx + w / 2, baseT)],
                ['r', box(sx + r + 5, sx + r + 5 + w, baseS)],
                ['l', box(sx - r - 5 - w, sx - r - 5, baseS)],
            ];
            let pick = null;
            for (const [pos, box] of cands) {
                if (inside(box) && !hits(box) && (d.hub || d.group === 'folder' || !overNode(box, d.id))) { pick = [pos, box]; break; }
            }
            // Odakta komşu adlar: yer yoksa düğüm üstünden geçmeye izin ver, ama başka ada binme
            if (!pick && isForced) {
                for (const [pos, box] of cands) if (inside(box) && !hits(box)) { pick = [pos, box]; break; }
            }
            if (pick) {
                d.showLabel = true;
                d.lp = pick[0];
                placed.push(pick[1]);
            }
        }
        this.labelElements
            .classed('lbl-on', d => !!d.showLabel)
            .attr('text-anchor', d => d.lp === 'r' ? 'start' : d.lp === 'l' ? 'end' : 'middle')
            .attr('font-size', d => (d.fs / k) + 'px')
            .attr('stroke-width', 3.5 / k);
        this._applyPositions();
    },

    // ── Lejant: klasör renkleri ──
    renderLegend() {
        const el = this.container?.parentElement?.querySelector('.graph-legend');
        if (!el) return;
        const c = this.colors;
        const item = (color, text) => `<span class="graph-legend-item"><span class="graph-legend-dot" style="background:${color}"></span>${text}</span>`;
        const hint = (typeof Graph3D !== 'undefined' && Graph3D.enabled) ? _t('graph.hint3d') : _t('graph.hint');
        el.innerHTML = item(c.folder, _t('graph.folder')) + item(c.note, _t('graph.note')) + (this.showTags ? item(c.tag, _t('graph.tag')) : '') +
            `<span class="graph-legend-sep">│</span><span class="graph-legend-item graph-legend-hint">${hint}</span>`;
    },

    // ── Odak ──
    _neighbors(d) {
        const ids = new Set([d.id]);
        this.links.forEach(l => {
            if (l.source.id === d.id) ids.add(l.target.id);
            else if (l.target.id === d.id) ids.add(l.source.id);
        });
        return ids;
    },

    _emphasize(ids, color) {
        const c = this.colors;
        const on = (l) => ids.has(l.source.id) && ids.has(l.target.id);
        this.linkElements
            .style('stroke', l => on(l) ? color : c.linkDim)
            .style('stroke-width', l => on(l) ? 2 : 0.6);
        this.nodeElements.style('opacity', n => ids.has(n.id) ? 1 : 0.15);
        this.labelElements.classed('lbl-dim', false);
        this._forced = ids;
        this._focusOnly = true;
        this.layoutLabels();
    },

    // Fare ile gezinirken çakmayı önlemek için:
    // · boştan ilk girişte 90 ms beklenir (üstünden kayıp geçince tepki yok)
    // · odak açıkken düğümden düğüme anında geçilir
    // · çıkışta 160 ms beklenir; bu sürede başka düğüme girilirse "hepsi parlak"a hiç dönülmez
    HOVER_IN_MS: 90,
    HOVER_OUT_MS: 160,

    handleHover(d, element, entering) {
        clearTimeout(this._hoverOutTimer);
        if (entering) {
            this.hoveredNode = d;
            d3.select(element).select('.lg-node-main').transition().duration(150).attr('r', d.size * 1.25);
            d3.select(element).select('.lg-node-glow').transition().duration(150).attr('opacity', 0.35).attr('r', d.size * 1.9);
            clearTimeout(this._hoverInTimer);
            const apply = () => {
                if (this.hoveredNode !== d) return;
                this._hoverActive = true;
                this._emphasize(this._neighbors(d), this.colors.accentHover);
            };
            if (this._hoverActive || this.selectedNode) apply();
            else this._hoverInTimer = setTimeout(apply, this.HOVER_IN_MS);
            this.showTooltip(d);
        } else {
            if (this.hoveredNode === d) this.hoveredNode = null;
            clearTimeout(this._hoverInTimer);
            d3.select(element).select('.lg-node-main').transition().duration(200).attr('r', d.size);
            d3.select(element).select('.lg-node-glow').transition().duration(200).attr('opacity', 0);
            this.hideTooltip();
            this._hoverOutTimer = setTimeout(() => {
                if (this.hoveredNode) return;
                this._hoverActive = false;
                this.selectedNode ? this.highlightConnections(this.selectedNode) : this.resetHighlights();
            }, this.HOVER_OUT_MS);
        }
    },

    handleClick(d) {
        if (this.selectedNode?.id === d.id) { this.deselectAll(); return; }
        this.selectedNode = d;
        this.highlightConnections(d);
        this.updateInfoPanel(d);
        this.fitToView(600, this._neighbors(d));   // seçilen not ve komşuları ekrana yayılsın
    },

    handleDoubleClick(d) {
        if (d.group === 'note') {
            App.openNote(d.id);
        } else if (d.group === 'tag') {
            if (typeof App.searchTag === 'function') App.searchTag(d.tagName);
        } else if (d.group === 'folder') {
            App.selectFolder(d.label);
            Toast.show(_t('folder.selected', { name: d.label }), 'info');
        }
    },

    highlightConnections(d) { this._emphasize(this._neighbors(d), this.colors.accent); },

    deselectAll() {
        this.selectedNode = null;
        this.resetHighlights();
        this.updateInfoPanel(null);
    },

    resetHighlights() {
        if (!this.linkElements) return;
        const c = this.colors;
        this.linkElements
            .style('stroke', d => d.type === 'tag' ? c.linkTag : c.link)
            .style('stroke-width', d => d.type === 'link' ? 1.2 : 0.8);
        this.nodeElements.style('opacity', 1);
        this.labelElements.classed('lbl-dim', false);
        this._forced = new Set();
        this._focusOnly = false;
        if (this.searchQuery) this.filterNodes(this.searchQuery);
        else this.layoutLabels();
    },

    // ── İpucu ──
    showTooltip(d) {
        let tt = document.getElementById('graph-tooltip');
        if (!tt) {
            tt = document.createElement('div');
            tt.id = 'graph-tooltip';
            tt.className = 'graph-tooltip';
            document.body.appendChild(tt);
        }
        const conns = this._neighbors(d).size - 1;
        const types = {
            note: '<i class="fa-solid fa-file-lines"></i> ' + _t('graph.note'),
            tag: '<i class="fa-solid fa-tag"></i> ' + _t('graph.tag'),
            folder: '<i class="fa-solid fa-folder"></i> ' + _t('graph.folder'),
        };
        tt.innerHTML = `
      <div class="graph-tooltip-title">${this._esc(d.label)}</div>
      <div class="graph-tooltip-meta">${types[d.group]} · ${d.group === 'folder' ? _t('graph.nNotes', { n: d.count }) : _t('graph.nLinks', { n: conns })}</div>
      ${d.folder ? `<div class="graph-tooltip-meta"><span class="graph-tooltip-dot" style="background:${this.colors.folder}"></span> ${this._esc(d.folder)}</div>` : ''}
    `;
        tt.classList.add('visible');
        const move = (e) => { tt.style.left = (e.clientX + 16) + 'px'; tt.style.top = (e.clientY - 10) + 'px'; };
        document.addEventListener('mousemove', move);
        tt._mv = move;
    },

    hideTooltip() {
        const tt = document.getElementById('graph-tooltip');
        if (!tt) return;
        tt.classList.remove('visible');
        if (tt._mv) { document.removeEventListener('mousemove', tt._mv); tt._mv = null; }
    },

    // ── Bilgi paneli ──
    updateInfoPanel(d) {
        const panel = document.getElementById('graph-info-panel');
        if (!panel) return;
        if (!d) { panel.classList.remove('visible'); return; }

        const ids = this._neighbors(d);
        ids.delete(d.id);
        const connected = this.nodes.filter(n => ids.has(n.id)).sort((a, b) => b.prio - a.prio);
        const typeLabel = {
            note: '<i class="fa-solid fa-file-lines"></i> ' + _t('graph.note'),
            tag: '<i class="fa-solid fa-tag"></i> ' + _t('graph.tag'),
            folder: '<i class="fa-solid fa-folder"></i> ' + _t('graph.folder'),
        };
        const typeName = { note: _t('graph.noteLower'), tag: _t('graph.tagLower'), folder: _t('graph.folderLower') };

        let actionBtn = '';
        if (d.group === 'note') {
            actionBtn = `<button class="btn btn-primary btn-sm" onclick="App.openNote('${this._esc(d.id)}')"><i class="fa-solid fa-pen-to-square"></i> ${_t('graph.openNote')}</button>`;
        } else if (d.group === 'folder') {
            actionBtn = `<button class="btn btn-primary btn-sm" onclick="App.selectFolder('${this._esc(d.label)}')"><i class="fa-solid fa-folder-open"></i> ${_t('graph.viewFolder')}</button>`;
        } else if (d.group === 'tag') {
            actionBtn = `<button class="btn btn-primary btn-sm" onclick="App.searchTag('${this._esc(d.tagName)}')"><i class="fa-solid fa-filter"></i> ${_t('graph.filterTag')}</button>`;
        }

        panel.innerHTML = `
      <div class="gip-header">
        <div class="gip-type" style="color:${this.nodeColor(d)}">${typeLabel[d.group]}</div>
        <div class="gip-title">${this._esc(d.label)}</div>
        ${d.folder ? `<div class="gip-folder"><i class="fa-solid fa-folder" style="color:${this.colors.folder}"></i> ${this._esc(d.folder)}</div>` : ''}
      </div>
      <div class="gip-section">
        <div class="gip-section-title">${_t('graph.links', { n: connected.length })}</div>
        <div class="gip-connections">
          ${connected.length ? connected.map(n => `
            <div class="gip-conn-item" onclick="Graph.focusNode('${this._esc(n.id)}')">
              <span class="gip-conn-dot" style="background:${this.nodeColor(n)}"></span>
              <span class="gip-conn-name">${this._esc(n.label)}</span>
              <span class="gip-conn-type">${typeName[n.group]}</span>
            </div>`).join('') : `<div class="gip-empty">${_t('graph.noLinks')}</div>`}
        </div>
      </div>
      ${actionBtn ? `<div class="gip-actions">${actionBtn}</div>` : ''}
    `;
        panel.classList.add('visible');
    },

    focusNode(nodeId) {
        if (Graph3D.active) { Graph3D.focusNode(nodeId); return; }
        const n = this.nodes.find(x => x.id === nodeId);
        if (!n) return;
        const t = d3.zoomIdentity.translate(this.width / 2, this.height / 2).scale(1.4).translate(-n.x, -n.y);
        this._userZoomed = true;
        this.svg.transition().duration(600).call(this.zoom.transform, t);
        this.selectedNode = n;
        this.highlightConnections(n);
        this.updateInfoPanel(n);
    },

    // ── Arama ──
    filterNodes(query) {
        this.searchQuery = trLower(query || '').trim();
        if (Graph3D.active) { Graph3D.filter(query); return; }
        if (!this.nodeElements) return;
        if (!this.searchQuery) {
            this.selectedNode ? this.highlightConnections(this.selectedNode) : this.resetHighlights();
            return;
        }
        const match = new Set(this.nodes.filter(n => trLower(n.label).includes(this.searchQuery)).map(n => n.id));
        const expanded = new Set(match);
        this.links.forEach(l => {
            if (match.has(l.source.id)) expanded.add(l.target.id);
            if (match.has(l.target.id)) expanded.add(l.source.id);
        });
        const c = this.colors;
        this.nodeElements.style('opacity', d => expanded.has(d.id) ? 1 : 0.08);
        this.labelElements.classed('lbl-dim', d => !match.has(d.id));
        this.linkElements
            .style('stroke', l => (expanded.has(l.source.id) && expanded.has(l.target.id)) ? c.accent : c.linkDim)
            .style('stroke-width', l => (expanded.has(l.source.id) && expanded.has(l.target.id)) ? 1.6 : 0.6);
        this._forced = match;
        this._focusOnly = false;
        this.layoutLabels();
    },

    // ── Sürükleme ──
    dragStart(e, d) {
        if (!e.active) this.simulation.alphaTarget(0.2).restart();
        d.fx = d.x; d.fy = d.y;
        this._userZoomed = true;
    },
    dragMove(e, d) { d.fx = e.x; d.fy = e.y; },
    dragEnd(e, d) {
        if (!e.active) this.simulation.alphaTarget(0);
        d.fx = null; d.fy = null;
    },

    // ── Yakınlaştırma ──
    zoomIn() { if (Graph3D.active) return Graph3D.zoomBy(0.7); if (this.svg) { this._userZoomed = true; this.svg.transition().duration(280).call(this.zoom.scaleBy, 1.4); } },
    zoomOut() { if (Graph3D.active) return Graph3D.zoomBy(1.4); if (this.svg) { this._userZoomed = true; this.svg.transition().duration(280).call(this.zoom.scaleBy, 0.7); } },
    zoomReset() {
        if (Graph3D.active) { Graph3D.reset(); return; }
        if (!this.svg) return;
        this._userZoomed = false;
        this.deselectAll();
        this.fitToView(500);
    },

    // Bütün düğümleri ekrana sığdır (alttaki lejant için pay bırakarak)
    fitToView(duration = 500, only = null) {
        if (!this.svg || !this.nodes.length) return;
        const set = only ? this.nodes.filter(n => only.has(n.id)) : this.nodes;
        if (!set.length) return;
        if (only) this._userZoomed = true;
        const xs = set.map(n => n.x), ys = set.map(n => n.y);
        // Lejant grafiğin altını örter: sığdırma onun üstündeki alana yapılır (ekran pikseli)
        const legend = this.container?.parentElement?.querySelector('.graph-legend');
        const legendH = (legend?.offsetHeight || 40) + 28;
        const availH = Math.max(120, this.height - legendH);
        const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
        const panel = document.getElementById('graph-info-panel');
        const panelW = only && panel ? Math.min(this.width * 0.45, (panel.offsetWidth || 320) + 24) : 0;
        const availW = Math.max(160, this.width - panelW);
        const bw = (maxX - minX) + 160, bh = (maxY - minY) + 90;
        const k = Math.max(0.15, Math.min(only ? 2.2 : 1.6, availW / bw, availH / bh));
        const t = d3.zoomIdentity.translate(availW / 2, availH / 2 + 8).scale(k).translate(-(minX + maxX) / 2, -(minY + maxY) / 2);
        if (duration) this.svg.transition().duration(duration).call(this.zoom.transform, t);
        else this.svg.call(this.zoom.transform, t);
        this.queueLabelLayout();
    },

    // ── İstatistik şeridi ──
    updateStatsBar() {
        const bar = document.getElementById('graph-stats-bar');
        if (!bar) return;
        const s = this.getStats();
        const c = this.colors;
        bar.innerHTML = `
      <span class="graph-stat-item"><span class="graph-stat-dot" style="background:${c.textSoft}"></span>${_t('graph.nNotes', { n: s.notes })}</span>
      <span class="graph-stat-item"><span class="graph-stat-dot" style="background:${c.accent}"></span>${_t('graph.nFolders', { n: s.folders })}</span>
      ${this.showTags ? `<span class="graph-stat-item"><span class="graph-stat-dot" style="background:${c.tag}"></span>${_t('graph.nTags', { n: s.tags })}</span>` : ''}
      <span class="graph-stat-item" style="opacity:0.55">${_t('graph.nLinks', { n: s.links })}</span>
    `;
    },

    getStats() {
        return {
            nodes: this.nodes.length,
            links: this.links.filter(l => l.type === 'link').length,
            notes: this.nodes.filter(n => n.group === 'note').length,
            tags: this.nodes.filter(n => n.group === 'tag').length,
            folders: this.nodes.filter(n => n.group === 'folder').length,
        };
    },

    refresh(announce = true) {
        if (!this.container) return;
        this.updateDimensions();
        this.buildGraphData();
        this.createSVG();
        this.createSimulation();
        this.render();
        this.updateStatsBar();
        if (Graph3D.active) { this.simulation?.stop(); Graph3D.setData(); }
        if (announce && typeof Toast !== 'undefined') Toast.show(_t('graph.updated'), 'info');
    },

    resize() {
        if (Graph3D.active) { Graph3D._resize(); return; }
        if (!this.svg || !this.container) return;
        this.updateDimensions();
        this.svg.attr('viewBox', `0 0 ${this.width} ${this.height}`);
        if (this.simulation) {
            this.simulation
                .force('center', d3.forceCenter(this.width / 2, this.height / 2).strength(0.04))
                .force('x', d3.forceX(this.width / 2).strength(0.07))
                .force('y', d3.forceY(this.height / 2).strength(0.07))
                .alpha(0.1).restart();
        }
        this.queueLabelLayout();
    },

    bindEvents() {
        if (this._eventsBound) return;
        this._eventsBound = true;
        this.loadPrefs();
        this._syncTagButton();

        document.getElementById('graph-search-input')?.addEventListener('input', (e) => this.filterNodes(e.target.value));
        document.getElementById('graph-toggle-tags')?.addEventListener('click', () => this.toggleTags());
        document.getElementById('graph-toggle-3d')?.addEventListener('click', () => Graph3D.toggle());
        Graph3D.loadPref();
        Graph3D.syncButton();

        window.addEventListener('resize', () => {
            if (typeof AppState !== 'undefined' && AppState.viewMode === 'graph') this.resize();
        });
        if (window.ResizeObserver && this.container && !this._resizeObserver) {
            this._resizeObserver = new ResizeObserver(() => {
                if (typeof AppState !== 'undefined' && AppState.viewMode === 'graph') this.resize();
            });
            this._resizeObserver.observe(this.container);
        }
    },

    _esc(s) {
        return String(s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
};
