/* ═══════════════════════════════════════════════════════
   LAMBDA — graph.js
   D3.js Force-Directed Graph · Inline Pane · #08090A theme
   ═══════════════════════════════════════════════════════ */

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
    _resizeObserver: null,
    _eventsBound: false,

    // ── Theme colors (match CSS variables) ──
    colors: {
        note: '#f5f0e8',
        noteHover: '#ffffff',
        noteBorder: '#d0c8c0',
        tag: '#53FC18',
        tagHover: '#6fff30',
        tagBorder: '#53FC18',
        folder: '#e67e22',
        folderHover: '#f39c12',
        folderBorder: '#f5b041',
        linkNote: '#f5f0e822',
        linkTag: '#7f8c8d33',
        linkFolder: '#e67e2244',
        linkActive: '#e67e22',
        linkHover: '#f39c12',
        textBright: '#f5f0e8',
        textDim: '#8a8275',
        gridDot: '#181b22',
    },

    // ── Dimensions ──
    updateDimensions() {
        if (!this.container) return;
        const r = this.container.getBoundingClientRect();
        this.width = Math.max(300, r.width || 800);
        this.height = Math.max(300, r.height || 600);
    },

    // ── SVG setup ──
    createSVG() {
        if (!this.container) return;
        d3.select(this.container).select('svg').remove();

        this.svg = d3.select(this.container)
            .append('svg')
            .attr('width', '100%').attr('height', '100%')
            .attr('viewBox', `0 0 ${this.width} ${this.height}`)
            .attr('preserveAspectRatio', 'xMidYMid meet')
            .style('background', 'transparent')
            .style('display', 'block');

        const defs = this.svg.append('defs');

        // Soft glow
        const glow = defs.append('filter').attr('id', 'lg-glow')
            .attr('x', '-50%').attr('y', '-50%').attr('width', '200%').attr('height', '200%');
        glow.append('feGaussianBlur').attr('stdDeviation', '3').attr('result', 'b');
        const gm = glow.append('feMerge');
        gm.append('feMergeNode').attr('in', 'b');
        gm.append('feMergeNode').attr('in', 'SourceGraphic');

        // Strong glow (hover)
        const glowH = defs.append('filter').attr('id', 'lg-glow-strong')
            .attr('x', '-80%').attr('y', '-80%').attr('width', '260%').attr('height', '260%');
        glowH.append('feGaussianBlur').attr('stdDeviation', '6').attr('result', 'b');
        const gmH = glowH.append('feMerge');
        gmH.append('feMergeNode').attr('in', 'b');
        gmH.append('feMergeNode').attr('in', 'SourceGraphic');

        // Radial gradients per node type
        ['note', 'tag', 'folder'].forEach(t => {
            const g = defs.append('radialGradient').attr('id', `lg-grad-${t}`)
                .attr('cx', '35%').attr('cy', '35%');
            g.append('stop').attr('offset', '0%').attr('stop-color', this.colors[`${t}Hover`]);
            g.append('stop').attr('offset', '100%').attr('stop-color', this.colors[t]);
        });

        // Dot-grid background
        const grid = defs.append('pattern').attr('id', 'lg-grid')
            .attr('width', 38).attr('height', 38).attr('patternUnits', 'userSpaceOnUse');
        grid.append('circle').attr('cx', 19).attr('cy', 19).attr('r', 0.6)
            .attr('fill', this.colors.gridDot);

        this.svg.append('rect')
            .attr('width', '100%').attr('height', '100%')
            .attr('fill', 'url(#lg-grid)').attr('opacity', 0.55);

        // Layer groups (inside zoom container)
        this.zoomGroup = this.svg.append('g').attr('class', 'lg-zoom');
        this.linkGroup = this.zoomGroup.append('g').attr('class', 'lg-links');
        this.nodeGroup = this.zoomGroup.append('g').attr('class', 'lg-nodes');
        this.labelGroup = this.zoomGroup.append('g').attr('class', 'lg-labels');

        // Zoom behavior
        this.zoom = d3.zoom().scaleExtent([0.15, 5])
            .on('zoom', (e) => this.zoomGroup.attr('transform', e.transform));
        this.svg.call(this.zoom);

        // Initial centered view
        const t = d3.zoomIdentity
            .translate(this.width / 2, this.height / 2)
            .scale(0.85)
            .translate(-this.width / 2, -this.height / 2);
        this.svg.call(this.zoom.transform, t);

        // Background click: deselect
        this.svg.on('click', (e) => {
            if (e.target.tagName === 'svg' || e.target.tagName === 'rect') this.deselectAll();
        });
    },

    // ── Build graph data from app state ──
    buildGraphData() {
        const nodeMap = new Map();
        const links = [];

        // Folders hidden from graph
        const hiddenFolders = new Set(
            AppState.folders.filter(f => f.hiddenInGraph).map(f => f.name)
        );

        // Notes (skip notes from hidden folders)
        AppState.notes.forEach(n => {
            if (hiddenFolders.has(n.folder)) return;
            nodeMap.set(n.id, {
                id: n.id, label: n.title, group: 'note',
                folder: n.folder, size: 8, connections: 0,
            });
        });

        // Tags (only those used by visible notes)
        AppState.notes.forEach(n => {
            if (hiddenFolders.has(n.folder)) return;
            (n.tags || []).forEach(tag => {
                const tid = `tag:${tag}`;
                if (!nodeMap.has(tid)) {
                    nodeMap.set(tid, {
                        id: tid, label: `#${tag}`, group: 'tag',
                        tagName: tag, size: 5, connections: 0,
                    });
                }
                links.push({ source: n.id, target: tid, type: 'tag' });
                nodeMap.get(n.id).connections++;
                nodeMap.get(tid).connections++;
            });
        });

        // Folders (skip hidden ones)
        AppState.folders.forEach(f => {
            if (f.hiddenInGraph) return;
            const fid = `folder:${f.name}`;
            nodeMap.set(fid, {
                id: fid, label: f.name, group: 'folder',
                size: 6, connections: 0,
            });
        });

        // Note -> Folder links (only visible)
        AppState.notes.forEach(n => {
            if (hiddenFolders.has(n.folder)) return;
            const fid = `folder:${n.folder}`;
            if (nodeMap.has(fid)) {
                links.push({ source: n.id, target: fid, type: 'folder' });
                nodeMap.get(n.id).connections++;
                nodeMap.get(fid).connections++;
            }
        });

        // Note -> Note links from [[wikilinks]]
        AppState.notes.forEach(n => {
            if (hiddenFolders.has(n.folder)) return;
            const matches = (n.content || '').match(/\[\[(.+?)\]\]/g);
            if (!matches) return;
            matches.forEach(m => {
                const title = m.slice(2, -2);
                const linked = AppState.notes.find(x => x.title === title);
                if (linked && linked.id !== n.id && !hiddenFolders.has(linked.folder)) {
                    const exists = links.some(l =>
                        (l.source === n.id && l.target === linked.id) ||
                        (l.source === linked.id && l.target === n.id));
                    if (!exists) {
                        links.push({ source: n.id, target: linked.id, type: 'link' });
                        nodeMap.get(n.id).connections++;
                        nodeMap.get(linked.id).connections++;
                    }
                }
            });
        });

        // Scale node sizes by connection count
        // Klasör > Not > Etiket (her biri öncekinin yarısı kadar)
        nodeMap.forEach(node => {
            if (node.group === 'folder') node.size = Math.max(16, Math.min(26, 16 + node.connections * 1.5));
            else if (node.group === 'note') node.size = Math.max(8, Math.min(14, 8 + node.connections * 1.0));
            else node.size = Math.max(4, Math.min(7, 4 + node.connections * 0.5));
        });

        this.nodes = Array.from(nodeMap.values());
        this.links = links;
    },

    // ── Force simulation ──
    createSimulation() {
        if (this.simulation) this.simulation.stop();

        this.simulation = d3.forceSimulation(this.nodes)
            .force('link', d3.forceLink(this.links).id(d => d.id)
                .distance(d => d.type === 'link' ? 100 : d.type === 'tag' ? 120 : 140)
                .strength(d => d.type === 'link' ? 0.6 : d.type === 'tag' ? 0.3 : 0.2))
            .force('charge', d3.forceManyBody()
                .strength(d => d.group === 'note' ? -320 : d.group === 'tag' ? -150 : -220)
                .distanceMax(420))
            .force('center', d3.forceCenter(this.width / 2, this.height / 2).strength(0.05))
            .force('collision', d3.forceCollide().radius(d => d.size + 14).strength(0.75))
            .force('x', d3.forceX(this.width / 2).strength(0.02))
            .force('y', d3.forceY(this.height / 2).strength(0.02))
            .alphaDecay(0.022)
            .velocityDecay(0.32);
    },

    // ── Render nodes, links, labels ──
    render() {
        const self = this;

        // Links
        this.linkElements = this.linkGroup.selectAll('line')
            .data(this.links).enter().append('line')
            .attr('stroke', d => d.type === 'link' ? this.colors.linkNote
                : d.type === 'tag' ? this.colors.linkTag
                    : this.colors.linkFolder)
            .attr('stroke-width', d => d.type === 'link' ? 1.8 : 1)
            .attr('stroke-dasharray', d => d.type === 'folder' ? '5,5' : null);

        // Node groups (with drag)
        this.nodeElements = this.nodeGroup.selectAll('g')
            .data(this.nodes).enter().append('g')
            .attr('class', 'lg-node')
            .style('cursor', 'pointer')
            .call(d3.drag()
                .on('start', (e, d) => this.dragStart(e, d))
                .on('drag', (e, d) => this.dragMove(e, d))
                .on('end', (e, d) => this.dragEnd(e, d)));

        // Glow (hidden by default)
        this.nodeElements.append('circle').attr('class', 'lg-node-glow')
            .attr('r', d => d.size + 5)
            .attr('fill', d => this.colors[d.group])
            .attr('opacity', 0)
            .attr('filter', 'url(#lg-glow-strong)');

        // Main circle
        this.nodeElements.append('circle').attr('class', 'lg-node-main')
            .attr('r', d => d.size)
            .attr('fill', d => `url(#lg-grad-${d.group})`)
            .attr('stroke', d => this.colors[`${d.group}Border`])
            .attr('stroke-width', 1.5)
            .attr('filter', 'url(#lg-glow)');

        // Inner highlight (glossy effect)
        this.nodeElements.append('circle').attr('class', 'lg-node-inner')
            .attr('r', d => d.size * 0.3)
            .attr('cx', d => -d.size * 0.12)
            .attr('cy', d => -d.size * 0.12)
            .attr('fill', '#ffffff').attr('opacity', 0.22);

        // Labels
        this.labelElements = this.labelGroup.selectAll('text')
            .data(this.nodes).enter().append('text')
            .attr('class', 'lg-label')
            .attr('text-anchor', 'middle')
            .attr('dy', d => d.size + 16)
            .attr('fill', d => d.group === 'folder' ? this.colors.textBright : d.group === 'note' ? '#c8c0b8' : this.colors.textDim)
            .attr('font-size', d => d.group === 'folder' ? '13px' : d.group === 'note' ? '11px' : '10px')
            .attr('font-family', "'DM Sans', sans-serif")
            .attr('font-weight', d => d.group === 'note' ? '700' : '500')
            .attr('font-style', d => d.group === 'tag' ? 'italic' : 'normal')
            .attr('opacity', d => d.group === 'note' ? 0.88 : 0.52)
            .attr('pointer-events', 'none')
            .text(d => d.label.length > 20 ? d.label.slice(0, 20) + '…' : d.label);

        // Interactions
        this.nodeElements
            .on('mouseenter', function (_, d) { self.handleHover(d, this, true); })
            .on('mouseleave', function (_, d) { self.handleHover(d, this, false); })
            .on('click', function (ev, d) { ev.stopPropagation(); self.handleClick(d); })
            .on('dblclick', function (ev, d) { ev.stopPropagation(); self.handleDoubleClick(d); });

        // Tick
        this.simulation.on('tick', () => {
            this.linkElements
                .attr('x1', d => d.source.x).attr('y1', d => d.source.y)
                .attr('x2', d => d.target.x).attr('y2', d => d.target.y);
            this.nodeElements.attr('transform', d => `translate(${d.x},${d.y})`);
            this.labelElements.attr('x', d => d.x).attr('y', d => d.y);
        });
    },

    // ── Hover ──
    handleHover(d, element, entering) {
        if (entering) {
            this.hoveredNode = d;

            d3.select(element).select('.lg-node-main')
                .transition().duration(200).attr('r', d.size * 1.35).attr('stroke-width', 2.5);
            d3.select(element).select('.lg-node-glow')
                .transition().duration(200).attr('opacity', 0.3).attr('r', d.size * 2);

            const connected = new Set();
            this.linkElements.transition().duration(200)
                .attr('stroke', l => {
                    if (l.source.id === d.id || l.target.id === d.id) {
                        connected.add(l.source.id); connected.add(l.target.id);
                        return this.colors.linkHover;
                    }
                    return 'rgba(30,33,40,0.25)';
                })
                .attr('stroke-width', l => (l.source.id === d.id || l.target.id === d.id) ? 2.5 : 0.6)
                .attr('opacity', l => (l.source.id === d.id || l.target.id === d.id) ? 1 : 0.25);

            this.nodeElements.select('.lg-node-main').transition().duration(200)
                .attr('opacity', n => (connected.has(n.id) || n.id === d.id) ? 1 : 0.18);
            this.labelElements.transition().duration(200)
                .attr('opacity', n => n.id === d.id ? 1 : connected.has(n.id) ? 0.85 : 0.08)
                .attr('font-size', n => n.id === d.id ? '14px' : (n.group === 'note' ? '12px' : '10px'));

            this.showTooltip(d);
        } else {
            this.hoveredNode = null;

            d3.select(element).select('.lg-node-main')
                .transition().duration(300).attr('r', d.size).attr('stroke-width', 1.5);
            d3.select(element).select('.lg-node-glow')
                .transition().duration(300).attr('opacity', 0);

            this.selectedNode ? this.highlightConnections(this.selectedNode) : this.resetHighlights();
            this.hideTooltip();
        }
    },

    // ── Click (select / deselect) ──
    handleClick(d) {
        if (this.selectedNode?.id === d.id) {
            this.deselectAll();
            return;
        }
        this.selectedNode = d;
        this.highlightConnections(d);
        this.updateInfoPanel(d);
    },

    // ── Double click: open note ──
    handleDoubleClick(d) {
        if (d.group === 'note') {
            App.openNote(d.id);
        } else if (d.group === 'tag') {
            // Filter sidebar by tag (search)
            const si = document.getElementById('search-input');
            if (si) {
                si.value = d.tagName;
                si.dispatchEvent(new Event('input'));
                Toast.show(`#${d.tagName} etiketiyle filtrelendi`, 'info');
            }
        } else if (d.group === 'folder') {
            App.selectFolder(d.label);
            Toast.show(`"${d.label}" klasörü seçildi`, 'info');
        }
    },

    // ── Highlight connected subgraph ──
    highlightConnections(d) {
        const ids = new Set([d.id]);
        this.linkElements.transition().duration(250)
            .attr('stroke', l => {
                if (l.source.id === d.id || l.target.id === d.id) {
                    ids.add(l.source.id); ids.add(l.target.id);
                    return this.colors.linkActive;
                }
                return 'rgba(30,33,40,0.18)';
            })
            .attr('stroke-width', l => (l.source.id === d.id || l.target.id === d.id) ? 2.5 : 0.4)
            .attr('opacity', l => (l.source.id === d.id || l.target.id === d.id) ? 1 : 0.12);

        this.nodeElements.select('.lg-node-main').transition().duration(250)
            .attr('opacity', n => ids.has(n.id) ? 1 : 0.12);
        this.labelElements.transition().duration(250)
            .attr('opacity', n => ids.has(n.id) ? 1 : 0.06);
    },

    deselectAll() {
        this.selectedNode = null;
        this.resetHighlights();
        this.updateInfoPanel(null);
    },

    resetHighlights() {
        this.linkElements.transition().duration(300)
            .attr('stroke', d => d.type === 'link' ? this.colors.linkNote
                : d.type === 'tag' ? this.colors.linkTag
                    : this.colors.linkFolder)
            .attr('stroke-width', d => d.type === 'link' ? 1.8 : 1)
            .attr('opacity', 1);
        this.nodeElements.select('.lg-node-main').transition().duration(300).attr('opacity', 1);
        this.labelElements.transition().duration(300)
            .attr('opacity', d => d.group === 'note' ? 0.88 : 0.52);
    },

    // ── Tooltip ──
    showTooltip(d) {
        let tt = document.getElementById('graph-tooltip');
        if (!tt) {
            tt = document.createElement('div');
            tt.id = 'graph-tooltip';
            tt.className = 'graph-tooltip';
            document.body.appendChild(tt);
        }

        const conns = this.links.filter(l => l.source.id === d.id || l.target.id === d.id).length;
        const types = {
            note: '<i class="fa-solid fa-file-lines"></i> Not',
            tag: '<i class="fa-solid fa-tag"></i> Etiket',
            folder: '<i class="fa-solid fa-folder"></i> Klasör',
        };

        tt.innerHTML = `
      <div class="graph-tooltip-title">${this._esc(d.label)}</div>
      <div class="graph-tooltip-meta">${types[d.group]} · ${conns} bağlantı</div>
      ${d.folder ? `<div class="graph-tooltip-meta"><i class="fa-solid fa-folder"></i> ${this._esc(d.folder)}</div>` : ''}
    `;
        tt.classList.add('visible');

        const move = (e) => {
            tt.style.left = (e.clientX + 16) + 'px';
            tt.style.top = (e.clientY - 10) + 'px';
        };
        document.addEventListener('mousemove', move);
        tt._mv = move;
    },

    hideTooltip() {
        const tt = document.getElementById('graph-tooltip');
        if (!tt) return;
        tt.classList.remove('visible');
        if (tt._mv) { document.removeEventListener('mousemove', tt._mv); tt._mv = null; }
    },

    // ── Info panel ──
    updateInfoPanel(d) {
        const panel = document.getElementById('graph-info-panel');
        if (!panel) return;
        if (!d) { panel.classList.remove('visible'); return; }

        const conns = this.links.filter(l => l.source.id === d.id || l.target.id === d.id);
        const connected = conns.map(l => {
            const oid = l.source.id === d.id ? l.target.id : l.source.id;
            return this.nodes.find(n => n.id === oid);
        }).filter(Boolean);

        const typeLabel = {
            note: '<i class="fa-solid fa-file-lines"></i> Not',
            tag: '<i class="fa-solid fa-tag"></i> Etiket',
            folder: '<i class="fa-solid fa-folder"></i> Klasör',
        };
        const typeColor = {
            note: '#f5f0e8',
            tag: '#53FC18',
            folder: '#e67e22',
        };

        let actionBtn = '';
        if (d.group === 'note') {
            actionBtn = `<button class="btn btn-primary btn-sm" onclick="App.openNote('${this._esc(d.id)}')">
        <i class="fa-solid fa-pen-to-square"></i> Notu Aç
      </button>`;
        } else if (d.group === 'folder') {
            actionBtn = `<button class="btn btn-primary btn-sm" onclick="App.selectFolder('${this._esc(d.label)}')">
        <i class="fa-solid fa-folder-open"></i> Klasörü Görüntüle
      </button>`;
        } else if (d.group === 'tag') {
            actionBtn = `<button class="btn btn-primary btn-sm" onclick="Graph._filterByTag('${this._esc(d.tagName)}')">
        <i class="fa-solid fa-filter"></i> Etiketle Filtrele
      </button>`;
        }

        panel.innerHTML = `
      <div class="gip-header">
        <div class="gip-type" style="color:${typeColor[d.group]}">${typeLabel[d.group]}</div>
        <div class="gip-title">${this._esc(d.label)}</div>
        ${d.folder ? `<div class="gip-folder"><i class="fa-solid fa-folder"></i> ${this._esc(d.folder)}</div>` : ''}
      </div>
      <div class="gip-section">
        <div class="gip-section-title">Bağlantılar (${connected.length})</div>
        <div class="gip-connections">
          ${connected.length ? connected.map(n => `
            <div class="gip-conn-item" onclick="Graph.focusNode('${this._esc(n.id)}')">
              <span class="gip-conn-dot" style="background:${typeColor[n.group]}"></span>
              <span class="gip-conn-name">${this._esc(n.label)}</span>
              <span class="gip-conn-type">${n.group}</span>
            </div>`).join('')
                : '<div class="gip-empty">Bağlantı yok</div>'}
        </div>
      </div>
      ${actionBtn ? `<div class="gip-actions">${actionBtn}</div>` : ''}
    `;
        panel.classList.add('visible');
    },

    _filterByTag(tagName) {
        const si = document.getElementById('search-input');
        if (si) {
            si.value = tagName;
            si.dispatchEvent(new Event('input'));
            Toast.show(`#${tagName} ile filtrelendi`, 'info');
        }
    },

    // ── Focus on a node (pan + zoom) ──
    focusNode(nodeId) {
        const n = this.nodes.find(x => x.id === nodeId);
        if (!n) return;
        const t = d3.zoomIdentity
            .translate(this.width / 2, this.height / 2)
            .scale(1.4)
            .translate(-n.x, -n.y);
        this.svg.transition().duration(600).call(this.zoom.transform, t);
        this.selectedNode = n;
        this.highlightConnections(n);
        this.updateInfoPanel(n);
    },

    // ── Search filter ──
    filterNodes(query) {
        this.searchQuery = (query || '').toLowerCase().trim();

        if (!this.searchQuery) {
            this.nodeElements.select('.lg-node-main').transition().duration(200).attr('opacity', 1);
            this.labelElements.transition().duration(200)
                .attr('opacity', d => d.group === 'note' ? 0.88 : 0.52);
            this.linkElements.transition().duration(200).attr('opacity', 1);
            return;
        }

        const match = new Set();
        this.nodes.forEach(n => {
            if (n.label.toLowerCase().includes(this.searchQuery)) match.add(n.id);
        });

        // Also include direct neighbors
        const expanded = new Set(match);
        this.links.forEach(l => {
            const s = typeof l.source === 'object' ? l.source.id : l.source;
            const t = typeof l.target === 'object' ? l.target.id : l.target;
            if (match.has(s)) expanded.add(t);
            if (match.has(t)) expanded.add(s);
        });

        this.nodeElements.select('.lg-node-main').transition().duration(200)
            .attr('opacity', d => expanded.has(d.id) ? 1 : 0.08);
        this.labelElements.transition().duration(200)
            .attr('opacity', d => match.has(d.id) ? 1 : expanded.has(d.id) ? 0.5 : 0.04);
        this.linkElements.transition().duration(200)
            .attr('opacity', l => {
                const s = typeof l.source === 'object' ? l.source.id : l.source;
                const t = typeof l.target === 'object' ? l.target.id : l.target;
                return (expanded.has(s) && expanded.has(t)) ? 1 : 0.04;
            });
    },

    // ── Drag handlers ──
    dragStart(e, d) {
        if (!e.active) this.simulation.alphaTarget(0.3).restart();
        d.fx = d.x; d.fy = d.y;
    },
    dragMove(e, d) { d.fx = e.x; d.fy = e.y; },
    dragEnd(e, d) {
        if (!e.active) this.simulation.alphaTarget(0);
        d.fx = null; d.fy = null;
    },

    // ── Zoom controls ──
    zoomIn() { if (!this.svg) return; this.svg.transition().duration(280).call(this.zoom.scaleBy, 1.4); },
    zoomOut() { if (!this.svg) return; this.svg.transition().duration(280).call(this.zoom.scaleBy, 0.7); },
    zoomReset() {
        if (!this.svg) return;
        const t = d3.zoomIdentity
            .translate(this.width / 2, this.height / 2).scale(0.85)
            .translate(-this.width / 2, -this.height / 2);
        this.svg.transition().duration(500).call(this.zoom.transform, t);
        this.deselectAll();
    },

    // ── Stats bar ──
    updateStatsBar() {
        const bar = document.getElementById('graph-stats-bar');
        if (!bar) return;
        const s = this.getStats();
        bar.innerHTML = `
      <span class="graph-stat-item"><span class="graph-stat-dot" style="background:#e67e22"></span>${s.notes} not</span>
      <span class="graph-stat-item"><span class="graph-stat-dot" style="background:#7f8c8d"></span>${s.tags} etiket</span>
      <span class="graph-stat-item"><span class="graph-stat-dot" style="background:#f5f0e8"></span>${s.folders} klasör</span>
      <span class="graph-stat-item" style="opacity:0.55">${s.links} bağlantı</span>
    `;
    },

    getStats() {
        return {
            nodes: this.nodes.length,
            links: this.links.length,
            notes: this.nodes.filter(n => n.group === 'note').length,
            tags: this.nodes.filter(n => n.group === 'tag').length,
            folders: this.nodes.filter(n => n.group === 'folder').length,
        };
    },

    // ── Full refresh (rebuild from state) ──
    refresh() {
        if (!this.container) return;
        this.updateDimensions();
        this.buildGraphData();
        this.createSVG();
        this.createSimulation();
        this.render();
        this.updateStatsBar();
        if (typeof Toast !== 'undefined') Toast.show('Graph güncellendi', 'info');
    },

    // ── Resize (called on window resize + sidebar toggle) ──
    resize() {
        if (!this.svg || !this.container) return;
        this.updateDimensions();
        this.svg.attr('viewBox', `0 0 ${this.width} ${this.height}`);
        if (this.simulation) {
            this.simulation
                .force('center', d3.forceCenter(this.width / 2, this.height / 2).strength(0.05))
                .force('x', d3.forceX(this.width / 2).strength(0.02))
                .force('y', d3.forceY(this.height / 2).strength(0.02))
                .alpha(0.15).restart();
        }
    },

    // ── Event bindings (idempotent) ──
    bindEvents() {
        if (this._eventsBound) return;
        this._eventsBound = true;

        const si = document.getElementById('graph-search-input');
        if (si) si.addEventListener('input', (e) => this.filterNodes(e.target.value));

        window.addEventListener('resize', () => {
            if (typeof AppState !== 'undefined' && AppState.viewMode === 'graph') this.resize();
        });

        // Observe container size changes (sidebar toggle, etc.)
        if (window.ResizeObserver && this.container && !this._resizeObserver) {
            this._resizeObserver = new ResizeObserver(() => {
                if (typeof AppState !== 'undefined' && AppState.viewMode === 'graph') this.resize();
            });
            this._resizeObserver.observe(this.container);
        }
    },

    // ── Utility ──
    _esc(s) {
        return String(s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
};