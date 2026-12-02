'use strict';

// ---------- Konfiguration je Anwendungsfall ----------
const ATTITUDE_COLORS = { 'unterstützend': '#2e9e5b', 'neutral': '#e0a800', 'kritisch': '#d64545' };
const GENDER_COLORS = { m: '#8ec7e8', f: '#ed9db1', w: '#ed9db1' };
const PALETTE = ['#5b8def', '#e07b39', '#a05bd5', '#17a2b8', '#8d6e63', '#2e9e5b', '#d64545'];

const KINDS = {
  family: {
    layout: 'dagre',
    layoutExcludeEdges: 'edge[category = "current_marriage"], edge[category = "former_marriage"]',
    defaultNodeType: 'Person',
    defaultEdgeType: 'ist Elternteil von',
    undirected: ['ist verheiratet mit', 'ist geschieden von', 'ist Geschwister von'],
    edgeColors: {
      'ist Elternteil von': '#7d879c', 'ist Kind von': '#4f9d91',
      'ist verheiratet mit': '#e05a7e', 'ist geschieden von': '#9a7180',
      'ist Geschwister von': '#b99755',
    },
    propTemplate: { Person: {
      id: '', display_name: '', family_name: '', given_name: '', sex: '', maiden_name: '',
      birth_date: '', death_date: '', profession: '', birth_place: '', death_place: '',
      birth_date_estimated: false, death_date_estimated: false,
    } },
    filterProps: ['sex'],
    color: n => GENDER_COLORS[n.props.sex || n.props.geschlecht] || '#999',
    size: () => 190,
    width: () => 190,
    height: () => 112,
    shape: () => 'round-rectangle',
    sublabel: n => {
      const isEstimated = value => value === true || value === 1 || value === '1';
      const birth = n.props.birth_date || n.props.geboren;
      const death = n.props.death_date || n.props.gestorben;
      const birthText = birth ? `${birth}${isEstimated(n.props.birth_date_estimated) ? ' (geschätzt)' : ''}` : '';
      const deathText = death ? `${death}${isEstimated(n.props.death_date_estimated) ? ' (geschätzt)' : ''}` : '';
      return [birthText, deathText].filter(Boolean).join(' – ');
    },
    legend: [['männlich', GENDER_COLORS.m], ['weiblich', GENDER_COLORS.f]],
  },
  stakeholder: {
    layout: 'fcose',
    defaultNodeType: 'Person',
    defaultEdgeType: 'beeinflusst',
    undirected: ['arbeitet mit', 'Konflikt'],
    edgeColors: { 'gehört zu': '#4a5168', 'Konflikt': '#ff5c5c', 'beeinflusst': '#ffb74d', 'berichtet an': '#5b8def', 'arbeitet mit': '#4caf50' },
    propTemplate: {
      Person: { rolle: '', organisation: '', einfluss: 3, interesse: 3, haltung: 'neutral' },
      Organisation: { kategorie: 'intern' },
    },
    filterProps: ['haltung'],
    numericFilter: { prop: 'einfluss', label: 'Mindest-Einfluss', min: 1, max: 5 },
    color: n => n.type === 'Organisation' ? '#56607a' : (ATTITUDE_COLORS[n.props.haltung] || '#888'),
    size: n => n.type === 'Organisation' ? 70 : 24 + 9 * (Number(n.props.einfluss) || 1),
    shape: n => n.type === 'Organisation' ? 'round-rectangle' : 'ellipse',
    sublabel: n => n.props.rolle || '',
    legend: [...Object.entries(ATTITUDE_COLORS), ['Organisation', '#56607a']],
  },
};

// ---------- Zustand ----------
let cy, project, kind;
let connectSource = null, connectMode = false, connectTarget = null;
let forceSimulation = null;
let forceNodesById = new Map();
let forceDragHandlers = null;
let organicGraph = null;
let classicGraph = null;
let classicPersonId = null;
let classicState = { nodes: new Map(), edges: new Map(), positions: new Map(), selected: null };
let classicHistory = [];
let classicFuture = [];
let hoveredOrganicNode = null;
let organicNeedsFit = false;
let organicInteracted = false;
let initialProjectLoad = true;
let tableSort = { key: 'family_name', direction: 1 };
const organicSettings = { repulsion: 4000, distance: 600, marriageStrength: 115 };
const forceSettings = { repulsion: 9000, edgeLength: 450, minGap: 190 };
let pendingExcelImport = null;
const hidden = { types: new Set(), edgeTypes: new Set(), props: {} };
let minNumeric = 0;
const $ = sel => document.querySelector(sel);

async function api(method, url, body) {
  return window.networkApi(method, url, body);
}

function toast(msg, ms = 2200) {
  const el = $('#status');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  if (ms) toast.t = setTimeout(() => el.classList.remove('show'), ms);
}

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'className') e.className = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}

function escapeHtml(value) {
  const container = document.createElement('span');
  container.textContent = String(value ?? '');
  return container.innerHTML;
}

// ---------- Elemente ----------
function edgeColor(type) {
  if (kind.edgeColors[type]) return kind.edgeColors[type];
  const known = Object.keys(kind.edgeColors).length;
  kind.edgeColors[type] = PALETTE[known % PALETTE.length];
  return kind.edgeColors[type];
}

function nodeData(n) {
  const sub = kind.sublabel(n);
  const width = kind.width ? kind.width(n) : kind.size(n);
  const height = kind.height ? kind.height(n) : kind.size(n);
  const familyName = String(n.props.family_name || '').trim().toLocaleUpperCase('de-DE');
  const givenName = String(n.props.given_name || '').trim();
  const maidenName = String(n.props.maiden_name || '').trim().toLocaleUpperCase('de-DE');
  const displayName = project.kind === 'family'
    ? `${familyName}${givenName ? ` ${givenName}` : ''}${maidenName ? `, geb. ${maidenName}` : ''}`.trim() || n.label
    : n.label;
  const displayDetails = [];
  const formatDate = value => {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}.${match[2]}.${match[1]}` : String(value || '');
  };
  if (project.kind === 'family') {
    if (n.props.birth_date) displayDetails.push(`* ${formatDate(n.props.birth_date)}${n.props.birth_place ? ` in ${n.props.birth_place}` : ''}${n.props.birth_date_estimated ? ' (geschätzt)' : ''}`);
    if (n.props.death_date) displayDetails.push(`† ${formatDate(n.props.death_date)}${n.props.death_place ? ` in ${n.props.death_place}` : ''}${n.props.death_date_estimated ? ' (geschätzt)' : ''}`);
  }
  return {
    id: 'n' + n.id, dbId: n.id, label: n.label, type: n.type, props: n.props,
    display: project.kind === 'family'
      ? [displayName, '', ...displayDetails].join('\n')
      : (sub ? `${n.label}\n${sub}` : n.label),
    displayName,
    displayDetails,
    color: kind.color(n), size: Math.max(width, height), width, height, shape: kind.shape(n),
    networkKind: project.kind,
    deceased: n.props.death_date || n.props.gestorben ? 'yes' : 'no',
  };
}

function edgeData(e) {
  const relationType = project.relationTypes?.find(item => item.name === e.type);
  const category = relationType?.category || (kind.undirected.includes(e.type) ? 'partner' : 'parent_child');
  const directed = relationType ? relationType.directed : !kind.undirected.includes(e.type);
  const isParentPair = e.type === 'ist Kind von' || e.type === 'ist Elternteil von';
  return {
    id: 'e' + e.id, dbId: e.id, source: 'n' + e.source, target: 'n' + e.target,
    type: e.type, props: e.props, category, virtual: Boolean(e.virtual),
    color: edgeColor(e.type),
    arrow: directed ? 'triangle' : 'none',
    lineStyle: directed ? 'solid' : 'dashed',
    curveDistance: isParentPair ? 30 : 0,
    curveWeight: 0.5,
    width: e.type === 'gehört zu' ? 1 : 1.35,
  };
}

const STYLE = [
  { selector: 'node', style: {
    'background-color': 'data(color)', width: 'data(width)', height: 'data(height)', shape: 'data(shape)',
    label: 'data(display)', 'text-wrap': 'wrap', 'text-valign': 'bottom', 'text-margin-y': 6,
    'font-size': 11, color: '#e8ecf3', 'text-outline-color': '#141821', 'text-outline-width': 2,
    'border-width': 2, 'border-color': '#ffffff', 'border-opacity': 0.5,
    'transition-property': 'opacity, background-color, width, height, border-width', 'transition-duration': '300ms',
  } },
  { selector: 'node[networkKind = "family"]', style: {
    label: 'data(display)', 'text-valign': 'center', 'text-halign': 'center',
    'text-margin-y': 0, 'text-wrap': 'wrap', 'text-max-width': '170px',
    'font-size': 20, 'min-zoomed-font-size': 4, color: '#303744', 'text-outline-width': 0,
  } },
  { selector: 'node[networkKind = "family"][deceased = "yes"]', style: {
    'border-width': 3, 'border-color': '#252932', 'border-opacity': 1,
  } },
  { selector: 'node[shape = "round-rectangle"]', style: { 'font-weight': 'bold', 'font-size': 14 } },
  { selector: 'node[networkKind = "family"]', style: { 'font-weight': '600', 'font-size': 20, 'min-zoomed-font-size': 4, 'text-max-width': '170px' } },
  { selector: 'edge', style: {
    width: 'data(width)', 'line-color': 'data(color)', 'target-arrow-color': 'data(color)',
    'target-arrow-shape': 'data(arrow)', 'line-style': 'data(lineStyle)', 'curve-style': 'unbundled-bezier',
    'control-point-distances': 'data(curveDistance)', 'control-point-weights': 'data(curveWeight)',
    opacity: 0.75, 'arrow-scale': 1.1, 'transition-property': 'opacity', 'transition-duration': '300ms',
  } },
  { selector: 'edge.showlabel, edge:selected', style: {
    label: 'data(type)', 'font-size': 10, color: '#cfd6e4', 'text-rotation': 'autorotate',
    'text-background-color': '#141821', 'text-background-opacity': 0.85, 'text-background-padding': 2, opacity: 1,
  } },
  { selector: ':selected', style: { 'border-color': '#ffd54f', 'border-width': 4, 'border-opacity': 1, 'line-color': '#ffd54f', 'target-arrow-color': '#ffd54f' } },
  { selector: '.faded', style: { opacity: 0.1 } },
  { selector: '.match', style: { 'border-color': '#ffd54f', 'border-width': 5, 'border-opacity': 1 } },
  { selector: '.connect-source', style: { 'border-color': '#00e5ff', 'border-width': 6, 'border-opacity': 1 } },
  { selector: '.hidden', style: { display: 'none' } },
];

// ---------- Laden ----------
async function loadProjects() {
  const isInitialLoad = initialProjectLoad;
  initialProjectLoad = false;
  if (isInitialLoad) {
    $('#startup-loading').hidden = false;
    $('#app-header').inert = true;
    $('#app-main').inert = true;
  }
  try {
    const projects = await api('GET', '/api/projects');
    const sel = $('#project');
    sel.replaceChildren(...projects.map(p => el('option', { value: p.id }, p.name)));
    const controls = ['project', 'layout', 'search', 'btn-fit', 'btn-png', 'btn-json', 'btn-excel'];
    controls.forEach(id => { $(`#${id}`).disabled = projects.length === 0; });
    if (!projects.length) {
      if (cy) { cy.destroy(); cy = null; }
      $('#filters').replaceChildren();
      $('#panel').replaceChildren(el('h2', {}, 'Noch kein Netzwerk freigegeben'),
        el('p', { className: 'hint' }, 'Bitten Sie den Administrator, Ihre E-Mail-Adresse zu einem Netzwerk hinzuzufügen.'));
      $('#cy').replaceChildren();
      return;
    }
    sel.onchange = () => loadProject(sel.value);
    await loadProject(projects[0].id);
    if (isInitialLoad && project.kind === 'family' && $('#layout').value === 'organic' && organicGraph) {
      await animateInitialOrganicLayout();
    }
  } finally {
    if (isInitialLoad) {
      $('#startup-loading').hidden = true;
      $('#app-header').inert = false;
      $('#app-main').inert = false;
    }
  }
}

function expandParentChildVisualEdges(edges) {
  const result = [];
  const known = new Set(edges.map(edge => `${edge.type}|${edge.source}|${edge.target}`));
  const childrenByParent = new Map();
  const knownSiblings = new Set(edges.filter(edge => edge.type === 'ist Geschwister von')
    .map(edge => JSON.stringify([String(edge.source), String(edge.target)].sort())));
  for (const edge of edges) {
    result.push(edge);
    let reverseType;
    if (edge.type === 'ist Elternteil von') reverseType = 'ist Kind von';
    else if (edge.type === 'ist Kind von') reverseType = 'ist Elternteil von';
    else continue;

    const parent = edge.type === 'ist Elternteil von' ? edge.source : edge.target;
    const child = edge.type === 'ist Elternteil von' ? edge.target : edge.source;
    if (!childrenByParent.has(parent)) childrenByParent.set(parent, new Set());
    childrenByParent.get(parent).add(child);

    const source = edge.target;
    const target = edge.source;
    const key = `${reverseType}|${source}|${target}`;
    if (known.has(key)) continue;
    known.add(key);
    result.push({
      ...edge,
      id: `derived-${edge.id}-${reverseType === 'ist Kind von' ? 'child' : 'parent'}`,
      source,
      target,
      type: reverseType,
      virtual: true,
      derivedFrom: edge.id,
    });
  }
  for (const children of childrenByParent.values()) {
    const siblings = [...children];
    for (let first = 0; first < siblings.length; first++) {
      for (let second = first + 1; second < siblings.length; second++) {
        const pair = [String(siblings[first]), String(siblings[second])].sort();
        const key = JSON.stringify(pair);
        if (pair[0] === pair[1] || knownSiblings.has(key)) continue;
        knownSiblings.add(key);
        result.push({ id: `siblings-${encodeURIComponent(key)}`, source: pair[0], target: pair[1], type: 'ist Geschwister von', props: {}, virtual: true });
      }
    }
  }
  return result;
}

function refreshDerivedFamilyEdges() {
  if (project.kind !== 'family') return;
  const edges = cy.edges().filter(edge => !edge.data('virtual')).map(edge => ({
    id: edge.data('dbId'), source: edge.source().data('dbId'), target: edge.target().data('dbId'),
    type: edge.data('type'), props: edge.data('props'),
  }));
  cy.remove(cy.edges().filter(edge => edge.data('virtual')));
  const derived = expandParentChildVisualEdges(edges).filter(edge => edge.virtual);
  cy.add(derived.map(edge => ({ group: 'edges', data: edgeData(edge) })));
}

async function loadProject(pid) {
  if (organicGraph) organicGraph.graphData({ nodes: [], links: [] }).pauseAnimation();
  if (classicGraph) { classicGraph.destroy(); classicGraph = null; }
  classicPersonId = null;
  classicState = { nodes: new Map(), edges: new Map(), positions: new Map(), selected: null };
  classicHistory = [];
  classicFuture = [];
  $('#cy').hidden = false;
  $('#organic-graph').hidden = true;
  $('#person-table-view').hidden = true;
  $('#classic-graph').hidden = true;
  const graph = await api('GET', `/api/projects/${pid}/graph`);
  project = graph.project;
  kind = KINDS[project.kind];
  $('#layout option[value="classic"]').hidden = project.kind !== 'family';
  if (project.kind !== 'family' && $('#layout').value === 'classic') $('#layout').value = 'organic';
  tableSort = { key: project.kind === 'family' ? 'family_name' : 'label', direction: 1 };
  hidden.types.clear(); hidden.edgeTypes.clear(); hidden.props = {};
  if (project.kind === 'family') {
    hidden.edgeTypes.add('ist Kind von');
    hidden.edgeTypes.add('ist Geschwister von');
  }
  minNumeric = kind.numericFilter ? kind.numericFilter.min : 0;
  exitConnectMode();

  if (cy) cy.destroy();
  const graphWidth = $('#cy').clientWidth;
  const graphHeight = $('#cy').clientHeight;
  const columns = Math.ceil(Math.sqrt(graph.nodes.length));
  const rows = Math.ceil(graph.nodes.length / columns);
  const startPositions = graph.nodes.map((node, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      x: graphWidth / 2 + (column - (columns - 1) / 2) * 500,
      y: graphHeight / 2 + (row - (rows - 1) / 2) * 450,
    };
  });
  cy = cytoscape({
    container: $('#cy'),
    elements: [
      ...graph.nodes.map((n, index) => ({
        group: 'nodes', data: nodeData(n),
        ...(project.kind === 'family' ? { position: startPositions[index] } : {}),
      })),
      ...(project.kind === 'family' ? expandParentChildVisualEdges(graph.edges) : graph.edges).map(e => ({ group: 'edges', data: edgeData(e) })),
    ],
    style: STYLE,
    minZoom: 0.05, maxZoom: 4, wheelSensitivity: 0.12,
  });
  cy.edges().forEach(edge => edge.toggleClass('hidden', hidden.edgeTypes.has(edge.data('type'))));
  if (project.kind === 'family' && typeof cy.nodeHtmlLabel === 'function') {
    try {
      cy.nodeHtmlLabel([{
        query: 'node[networkKind = "family"]',
        halign: 'center', valign: 'center', halignBox: 'center', valignBox: 'center',
        cssClass: 'family-node-html-label',
        tpl: data => `<div class="person-node-html"><strong class="person-node-title">${escapeHtml(data.displayName)}</strong>${data.displayDetails.map(fact => `<div class="person-node-fact">${escapeHtml(fact)}</div>`).join('')}</div>`,
      }]);
      cy.style().selector('node[networkKind = "family"]').style({ label: '' }).update();
    } catch (error) {
      console.warn('HTML node labels unavailable; using canvas labels.', error);
    }
  }
  bindEvents();
  buildFilters();
  showEmptyPanel();
  runLayout();
}

// ---------- Layout ----------
function stopForceSimulation() {
  if (forceSimulation) forceSimulation.stop();
  forceSimulation = null;
  forceNodesById.clear();
  if (cy && forceDragHandlers) {
    cy.off('grab', 'node', forceDragHandlers.grab);
    cy.off('drag', 'node', forceDragHandlers.drag);
    cy.off('free', 'node', forceDragHandlers.free);
  }
  forceDragHandlers = null;
}

function drawFamilyNodeText(context, node, data) {
  const wrap = (text, width) => {
    const lines = [];
    let line = '';
    for (const word of text.split(/\s+/).filter(Boolean)) {
      let part = word;
      while (part && context.measureText(part).width > width) {
        let length = part.length;
        while (length > 1 && context.measureText(part.slice(0, length)).width > width) length--;
        if (line) { lines.push(line); line = ''; }
        lines.push(part.slice(0, length));
        part = part.slice(length);
      }
      if (!part) continue;
      const candidate = line ? `${line} ${part}` : part;
      if (line && context.measureText(candidate).width > width) { lines.push(line); line = part; }
      else line = candidate;
    }
    if (line) lines.push(line);
    return lines;
  };
  let nameSize = 15;
  let nameLines, detailLines, lineHeight, detailHeight, totalHeight;
  do {
    const detailSize = nameSize * 0.76;
    context.font = `700 ${nameSize}px "Segoe UI", sans-serif`;
    nameLines = wrap(data.displayName, 126);
    context.font = `400 ${detailSize}px "Segoe UI", sans-serif`;
    detailLines = data.displayDetails.flatMap(detail => wrap(detail, 126));
    lineHeight = nameSize * 1.18;
    detailHeight = detailSize * 1.25;
    totalHeight = nameLines.length * lineHeight + (detailLines.length ? 7 + detailLines.length * detailHeight : 0);
    if (totalHeight <= 126 || nameSize <= 3) break;
    nameSize -= 0.5;
  } while (true);
  let textY = node.y - totalHeight / 2;
  context.textAlign = 'center';
  context.textBaseline = 'top';
  context.fillStyle = '#202b36';
  context.font = `700 ${nameSize}px "Segoe UI", sans-serif`;
  nameLines.forEach(line => { context.fillText(line, node.x, textY); textY += lineHeight; });
  if (detailLines.length) textY += 7;
  context.font = `400 ${nameSize * 0.76}px "Segoe UI", sans-serif`;
  detailLines.forEach(line => { context.fillText(line, node.x, textY); textY += detailHeight; });
}

function fitOrganicGraph(matches = () => true) {
  const nodes = organicGraph.graphData().nodes.filter(matches);
  if (!nodes.length) return;
  const bounds = nodes.reduce((result, node) => {
    const radius = node.element.data('networkKind') === 'family' ? 90 : 11;
    result.minX = Math.min(result.minX, node.x - radius);
    result.maxX = Math.max(result.maxX, node.x + radius);
    result.minY = Math.min(result.minY, node.y - radius);
    result.maxY = Math.max(result.maxY, node.y + radius);
    return result;
  }, { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
  const width = Math.max(1, organicGraph.width() - 80);
  const height = Math.max(1, organicGraph.height() - 80);
  const zoom = Math.min(2.5, width / (bounds.maxX - bounds.minX), height / (bounds.maxY - bounds.minY));
  organicGraph.centerAt((bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2).zoom(zoom);
}

function applyOrganicForces() {
  if (!organicGraph || !window.d3) return;
  const family = project.kind === 'family';
  organicGraph.d3Force('charge').strength(family ? -organicSettings.repulsion : -180);
  organicGraph.d3Force('link').distance(link => {
    if (!family) return 95;
    return link.element.data('category') === 'current_marriage' ? 190 : organicSettings.distance;
  }).strength(link => !link.physical ? 0 : family && link.element.data('category') === 'current_marriage' ? organicSettings.marriageStrength / 100 : 0.45);
  organicGraph.d3Force('collide', window.d3.forceCollide(node => node.element.data('networkKind') === 'family' ? 98 : 28).strength(0.9).iterations(2));
  organicGraph.d3ReheatSimulation();
}

function animateInitialOrganicLayout() {
  const initialRepulsion = organicSettings.repulsion;
  const initialDistance = organicSettings.distance;
  const repulsionSlider = $('#filters input[aria-label="Abstoßung"]');
  const distanceSlider = $('#filters input[aria-label="Verbindungsabstand"]');
  return new Promise((resolve, reject) => {
    const startTime = performance.now();
    const animate = () => {
      try {
        const progress = Math.min(1, (performance.now() - startTime) / 2500);
        const movement = Math.sin(progress * Math.PI * 2) * Math.sin(progress * Math.PI);
        organicSettings.repulsion = Math.round((initialRepulsion + 1500 * movement) / 100) * 100;
        organicSettings.distance = Math.round((initialDistance + 180 * movement) / 10) * 10;
        if (repulsionSlider) repulsionSlider.value = organicSettings.repulsion;
        if (distanceSlider) distanceSlider.value = organicSettings.distance;
        applyOrganicForces();
        fitOrganicGraph();
        if (progress < 1) setTimeout(animate, 150);
        else resolve();
      } catch (error) {
        organicSettings.repulsion = initialRepulsion;
        organicSettings.distance = initialDistance;
        if (repulsionSlider) repulsionSlider.value = initialRepulsion;
        if (distanceSlider) distanceSlider.value = initialDistance;
        reject(error);
      }
    };
    setTimeout(animate, 0);
  });
}

function startOrganicLayout(fit = true) {
  if (!organicGraph) {
    const arrowPosition = 0.6;
    organicGraph = ForceGraph()($('#organic-graph'))
      .backgroundColor('#141821')
      .nodeLabel(node => escapeHtml(node.element.data('displayName')))
      .nodeCanvasObject((node, context, scale) => {
        const data = node.element.data();
        const family = data.networkKind === 'family';
        const radius = family ? 90 : 8;
        const faded = node.element.hasClass('faded');
        const selected = node.element.selected() || node.element.hasClass('match') || node.element.hasClass('connect-source');
        context.save();
        if (node === hoveredOrganicNode) {
          context.translate(node.x, node.y);
          context.scale(2, 2);
          context.translate(-node.x, -node.y);
        }
        context.globalAlpha = faded ? 0.15 : 1;
        context.beginPath();
        context.arc(node.x, node.y, radius, 0, 2 * Math.PI);
        context.fillStyle = data.color;
        context.fill();
        context.strokeStyle = selected ? '#ffd54f' : data.deceased === 'yes' ? '#303744' : '#f2f4f6';
        context.lineWidth = selected ? 2.5 : 1.5;
        context.stroke();
        if (family) {
          drawFamilyNodeText(context, node, data);
        } else if (scale > 0.85 || (organicGraph.graphData().nodes.length <= 40 && scale > 0.4)) {
          const fontSize = Math.max(10, Math.min(15, 12 / scale));
          context.font = `600 ${fontSize}px "Segoe UI", sans-serif`;
          context.textAlign = 'center';
          context.textBaseline = 'top';
          context.lineWidth = 3 / scale;
          context.strokeStyle = '#141821';
          context.strokeText(data.displayName, node.x, node.y + 11);
          context.fillStyle = '#f2f4f6';
          context.fillText(data.displayName, node.x, node.y + 11);
          if (scale > 2 && data.displayDetails.length) {
            context.font = `${fontSize * 0.8}px "Segoe UI", sans-serif`;
            data.displayDetails.forEach((detail, index) => {
              const labelY = node.y + 13 + fontSize * (index + 1);
              context.strokeText(detail, node.x, labelY);
              context.fillStyle = '#bec8cf';
              context.fillText(detail, node.x, labelY);
            });
          }
        }
        context.restore();
      })
      .nodePointerAreaPaint((node, color, context) => {
        context.fillStyle = color;
        context.beginPath();
        context.arc(node.x, node.y, node.element.data('networkKind') === 'family' ? 90 : 11, 0, 2 * Math.PI);
        context.fill();
      })
      .linkColor(link => link.element.hasClass('faded') ? '#47505c44' : link.element.data('color'))
      .linkWidth(link => link.element.hasClass('showlabel') ? 1.6 : 0.8)
      .linkLineDash(link => link.element.data('lineStyle') === 'dashed' ? [4, 3] : null)
      .linkCurvature(link => link.element.data('curveDistance') ? 0.12 : 0)
      .linkDirectionalArrowLength(link => link.element.data('arrow') === 'triangle' ? 12 : 0)
      .linkDirectionalArrowRelPos(arrowPosition)
      .linkCanvasObjectMode(() => 'after')
      .linkCanvasObject((link, context) => {
        const source = link.source, target = link.target;
        if (!Number.isFinite(source.x) || !Number.isFinite(target.x)) return;
        const deltaX = target.x - source.x, deltaY = target.y - source.y;
        if (!deltaX && !deltaY) return;
        const position = link.element.data('arrow') === 'triangle' ? arrowPosition : 0.5;
        const control = link.__controlPoints;
        const curved = control && control.length === 2;
        const remaining = 1 - position;
        const labelX = curved
          ? remaining * remaining * source.x + 2 * remaining * position * control[0] + position * position * target.x
          : source.x + position * deltaX;
        const labelY = curved
          ? remaining * remaining * source.y + 2 * remaining * position * control[1] + position * position * target.y
          : source.y + position * deltaY;
        const tangentX = curved ? remaining * (control[0] - source.x) + position * (target.x - control[0]) : deltaX;
        const tangentY = curved ? remaining * (control[1] - source.y) + position * (target.y - control[1]) : deltaY;
        let angle = Math.atan2(tangentY, tangentX);
        if (angle > Math.PI / 2 || angle < -Math.PI / 2) angle += Math.PI;
        context.save();
        context.translate(labelX, labelY);
        context.rotate(angle);
        context.font = '10px "Segoe UI", sans-serif';
        context.textAlign = 'center';
        context.textBaseline = 'bottom';
        context.lineWidth = 3;
        context.strokeStyle = '#141821';
        context.fillStyle = link.element.hasClass('faded') ? '#89949f66' : '#cfd6e4';
        context.strokeText(link.element.data('type'), 0, -5);
        context.fillText(link.element.data('type'), 0, -5);
        context.restore();
      })
      .onNodeHover(node => {
        hoveredOrganicNode = node || null;
        redrawOrganicGraph();
      })
      .onNodeClick(node => { organicInteracted = true; node.element.emit('tap'); })
      .onLinkClick(link => { organicInteracted = true; link.element.emit('tap'); })
      .onBackgroundClick(() => { organicInteracted = true; cy.emit('tap'); })
      .onNodeDrag(() => { organicInteracted = true; })
      .onNodeDragEnd(node => { node.fx = null; node.fy = null; })
      .cooldownTicks(220)
      .onEngineStop(() => {
        if (!organicInteracted && organicGraph.graphData().nodes.length) {
          const matches = organicGraph.graphData().nodes.filter(node => node.element.hasClass('match'));
          if ($('#search').value.trim() && matches.length) fitOrganicGraph(node => node.element.hasClass('match'));
          else if (organicNeedsFit) fitOrganicGraph();
        }
        organicNeedsFit = false;
      });
    $('#organic-graph').addEventListener('pointerdown', () => { organicInteracted = true; });
    $('#organic-graph').addEventListener('wheel', () => { organicInteracted = true; }, { passive: true });
    new ResizeObserver(entries => {
      const { width, height } = entries[0].contentRect;
      if (width && height && organicGraph) organicGraph.width(width).height(height);
    }).observe($('#graph-stage'));
  }

  const stage = $('#graph-stage');
  organicGraph.width(stage.clientWidth).height(stage.clientHeight).resumeAnimation();
  const oldNodes = new Map(organicGraph.graphData().nodes.map(node => [node.id, node]));
  const nodes = cy.nodes().not('.hidden').map(element => {
    const old = oldNodes.get(element.id());
    return { id: element.id(), element, ...(old ? { x: old.x, y: old.y, vx: old.vx, vy: old.vy } : {}) };
  });
  const visibleIds = new Set(nodes.map(node => node.id));
  const links = cy.edges().not('.hidden').filter(edge => visibleIds.has(edge.source().id()) && visibleIds.has(edge.target().id()))
    .map(element => ({ source: element.source().id(), target: element.target().id(), element }));
  const physicalEdges = new Set();
  links.forEach(link => {
    const key = link.element.data('category') === 'parent_child'
      ? `parent_child:${[link.source, link.target].sort().join('|')}`
      : String(link.element.data('dbId'));
    link.physical = link.element.data('type') !== 'ist Geschwister von' && !physicalEdges.has(key);
    physicalEdges.add(key);
  });
  organicNeedsFit = fit;
  organicInteracted = false;
  organicGraph.graphData({ nodes, links });
  applyOrganicForces();
}

function tableColumns() {
  if (project.kind === 'family') return [
    { key: 'family_name', label: 'Familienname' },
    { key: 'given_name', label: 'Vorname' },
    { key: 'sex', label: 'Geschlecht' },
    { key: 'birth_date', label: 'Geboren' },
    { key: 'death_date', label: 'Gestorben' },
    { key: 'profession', label: 'Beruf' },
    { key: 'birth_place', label: 'Geburtsort' },
  ];
  return [
    { key: 'label', label: 'Name' },
    { key: 'type', label: 'Typ' },
    ...Object.keys(kind.propTemplate[kind.defaultNodeType] || {}).filter(key => key && key !== 'id').slice(0, 5)
      .map(key => ({ key, label: key })),
  ];
}

function tableValue(node, key) {
  const data = node.data();
  const props = data.props || {};
  if (key === 'label') return data.displayName || data.label || '';
  if (key === 'type') return data.type || '';
  if (key === 'sex') return ({ m: 'Männlich', f: 'Weiblich', w: 'Weiblich' }[props.sex] || '');
  if (key === 'birth_date' || key === 'death_date') {
    const raw = props[key];
    if (!raw) return '';
    const match = String(raw).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}.${match[2]}.${match[1]}` : String(raw);
  }
  return props[key] == null ? '' : String(props[key]);
}

function nodeMatchesSearch(node, term) {
  const value = term.toLocaleLowerCase('de-DE');
  const data = node.data();
  const displayed = $('#layout').value === 'table'
    ? tableColumns().map(column => tableValue(node, column.key))
    : [data.displayName, ...(data.displayDetails || [])];
  return displayed.some(item => String(item ?? '').toLocaleLowerCase('de-DE').includes(value));
}

function renderPersonTable() {
  const host = $('#person-table-view');
  if (!host || !cy || !project) return;
  const columns = tableColumns();
  const searchTerm = $('#search').value.trim();
  const visibleNodes = cy.nodes().not('.hidden').toArray();
  const nodes = visibleNodes.filter(node => !searchTerm || nodeMatchesSearch(node, searchTerm));
  const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
  nodes.sort((left, right) => {
    const comparison = collator.compare(tableValue(left, tableSort.key), tableValue(right, tableSort.key));
    return comparison * tableSort.direction || collator.compare(left.data('displayName') || left.data('label'), right.data('displayName') || right.data('label'));
  });

  const heading = el('div', { className: 'person-table-heading' },
    el('div', {},
      el('h2', {}, project.kind === 'family' ? 'Personen' : 'Elemente'),
      el('p', { className: 'hint' }, `${nodes.length} von ${visibleNodes.length} ${project.kind === 'family' ? 'Personen' : 'Elemente'}`)));
  const table = el('table', { className: 'person-table' });
  const head = el('thead');
  const headerRow = el('tr');
  for (const column of columns) {
    const active = tableSort.key === column.key;
    const th = el('th', { scope: 'col', 'aria-sort': active ? (tableSort.direction === 1 ? 'ascending' : 'descending') : 'none' });
    th.append(el('button', { type: 'button', className: 'person-table-sort', onclick: () => {
      if (tableSort.key === column.key) tableSort.direction *= -1;
      else tableSort = { key: column.key, direction: 1 };
      renderPersonTable();
    } }, column.label, active ? (tableSort.direction === 1 ? ' ↑' : ' ↓') : ''));
    headerRow.append(th);
  }
  head.append(headerRow);
  const body = el('tbody');
  if (!nodes.length) {
    body.append(el('tr', {}, el('td', { className: 'person-table-empty', colspan: String(columns.length) }, 'Keine passenden Einträge.')));
  } else {
    nodes.forEach(node => {
      const row = el('tr', {
        className: node.selected() ? 'selected' : '',
        tabindex: '0',
        onclick: () => selectTableNode(node),
        onkeydown: event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectTableNode(node); } },
      });
      columns.forEach(column => row.append(el('td', {}, tableValue(node, column.key) || '—')));
      body.append(row);
    });
  }
  table.append(head, body);
  host.replaceChildren(heading, el('div', { className: 'person-table-scroll' }, table));
}

function selectTableNode(node) {
  cy.nodes().unselect();
  node.select();
  highlight(node);
  showNodePanel(node);
  renderPersonTable();
}

function startForceSimulation(elements, { fit = true } = {}) {
  if (!window.d3?.forceSimulation) return false;
  const nodeElements = elements.nodes();
  if (!nodeElements.length) return true;

  const extent = cy.extent();
  const centerX = (extent.x1 + extent.x2) / 2;
  const centerY = (extent.y1 + extent.y2) / 2;
  const nodes = nodeElements.map((element, index) => {
    const position = element.position();
    return {
      id: element.id(),
      element,
      index,
      radius: Math.hypot(
        (Number(element.data('width')) || Number(element.data('size')) || 46) / 2,
        (Number(element.data('height')) || Number(element.data('size')) || 46) / 2,
      ),
      x: position.x,
      y: position.y,
    };
  });
  const parentsByChild = new Map(nodes.map(node => [node.id, new Set()]));
  const childrenByParent = new Map(nodes.map(node => [node.id, new Set()]));
  elements.edges().filter(edge => !edge.data('virtual')).forEach(edge => {
    let parentId, childId;
    if (edge.data('type') === 'ist Elternteil von') {
      parentId = edge.source().id();
      childId = edge.target().id();
    } else if (edge.data('type') === 'ist Kind von') {
      parentId = edge.target().id();
      childId = edge.source().id();
    }
    if (!parentId || !parentsByChild.has(childId) || !childrenByParent.has(parentId)) return;
    parentsByChild.get(childId).add(parentId);
    childrenByParent.get(parentId).add(childId);
  });
  const pendingParents = new Map([...parentsByChild].map(([id, parents]) => [id, parents.size]));
  const generationById = new Map();
  const queue = nodes.filter(node => pendingParents.get(node.id) === 0).map(node => node.id);
  queue.forEach(id => generationById.set(id, 0));
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const parentId = queue[cursor];
    for (const childId of childrenByParent.get(parentId)) {
      generationById.set(childId, Math.max(generationById.get(childId) || 0, generationById.get(parentId) + 1));
      pendingParents.set(childId, pendingParents.get(childId) - 1);
      if (pendingParents.get(childId) === 0) queue.push(childId);
    }
  }
  nodes.forEach(node => { node.generation = generationById.get(node.id) ?? 0; });
  const maxGeneration = Math.max(...nodes.map(node => node.generation));
  if (fit) {
    const columns = Math.ceil(Math.sqrt(nodes.length));
    const rows = Math.ceil(nodes.length / columns);
    nodes.forEach(node => {
      const column = node.index % columns;
      const row = Math.floor(node.index / columns);
      node.x = centerX + (column - (columns - 1) / 2) * 500;
      node.y = centerY + (row - (rows - 1) / 2) * 450;
    });
    cy.batch(() => nodes.forEach(node => node.element.position({ x: node.x, y: node.y })));
    cy.fit(elements, 60);
  }

  const links = elements.edges().filter(edge => !edge.data('virtual')).map(edge => ({
    source: edge.source().id(),
    target: edge.target().id(),
    category: edge.data('category'),
  }));
  const alignBranches = alpha => {
    for (const node of nodes) {
      const parents = [...parentsByChild.get(node.id)].map(id => forceNodesById.get(id)).filter(Boolean);
      if (!parents.length) continue;
      const parentCenterX = parents.reduce((sum, parent) => sum + parent.x, 0) / parents.length;
      node.vx += (parentCenterX - node.x) * 0.025 * alpha;
    }
  };
  forceNodesById = new Map(nodes.map(node => [node.id, node]));

  let initialTicks = 0;
  const graphAtStart = cy;
  const initialViewport = { zoom: cy.zoom(), pan: cy.pan() };

  forceSimulation = window.d3.forceSimulation(nodes)
    .alpha(1)
    .alphaTarget(0)
    .alphaDecay(0.035)
    .velocityDecay(0.38)
    .force('link', window.d3.forceLink(links)
      .id(node => node.id)
      .distance(link => ['current_marriage', 'former_marriage'].includes(link.category) ? forceSettings.edgeLength * 0.72 : forceSettings.edgeLength)
      .strength(0.28))
    .force('charge', window.d3.forceManyBody().strength(-forceSettings.repulsion).distanceMax(2400))
    .force('collide', window.d3.forceCollide(node => node.radius + forceSettings.minGap / 2).strength(1).iterations(3))
    .force('lineage', alignBranches)
    .force('center', window.d3.forceCenter(centerX, centerY).strength(0.015))
    .force('x', window.d3.forceX(centerX).strength(0.0015))
    .force('y', window.d3.forceY(node => centerY + (node.generation - maxGeneration / 2) * forceSettings.edgeLength * 0.85).strength(0.035))
    .on('tick', () => {
      cy.batch(() => nodes.forEach(node => {
        if (!node.element.removed() && !node.element.hasClass('hidden')) {
          node.element.position({ x: node.x, y: node.y });
        }
      }));
      if (fit && ++initialTicks === 180) {
        const pan = graphAtStart.pan();
        const untouched = Math.abs(graphAtStart.zoom() - initialViewport.zoom) < 0.01
          && Math.abs(pan.x - initialViewport.pan.x) < 1
          && Math.abs(pan.y - initialViewport.pan.y) < 1;
        if (untouched && cy === graphAtStart) {
          graphAtStart.fit(graphAtStart.elements().not('.hidden'), 60);
          graphAtStart.animate({ fit: { eles: graphAtStart.elements().not('.hidden'), padding: 60 }, duration: 500 });
        }
      }
    });

  const pinNode = event => {
    const node = forceNodesById.get(event.target.id());
    if (!node) return;
    const position = event.target.position();
    node.fx = position.x;
    node.fy = position.y;
    forceSimulation?.alphaTarget(0.08).restart();
  };
  const moveNode = event => {
    const node = forceNodesById.get(event.target.id());
    if (!node) return;
    const position = event.target.position();
    node.fx = position.x;
    node.fy = position.y;
  };
  const releaseNode = event => {
    const node = forceNodesById.get(event.target.id());
    if (!node) return;
    node.fx = null;
    node.fy = null;
    forceSimulation?.alphaTarget(0.025).restart();
  };
  forceDragHandlers = { grab: pinNode, drag: moveNode, free: releaseNode };
  cy.on('grab', 'node', pinNode);
  cy.on('drag', 'node', moveNode);
  cy.on('free', 'node', releaseNode);
  return true;
}

function classicNameMatches(node, term) {
  const data = node.data();
  const text = [data.displayName, data.label, data.props?.given_name, data.props?.family_name, data.props?.maiden_name]
    .filter(Boolean).join(' ').toLocaleLowerCase('de-DE');
  return term.toLocaleLowerCase('de-DE').trim().split(/\s+/).every(word => text.includes(word));
}

function renderClassicControls() {
  const people = cy.nodes().toArray().sort((left, right) =>
    left.data('displayName').localeCompare(right.data('displayName'), 'de'));
  const searchInput = el('input', { type: 'search', placeholder: 'Name suchen', 'aria-label': 'Startperson suchen' });
  const select = el('select', { 'aria-label': 'Startperson', size: '7' },
    el('option', { value: '' }, 'Person auswählen'),
    ...people.map(node => el('option', { value: node.id() }, node.data('displayName'))));
  select.value = classicPersonId || '';
  searchInput.addEventListener('input', () => {
    const term = searchInput.value.trim();
    select.replaceChildren(el('option', { value: '' }, 'Person auswählen'),
      ...people.filter(node => classicNameMatches(node, term))
        .map(node => el('option', { value: node.id() }, node.data('displayName'))));
    select.value = classicPersonId || '';
  });
  select.addEventListener('change', () => {
    if (classicState.nodes.size > 1 && select.value !== classicPersonId
      && !confirm('Eine neue Startperson ersetzt den bisherigen Stammbaum. Fortfahren?')) {
      select.value = classicPersonId || '';
      return;
    }
    classicPersonId = select.value || null;
    classicState = { nodes: new Map(), edges: new Map(), positions: new Map(), selected: classicPersonId };
    if (classicPersonId) classicState.nodes.set(classicPersonId, 0);
    classicHistory = [];
    classicFuture = [];
    renderClassicGraph();
    renderClassicPanel();
  });
  $('#filters').replaceChildren(el('h3', {}, 'Startperson'),
    el('label', { className: 'field' }, searchInput),
    el('label', { className: 'field' }, select));
  renderClassicPanel();
}

function classicSnapshot() {
  return { nodes: new Map(classicState.nodes), edges: new Map(classicState.edges), positions: new Map(classicState.positions), selected: classicState.selected };
}

function classicRelations(personId, relation) {
  const person = cy.getElementById(personId);
  if (!person.length) return [];
  const matches = new Map();
  person.connectedEdges().forEach(edge => {
    const data = edge.data();
    const source = edge.source().id(), target = edge.target().id();
    let other, generation = 0, key, nextData;
    if (data.type === 'ist Elternteil von' || data.type === 'ist Kind von') {
      const parent = data.type === 'ist Elternteil von' ? source : target;
      const child = data.type === 'ist Elternteil von' ? target : source;
      if (relation === 'parents' && child === personId) { other = parent; generation = -1; }
      else if (relation === 'children' && parent === personId) { other = child; generation = 1; }
      else return;
      key = `parent:${parent}:${child}`;
      nextData = { ...data, id: key, source: parent, target: child, type: 'ist Elternteil von', arrow: 'triangle', color: kind.edgeColors['ist Elternteil von'], lineStyle: 'solid', curveDistance: 0 };
    } else if (relation === 'siblings' && data.type === 'ist Geschwister von') {
      other = source === personId ? target : source;
      key = `siblings:${[source, target].sort().join(':')}`;
      nextData = { ...data, id: key, source, target, arrow: 'none', curveDistance: 0 };
    } else if (relation === 'spouses' && (['current_marriage', 'former_marriage'].includes(data.category)
      || ['ist verheiratet mit', 'ist geschieden von'].includes(data.type))) {
      other = source === personId ? target : source;
      key = `spouse:${data.type}:${[source, target].sort().join(':')}`;
      nextData = { ...data, id: key, source, target, arrow: 'none', curveDistance: 0 };
    } else return;
    if (other !== personId) matches.set(key, { other, generation, key, data: nextData });
  });
  return [...matches.values()];
}

function renderClassicPanel() {
  const panel = $('#panel');
  const person = classicState.selected && cy.getElementById(classicState.selected);
  const history = el('div', { className: 'classic-history' });
  const undo = el('button', { type: 'button', title: 'Schritt zurück', 'aria-label': 'Schritt zurück', onclick: () => {
    if (!classicHistory.length) return;
    classicFuture.push(classicSnapshot());
    classicState = classicHistory.pop();
    renderClassicGraph(); renderClassicPanel();
  } }, '←');
  const redo = el('button', { type: 'button', title: 'Schritt wiederholen', 'aria-label': 'Schritt wiederholen', onclick: () => {
    if (!classicFuture.length) return;
    classicHistory.push(classicSnapshot());
    classicState = classicFuture.pop();
    renderClassicGraph(); renderClassicPanel();
  } }, '→');
  undo.disabled = !classicHistory.length;
  redo.disabled = !classicFuture.length;
  history.append(undo, redo, el('span', { className: 'hint' }, `${classicState.nodes.size} ${classicState.nodes.size === 1 ? 'Person' : 'Personen'}`));
  panel.replaceChildren(el('h2', {}, 'Klassischer Stammbaum'), history);
  if (!person || !person.length) return;
  panel.append(el('h3', {}, 'Ausgewählte Person'), el('div', { className: 'classic-selected' }, person.data('displayName')),
    el('h3', {}, 'Verbindungen hinzufügen'));
  const actions = el('div', { className: 'classic-actions' });
  for (const [relation, label] of [['parents', 'Eltern'], ['children', 'Kinder'], ['siblings', 'Geschwister'], ['spouses', 'Ehe']]) {
    const matches = classicRelations(person.id(), relation);
    const remaining = matches.filter(match => !classicState.edges.has(match.key));
    const button = el('button', { type: 'button', onclick: () => {
      classicHistory.push(classicSnapshot());
      classicFuture = [];
      const generation = classicState.nodes.get(person.id());
      remaining.forEach(match => {
        if (!classicState.nodes.has(match.other)) classicState.nodes.set(match.other, generation + match.generation);
        classicState.edges.set(match.key, match.data);
      });
      renderClassicGraph(); renderClassicPanel();
    } }, label, el('span', { className: 'count' }, String(remaining.length)));
    button.disabled = !remaining.length;
    actions.append(button);
  }
  panel.append(actions);
}

function classicPositions() {
  const generations = new Map();
  const sameGenerationCounts = new Map();
  const parentCounts = new Map();
  classicState.edges.forEach(edge => {
    const sourceGeneration = classicState.nodes.get(edge.source);
    const targetGeneration = classicState.nodes.get(edge.target);
    if (sourceGeneration === targetGeneration) {
      sameGenerationCounts.set(sourceGeneration, (sameGenerationCounts.get(sourceGeneration) || 0) + 1);
    } else if (edge.type === 'ist Elternteil von') {
      const generation = Math.min(sourceGeneration, targetGeneration);
      parentCounts.set(generation, (parentCounts.get(generation) || 0) + 1);
    }
  });
  const rowSpacing = 260 + Math.max(0, ...sameGenerationCounts.values()) * 32 + Math.max(0, ...parentCounts.values()) * 32;
  classicState.nodes.forEach((generation, id) => {
    if (!generations.has(generation)) generations.set(generation, []);
    generations.get(generation).push(id);
  });
  const positions = new Map();
  [...generations.keys()].sort((left, right) => left - right).forEach(generation => {
    const ids = generations.get(generation).sort((left, right) =>
      cy.getElementById(left).data('displayName').localeCompare(cy.getElementById(right).data('displayName'), 'de'));
    const remaining = new Set(ids);
    const ordered = [];
    while (remaining.size) {
      const first = remaining.values().next().value;
      const group = [first];
      remaining.delete(first);
      for (let index = 0; index < group.length; index++) {
        cy.getElementById(group[index]).connectedEdges().forEach(edge => {
          const data = edge.data();
          if (!['ist verheiratet mit', 'ist geschieden von'].includes(data.type)
            && !['current_marriage', 'former_marriage'].includes(data.category)) return;
          const partner = edge.source().id() === group[index] ? edge.target().id() : edge.source().id();
          if (partner && remaining.has(partner)) { remaining.delete(partner); group.push(partner); }
        });
      }
      ordered.push(...group);
    }
    const occupied = ordered.filter(id => classicState.positions.has(id)).map(id => classicState.positions.get(id));
    ordered.forEach((id, index) => {
      const desired = (index - (ordered.length - 1) / 2) * 280;
      let x = classicState.positions.get(id);
      if (x == null) {
        const candidates = [desired, ...occupied.flatMap(value => [value - 280, value + 280])];
        x = candidates.filter(value => occupied.every(other => Math.abs(value - other) >= 280 - 0.001))
          .sort((left, right) => Math.abs(left - desired) - Math.abs(right - desired))[0];
        occupied.push(x);
      }
      positions.set(id, { x, y: generation * rowSpacing });
    });
  });
  return positions;
}

function refreshClassicLongRoutes() {
  if (!classicGraph) return;
  const nodes = classicGraph.nodes();
  if (!nodes.length) return;
  const rightEdge = Math.max(...nodes.map(node => node.position('x') + node.outerWidth() / 2));
  classicGraph.edges('[?routeOutside]').forEach((edge, index) => {
    const source = edge.source(), target = edge.target();
    const sourcePosition = source.position(), targetPosition = target.position();
    const direction = targetPosition.y > sourcePosition.y ? 1 : -1;
    const start = { x: sourcePosition.x, y: sourcePosition.y + direction * source.outerHeight() / 2 };
    const end = { x: targetPosition.x, y: targetPosition.y - direction * target.outerHeight() / 2 };
    const deltaX = end.x - start.x, deltaY = end.y - start.y;
    const length = Math.hypot(deltaX, deltaY);
    if (!length) return;
    const outerX = rightEdge + 120 + index * 32;
    const sourceY = sourcePosition.y + direction * (source.outerHeight() / 2 + 40);
    const targetY = targetPosition.y - direction * (target.outerHeight() / 2 + 40);
    const points = [
      { x: start.x, y: sourceY }, { x: outerX, y: sourceY },
      { x: outerX, y: targetY }, { x: end.x, y: targetY },
    ];
    edge.data({
      routeSourceEndpoint: direction > 0 ? '0% 50%' : '0% -50%',
      routeTargetEndpoint: direction > 0 ? '0% -50%' : '0% 50%',
      routeWeights: points.map(point => ((point.x - start.x) * deltaX + (point.y - start.y) * deltaY) / (length * length)).join(' '),
      routeDistances: points.map(point => (-(point.x - start.x) * deltaY + (point.y - start.y) * deltaX) / length).join(' '),
    });
  });
}

function renderClassicGraph() {
  if (!classicGraph) {
    classicGraph = cytoscape({ container: $('#classic-graph'), elements: [], style: [...STYLE,
      { selector: 'node[networkKind = "family"]', style: { 'font-size': 14, 'text-max-width': '170px' } },
      { selector: 'edge', style: { 'curve-style': 'straight', label: 'data(type)', 'font-size': 9, color: '#cfd6e4', 'text-background-color': '#141821', 'text-background-opacity': 0.85, 'text-background-padding': 2 } },
      { selector: 'edge[type = "ist Elternteil von"]', style: { 'curve-style': 'taxi', 'taxi-direction': 'auto', 'taxi-turn': 'data(parentTurn)' } },
      { selector: 'edge[?routeAbove]', style: { 'curve-style': 'segments', 'segment-distances': 'data(siblingDistances)', 'segment-weights': '0 1' } },
      { selector: 'edge[?routeOutside]', style: { 'curve-style': 'segments', 'edge-distances': 'endpoints', 'source-endpoint': 'data(routeSourceEndpoint)', 'target-endpoint': 'data(routeTargetEndpoint)', 'segment-weights': 'data(routeWeights)', 'segment-distances': 'data(routeDistances)' } },
      { selector: 'node.classic-selected-node', style: { 'border-color': '#ffd54f', 'border-width': 4, 'border-opacity': 1 } },
    ], minZoom: 0.05, maxZoom: 4, wheelSensitivity: 0.12 });
    let dragState = null;
    classicGraph.on('grab', 'node', event => {
      const node = event.target;
      const generation = classicState.nodes.get(node.id());
      const row = classicGraph.nodes().filter(item => classicState.nodes.get(item.id()) === generation)
        .toArray().sort((left, right) => left.position('x') - right.position('x'));
      dragState = { snapshot: classicSnapshot(), row, index: row.findIndex(item => item.id() === node.id()), y: node.position('y'), moved: false };
    });
    classicGraph.on('drag', 'node', event => {
      if (!dragState) return;
      const node = event.target;
      const row = dragState.row;
      const x = node.position('x');
      node.position('y', dragState.y);
      classicGraph.batch(() => {
        let boundary = x;
        for (let index = dragState.index - 1; index >= 0; index--) {
          const other = row[index];
          const next = Math.min(other.position('x'), boundary - 280);
          other.position('x', next);
          boundary = next;
        }
        boundary = x;
        for (let index = dragState.index + 1; index < row.length; index++) {
          const other = row[index];
          const next = Math.max(other.position('x'), boundary + 280);
          other.position('x', next);
          boundary = next;
        }
      });
      row.forEach(item => classicState.positions.set(item.id(), item.position('x')));
      refreshClassicLongRoutes();
      dragState.moved = true;
    });
    classicGraph.on('free', 'node', () => {
      if (dragState?.moved) {
        classicHistory.push(dragState.snapshot);
        classicFuture = [];
        renderClassicPanel();
      }
      dragState = null;
    });
    classicGraph.on('tap', 'node', event => {
      classicState.selected = event.target.id();
      classicGraph.nodes().removeClass('classic-selected-node');
      event.target.addClass('classic-selected-node');
      renderClassicPanel();
    });
  }
  classicGraph.elements().remove();
  const positions = classicPositions();
  positions.forEach((position, id) => classicState.positions.set(id, position.x));
  const sameGenerationLanes = new Map();
  const parentTotals = new Map();
  const parentLanes = new Map();
  classicState.edges.forEach(data => {
    const sourceGeneration = classicState.nodes.get(data.source);
    const targetGeneration = classicState.nodes.get(data.target);
    if (data.type === 'ist Elternteil von' && sourceGeneration !== targetGeneration) {
      const generation = Math.min(sourceGeneration, targetGeneration);
      parentTotals.set(generation, (parentTotals.get(generation) || 0) + 1);
    }
  });
  const edges = [...classicState.edges.values()].map(data => {
    const sourceGeneration = classicState.nodes.get(data.source);
    const targetGeneration = classicState.nodes.get(data.target);
    const edge = { ...data };
    if (sourceGeneration === targetGeneration) {
      const sourceX = positions.get(data.source).x;
      const targetX = positions.get(data.target).x;
      const between = [...positions.entries()].some(([id, position]) => id !== data.source && id !== data.target
        && classicState.nodes.get(id) === sourceGeneration && position.x > Math.min(sourceX, targetX) && position.x < Math.max(sourceX, targetX));
      if (data.type === 'ist Geschwister von' || between || data.type === 'ist Elternteil von') {
        const lane = sameGenerationLanes.get(sourceGeneration) || 0;
        sameGenerationLanes.set(sourceGeneration, lane + 1);
        const distance = (sourceX <= targetX ? -1 : 1) * (90 + lane * 32);
        edge.routeAbove = true;
        edge.siblingDistances = `${distance} ${distance}`;
      }
    } else if (data.type === 'ist Elternteil von') {
      const generation = Math.min(sourceGeneration, targetGeneration);
      const lane = parentLanes.get(generation) || 0;
      parentLanes.set(generation, lane + 1);
      edge.parentTurn = `${20 + 60 * (lane + 1) / (parentTotals.get(generation) + 1)}%`;
      if (Math.abs(sourceGeneration - targetGeneration) > 1) {
        edge.routeOutside = true;
        edge.routeSourceEndpoint = '0% 50%';
        edge.routeTargetEndpoint = '0% -50%';
        edge.routeWeights = '0 1';
        edge.routeDistances = '0 0';
      }
    }
    return { group: 'edges', data: edge };
  });
  classicGraph.add([...classicState.nodes.keys()].map(id => ({
    group: 'nodes', data: { ...cy.getElementById(id).data() }, position: positions.get(id),
    classes: id === classicState.selected ? 'classic-selected-node' : '',
  })).concat(edges));
  refreshClassicLongRoutes();
  searchClassic($('#search').value, false);
  classicGraph.resize();
  if (classicGraph.nodes().length) {
    classicGraph.fit(classicGraph.elements(), 80);
    if (classicGraph.zoom() > 1.2) classicGraph.zoom({ level: 1.2, renderedPosition: { x: classicGraph.width() / 2, y: classicGraph.height() / 2 } });
  }
}

function runLayout({ fit = true } = {}) {
  stopForceSimulation();
  const name = $('#layout').value;
  const isTable = name === 'table';
  const isClassic = name === 'classic';
  $('#classic-graph').hidden = !isClassic;
  $('#search').hidden = false;
  $('#btn-fit').hidden = isTable;
  $('#btn-png').hidden = isTable;
  $('#search').placeholder = isClassic ? 'Im Stammbaum suchen …' : isTable ? 'Tabelle filtern …' : 'Suchen …';
  if (isClassic) {
    if (organicGraph) organicGraph.pauseAnimation();
    $('#cy').hidden = true;
    $('#organic-graph').hidden = true;
    $('#person-table-view').hidden = true;
    renderClassicControls();
    renderClassicGraph();
    searchClassic($('#search').value, false);
    return;
  }
  if (isTable) {
    if (organicGraph) organicGraph.pauseAnimation();
    $('#cy').hidden = true;
    $('#organic-graph').hidden = true;
    $('#person-table-view').hidden = false;
    renderPersonTable();
    return;
  }
  if (name === 'organic') {
    if (!window.ForceGraph) {
      toast('Organische Ansicht konnte nicht geladen werden.', 5000);
      $('#layout').value = 'table';
      buildFilters();
      return runLayout({ fit });
    }
    $('#cy').hidden = true;
    $('#organic-graph').hidden = false;
    $('#person-table-view').hidden = true;
    startOrganicLayout(fit);
    if ($('#search').value.trim()) search($('#search').value, false);
    return;
  }
  if (organicGraph) organicGraph.pauseAnimation();
  $('#organic-graph').hidden = true;
  $('#person-table-view').hidden = true;
  $('#cy').hidden = false;
  cy.resize();
  let eles = cy.elements().not('.hidden');
  if (name === 'dagre' && kind.layoutExcludeEdges) eles = eles.not(kind.layoutExcludeEdges);
  if (name === 'fcose' && startForceSimulation(eles, { fit })) return;

  const options = { name, animate: true, animationDuration: 1250, animationEasing: 'ease-out-cubic', fit, padding: 60 };
  if (name === 'dagre') Object.assign(options, { rankDir: 'TB', nodeSep: 85, rankSep: 155, nodeDimensionsIncludeLabels: true });
  if (name === 'circle') Object.assign(options, { avoidOverlap: true, nodeDimensionsIncludeLabels: true, spacingFactor: 1.8 });
  if (name === 'fcose') Object.assign(options, {
    quality: 'default', randomize: false, nodeRepulsion: 9000,
    idealEdgeLength: 130, nodeSeparation: 90, numIter: 2500,
  });
  eles.layout(options).run();
}

// ---------- Filter ----------
function countBy(coll, fn) {
  const m = new Map();
  coll.forEach(x => { const k = fn(x); m.set(k, (m.get(k) || 0) + 1); });
  return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

function checkGroup(title, entries, set, swatch, lineSwatch = false, formatValue = value => String(value)) {
  const box = el('div', {}, el('h3', {}, title));
  for (const [value, count] of entries) {
    const cb = el('input', { type: 'checkbox' });
    cb.checked = !set.has(value);
    cb.addEventListener('change', () => { cb.checked ? set.delete(value) : set.add(value); applyFilters(); });
    const sw = swatch ? el('span', { className: 'swatch' + (lineSwatch ? ' line' : '') }) : null;
    if (sw) sw.style.background = swatch(value);
    box.append(el('label', { className: 'check' }, cb, sw, formatValue(value), el('span', { className: 'count' }, String(count))));
  }
  return box;
}

function buildFilters() {
  if ($('#layout').value === 'classic') {
    renderClassicControls();
    return;
  }
  const f = $('#filters');
  f.replaceChildren();
  const nodes = cy.nodes(), edges = cy.edges();

  if (project.kind !== 'family') {
    f.append(checkGroup('Knotentypen', countBy(nodes, n => n.data('type')), hidden.types));
  }
  for (const p of kind.filterProps || []) {
    hidden.props[p] ??= new Set();
    const colors = { ...ATTITUDE_COLORS, ...GENDER_COLORS };
    const withProp = nodes.filter(n => n.data('props')[p] != null);
    const title = p === 'sex' ? 'Geschlecht' : `Eigenschaft: ${p}`;
    const format = p === 'sex' ? value => ({ m: 'Männlich', f: 'Weiblich' }[value] || String(value)) : value => String(value);
    f.append(checkGroup(title, countBy(withProp, n => n.data('props')[p] || '(leer)'), hidden.props[p], v => colors[v] || '#888', false, format));
  }
  if (kind.numericFilter) {
    const nf = kind.numericFilter;
    const out = el('span', { className: 'count' }, String(minNumeric));
    const range = el('input', { type: 'range', min: nf.min, max: nf.max, step: 1, value: minNumeric });
    range.addEventListener('input', () => { minNumeric = Number(range.value); out.textContent = range.value; applyFilters(); });
    f.append(el('h3', {}, nf.label), el('label', { className: 'check' }, range, out));
  }
  const edgeCounts = new Map(countBy(edges, e => e.data('type')));
  const relationTypeEntries = project.relationTypes?.length
    ? project.relationTypes.map(relation => [relation.name, edgeCounts.get(relation.name) || 0])
    : [...edgeCounts.entries()];
  if (project.kind === 'family' && !relationTypeEntries.some(([name]) => name === 'ist Geschwister von')) {
    relationTypeEntries.push(['ist Geschwister von', edgeCounts.get('ist Geschwister von') || 0]);
  }
  f.append(checkGroup('Beziehungstypen', relationTypeEntries, hidden.edgeTypes, edgeColor, true));

  if (project.kind !== 'family') {
    const legend = el('div', {}, el('h3', {}, 'Legende'));
    for (const [name, color] of kind.legend) {
      const sw = el('span', { className: 'swatch' });
      sw.style.background = color;
      legend.append(el('label', { className: 'check' }, sw, name));
    }
    if (project.kind === 'stakeholder') legend.append(el('p', { className: 'hint' }, 'Knotengröße = Einfluss'));
    f.append(legend);
  }
  if (project.kind === 'family' && $('#layout').value === 'organic') {
    const controls = el('section', { className: 'force-controls' }, el('h3', {}, 'Kräfte'));
    const addSlider = (title, key, min, max, step, lowLabel, highLabel) => {
      const slider = el('input', { type: 'range', min, max, step, value: organicSettings[key], 'aria-label': title });
      slider.addEventListener('input', () => {
        organicSettings[key] = Number(slider.value);
        applyOrganicForces();
      });
      controls.append(el('label', { className: 'force-setting organic-force-setting' },
        el('span', {}, title), slider,
        el('span', { className: 'force-scale', 'aria-hidden': 'true' }, el('span', {}, lowLabel), el('span', {}, highLabel))));
    };
    addSlider('Abstoßung', 'repulsion', 2000, 8000, 100, 'leicht', 'stark');
    addSlider('Verbindungsabstand', 'distance', 400, 1200, 10, 'nah', 'fern');
    addSlider('Ehe-Anziehung', 'marriageStrength', 30, 200, 5, 'schwächer', 'stärker');
    f.append(controls);
  }
  if (project.kind === 'family' && $('#layout').value === 'fcose') {
    const controls = el('section', { className: 'force-controls' }, el('h3', {}, 'Kräfte'));
    const addSlider = (title, key, min, max, step) => {
      const value = el('span', { className: 'count' }, String(forceSettings[key]));
      const slider = el('input', { type: 'range', min, max, step, value: forceSettings[key] });
      slider.addEventListener('input', () => {
        forceSettings[key] = Number(slider.value);
        value.textContent = slider.value;
        runLayout({ fit: false });
      });
      controls.append(el('label', { className: 'force-setting' },
        el('span', {}, title),
        slider,
        value));
    };
    addSlider('Abstoßung', 'repulsion', 3000, 9000, 300);
    addSlider('Kantenabstand', 'edgeLength', 450, 1350, 45);
    addSlider('Mindestabstand', 'minGap', 190, 380, 5);
    f.append(controls);
  }
  f.append(el('p', { className: 'hint' }, 'Tipp: Klick auf einen Knoten hebt sein Umfeld hervor. Knoten lassen sich ziehen.'));
}

function applyFilters() {
  cy.batch(() => {
    cy.nodes().forEach(n => {
      const props = n.data('props');
      let hide = hidden.types.has(n.data('type'));
      for (const [p, set] of Object.entries(hidden.props)) {
        if (props[p] != null && set.has(props[p] || '(leer)')) hide = true;
      }
      const nf = kind.numericFilter;
      if (nf && props[nf.prop] != null && Number(props[nf.prop]) < minNumeric) hide = true;
      n.toggleClass('hidden', hide);
    });
    cy.edges().forEach(e => e.toggleClass('hidden', hidden.edgeTypes.has(e.data('type'))));
  });
  if ($('#layout').value === 'organic') {
    startOrganicLayout(false);
    if ($('#search').value.trim()) search($('#search').value, false);
  } else if ($('#layout').value === 'table') renderPersonTable();
}

// ---------- Hervorhebung & Suche ----------
function redrawOrganicGraph() {
  if ($('#layout').value !== 'organic' || !organicGraph) return;
  const center = organicGraph.centerAt();
  if (center) organicGraph.centerAt(center.x, center.y);
}

function highlight(ele) {
  cy.batch(() => {
    cy.elements().removeClass('faded showlabel');
    if (!ele) return;
    const hood = ele.isNode() ? ele.closedNeighborhood() : ele.union(ele.connectedNodes());
    cy.elements().not(hood).addClass('faded');
    hood.edges().addClass('showlabel');
  });
  redrawOrganicGraph();
}

function searchClassic(term, zoom) {
  if (!classicGraph) return;
  const query = term.trim();
  const matches = classicGraph.nodes().filter(node => query && classicNameMatches(node, query));
  classicGraph.nodes().removeClass('match');
  matches.addClass('match');
  if (zoom && matches.length) classicGraph.animate({ fit: { eles: matches, padding: 120 }, duration: 400 });
}

function search(term, zoom) {
  if ($('#layout').value === 'classic') {
    searchClassic(term, zoom);
    return;
  }
  cy.nodes().removeClass('match');
  const t = term.trim();
  if (!t) {
    highlight(null);
    if ($('#layout').value === 'table') renderPersonTable();
    return;
  }
  const hits = cy.nodes().not('.hidden').filter(n => nodeMatchesSearch(n, t));
  cy.batch(() => {
    cy.elements().addClass('faded');
    hits.removeClass('faded').addClass('match');
    hits.edgesWith(hits).not('.hidden').removeClass('faded');
  });
  redrawOrganicGraph();
  if ($('#layout').value === 'table') {
    renderPersonTable();
    return;
  }
  if (hits.length && $('#layout').value === 'organic' && organicGraph) {
    const ids = new Set(hits.map(node => node.id()));
    organicNeedsFit = false;
    organicInteracted = false;
    fitOrganicGraph(node => ids.has(node.id));
  } else if (zoom && hits.length) cy.animate({ fit: { eles: hits, padding: 120 }, duration: 600, easing: 'ease-in-out-cubic' });
}

// ---------- Events ----------
function bindEvents() {
  cy.on('tap', 'node', async evt => {
    const node = evt.target;
    if (connectMode) return handleConnectTap(node);
    highlight(node);
    showNodePanel(node);
  });
  cy.on('tap', 'edge', evt => {
    if (connectMode) return;
    highlight(evt.target);
    showEdgePanel(evt.target);
  });
  cy.on('tap', evt => {
    if (evt.target !== cy) return;
    if (connectMode) { exitConnectMode(); toast('Verbindungsmodus beendet'); }
    cy.elements().unselect();
    highlight(null);
    cy.nodes().removeClass('match');
    showEmptyPanel();
  });
  cy.on('dbltap', 'node', evt => cy.animate({ center: { eles: evt.target }, zoom: 1.6, duration: 500 }));
}

// ---------- Panel ----------
function showEmptyPanel() {
  $('#panel').replaceChildren(
    el('h2', {}, project.name),
    el('p', { className: 'hint' }, `${cy.nodes().length} Knoten · ${cy.edges().length} Beziehungen`),
    el('p', { className: 'hint' }, 'Element anklicken, um Details anzusehen. Änderungen starten erst über die Aktion im Detailbereich.'),
    el('div', { className: 'mode-actions' },
      el('button', { className: 'primary', onclick: () => addNode().catch(err => toast('Knoten konnte nicht hinzugefügt werden: ' + err.message, 5000)) }, 'Person hinzufügen'),
      el('button', { onclick: () => startConnect() }, 'Beziehung hinzufügen')),
  );
}

function readOnlyProperties(properties, hiddenKeys = []) {
  const labels = {
    id: 'Excel-ID', display_name: 'Anzeigename', family_name: 'Familienname',
    given_name: 'Vorname', maiden_name: 'Geburtsname', sex: 'Geschlecht',
    birth_date: 'Geburtsdatum', death_date: 'Sterbedatum', profession: 'Beruf',
    birth_place: 'Geburtsort', death_place: 'Sterbeort',
    birth_date_estimated: 'Geburtsdatum geschätzt', death_date_estimated: 'Sterbedatum geschätzt',
  };
  const rows = Object.entries(properties || {}).filter(([key, value]) =>
    !hiddenKeys.includes(key) && value !== null && value !== undefined && value !== '',
  );
  if (!rows.length) return el('p', { className: 'hint' }, 'Keine weiteren Angaben.');

  const list = el('dl', { className: 'view-properties' });
  for (const [key, rawValue] of rows) {
    let value = rawValue;
    if (key === 'sex') value = rawValue === 'm' ? 'Männlich' : rawValue === 'f' ? 'Weiblich' : rawValue;
    else if (typeof rawValue === 'boolean') value = rawValue ? 'Ja' : 'Nein';
    else if (typeof rawValue === 'object') value = JSON.stringify(rawValue);
    list.append(el('div', { className: 'view-property' },
      el('dt', {}, labels[key] || key),
      el('dd', {}, String(value))));
  }
  return list;
}

function propsEditor(props) {
  const box = el('div');
  const addRow = (k = '', v = '') => {
    const key = el('input', { placeholder: 'Eigenschaft', value: k });
    const val = el('input', { placeholder: 'Wert', value: v ?? '' });
    const row = el('div', { className: 'prop-row' }, key, val, el('button', { type: 'button', title: 'Entfernen', onclick: () => row.remove() }, '×'));
    box.append(row);
  };
  Object.entries(props).forEach(([k, v]) => addRow(k, v));
  const wrap = el('div', {}, el('h3', {}, 'Eigenschaften'), box,
    el('button', { type: 'button', onclick: () => addRow() }, '+ Eigenschaft'));
  wrap.read = () => {
    const out = {};
    box.querySelectorAll('.prop-row').forEach(r => {
      const [k, v] = r.querySelectorAll('input');
      const key = k.value.trim();
      if (!key) return;
      const raw = v.value.trim();
      out[key] = raw === '' ? null : (/^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw);
    });
    return out;
  };
  return wrap;
}

function familyPropsEditor(props) {
  const fieldKeys = new Set([
    'id', 'display_name', 'family_name', 'given_name', 'sex', 'maiden_name',
    'birth_date', 'death_date', 'profession', 'birth_place', 'death_place',
    'birth_date_estimated', 'death_date_estimated',
  ]);
  const extras = propsEditor(Object.fromEntries(Object.entries(props).filter(([key]) => !fieldKeys.has(key))));
  const excelId = el('input', { value: props.id ?? '', readOnly: true });
  const familyName = el('input', { value: (props.family_name ?? '').toLocaleUpperCase('de-DE') });
  const givenName = el('input', { value: props.given_name ?? '' });
  const maidenName = el('input', { value: props.maiden_name ?? '' });
  const sex = el('select', {},
    el('option', { value: '' }, 'Nicht angegeben'),
    el('option', { value: 'm' }, 'Männlich'),
    el('option', { value: 'f' }, 'Weiblich'));
  sex.value = props.sex ?? '';
  const profession = el('input', { value: props.profession ?? '' });
  const birthPlace = el('input', { value: props.birth_place ?? '' });
  const deathPlace = el('input', { value: props.death_place ?? '' });

  const dateField = (title, dateValue, estimatedValue) => {
    const date = el('input', { type: 'date', value: dateValue ?? '' });
    const estimated = el('input', { type: 'checkbox' });
    estimated.checked = Boolean(estimatedValue);
    estimated.disabled = !date.value;
    date.addEventListener('input', () => {
      estimated.disabled = !date.value;
      if (!date.value) estimated.checked = false;
    });
    const checkLabel = el('label', { className: 'field-check' }, estimated, document.createTextNode('Geschätzt'));
    return {
      element: el('div', { className: 'field full-width' }, el('span', {}, title), date, checkLabel),
      read: () => ({ date: date.value || null, estimated: date.value ? estimated.checked : null }),
    };
  };

  const birthDate = dateField('Geburtsdatum', props.birth_date, props.birth_date_estimated);
  const deathDate = dateField('Sterbedatum', props.death_date, props.death_date_estimated);
  const displayNamePreview = el('strong', {});
  const updateDisplayName = () => {
    const surname = familyName.value.trim().toLocaleUpperCase('de-DE');
    const firstName = givenName.value.trim();
    displayNamePreview.textContent = [surname, firstName].filter(Boolean).join(' ') || 'Noch kein Name';
  };
  familyName.addEventListener('input', updateDisplayName);
  familyName.addEventListener('blur', () => {
    familyName.value = familyName.value.toLocaleUpperCase('de-DE');
    updateDisplayName();
  });
  givenName.addEventListener('input', updateDisplayName);
  updateDisplayName();
  const wrap = el('div', { className: 'person-properties' },
    el('h3', {}, 'Personendaten'),
    el('div', { className: 'field full-width' }, el('span', {}, 'Anzeigename'), displayNamePreview),
    el('label', { className: 'field' }, el('span', {}, 'Excel-ID'), excelId),
    el('label', { className: 'field' }, el('span', {}, 'Familienname'), familyName),
    el('label', { className: 'field' }, el('span', {}, 'Vorname'), givenName),
    el('label', { className: 'field' }, el('span', {}, 'Geburtsname'), maidenName),
    el('label', { className: 'field' }, el('span', {}, 'Geschlecht'), sex),
    birthDate.element,
    deathDate.element,
    el('label', { className: 'field' }, el('span', {}, 'Beruf'), profession),
    el('label', { className: 'field' }, el('span', {}, 'Geburtsort'), birthPlace),
    el('label', { className: 'field' }, el('span', {}, 'Sterbeort'), deathPlace),
    extras);
  wrap.read = () => ({
    id: props.id ?? null,
    family_name: familyName.value.trim().toLocaleUpperCase('de-DE') || null,
    given_name: givenName.value.trim() || null,
    maiden_name: maidenName.value.trim() || null,
    sex: sex.value || null,
    birth_date: birthDate.read().date,
    birth_date_estimated: birthDate.read().estimated,
    death_date: deathDate.read().date,
    death_date_estimated: deathDate.read().estimated,
    profession: profession.value.trim() || null,
    birth_place: birthPlace.value.trim() || null,
    death_place: deathPlace.value.trim() || null,
    ...extras.read(),
  });
  return wrap;
}

function datalist(id, values) {
  return el('datalist', { id }, ...[...new Set(values)].map(v => el('option', { value: v })));
}

function showNodePanel(node, mode = 'view') {
  const d = node.data();
  const isFamily = project.kind === 'family';
  const neighbors = el('ul', { className: 'neighbors' });
  node.connectedEdges().forEach(e => {
    const other = e.source().same(node) ? e.target() : e.source();
    const direction = e.source().same(node) ? '→' : '←';
    neighbors.append(el('li', { onclick: () => {
      if ($('#layout').value === 'table') selectTableNode(other);
      else { other.select(); highlight(other); showNodePanel(other); }
    } },
      `${direction} ${e.data('type')}: ${other.data('label')}`));
  });

  const deleteNode = async () => {
    if (!confirm(`„${d.label}“ und alle Beziehungen löschen?`)) return;
    try {
      await api('DELETE', `/api/nodes/${d.dbId}`);
      node.animate({ style: { opacity: 0 }, duration: 300, complete: () => {
        cy.remove(node); refreshDerivedFamilyEdges(); buildFilters(); applyFilters(); highlight(null); showEmptyPanel(); runLayout({ fit: false });
      } });
    } catch (error) { toast('Löschen fehlgeschlagen: ' + error.message, 5000); }
  };

  if (mode === 'view') {
    $('#panel').replaceChildren(
      el('h2', {}, d.label),
      readOnlyProperties(d.props, ['display_name']),
      el('div', { className: 'mode-actions' },
        el('button', { className: 'primary', onclick: () => showNodePanel(node, 'edit') }, 'Ändern'),
        el('button', { onclick: () => startConnectFromPanel(node) }, 'Beziehung hinzufügen'),
        el('button', { className: 'danger', onclick: deleteNode }, 'Löschen')),
      el('h3', {}, `Beziehungen (${node.degree()})`), neighbors,
    );
    return;
  }

  const label = isFamily ? null : el('input', { value: d.label });
  const type = el('input', { value: d.type, list: 'dl-ntypes' });
  const props = isFamily ? familyPropsEditor(d.props) : propsEditor(d.props);
  const fields = isFamily ? [] : [el('label', { className: 'field' }, el('span', {}, 'Bezeichnung'), label)];
  if (!isFamily) {
    fields.push(
      el('label', { className: 'field' }, el('span', {}, 'Typ'), type),
      datalist('dl-ntypes', cy.nodes().map(n => n.data('type')).concat(Object.keys(kind.propTemplate))),
    );
  }
  const save = async () => {
    try {
      const nextProps = props.read();
      const nextLabel = isFamily
        ? [nextProps.family_name, nextProps.given_name].filter(Boolean).join(' ')
        : label.value.trim();
      if (!nextLabel) throw new Error('Bitte Familienname und/oder Vorname eingeben.');
      const n = await api('PUT', `/api/nodes/${d.dbId}`, { label: nextLabel, type: type.value.trim(), props: nextProps });
      node.data(nodeData(n));
      buildFilters(); applyFilters();
      runLayout({ fit: false });
      showNodePanel(node);
      toast('Gespeichert');
    } catch (err) { toast('Fehler: ' + err.message, 5000); }
  };

  $('#panel').replaceChildren(
    el('h2', {}, 'Person ändern'),
    ...fields,
    el('div', { className: 'edit-mode' }, props),
    el('div', { className: 'mode-actions' },
      el('button', { className: 'primary', onclick: save }, 'Speichern'),
      el('button', { onclick: () => showNodePanel(node) }, 'Abbrechen')),
  );
}

function showEdgePanel(edge, mode = 'view') {
  const d = edge.data();
  const source = edge.source().data('label');
  const target = edge.target().data('label');
  const sourceProperties = d.props.source_relationship ? { source_relationship: d.props.source_relationship } : {};
  if (Array.isArray(d.props.source_relationships)) sourceProperties.source_relationships = d.props.source_relationships;
  const editableProperties = Object.fromEntries(Object.entries(d.props).filter(([key]) =>
    key !== 'source_relationship' && key !== 'source_relationships'));
  const deleteEdge = async () => {
    if (!confirm('Diese Beziehung wirklich löschen?')) return;
    try {
      await api('DELETE', `/api/edges/${d.dbId}`);
      cy.remove(edge); refreshDerivedFamilyEdges(); buildFilters(); applyFilters(); highlight(null); showEmptyPanel(); runLayout({ fit: false });
    } catch (error) { toast('Löschen fehlgeschlagen: ' + error.message, 5000); }
  };

  if (d.virtual) {
    $('#panel').replaceChildren(
      el('h2', {}, d.type === 'ist Geschwister von' ? 'Abgeleitete Geschwisterbeziehung' : 'Abgeleitete Gegenrichtung'),
      el('p', { className: 'hint' }, `${source} → ${target}`),
      readOnlyProperties({ relationship_type: d.type, ...editableProperties }),
      el('p', { className: 'hint' }, d.type === 'ist Geschwister von'
        ? 'Diese Beziehung wird aus einem gemeinsamen Elternteil abgeleitet und nicht gespeichert.'
        : 'Dieser Gegenpfeil wird aus der gespeicherten Eltern-/Kindbeziehung abgeleitet. Die Filter können beide Richtungen unabhängig ein- und ausblenden.'),
    );
    return;
  }

  if (mode === 'view') {
    $('#panel').replaceChildren(
      el('h2', {}, 'Beziehung'),
      el('p', { className: 'hint' }, `${source} → ${target}`),
      readOnlyProperties({ relationship_type: d.type, ...editableProperties }),
      el('div', { className: 'mode-actions' },
        el('button', { className: 'primary', onclick: () => showEdgePanel(edge, 'edit') }, 'Ändern'),
        el('button', { className: 'danger', onclick: deleteEdge }, 'Löschen')),
    );
    return;
  }

  const type = el('select', {}, ...(project.relationTypes || []).map(relation =>
    el('option', { value: relation.name }, relation.name)));
  type.value = d.type;
  const props = propsEditor(editableProperties);
  const save = async () => {
    try {
      const e = await api('PUT', `/api/edges/${d.dbId}`, { type: type.value.trim(), props: { ...sourceProperties, ...props.read() } });
      edge.data(edgeData(e));
      refreshDerivedFamilyEdges();
      buildFilters(); applyFilters();
      runLayout({ fit: false });
      showEdgePanel(edge);
      toast('Gespeichert');
    } catch (err) { toast('Fehler: ' + err.message, 5000); }
  };
  $('#panel').replaceChildren(
    el('h2', {}, 'Beziehung ändern'),
    el('p', { className: 'hint' }, `${source} → ${target}`),
    el('label', { className: 'field' }, el('span', {}, 'Beziehungstyp'), type),
    el('div', { className: 'edit-mode' }, props),
    el('div', { className: 'mode-actions' },
      el('button', { className: 'primary', onclick: save }, 'Speichern'),
      el('button', { onclick: () => showEdgePanel(edge) }, 'Abbrechen')),
  );
}

// ---------- Anlegen ----------
async function addNode() {
  const t = kind.defaultNodeType;
  const props = { ...(kind.propTemplate[t] || {}) };
  if (project.kind === 'family' && !props.id) props.id = `APP-${crypto.randomUUID()}`;
  const n = await api('POST', `/api/projects/${project.id}/nodes`, { label: 'Neuer Knoten', type: t, props });
  const ext = cy.extent();
  const node = cy.add({ group: 'nodes', data: nodeData(n), position: { x: (ext.x1 + ext.x2) / 2, y: (ext.y1 + ext.y2) / 2 } });
  node.style('opacity', 0).animate({ style: { opacity: 1 }, duration: 400 });
  buildFilters();
  runLayout({ fit: false });
  cy.elements().unselect(); node.select();
  highlight(node); showNodePanel(node, 'edit');
  $('#panel input').select();
}

function startConnect(source = null) {
  connectMode = true;
  $('#btn-connect')?.classList.add('active');
  if (source) { connectSource = source; source.addClass('connect-source'); toast('Zielknoten anklicken', 0); }
  else toast('Quellknoten anklicken', 0);
}

function startConnectFromPanel(source) {
  if ($('#layout').value === 'table') {
    $('#layout').value = 'organic';
    buildFilters();
    runLayout({ fit: false });
  }
  startConnect(source);
}

function exitConnectMode() {
  connectMode = false;
  if (connectSource) connectSource.removeClass('connect-source');
  connectSource = null;
  connectTarget = null;
  $('#btn-connect')?.classList.remove('active');
}

function handleConnectTap(node) {
  if (!connectSource) {
    connectSource = node; node.addClass('connect-source');
    toast('Zielknoten anklicken', 0);
    return;
  }
  if (node.same(connectSource)) return;
  connectTarget = node;
  const relationTypes = project.relationTypes || [];
  $('#relation-type-select').replaceChildren(...relationTypes.map(relation =>
    el('option', { value: relation.name }, relation.name)));
  $('#relation-endpoints').textContent = `${connectSource.data('label')} → ${node.data('label')}`;
  $('#relation-message').textContent = relationTypes.length ? '' : 'Für dieses Netzwerk sind noch keine Beziehungstypen definiert.';
  $('#btn-confirm-relation').disabled = relationTypes.length === 0;
  $('#relation-dialog').showModal();
}

async function createConnectedEdge() {
  if (!connectSource || !connectTarget) return;
  const source = connectSource;
  const target = connectTarget;
  const type = $('#relation-type-select').value;
  if (!type) return;
  try {
    const networkId = project.id;
    const edgeRecord = await api('POST', `/api/projects/${networkId}/edges`, {
      source: source.data('dbId'), target: target.data('dbId'), type, props: {},
    });
    $('#relation-dialog').close();
    exitConnectMode();
    await loadProject(networkId);
    const edge = cy.getElementById('e' + edgeRecord.id);
    if (!edge.length) return;
    cy.elements().unselect(); edge.select();
    highlight(edge); showEdgePanel(edge);
    toast('Beziehung angelegt');
  } catch (error) {
    $('#relation-message').textContent = 'Beziehung konnte nicht gespeichert werden: ' + error.message;
  }
}

// ---------- Export ----------
function download(name, href) {
  const a = el('a', { href, download: name });
  document.body.append(a); a.click(); a.remove();
}

const PERSON_SHEET_HEADERS = [
  'id', 'display_name', 'family_name', 'given_name', 'sex', 'maiden_name',
  'birth_date', 'death_date', 'profession', 'birth_place', 'death_place',
  'birth_date_estimated', 'death_date_estimated',
];
const RELATION_SHEET_HEADERS = ['id', 'person_id', 'related_person_id', 'relationship_type'];

function familyRelationshipRows(graph) {
  const rows = [];
  let generatedId = 1;
  const add = row => rows.push(RELATION_SHEET_HEADERS.map(key => row[key] ?? ''));
  const byId = new Map(graph.nodes.map(node => [node.id, node]));

  for (const edge of graph.edges) {
    const sourceRows = edge.props?.source_relationships
      || (edge.props?.source_relationship ? [edge.props.source_relationship] : []);
    if (sourceRows.length) {
      sourceRows.forEach(add);
      continue;
    }

    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source?.props?.id || !target?.props?.id) continue;
    let relationType;
    let personId;
    let relatedPersonId;
    const definition = graph.project.relationTypes?.find(item => item.name === edge.type);
    if (edge.type === 'ist Elternteil von') {
      personId = target.props.id;
      relatedPersonId = source.props.id;
      relationType = source.props.sex === 'm' ? 'hasFather' : 'hasMother';
    } else if (edge.type === 'ist Kind von') {
      personId = source.props.id;
      relatedPersonId = target.props.id;
      relationType = 'ist Kind von';
    } else if (['ist verheiratet mit', 'ist geschieden von'].includes(edge.type)) {
      personId = source.props.id;
      relatedPersonId = target.props.id;
      const isFormer = edge.type === 'ist geschieden von';
      relationType = source.props.sex === 'f'
        ? (isFormer ? 'hasExHusband' : 'hasHusband')
        : source.props.sex === 'm'
          ? (isFormer ? 'hasExWife' : 'hasWife')
          : (isFormer ? 'hasExPartner' : 'hasPartner');
    } else if (definition) {
      personId = source.props.id;
      relatedPersonId = target.props.id;
      relationType = edge.type;
    } else {
      continue;
    }
    add({ id: `APP-${generatedId++}`, person_id: personId, related_person_id: relatedPersonId, relationship_type: relationType });
  }
  return rows;
}

function buildFamilyWorkbook(graph) {
  if (!window.XLSX) throw new Error('Die Excel-Bibliothek konnte nicht geladen werden.');
  if (graph.project.kind !== 'family') throw new Error('Der Excel-Export ist derzeit nur für Familienstammbäume verfügbar.');
  const people = graph.nodes.map(node => PERSON_SHEET_HEADERS.map(key => {
    if (key === 'display_name') return node.label || '';
    return node.props?.[key] ?? '';
  }));
  const workbook = XLSX.utils.book_new();
  const peopleSheet = XLSX.utils.aoa_to_sheet([PERSON_SHEET_HEADERS, ...people]);
  const relationshipSheet = XLSX.utils.aoa_to_sheet([RELATION_SHEET_HEADERS, ...familyRelationshipRows(graph)]);
  XLSX.utils.book_append_sheet(workbook, peopleSheet, 'persons');
  XLSX.utils.book_append_sheet(workbook, relationshipSheet, 'relationships');
  return workbook;
}

async function exportFamilyWorkbook() {
  const graph = await api('GET', `/api/projects/${project.id}/graph`);
  const workbook = buildFamilyWorkbook(graph);
  XLSX.writeFile(workbook, `${project.name}.xlsx`);
}

function openExcelDialog() {
  pendingExcelImport = null;
  $('#excel-file').value = '';
  $('#excel-file').disabled = Boolean(window.isNetworkDemoMode);
  $('#excel-message').textContent = window.isNetworkDemoMode
    ? 'Demo-Modus: Export ist verfügbar; Import ist deaktiviert und ändert keine Supabase-Daten.'
    : 'Import aktualisiert oder ergänzt Datensätze anhand der Excel-ID; er löscht keine vorhandenen Einträge.';
  $('#btn-preview-import').disabled = true;
  $('#btn-confirm-import').disabled = true;
  $('#btn-preview-import').hidden = Boolean(window.isNetworkDemoMode);
  $('#btn-confirm-import').hidden = Boolean(window.isNetworkDemoMode);
  $('#excel-dialog').showModal();
}

const PARENT_RELATION_TYPES = new Set(['hasMother', 'hasFather', 'ist Elternteil von', 'ist Kind von']);
const CURRENT_PARTNER_RELATION_TYPES = new Set(['hasHusband', 'hasWife', 'hasPartner', 'ist verheiratet mit']);
const FORMER_PARTNER_RELATION_TYPES = new Set(['hasExHusband', 'hasExWife', 'hasExPartner', 'ist geschieden von']);

function excelCellText(value) {
  return value == null ? '' : String(value).trim();
}

function normalizeExcelDate(value, fieldName) {
  if (value === '' || value === null || value === undefined) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === 'number') {
    const parts = XLSX.SSF.parse_date_code(value);
    if (parts) return `${String(parts.y).padStart(4, '0')}-${String(parts.m).padStart(2, '0')}-${String(parts.d).padStart(2, '0')}`;
  }
  const date = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const parsed = new Date(`${date}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date) return date;
  }
  throw new Error(`${fieldName} muss ein gültiges Datum im Format YYYY-MM-DD sein.`);
}

function normalizeEstimatedFlag(value, fieldName) {
  if (value === '' || value === null || value === undefined) return null;
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'ja', 'yes'].includes(normalized)) return true;
  if (['false', '0', 'nein', 'no'].includes(normalized)) return false;
  throw new Error(`${fieldName} darf nur TRUE, FALSE oder leer sein.`);
}

async function previewFamilyWorkbook(file) {
  if (!file) throw new Error('Bitte zuerst eine Excel-Datei auswählen.');
  if (!window.XLSX) throw new Error('Die Excel-Bibliothek konnte nicht geladen werden.');
  if (project.kind !== 'family') throw new Error('Der Excel-Import ist derzeit nur für Familienstammbäume verfügbar.');

  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  const peopleSheet = workbook.Sheets.persons;
  const relationshipsSheet = workbook.Sheets.relationships;
  if (!peopleSheet || !relationshipsSheet) throw new Error('Die Arbeitsblätter persons und relationships werden benötigt.');

  const peopleRows = XLSX.utils.sheet_to_json(peopleSheet, { header: 1, raw: true, defval: '', blankrows: false });
  const relationshipRows = XLSX.utils.sheet_to_json(relationshipsSheet, { header: 1, raw: true, defval: '', blankrows: false });
  const personHeaders = (peopleRows.shift() || []).map(excelCellText);
  const relationshipHeaders = (relationshipRows.shift() || []).slice(0, 4).map(excelCellText);
  if (JSON.stringify(personHeaders) !== JSON.stringify(PERSON_SHEET_HEADERS)) {
    throw new Error(`persons muss diese Spaltenreihenfolge haben: ${PERSON_SHEET_HEADERS.join(', ')}`);
  }
  if (JSON.stringify(relationshipHeaders) !== JSON.stringify(RELATION_SHEET_HEADERS)) {
    throw new Error(`relationships: Spalten A–D müssen ${RELATION_SHEET_HEADERS.join(', ')} heißen.`);
  }

  const persons = peopleRows
    .filter(row => row.slice(0, PERSON_SHEET_HEADERS.length).some(value => value !== '' && value != null))
    .map(row => Object.fromEntries(PERSON_SHEET_HEADERS.map((key, index) => [key, row[index] ?? ''])));
  const personIds = new Set();
  let estimatedDates = 0;
  for (const person of persons) {
    person.id = excelCellText(person.id);
    person.display_name = excelCellText(person.display_name);
    if (!person.id || !person.display_name) throw new Error('Jede Person braucht id und display_name.');
    if (personIds.has(person.id)) throw new Error(`Die Personen-ID ${person.id} kommt mehrfach vor.`);
    personIds.add(person.id);
    for (const key of ['family_name', 'given_name', 'sex', 'maiden_name', 'profession', 'birth_place', 'death_place']) {
      person[key] = excelCellText(person[key]);
    }
    if (person.sex && !['m', 'f'].includes(person.sex.toLowerCase())) {
      throw new Error(`sex für Personen-ID ${person.id} muss m, f oder leer sein.`);
    }
    person.sex = person.sex.toLowerCase();
    person.birth_date = normalizeExcelDate(person.birth_date, 'birth_date');
    person.death_date = normalizeExcelDate(person.death_date, 'death_date');
    person.birth_date_estimated = normalizeEstimatedFlag(person.birth_date_estimated, 'birth_date_estimated');
    person.death_date_estimated = normalizeEstimatedFlag(person.death_date_estimated, 'death_date_estimated');
    if (person.birth_date_estimated === true) estimatedDates += 1;
    if (person.death_date_estimated === true) estimatedDates += 1;
  }

  const relationIds = new Set();
  const relations = relationshipRows
    .map(row => row.slice(0, 4))
    .filter(row => row.some(value => value !== '' && value != null))
    .map(row => Object.fromEntries(RELATION_SHEET_HEADERS.map((key, index) => [key, excelCellText(row[index])] )));
  for (const relation of relations) {
    if (!relation.id || !relation.person_id || !relation.related_person_id || !relation.relationship_type) {
      throw new Error('Jede Beziehung braucht in A–D id, person_id, related_person_id und relationship_type.');
    }
    if (relationIds.has(relation.id)) throw new Error(`Die Beziehungs-ID ${relation.id} kommt mehrfach vor.`);
    relationIds.add(relation.id);
    if (!personIds.has(relation.person_id) || !personIds.has(relation.related_person_id)) {
      throw new Error(`Beziehung ${relation.id} verweist auf eine unbekannte Personen-ID.`);
    }
    if (relation.person_id === relation.related_person_id) throw new Error(`Beziehung ${relation.id} verbindet eine Person mit sich selbst.`);
    const knownWorkbookTypes = [
      ...PARENT_RELATION_TYPES,
      ...CURRENT_PARTNER_RELATION_TYPES,
      ...FORMER_PARTNER_RELATION_TYPES,
    ];
    const adminDefinedType = project.relationTypes?.some(item => item.name === relation.relationship_type);
    if (!knownWorkbookTypes.includes(relation.relationship_type) && !adminDefinedType) {
      throw new Error(`Unbekannter Beziehungstyp: ${relation.relationship_type}.`);
    }
  }

  return { persons, relations, estimatedDates };
}

async function uuidV5(namespace, name) {
  const namespaceBytes = new Uint8Array(namespace.replaceAll('-', '').match(/.{2}/g).map(byte => parseInt(byte, 16)));
  const nameBytes = new TextEncoder().encode(name);
  const input = new Uint8Array(namespaceBytes.length + nameBytes.length);
  input.set(namespaceBytes);
  input.set(nameBytes, namespaceBytes.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', input));
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = [...digest.slice(0, 16)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function splitIntoBatches(rows, size = 100) {
  const batches = [];
  for (let index = 0; index < rows.length; index += size) batches.push(rows.slice(index, index + size));
  return batches;
}

async function importFamilyWorkbook(workbookData) {
  if (window.isNetworkDemoMode || !window.networkSupabase) throw new Error('Import ist nur auf der angemeldeten Homepage verfügbar.');
  const client = window.networkSupabase;
  const { data: existingNodes, error: existingNodesError } = await client.from('nodes')
    .select('id, excel_id, extra_properties, position').eq('network_id', project.id);
  if (existingNodesError) throw existingNodesError;
  const existingByExcelId = new Map((existingNodes || []).filter(node => node.excel_id).map(node => [node.excel_id, node]));
  const internalIdByExcelId = new Map();

  const nodeRows = [];
  for (const person of workbookData.persons) {
    const existing = existingByExcelId.get(person.id);
    const id = existing?.id || await uuidV5(project.id, `person:${person.id}`);
    internalIdByExcelId.set(person.id, id);
    nodeRows.push({
      id,
      network_id: project.id,
      display_name: person.display_name,
      node_type: 'Person',
      excel_id: person.id,
      family_name: person.family_name || null,
      given_name: person.given_name || null,
      sex: person.sex || null,
      maiden_name: person.maiden_name || null,
      birth_date: person.birth_date,
      death_date: person.death_date,
      profession: person.profession || null,
      birth_place: person.birth_place || null,
      death_place: person.death_place || null,
      birth_date_estimated: person.birth_date_estimated,
      death_date_estimated: person.death_date_estimated,
      extra_properties: existing?.extra_properties || {},
      position: existing?.position || {},
    });
  }

  const { data: existingEdges, error: existingEdgesError } = await client.from('edges')
    .select('id, properties').eq('network_id', project.id);
  if (existingEdgesError) throw existingEdgesError;
  const existingEdgesById = new Map((existingEdges || []).map(edge => [edge.id, edge]));
  const edgeRecords = [];
  const partnerGroups = new Map();
  const parentType = project.relationTypes?.find(item => item.name === 'ist Elternteil von')?.name || 'ist Elternteil von';
  for (const relation of workbookData.relations) {
    const definition = project.relationTypes?.find(item => item.name === relation.relationship_type);
    if (PARENT_RELATION_TYPES.has(relation.relationship_type)) {
      const sourceExcelId = ['ist Elternteil von', 'ist Kind von'].includes(relation.relationship_type)
        ? relation.person_id
        : relation.related_person_id;
      const targetExcelId = ['ist Elternteil von', 'ist Kind von'].includes(relation.relationship_type)
        ? relation.related_person_id
        : relation.person_id;
      const id = await uuidV5(project.id, `parent:${relation.id}`);
      const oldProperties = existingEdgesById.get(id)?.properties || {};
      edgeRecords.push({
        id, network_id: project.id,
        source_id: internalIdByExcelId.get(sourceExcelId),
        target_id: internalIdByExcelId.get(targetExcelId),
        relation_type: relation.relationship_type === 'ist Kind von'
          ? 'ist Kind von'
          : parentType,
        properties: { ...oldProperties, source_relationship: relation },
      });
      continue;
    }

    const isCurrentPartner = CURRENT_PARTNER_RELATION_TYPES.has(relation.relationship_type)
      || definition?.category === 'current_marriage';
    const isFormerPartner = FORMER_PARTNER_RELATION_TYPES.has(relation.relationship_type)
      || definition?.category === 'former_marriage';
    if (isCurrentPartner || isFormerPartner) {
      const category = isFormerPartner ? 'former' : 'current';
      const catalogCategory = isFormerPartner ? 'former_marriage' : 'current_marriage';
      const typeName = project.relationTypes?.find(item => item.category === catalogCategory)?.name
        || (isFormerPartner ? 'ist geschieden von' : 'ist verheiratet mit');
      const pair = [relation.person_id, relation.related_person_id].sort();
      const key = `${typeName}:${pair[0]}:${pair[1]}`;
      const group = partnerGroups.get(key) || { category, typeName, pair, sourceRows: [] };
      group.sourceRows.push(relation);
      partnerGroups.set(key, group);
      continue;
    }

    if (!definition) throw new Error(`Kein definierter Beziehungstyp für ${relation.relationship_type}.`);
    const pair = definition.directed
      ? [relation.person_id, relation.related_person_id]
      : [relation.person_id, relation.related_person_id].sort();
    const id = await uuidV5(project.id, `custom:${relation.id}`);
    const oldProperties = existingEdgesById.get(id)?.properties || {};
    edgeRecords.push({
      id, network_id: project.id,
      source_id: internalIdByExcelId.get(pair[0]),
      target_id: internalIdByExcelId.get(pair[1]),
      relation_type: definition.name,
      properties: { ...oldProperties, source_relationship: relation },
    });
  }

  for (const { category, typeName, pair, sourceRows } of partnerGroups.values()) {
    const id = await uuidV5(project.id, `partner:${category}:${pair[0]}:${pair[1]}`);
    const oldProperties = existingEdgesById.get(id)?.properties || {};
    const { source_relationship: _sourceRelationship, source_relationships: _sourceRelationships, ...customProperties } = oldProperties;
    edgeRecords.push({
      id, network_id: project.id,
      source_id: internalIdByExcelId.get(pair[0]),
      target_id: internalIdByExcelId.get(pair[1]),
      relation_type: typeName,
      properties: { ...customProperties, source_relationships: sourceRows },
    });
  }

  for (const batch of splitIntoBatches(nodeRows)) {
    const { error } = await client.from('nodes').upsert(batch, { onConflict: 'id' });
    if (error) throw error;
  }
  for (const batch of splitIntoBatches(edgeRecords)) {
    const { error } = await client.from('edges').upsert(batch, { onConflict: 'id' });
    if (error) throw error;
  }
}

async function callAccessFunction(body) {
  const { data, error } = await authClient.functions.invoke('manage-network-access', { body });
  if (error) throw new Error(error.message || 'Zugriffsverwaltung fehlgeschlagen.');
  if (data?.error) throw new Error(data.error);
  return data;
}

async function refreshAdminControls(userId) {
  const { data, error } = await authClient.from('app_admins')
    .select('user_id').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  const isAdmin = Boolean(data);
  $('#btn-admin').hidden = !isAdmin;
  $('#btn-create-network').hidden = !isAdmin;
}

async function refreshAccessMembers() {
  const networkId = $('#access-network').value;
  const list = $('#access-members');
  list.replaceChildren();
  if (!networkId) {
    list.append(el('p', { className: 'hint' }, 'Legen Sie zuerst einen Familienstammbaum an.'));
    return;
  }
  const result = await callAccessFunction({ action: 'list', network_id: networkId });
  for (const member of result.members) {
    const role = el('select', {},
      el('option', { value: 'viewer' }, 'Lesen'),
      el('option', { value: 'editor' }, 'Bearbeiten'),
      el('option', { value: 'owner' }, 'Verwalten'));
    role.value = member.role;
    const row = el('div', { className: 'member-row' },
      el('span', { className: 'member-email' }, member.email || member.user_id),
      role,
      el('button', { type: 'button', title: 'Rolle speichern', onclick: async () => {
        try {
          await callAccessFunction({ action: 'set-role', network_id: networkId, user_id: member.user_id, role: role.value });
          toast('Rolle aktualisiert');
        } catch (err) { toast('Fehler: ' + err.message, 5000); }
      } }, 'Speichern'),
      el('button', { type: 'button', className: 'danger', title: 'Zugang entfernen', onclick: async () => {
        if (!confirm(`Zugang für ${member.email || member.user_id} entfernen?`)) return;
        try {
          await callAccessFunction({ action: 'remove', network_id: networkId, user_id: member.user_id });
          await refreshAccessMembers();
          toast('Zugang entfernt');
        } catch (err) { toast('Fehler: ' + err.message, 5000); }
      } }, 'Entfernen'));
    list.append(row);
  }
  if (!result.members.length) list.append(el('p', { className: 'hint' }, 'Noch keine Mitglieder.'));
}

async function refreshRelationTypes() {
  const networkId = $('#access-network').value;
  const list = $('#relation-type-list');
  list.replaceChildren();
  if (!networkId) return;

  const { data: relationTypes, error } = await authClient.from('network_relation_types')
    .select('id, name, category, directed, is_system, sort_order')
    .eq('network_id', networkId).order('sort_order').order('name');
  if (error) throw error;
  if (project.id === networkId) project.relationTypes = relationTypes;

  const categoryLabels = {
    parent_child: 'Elternteil → Kind',
    current_marriage: 'Aktuelle Ehe',
    former_marriage: 'Ehemalige Ehe',
    other: 'Sonstige',
  };
  for (const relation of relationTypes) {
    const details = el('span', { className: 'relation-type-description' },
      `${categoryLabels[relation.category] || relation.category} · ${relation.directed ? 'gerichtet' : 'ungerichtet'}${relation.is_system ? ' · Standard' : ''}`);
    const row = el('div', { className: 'relation-type-row' },
      el('div', { className: 'relation-type-copy' }, el('strong', {}, relation.name), details));
    if (!relation.is_system) {
      row.append(el('button', { type: 'button', className: 'danger', onclick: async () => {
        try {
          const { count, error: countError } = await authClient.from('edges')
            .select('id', { count: 'exact', head: true })
            .eq('network_id', networkId).eq('relation_type', relation.name);
          if (countError) throw countError;
          if (count > 0) throw new Error('Der Typ wird noch von Beziehungen verwendet und kann deshalb nicht gelöscht werden.');
          const { error: deleteError } = await authClient.from('network_relation_types')
            .delete().eq('id', relation.id);
          if (deleteError) throw deleteError;
          await refreshRelationTypes();
          buildFilters();
          toast('Beziehungstyp gelöscht');
        } catch (deleteError) {
          $('#access-message').textContent = deleteError.message;
        }
      } }, 'Löschen'));
    }
    list.append(row);
  }
  if (!relationTypes.length) list.append(el('p', { className: 'hint' }, 'Noch keine Beziehungstypen definiert.'));
}

async function openAccessDialog() {
  const options = [...$('#project').options].map(option => el('option', { value: option.value }, option.textContent));
  $('#access-network').replaceChildren(...options);
  $('#access-dialog').showModal();
  $('#access-message').textContent = '';
  await Promise.all([
    refreshAccessMembers().catch(err => { $('#access-message').textContent = 'Zugriffsliste konnte nicht geladen werden: ' + err.message; }),
    refreshRelationTypes().catch(err => { $('#access-message').textContent = 'Beziehungstypen konnten nicht geladen werden: ' + err.message; }),
  ]);
}

async function createFamilyNetwork() {
  const name = prompt('Name des Familienstammbaums:', 'Meine Familie');
  if (!name?.trim()) return;
  const { data: userData, error: userError } = await authClient.auth.getUser();
  if (userError) throw userError;
  const { data: network, error } = await authClient.from('networks').insert({
    name: name.trim(), network_type: 'family', created_by: userData.user.id,
  }).select('id').single();
  if (error) throw error;
  const { error: memberError } = await authClient.from('network_members').insert({
    network_id: network.id, user_id: userData.user.id, role: 'owner',
  });
  if (memberError) throw memberError;
  await loadProjects();
  await openAccessDialog();
}

// ---------- Init ----------
$('#layout').addEventListener('change', () => {
  buildFilters();
  runLayout();
  if ($('#layout').value !== 'classic') showEmptyPanel();
});
$('#search').addEventListener('input', e => search(e.target.value, false));
$('#search').addEventListener('keydown', e => { if (e.key === 'Enter') search(e.target.value, true); });
$('#btn-fit').addEventListener('click', () => {
  if ($('#layout').value === 'organic') fitOrganicGraph();
  else if ($('#layout').value === 'classic') { if (classicGraph.nodes().length) classicGraph.fit(classicGraph.nodes(), 80); }
  else cy.animate({ fit: { eles: cy.elements(':visible'), padding: 50 }, duration: 600 });
});
$('#btn-png').addEventListener('click', () => {
  if ($('#layout').value === 'organic') download(`${project.name}.png`, $('#organic-graph canvas').toDataURL('image/png'));
  else if ($('#layout').value === 'classic') download(`${project.name}-stammbaum.png`, classicGraph.png({ full: true, scale: 2, bg: '#141821' }));
  else download(`${project.name}.png`, cy.png({ full: true, scale: 2, bg: '#141821' }));
});
$('#btn-json').addEventListener('click', async () => {
  const graph = await api('GET', `/api/projects/${project.id}/graph`);
  const url = URL.createObjectURL(new Blob([JSON.stringify(graph, null, 2)], { type: 'application/json' }));
  download(`${project.name}.json`, url);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('#btn-excel').addEventListener('click', openExcelDialog);
$('#btn-close-excel').addEventListener('click', () => $('#excel-dialog').close());
$('#btn-excel-export').addEventListener('click', async () => {
  try { await exportFamilyWorkbook(); }
  catch (error) { $('#excel-message').textContent = 'Export fehlgeschlagen: ' + error.message; }
});
$('#excel-file').addEventListener('change', () => {
  pendingExcelImport = null;
  $('#btn-preview-import').disabled = !$('#excel-file').files?.length;
  $('#btn-confirm-import').disabled = true;
  $('#excel-message').textContent = '';
});
$('#btn-preview-import').addEventListener('click', async () => {
  try {
    pendingExcelImport = await previewFamilyWorkbook($('#excel-file').files[0]);
    $('#btn-confirm-import').disabled = false;
    const preview = pendingExcelImport;
    $('#excel-message').textContent = `Prüfung erfolgreich: ${preview.persons.length} Personen, ${preview.relations.length} Beziehungen in A–D. ${preview.estimatedDates} Datumsangaben sind als geschätzt markiert. Spalten E–H werden ignoriert. Vorhandene Datensätze werden ergänzt/aktualisiert, nichts wird gelöscht.`;
  } catch (error) {
    pendingExcelImport = null;
    $('#btn-confirm-import').disabled = true;
    $('#excel-message').textContent = 'Excel-Datei nicht importierbar: ' + error.message;
  }
});
$('#btn-confirm-import').addEventListener('click', async () => {
  if (!pendingExcelImport) return;
  $('#btn-confirm-import').disabled = true;
  $('#excel-message').textContent = 'Import läuft …';
  try {
    await importFamilyWorkbook(pendingExcelImport);
    $('#excel-dialog').close();
    await loadProjects();
    toast('Excel-Import abgeschlossen');
  } catch (error) {
    $('#excel-message').textContent = 'Import fehlgeschlagen: ' + error.message;
    $('#btn-confirm-import').disabled = false;
  }
});
$('#btn-admin').addEventListener('click', openAccessDialog);
$('#btn-close-access').addEventListener('click', () => $('#access-dialog').close());
$('#access-network').addEventListener('change', () => {
  refreshAccessMembers().catch(err => { $('#access-message').textContent = err.message; });
  refreshRelationTypes().catch(err => { $('#access-message').textContent = err.message; });
});
$('#relation-type-category').addEventListener('change', () => {
  $('#relation-type-directed').checked = $('#relation-type-category').value === 'parent_child';
});
$('#relation-type-form').addEventListener('submit', async event => {
  event.preventDefault();
  const name = $('#relation-type-name').value.trim();
  const networkId = $('#access-network').value;
  if (!name || !networkId) return;
  $('#access-message').textContent = '';
  try {
    const { error } = await authClient.from('network_relation_types').insert({
      network_id: networkId,
      name,
      category: $('#relation-type-category').value,
      directed: $('#relation-type-directed').checked,
      is_system: false,
      sort_order: 100,
    });
    if (error) throw error;
    $('#relation-type-name').value = '';
    await refreshRelationTypes();
    toast('Beziehungstyp hinzugefügt');
  } catch (error) {
    $('#access-message').textContent = 'Beziehungstyp konnte nicht hinzugefügt werden: ' + error.message;
  }
});
$('#btn-create-network').addEventListener('click', () => {
  createFamilyNetwork().catch(err => toast('Netzwerk konnte nicht erstellt werden: ' + err.message, 5000));
});
$('#access-form').addEventListener('submit', async event => {
  event.preventDefault();
  const message = $('#access-message');
  try {
    await callAccessFunction({
      action: 'invite',
      network_id: $('#access-network').value,
      email: $('#access-email').value.trim(),
      role: $('#access-role').value,
      redirect_to: window.location.href.split('#')[0],
    });
    $('#access-email').value = '';
    message.textContent = 'Einladung oder Netzwerkzugang wurde eingerichtet.';
    await refreshAccessMembers();
  } catch (err) { message.textContent = 'Fehler: ' + err.message; }
});
$('#btn-cancel-relation').addEventListener('click', () => {
  $('#relation-dialog').close();
  exitConnectMode();
});
$('#relation-dialog').addEventListener('cancel', exitConnectMode);
$('#btn-confirm-relation').addEventListener('click', createConnectedEdge);

const authClient = window.networkSupabase;
if (window.isNetworkDemoMode) {
  $('#auth-screen').hidden = true;
  $('#app-header').hidden = false;
  $('#app-main').hidden = false;
  $('#signed-in-user').textContent = 'Beispielmodus';
  $('#btn-logout').hidden = true;
  $('#btn-change-password').hidden = true;
  $('#demo-label').hidden = false;
  loadProjects().catch(err => toast('Demo konnte nicht geladen werden: ' + err.message, 0));
} else if (!authClient) {
  $('#auth-modes').hidden = true;
  $('#password-login-form').hidden = true;
  $('#login-form').hidden = true;
  $('#password-setup-form').hidden = true;
  $('#setup-message').hidden = false;
} else {
  let activeUserId = null;
  let passwordSetupRequired = new URLSearchParams(window.location.search).get('set-password') === '1';

  const setAuthMode = mode => {
    const usePassword = mode === 'password';
    $('#auth-mode-password').classList.toggle('active', usePassword);
    $('#auth-mode-link').classList.toggle('active', !usePassword);
    $('#password-login-form').hidden = !usePassword;
    $('#login-form').hidden = usePassword;
  };
  $('#auth-mode-password').addEventListener('click', () => setAuthMode('password'));
  $('#auth-mode-link').addEventListener('click', () => setAuthMode('link'));

  const syncSession = async session => {
    const user = session?.user || null;
    if (user && passwordSetupRequired) {
      activeUserId = user.id;
      $('#auth-screen').hidden = false;
      $('#app-header').hidden = true;
      $('#app-main').hidden = true;
      $('#auth-modes').hidden = true;
      $('#password-login-form').hidden = true;
      $('#login-form').hidden = true;
      $('#password-setup-form').hidden = false;
      $('#password-setup-description').textContent = user.email
        ? `Lege ein Passwort für ${user.email} fest.`
        : 'Lege ein Passwort für dein Konto fest.';
      return;
    }
    if ((user?.id || null) === activeUserId) return;
    activeUserId = user?.id || null;
    $('#auth-screen').hidden = Boolean(user);
    $('#app-header').hidden = !user;
    $('#app-main').hidden = !user;
    $('#signed-in-user').textContent = user?.email || '';
    if (user) {
      $('#auth-modes').hidden = true;
      $('#password-setup-form').hidden = true;
      try {
        await Promise.all([refreshAdminControls(user.id), loadProjects()]);
      }
      catch (err) { toast('Fehler beim Laden: ' + err.message, 0); }
    } else {
      $('#auth-modes').hidden = false;
      $('#password-setup-form').hidden = true;
      setAuthMode('password');
      if (cy) {
        cy.destroy();
        cy = null;
        $('#btn-admin').hidden = true;
        $('#btn-create-network').hidden = true;
      }
    }
  };

  const clearAuthCallbackFromUrl = () => {
    const url = new URL(window.location.href);
    ['code', 'token_hash', 'type', 'error', 'error_description'].forEach(key => url.searchParams.delete(key));
    const hash = new URLSearchParams(url.hash.slice(1));
    const hadTokens = hash.has('access_token') || hash.has('refresh_token');
    if (hadTokens || hash.has('error') || hash.has('error_description')) url.hash = '';
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
  };

  const resolveAuthCallback = async () => {
    const url = new URL(window.location.href);
    const hash = new URLSearchParams(url.hash.slice(1));
    const callbackType = url.searchParams.get('type') || hash.get('type');
    if (callbackType === 'invite' || callbackType === 'recovery') passwordSetupRequired = true;
    const callbackError = url.searchParams.get('error_description')
      || url.searchParams.get('error')
      || hash.get('error_description')
      || hash.get('error');
    if (callbackError) {
      clearAuthCallbackFromUrl();
      throw new Error(callbackError);
    }

    let response;
    if (url.searchParams.has('token_hash')) {
      const type = url.searchParams.get('type');
      if (!type) throw new Error('Der Anmeldelink enthält keinen Link-Typ. Fordere bitte einen neuen Link an.');
      response = await authClient.auth.verifyOtp({
        token_hash: url.searchParams.get('token_hash'),
        type,
      });
    } else if (url.searchParams.has('code')) {
      response = await authClient.auth.exchangeCodeForSession(url.searchParams.get('code'));
    } else if (hash.has('access_token') && hash.has('refresh_token')) {
      response = await authClient.auth.setSession({
        access_token: hash.get('access_token'),
        refresh_token: hash.get('refresh_token'),
      });
    } else {
      return null;
    }

    clearAuthCallbackFromUrl();
    if (response.error) throw response.error;
    return response.data.session;
  };

  $('#password-login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const message = $('#password-auth-message');
    message.textContent = 'Anmeldung läuft …';
    try {
      const { error } = await authClient.auth.signInWithPassword({
        email: $('#password-login-email').value.trim(),
        password: $('#password-login-password').value,
      });
      message.textContent = error ? error.message : '';
    } catch (error) {
      message.textContent = error.message || 'Anmeldung fehlgeschlagen.';
    }
  });

  $('#btn-reset-password').addEventListener('click', async () => {
    const message = $('#password-auth-message');
    const email = $('#password-login-email').value.trim();
    if (!email) {
      message.textContent = 'Gib zuerst deine E-Mail-Adresse ein.';
      return;
    }
    message.textContent = 'Anfrage wird gesendet …';
    try {
      const { error } = await authClient.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + window.location.pathname,
      });
      message.textContent = error
        ? error.message
        : 'Falls ein Konto zu dieser Adresse besteht, erhältst du einen Link zum Festlegen eines neuen Passworts.';
    } catch (error) {
      message.textContent = error.message || 'Passwort-Link konnte nicht angefordert werden.';
    }
  });

  $('#login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const message = $('#auth-message');
    message.textContent = 'Anmeldelink wird angefordert …';
    try {
      const { error } = await authClient.auth.signInWithOtp({
        email: $('#login-email').value.trim(),
        options: { shouldCreateUser: false, emailRedirectTo: window.location.origin + window.location.pathname },
      });
      message.textContent = error ? error.message : 'Falls die Adresse eingeladen ist, erhalten Sie einen Anmeldelink.';
    } catch (error) {
      message.textContent = error.message || 'Anmeldelink konnte nicht angefordert werden.';
    }
  });

  $('#password-setup-form').addEventListener('submit', async event => {
    event.preventDefault();
    const message = $('#password-setup-message');
    const password = $('#password-setup-password').value;
    const confirmation = $('#password-setup-confirm').value;
    if (password.length < 10) {
      message.textContent = 'Das Passwort muss mindestens 10 Zeichen lang sein.';
      return;
    }
    if (password !== confirmation) {
      message.textContent = 'Die Passwörter stimmen nicht überein.';
      return;
    }
    message.textContent = 'Passwort wird gespeichert …';
    try {
      const { error } = await authClient.auth.updateUser({ password });
      if (error) throw error;
      passwordSetupRequired = false;
      const url = new URL(window.location.href);
      url.searchParams.delete('set-password');
      window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
      activeUserId = null;
      const { data } = await authClient.auth.getSession();
      await syncSession(data.session);
    } catch (error) {
      message.textContent = error.message || 'Passwort konnte nicht gespeichert werden.';
    }
  });

  $('#btn-change-password').addEventListener('click', () => {
    $('#password-change-message').textContent = '';
    $('#password-change-form').reset();
    $('#password-change-dialog').showModal();
    $('#password-change-password').focus();
  });
  $('#btn-close-password-change').addEventListener('click', () => $('#password-change-dialog').close());
  $('#password-change-form').addEventListener('submit', async event => {
    event.preventDefault();
    const message = $('#password-change-message');
    const password = $('#password-change-password').value;
    if (password.length < 10) {
      message.textContent = 'Das Passwort muss mindestens 10 Zeichen lang sein.';
      return;
    }
    if (password !== $('#password-change-confirm').value) {
      message.textContent = 'Die Passwörter stimmen nicht überein.';
      return;
    }
    message.textContent = 'Passwort wird gespeichert …';
    try {
      const { error } = await authClient.auth.updateUser({ password });
      if (error) throw error;
      $('#password-change-dialog').close();
      toast('Passwort wurde geändert.');
    } catch (error) {
      message.textContent = error.message || 'Passwort konnte nicht geändert werden.';
    }
  });

  $('#btn-logout').addEventListener('click', async () => {
    const { error } = await authClient.auth.signOut();
    if (error) toast('Abmelden fehlgeschlagen: ' + error.message, 5000);
  });
  authClient.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') passwordSetupRequired = true;
    void syncSession(session);
  });
  (async () => {
    try {
      const callbackSession = await resolveAuthCallback();
      const session = callbackSession || (await authClient.auth.getSession()).data.session;
      await syncSession(session);
    } catch (error) {
      $('#auth-message').textContent = 'Anmeldung fehlgeschlagen: ' + error.message;
      $('#password-auth-message').textContent = 'Anmeldung fehlgeschlagen: ' + error.message;
    }
  })();
}
