import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const supabaseUrl = Deno.env.get('SUPABASE_URL');
const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const allowedOrigins = (Deno.env.get('APP_ORIGINS') || '').split(',').map(value => value.trim()).filter(Boolean);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const roles = new Set(['owner', 'editor', 'viewer']);

function jsonResponse(body: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Vary': 'Origin',
    },
  });
}

async function findUserByEmail(admin: ReturnType<typeof createClient>, email: string) {
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const user = data.users.find(candidate => candidate.email?.toLowerCase() === email);
    if (user) return user;
    if (data.users.length < 1000) return null;
  }
  throw new Error('Zu viele Benutzer zum Durchsuchen; bitte Benutzer im Supabase-Dashboard prüfen.');
}

Deno.serve(async request => {
  const origin = request.headers.get('Origin') || '';
  if (!allowedOrigins.includes(origin)) return new Response('Origin not allowed', { status: 403 });
  if (request.method === 'OPTIONS') return jsonResponse({}, 200, origin);
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405, origin);

  try {
    const authorization = request.headers.get('Authorization') || '';
    const token = authorization.replace(/^Bearer\s+/i, '');
    if (!token || !supabaseUrl || !anonKey || !serviceRoleKey) {
      return jsonResponse({ error: 'Missing authentication or server configuration' }, 401, origin);
    }

    const authClient = createClient(supabaseUrl, anonKey);
    const { data: userData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !userData.user) return jsonResponse({ error: 'Unauthorized' }, 401, origin);

    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
    const { data: adminRow, error: adminError } = await admin.from('app_admins')
      .select('user_id').eq('user_id', userData.user.id).maybeSingle();
    if (adminError) throw adminError;
    if (!adminRow) return jsonResponse({ error: 'Administrator access required' }, 403, origin);

    const body = await request.json();
    const { action, network_id: networkId } = body;
    if (!uuidPattern.test(networkId || '')) return jsonResponse({ error: 'Invalid network_id' }, 400, origin);

    if (action === 'list') {
      const { data: members, error } = await admin.from('network_members')
        .select('user_id, role').eq('network_id', networkId).order('created_at');
      if (error) throw error;
      const result = await Promise.all(members.map(async member => {
        const { data } = await admin.auth.admin.getUserById(member.user_id);
        return { user_id: member.user_id, role: member.role, email: data.user?.email || '' };
      }));
      return jsonResponse({ members: result }, 200, origin);
    }

    if (action === 'invite') {
      const email = String(body.email || '').trim().toLowerCase();
      const role = body.role;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !roles.has(role)) {
        return jsonResponse({ error: 'Invalid email or role' }, 400, origin);
      }
      const redirect = new URL(body.redirect_to || origin);
      if (!allowedOrigins.includes(redirect.origin)) return jsonResponse({ error: 'Invalid redirect URL' }, 400, origin);

      let invitedUser = await findUserByEmail(admin, email);
      let invitationSent = false;
      if (!invitedUser) {
        const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: redirect.href });
        if (error) throw error;
        invitedUser = data.user;
        invitationSent = true;
      }
      if (!invitedUser) throw new Error('Supabase returned no user for this invitation.');

      const { error } = await admin.from('network_members').upsert({
        network_id: networkId, user_id: invitedUser.id, role,
      }, { onConflict: 'network_id,user_id' });
      if (error) throw error;
      return jsonResponse({ ok: true, invitation_sent: invitationSent }, 200, origin);
    }

    if (action === 'set-role') {
      if (!uuidPattern.test(body.user_id || '') || !roles.has(body.role)) {
        return jsonResponse({ error: 'Invalid user_id or role' }, 400, origin);
      }
      const { error } = await admin.from('network_members').update({ role: body.role })
        .eq('network_id', networkId).eq('user_id', body.user_id);
      if (error) throw error;
      return jsonResponse({ ok: true }, 200, origin);
    }

    if (action === 'remove') {
      if (!uuidPattern.test(body.user_id || '')) return jsonResponse({ error: 'Invalid user_id' }, 400, origin);
      const { error } = await admin.from('network_members').delete()
        .eq('network_id', networkId).eq('user_id', body.user_id);
      if (error) throw error;
      return jsonResponse({ ok: true }, 200, origin);
    }

    return jsonResponse({ error: 'Unknown action' }, 400, origin);
  } catch (error) {
    console.error('manage-network-access failed:', error);
    return jsonResponse({ error: 'Access management request failed' }, 500, origin);
  }
});
