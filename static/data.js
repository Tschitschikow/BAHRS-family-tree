'use strict';

const config = window.NETWORK_APP_CONFIG || {};
window.isNetworkDemoMode = new URLSearchParams(window.location.search).get('demo') === '1';
const hasSupabaseConfig = Boolean(config.url && config.publishableKey);
window.networkSupabase = hasSupabaseConfig && !window.isNetworkDemoMode
  ? window.supabase.createClient(config.url, config.publishableKey, {
      auth: { detectSessionInUrl: false },
    })
  : null;

const demoGraph = {
  project: {
    id: 'demo-family', name: 'Beispiel-Familie', kind: 'family', relationTypes: [
      { name: 'ist verheiratet mit', category: 'current_marriage', directed: false, is_system: true, sort_order: 10 },
      { name: 'ist geschieden von', category: 'former_marriage', directed: false, is_system: true, sort_order: 20 },
      { name: 'ist Kind von', category: 'parent_child', directed: true, is_system: true, sort_order: 30 },
      { name: 'ist Elternteil von', category: 'parent_child', directed: true, is_system: true, sort_order: 40 },
    ],
  },
  nodes: [
    { id: 'demo-1', label: 'Emil Beispiel', type: 'Person', props: { id: 'D001', display_name: 'Emil Beispiel', family_name: 'Beispiel', given_name: 'Emil', sex: 'm', birth_date: '1938-04-12', death_date: '2006-08-03', birth_date_estimated: false, death_date_estimated: false, profession: 'Lehrer', birth_place: 'Bremen' } },
    { id: 'demo-2', label: 'Clara Beispiel', type: 'Person', props: { id: 'D002', display_name: 'Clara Beispiel', family_name: 'Beispiel', given_name: 'Clara', sex: 'f', birth_date: '1941-11-02', death_date: null, birth_date_estimated: true, death_date_estimated: null, profession: 'Gärtnerin', birth_place: 'Lübeck' } },
    { id: 'demo-3', label: 'Peter Beispiel', type: 'Person', props: { id: 'D003', display_name: 'Peter Beispiel', family_name: 'Beispiel', given_name: 'Peter', sex: 'm', birth_date: '1964-02-19', death_date: null, birth_date_estimated: false, death_date_estimated: null, profession: 'Architekt' } },
    { id: 'demo-4', label: 'Rita Beispiel', type: 'Person', props: { id: 'D004', display_name: 'Rita Beispiel', family_name: 'Beispiel', given_name: 'Rita', sex: 'f', birth_date: '1968-07-07', death_date: null, birth_date_estimated: false, death_date_estimated: null, profession: 'Ärztin' } },
    { id: 'demo-5', label: 'Anna Muster', type: 'Person', props: { id: 'D005', display_name: 'Anna Muster', family_name: 'Muster', given_name: 'Anna', sex: 'f', birth_date: '1966-05-25', death_date: null, birth_date_estimated: false, death_date_estimated: null, profession: 'Journalistin' } },
    { id: 'demo-6', label: 'Jens Beispiel', type: 'Person', props: { id: 'D006', display_name: 'Jens Beispiel', family_name: 'Beispiel', given_name: 'Jens', sex: 'm', birth_date: '1990-01-14', death_date: null, birth_date_estimated: false, death_date_estimated: null } },
    { id: 'demo-7', label: 'Eva Beispiel', type: 'Person', props: { id: 'D007', display_name: 'Eva Beispiel', family_name: 'Beispiel', given_name: 'Eva', sex: 'f', birth_date: '1993-09-30', death_date: null, birth_date_estimated: false, death_date_estimated: null } },
    { id: 'demo-8', label: 'Max Muster', type: 'Person', props: { id: 'D008', display_name: 'Max Muster', family_name: 'Muster', given_name: 'Max', sex: 'm', birth_date: '1967-03-11', death_date: null, birth_date_estimated: false, death_date_estimated: null } },
    { id: 'demo-9', label: 'Nora Beispiel', type: 'Person', props: { id: 'D009', display_name: 'Nora Beispiel', family_name: 'Beispiel', given_name: 'Nora', sex: 'f', birth_date: '1994-12-05', death_date: null, birth_date_estimated: false, death_date_estimated: null } },
  ],
  edges: [
    { id: 'demo-e1', source: 'demo-1', target: 'demo-2', type: 'ist verheiratet mit', props: {} },
    { id: 'demo-e2', source: 'demo-3', target: 'demo-5', type: 'ist verheiratet mit', props: {} },
    { id: 'demo-e3', source: 'demo-4', target: 'demo-8', type: 'ist geschieden von', props: {} },
    { id: 'demo-e4', source: 'demo-1', target: 'demo-3', type: 'ist Elternteil von', props: {} },
    { id: 'demo-e5', source: 'demo-2', target: 'demo-3', type: 'ist Elternteil von', props: {} },
    { id: 'demo-e6', source: 'demo-1', target: 'demo-4', type: 'ist Elternteil von', props: {} },
    { id: 'demo-e7', source: 'demo-2', target: 'demo-4', type: 'ist Elternteil von', props: {} },
    { id: 'demo-e8', source: 'demo-3', target: 'demo-6', type: 'ist Elternteil von', props: {} },
    { id: 'demo-e9', source: 'demo-5', target: 'demo-6', type: 'ist Elternteil von', props: {} },
    { id: 'demo-e10', source: 'demo-3', target: 'demo-7', type: 'ist Elternteil von', props: {} },
    { id: 'demo-e11', source: 'demo-5', target: 'demo-7', type: 'ist Elternteil von', props: {} },
    { id: 'demo-e12', source: 'demo-4', target: 'demo-9', type: 'ist Elternteil von', props: {} },
    { id: 'demo-e13', source: 'demo-8', target: 'demo-9', type: 'ist Elternteil von', props: {} },
  ],
};
let demoNodeSequence = 10;
let demoEdgeSequence = 14;

function demoApi(method, path, body) {
  if (method === 'GET' && path === '/api/projects') {
    return [{ ...demoGraph.project }];
  }
  if (method === 'GET' && path === `/api/projects/${demoGraph.project.id}/graph`) {
    return structuredClone(demoGraph);
  }

  let match = path.match(/^\/api\/projects\/([^/]+)\/nodes$/);
  if (method === 'POST' && match) {
    const node = { id: `demo-${demoNodeSequence++}`, label: body.label, type: body.type, props: { ...body.props }, position: {} };
    demoGraph.nodes.push(node);
    return structuredClone(node);
  }

  match = path.match(/^\/api\/nodes\/([^/]+)$/);
  if (match && method === 'PUT') {
    const node = demoGraph.nodes.find(item => item.id === match[1]);
    if (!node) throw new Error('Demo-Knoten nicht gefunden.');
    Object.assign(node, { label: body.label, type: body.type, props: { ...body.props } });
    return structuredClone(node);
  }
  if (match && method === 'DELETE') {
    demoGraph.nodes = demoGraph.nodes.filter(item => item.id !== match[1]);
    demoGraph.edges = demoGraph.edges.filter(edge => edge.source !== match[1] && edge.target !== match[1]);
    return { ok: true };
  }

  match = path.match(/^\/api\/projects\/([^/]+)\/edges$/);
  if (method === 'POST' && match) {
    const edge = { id: `demo-e${demoEdgeSequence++}`, source: body.source, target: body.target, type: body.type, props: { ...body.props } };
    demoGraph.edges.push(edge);
    return structuredClone(edge);
  }

  match = path.match(/^\/api\/edges\/([^/]+)$/);
  if (match && method === 'PUT') {
    const edge = demoGraph.edges.find(item => item.id === match[1]);
    if (!edge) throw new Error('Demo-Beziehung nicht gefunden.');
    Object.assign(edge, { type: body.type, props: { ...body.props } });
    return structuredClone(edge);
  }
  if (match && method === 'DELETE') {
    demoGraph.edges = demoGraph.edges.filter(item => item.id !== match[1]);
    return { ok: true };
  }

  throw new Error(`Nicht unterstützte Demo-Operation: ${method} ${path}`);
}

function raiseIfError(error) {
  if (error) throw new Error(error.message || String(error));
}

const NODE_FIELD_KEYS = new Set([
  'id', 'display_name', 'family_name', 'given_name', 'sex', 'maiden_name',
  'birth_date', 'death_date', 'profession', 'birth_place', 'death_place',
  'birth_date_estimated', 'death_date_estimated',
]);
const NODE_SELECT = 'id, network_id, display_name, node_type, excel_id, family_name, given_name, sex, maiden_name, birth_date, death_date, profession, birth_place, death_place, birth_date_estimated, death_date_estimated, extra_properties, position';

function displayNetworkName(name) {
  return name === 'Bahrs Family Tree' ? 'Familie Bahrs' : name;
}

function toNode(row) {
  return {
    id: row.id,
    label: row.display_name,
    type: row.node_type,
    position: row.position,
    props: {
      ...(row.extra_properties || {}),
      id: row.excel_id,
      display_name: row.display_name,
      family_name: row.family_name,
      given_name: row.given_name,
      sex: row.sex,
      maiden_name: row.maiden_name,
      birth_date: row.birth_date,
      death_date: row.death_date,
      profession: row.profession,
      birth_place: row.birth_place,
      death_place: row.death_place,
      birth_date_estimated: row.birth_date_estimated,
      death_date_estimated: row.death_date_estimated,
    },
  };
}

function nullableValue(value) {
  return value == null || (typeof value === 'string' && value.trim() === '') ? null : value;
}

function nullableBoolean(value) {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return null;
}

function nodePayload(networkId, body) {
  const props = body.props || {};
  const extraProperties = Object.fromEntries(
    Object.entries(props).filter(([key]) => !NODE_FIELD_KEYS.has(key)),
  );
  return {
    ...(networkId ? { network_id: networkId } : {}),
    display_name: String(body.label ?? props.display_name ?? '').trim(),
    node_type: body.type,
    excel_id: nullableValue(props.id),
    family_name: nullableValue(props.family_name),
    given_name: nullableValue(props.given_name),
    sex: nullableValue(props.sex),
    maiden_name: nullableValue(props.maiden_name),
    birth_date: nullableValue(props.birth_date),
    death_date: nullableValue(props.death_date),
    profession: nullableValue(props.profession),
    birth_place: nullableValue(props.birth_place),
    death_place: nullableValue(props.death_place),
    birth_date_estimated: nullableBoolean(props.birth_date_estimated),
    death_date_estimated: nullableBoolean(props.death_date_estimated),
    extra_properties: extraProperties,
  };
}

function toEdge(row) {
  return {
    id: row.id,
    source: row.source_id,
    target: row.target_id,
    type: row.relation_type,
    props: row.properties,
  };
}

window.networkApi = async function (method, path, body) {
  if (window.isNetworkDemoMode) return demoApi(method, path, body);
  const client = window.networkSupabase;
  if (!client) throw new Error('Supabase-Konfiguration fehlt.');

  let match = path.match(/^\/api\/projects(?:\/([^/]+)\/graph|\/([^/]+)\/nodes|\/([^/]+)\/edges)?$/);
  if (method === 'GET' && path === '/api/projects') {
    const { data, error } = await client.from('networks')
      .select('id, name, network_type').order('created_at');
    raiseIfError(error);
    return data.map(row => ({ id: row.id, name: displayNetworkName(row.name), kind: row.network_type }));
  }

  if (method === 'GET' && match?.[1]) {
    const networkId = match[1];
    const [networkResult, nodeResult, edgeResult, relationTypeResult] = await Promise.all([
      client.from('networks').select('id, name, network_type').eq('id', networkId).single(),
      client.from('nodes').select(NODE_SELECT).eq('network_id', networkId),
      client.from('edges').select('id, network_id, source_id, target_id, relation_type, properties').eq('network_id', networkId),
      client.from('network_relation_types').select('name, category, directed, is_system, sort_order').eq('network_id', networkId).order('sort_order').order('name'),
    ]);
    raiseIfError(networkResult.error);
    raiseIfError(nodeResult.error);
    raiseIfError(edgeResult.error);
    raiseIfError(relationTypeResult.error);
    return {
      project: {
        id: networkResult.data.id,
        name: displayNetworkName(networkResult.data.name),
        kind: networkResult.data.network_type,
        relationTypes: relationTypeResult.data,
      },
      nodes: nodeResult.data.map(toNode),
      edges: edgeResult.data.map(toEdge),
    };
  }

  if (method === 'POST' && match?.[2]) {
    const { data, error } = await client.from('nodes').insert(nodePayload(match[2], body))
      .select(NODE_SELECT).single();
    raiseIfError(error);
    return toNode(data);
  }

  match = path.match(/^\/api\/nodes\/([^/]+)$/);
  if (match && method === 'PUT') {
    const { data, error } = await client.from('nodes').update(nodePayload(null, body))
      .eq('id', match[1]).select(NODE_SELECT).single();
    raiseIfError(error);
    return toNode(data);
  }
  if (match && method === 'DELETE') {
    const { error } = await client.from('nodes').delete().eq('id', match[1]);
    raiseIfError(error);
    return { ok: true };
  }

  match = path.match(/^\/api\/edges\/([^/]+)$/);
  if (match && method === 'PUT') {
    const { data, error } = await client.from('edges').update({
      relation_type: body.type, properties: body.props,
    }).eq('id', match[1]).select('id, source_id, target_id, relation_type, properties').single();
    raiseIfError(error);
    return toEdge(data);
  }
  if (match && method === 'DELETE') {
    const { error } = await client.from('edges').delete().eq('id', match[1]);
    raiseIfError(error);
    return { ok: true };
  }

  if (method === 'POST' && path.match(/^\/api\/projects\/[^/]+\/edges$/)) {
    const networkId = path.split('/')[3];
    const { data, error } = await client.from('edges').insert({
      network_id: networkId,
      source_id: body.source,
      target_id: body.target,
      relation_type: body.type,
      properties: body.props,
    }).select('id, source_id, target_id, relation_type, properties').single();
    raiseIfError(error);
    return toEdge(data);
  }

  throw new Error(`Nicht unterstützte Datenbankoperation: ${method} ${path}`);
};