const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const VALID_ROLES = new Set([
  'school_admin',
  'director',
  'deputy',
  'staff',
  'teacher',
  'authority_viewer',
  'maorif',
]);

const UUID_RE = /^[0-9a-f-]{36}$/i;

interface SbResult {
  ok: boolean;
  status: number;
  data: unknown;
  errMsg: string;
  errCode: string;
}

interface AuthUserRecord {
  id: string;
  email: string;
  created_at: string;
  last_sign_in_at: string | null;
  email_confirmed_at: string | null;
  user_metadata: Record<string, unknown>;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function serviceHeaders(key: string, extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = {
    apikey: key,
    'Content-Type': 'application/json',
    ...extra,
  };
  if (key && !key.startsWith('sb_secret_') && !key.startsWith('sb_publishable_')) {
    h.Authorization = `Bearer ${key}`;
  }
  return h;
}

function userHeaders(publicKey: string, authHeader: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: publicKey,
    Authorization: authHeader,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function sbFetch(url: string, init: RequestInit): Promise<SbResult> {
  const res = await fetch(url, init);
  const text = await res.text().catch(() => '');
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  const errObj = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  const errMsg = String(errObj?.message || errObj?.msg || errObj?.error_description || errObj?.error || '');
  const errCode = String(errObj?.code || '');
  return { ok: res.ok, status: res.status, data, errMsg, errCode };
}

async function rpcCall(
  supabaseUrl: string,
  fnName: string,
  params: Record<string, unknown>,
  headers: Record<string, string>,
): Promise<SbResult> {
  return sbFetch(`${supabaseUrl}/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
}

function normalizeLoginOrEmail(raw: string): { valid: boolean; email: string; display: string } {
  const text = (raw || '').trim();
  if (!text) return { valid: false, email: '', display: '' };
  if (text.includes('@')) {
    const email = text.toLowerCase();
    return { valid: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), email, display: email };
  }
  const digits = text.replace(/[\s+()-]/g, '');
  const tjDigits = /^992(\d{9})$/.test(digits) ? digits.slice(3) : digits;
  const handle = /^\d{7,15}$/.test(tjDigits) ? tjDigits : text.toLowerCase().replace(/\s+/g, '');
  if (!/^[a-z0-9._-]{3,60}$/.test(handle)) return { valid: false, email: '', display: text };
  return { valid: true, email: `${handle}@login.smartmaktab.tj`, display: text };
}

function generateReadablePassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  return `SM-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}`;
}

function normalizeAuthUser(raw: unknown): AuthUserRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const u = obj.user && typeof obj.user === 'object' ? (obj.user as Record<string, unknown>) : obj;
  const id = typeof u.id === 'string' ? u.id : '';
  if (!id) return null;
  return {
    id,
    email: typeof u.email === 'string' ? u.email : '',
    created_at: typeof u.created_at === 'string' ? u.created_at : '',
    last_sign_in_at: typeof u.last_sign_in_at === 'string' ? u.last_sign_in_at : null,
    email_confirmed_at: typeof u.email_confirmed_at === 'string' ? u.email_confirmed_at : null,
    user_metadata: u.user_metadata && typeof u.user_metadata === 'object' && !Array.isArray(u.user_metadata)
      ? (u.user_metadata as Record<string, unknown>)
      : {},
  };
}

async function findAuthUserById(
  supabaseUrl: string,
  serviceKey: string,
  userId: string,
): Promise<AuthUserRecord | null> {
  if (!UUID_RE.test(userId)) return null;
  const res = await sbFetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'GET',
    headers: serviceHeaders(serviceKey),
  });
  if (!res.ok) return null;
  return normalizeAuthUser(res.data);
}

async function listAllAuthUsers(supabaseUrl: string, serviceKey: string): Promise<AuthUserRecord[]> {
  const collected: AuthUserRecord[] = [];
  for (let page = 1; page <= 50; page += 1) {
    const res = await sbFetch(`${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=200`, {
      method: 'GET',
      headers: serviceHeaders(serviceKey),
    });
    if (!res.ok) {
      throw new Error(res.errMsg || `list_users_failed_${res.status}`);
    }
    const obj = res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : null;
    const rawBatch = Array.isArray(res.data)
      ? res.data
      : (Array.isArray(obj?.users) ? obj.users : []);
    for (const item of rawBatch) {
      const normalized = normalizeAuthUser(item);
      if (normalized) collected.push(normalized);
    }
    if (rawBatch.length < 200) break;
  }
  return collected;
}

async function createAuthUser(
  supabaseUrl: string,
  serviceKey: string,
  payload: Record<string, unknown>,
): Promise<{ user: AuthUserRecord | null; error: string }> {
  const res = await sbFetch(`${supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: serviceHeaders(serviceKey),
    body: JSON.stringify(payload),
  });
  const user = normalizeAuthUser(res.data);
  if (!res.ok || !user) {
    return { user: null, error: res.errMsg || 'create_user_failed' };
  }
  return { user, error: '' };
}

async function updateAuthUserById(
  supabaseUrl: string,
  serviceKey: string,
  userId: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; error: string }> {
  const res = await sbFetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PUT',
    headers: serviceHeaders(serviceKey),
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    return { ok: false, error: res.errMsg || 'update_user_failed' };
  }
  return { ok: true, error: '' };
}

async function deleteAuthUserById(
  supabaseUrl: string,
  serviceKey: string,
  userId: string,
): Promise<{ ok: boolean; error: string }> {
  const res = await sbFetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
    headers: serviceHeaders(serviceKey),
  });
  if (!res.ok) {
    return { ok: false, error: res.errMsg || 'auth_delete_failed' };
  }
  return { ok: true, error: '' };
}

async function listStoragePrefix(
  supabaseUrl: string,
  serviceKey: string,
  bucket: string,
  prefix: string,
): Promise<Array<{ id?: string | null; name?: string }>> {
  const res = await sbFetch(`${supabaseUrl}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
    method: 'POST',
    headers: serviceHeaders(serviceKey),
    body: JSON.stringify({
      prefix,
      limit: 1000,
      offset: 0,
      sortBy: { column: 'name', order: 'asc' },
    }),
  });
  return res.ok && Array.isArray(res.data)
    ? (res.data as Array<{ id?: string | null; name?: string }>)
    : [];
}

async function removeStoragePaths(
  supabaseUrl: string,
  serviceKey: string,
  bucket: string,
  prefixes: string[],
): Promise<boolean> {
  if (!prefixes.length) return true;
  const res = await sbFetch(`${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}`, {
    method: 'DELETE',
    headers: serviceHeaders(serviceKey),
    body: JSON.stringify({ prefixes }),
  });
  return res.ok;
}

async function collectUserDraftStoragePaths(
  supabaseUrl: string,
  serviceKey: string,
  userId: string,
): Promise<string[]> {
  const paths = new Set<string>();
  try {
    const rootEntries = await listStoragePrefix(supabaseUrl, serviceKey, 'doc-drafts-private', userId);
    for (const entry of rootEntries) {
      if (!entry?.name) continue;
      if (entry.id) {
        paths.add(`${userId}/${entry.name}`);
      } else {
        const subPrefix = `${userId}/${entry.name}`;
        const subEntries = await listStoragePrefix(supabaseUrl, serviceKey, 'doc-drafts-private', subPrefix);
        for (const sub of subEntries) {
          if (sub?.name && sub.id) paths.add(`${subPrefix}/${sub.name}`);
        }
      }
    }
  } catch {
    // Best-effort listing; DB draft_storage_path values are also merged below
  }
  return [...paths];
}

async function purgeAndDeleteUserAccount(
  supabaseUrl: string,
  serviceKey: string,
  targetUserId: string,
): Promise<{ ok: boolean; status: number; error?: string; storage_deleted_count?: number }> {
  const listedPaths = await collectUserDraftStoragePaths(supabaseUrl, serviceKey, targetUserId);
  const purgeRpc = await rpcCall(
    supabaseUrl,
    'service_purge_user_account',
    { p_target_user_id: targetUserId },
    serviceHeaders(serviceKey),
  );
  if (!purgeRpc.ok) {
    const msg = purgeRpc.errMsg || 'purge_failed';
    const status = msg.includes('cannot_delete_super_admin') ? 403 : 400;
    return { ok: false, status, error: msg };
  }

  const purgeRes = purgeRpc.data && typeof purgeRpc.data === 'object'
    ? (purgeRpc.data as Record<string, unknown>)
    : null;
  const dbDraftPaths = Array.isArray(purgeRes?.draft_storage_paths)
    ? purgeRes.draft_storage_paths.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const allPaths = [...new Set([...listedPaths, ...dbDraftPaths])];
  let storageDeletedCount = 0;
  for (let i = 0; i < allPaths.length; i += 100) {
    const batch = allPaths.slice(i, i + 100);
    if (!batch.length) continue;
    const removed = await removeStoragePaths(supabaseUrl, serviceKey, 'doc-drafts-private', batch);
    if (removed) storageDeletedCount += batch.length;
  }

  const delAuth = await deleteAuthUserById(supabaseUrl, serviceKey, targetUserId);
  if (!delAuth.ok && !/not\s*found/i.test(delAuth.error)) {
    return { ok: false, status: 400, error: delAuth.error || 'auth_delete_failed' };
  }

  return { ok: true, status: 200, storage_deleted_count: storageDeletedCount };
}

async function isUserOutsideManagerRegion(
  supabaseUrl: string,
  serviceKey: string,
  targetUserId: string,
  managerRegionScope: string,
): Promise<{ denied: boolean; count: number }> {
  const res = await sbFetch(
    `${supabaseUrl}/rest/v1/school_memberships?select=organization_id,organizations!inner(region_name)&user_id=eq.${encodeURIComponent(targetUserId)}`,
    { method: 'GET', headers: serviceHeaders(serviceKey) },
  );
  const rows = res.ok && Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : [];
  const outside = rows.some((r) => {
    const org = r.organizations as { region_name?: string } | undefined;
    return String(org?.region_name || '').trim().toLowerCase() !== managerRegionScope;
  });
  return { denied: outside, count: rows.length };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json(405, { error: 'method_not_allowed' });
  }

  try {
    const authHeader = (req.headers.get('Authorization') ?? '').trim();
    if (!authHeader || !/^Bearer\s+\S+/i.test(authHeader)) {
      return json(401, { error: 'unauthorized' });
    }

    const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
    const publicKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_SECRET_KEY') || '';
    if (!supabaseUrl || !serviceKey) {
      return json(500, { error: 'missing_supabase_env' });
    }

    const clientHeaders = userHeaders(publicKey || serviceKey, authHeader);
    const adminHeaders = serviceHeaders(serviceKey);

    const ctxRes = await rpcCall(supabaseUrl, 'get_my_workspace_context', {}, clientHeaders);
    const ctx = ctxRes.data && typeof ctxRes.data === 'object' ? (ctxRes.data as Record<string, unknown>) : null;
    if (!ctxRes.ok || !ctx?.user_id) {
      return json(401, { error: ctxRes.errMsg || 'unauthorized' });
    }
    const actorUserId = String(ctx.user_id);

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = typeof body?.action === 'string' ? body.action.trim() : '';

    // -----------------------------------------------------------------------
    // Leadership 'Корбарон' actions (verified hierarchy checked in SQL RPC)
    // -----------------------------------------------------------------------
    if (action === 'manager_reset_password') {
      const targetUserId = typeof body?.user_id === 'string' ? body.user_id.trim() : '';
      const orgId = typeof body?.org_id === 'string' ? body.org_id.trim() : '';
      if (!UUID_RE.test(targetUserId) || !UUID_RE.test(orgId)) {
        return json(400, { error: 'invalid_user_or_org' });
      }

      const permRpc = await rpcCall(
        supabaseUrl,
        'service_check_manage_permission',
        { p_actor_id: actorUserId, p_target_user_id: targetUserId, p_org_id: orgId },
        adminHeaders,
      );
      if (!permRpc.ok) {
        return json(400, { error: permRpc.errMsg || 'permission_check_failed' });
      }
      const perm = permRpc.data && typeof permRpc.data === 'object' ? (permRpc.data as Record<string, unknown>) : null;
      if (!perm?.allowed) {
        return json(403, { error: 'user_management_denied' });
      }

      const tempPassword = generateReadablePassword();
      const upd = await updateAuthUserById(supabaseUrl, serviceKey, targetUserId, {
        password: tempPassword,
        email_confirm: true,
      });
      if (!upd.ok) {
        return json(400, { error: upd.error || 'reset_password_failed' });
      }

      return json(200, {
        user_id: targetUserId,
        organization_id: orgId,
        temporary_password: tempPassword,
      });
    }

    if (action === 'manager_delete_user') {
      const targetUserId = typeof body?.user_id === 'string' ? body.user_id.trim() : '';
      const orgId = typeof body?.org_id === 'string' ? body.org_id.trim() : '';
      if (!UUID_RE.test(targetUserId) || !UUID_RE.test(orgId)) {
        return json(400, { error: 'invalid_user_or_org' });
      }

      const permRpc = await rpcCall(
        supabaseUrl,
        'service_check_manage_permission',
        { p_actor_id: actorUserId, p_target_user_id: targetUserId, p_org_id: orgId },
        adminHeaders,
      );
      if (!permRpc.ok) {
        return json(400, { error: permRpc.errMsg || 'permission_check_failed' });
      }
      const perm = permRpc.data && typeof permRpc.data === 'object' ? (permRpc.data as Record<string, unknown>) : null;
      if (!perm?.allowed) {
        return json(403, { error: 'user_management_denied' });
      }

      const delRpc = await rpcCall(
        supabaseUrl,
        'service_delete_managed_membership',
        { p_target_user_id: targetUserId, p_org_id: orgId },
        adminHeaders,
      );
      if (!delRpc.ok) {
        return json(400, { error: delRpc.errMsg || 'delete_membership_failed' });
      }
      const delRes = delRpc.data && typeof delRpc.data === 'object' ? (delRpc.data as Record<string, unknown>) : null;

      let deletedAuth = false;
      if (delRes?.should_delete_auth_user) {
        const purgeOut = await purgeAndDeleteUserAccount(supabaseUrl, serviceKey, targetUserId);
        if (purgeOut.ok) deletedAuth = true;
      }

      return json(200, {
        deleted: true,
        user_id: targetUserId,
        organization_id: orgId,
        deleted_auth_user: deletedAuth,
      });
    }

    // -----------------------------------------------------------------------
    // Self-service full account deletion for any signed-in non-super-admin user
    // -----------------------------------------------------------------------
    if (action === 'delete_my_account') {
      if (ctx?.is_super_admin === true) {
        return json(403, { error: 'cannot_delete_super_admin' });
      }
      const privRpc = await rpcCall(
        supabaseUrl,
        'service_is_privileged_admin',
        { p_user_id: actorUserId },
        adminHeaders,
      );
      if (privRpc.ok && privRpc.data === true && ctx?.is_admin_manager !== true) {
        return json(403, { error: 'cannot_delete_super_admin' });
      }
      const purgeOut = await purgeAndDeleteUserAccount(supabaseUrl, serviceKey, actorUserId);
      if (!purgeOut.ok) {
        return json(purgeOut.status, { error: purgeOut.error || 'delete_my_account_failed' });
      }
      return json(200, {
        deleted: true,
        user_id: actorUserId,
        storage_deleted_count: purgeOut.storage_deleted_count ?? 0,
      });
    }

    // -----------------------------------------------------------------------
    // Admin portal actions (super-admin OR granular admin manager)
    // -----------------------------------------------------------------------
    const isSuperAdmin = ctx?.is_super_admin === true;
    const isAdminManager = ctx?.is_admin_manager === true;
    const adminPerms = Array.isArray(ctx?.admin_permissions) ? ctx.admin_permissions.map(String) : [];
    const managerRegionScope = typeof ctx?.admin_region_scope === 'string' ? ctx.admin_region_scope.trim().toLowerCase() : '';
    const hasAdminPerm = (perm: string) => isSuperAdmin || (isAdminManager && adminPerms.includes(perm));

    if (action === 'create_or_update_admin_manager') {
      if (!isSuperAdmin) {
        return json(403, { error: 'super_admin_required' });
      }
      const rawIdentifier = typeof body?.login === 'string' && body.login.trim()
        ? body.login.trim()
        : (typeof body?.email === 'string' ? body.email.trim() : '');
      const parsedLogin = rawIdentifier ? normalizeLoginOrEmail(rawIdentifier) : { valid: true, email: '', display: '' };
      const rawEmail = parsedLogin.email;
      const loginDisplay = parsedLogin.display;
      const rawUserId = typeof body?.user_id === 'string' ? body.user_id.trim() : '';
      const hasExplicitUserId = UUID_RE.test(rawUserId);
      const fullName = typeof body?.full_name === 'string' ? body.full_name.trim().slice(0, 160) : '';
      const customPassword = typeof body?.password === 'string' ? body.password.trim() : '';
      const forceResetPassword = body?.reset_password === true;
      const permissions = Array.isArray(body?.permissions)
        ? body.permissions.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0).map((x: string) => x.trim().toLowerCase())
        : [];
      const regionScope = typeof body?.region_scope === 'string' ? body.region_scope.trim().slice(0, 120) : '';
      const isActive = body?.is_active !== false;
      const notes = typeof body?.notes === 'string' ? body.notes.trim().slice(0, 400) : '';

      if (!rawEmail && !hasExplicitUserId) {
        return json(400, { error: 'email_or_user_id_required' });
      }
      if (rawIdentifier && !parsedLogin.valid) {
        return json(400, { error: 'invalid_email' });
      }
      if (customPassword && customPassword.length < 6) {
        return json(400, { error: 'password_too_short' });
      }

      let existing = hasExplicitUserId ? await findAuthUserById(supabaseUrl, serviceKey, rawUserId) : null;
      if (!existing && rawEmail) {
        const authUsers = await listAllAuthUsers(supabaseUrl, serviceKey);
        existing = authUsers.find((u) => u.email.toLowerCase() === rawEmail) ?? null;
      }

      let targetUserId = existing?.id ?? '';
      let targetEmail = existing?.email ?? rawEmail;
      let created = false;
      let temporaryPassword: string | null = null;

      if (!existing) {
        if (!rawEmail) return json(404, { error: 'user_not_found' });
        temporaryPassword = customPassword || generateReadablePassword();
        const createdRes = await createAuthUser(supabaseUrl, serviceKey, {
          email: rawEmail,
          password: temporaryPassword,
          email_confirm: true,
          user_metadata: { full_name: fullName, login_name: loginDisplay },
        });
        if (!createdRes.user) {
          return json(400, { error: createdRes.error || 'create_user_failed' });
        }
        targetUserId = createdRes.user.id;
        targetEmail = createdRes.user.email || rawEmail;
        created = true;
      } else if (forceResetPassword || customPassword) {
        temporaryPassword = customPassword || generateReadablePassword();
        const upd = await updateAuthUserById(supabaseUrl, serviceKey, targetUserId, {
          password: temporaryPassword,
          email_confirm: true,
          ...(fullName ? { user_metadata: { ...existing.user_metadata, full_name: fullName } } : {}),
        });
        if (!upd.ok) {
          return json(400, { error: upd.error || 'update_password_failed' });
        }
      }

      if (fullName || loginDisplay) {
        await rpcCall(
          supabaseUrl,
          'service_upsert_user_profile',
          {
            p_user_id: targetUserId,
            p_full_name: fullName || null,
            p_login_name: loginDisplay || null,
            p_preferred_lang: 'ru',
          },
          adminHeaders,
        );
      }

      const mgrRpc = await rpcCall(
        supabaseUrl,
        'admin_upsert_admin_manager',
        {
          p_user_id: targetUserId,
          p_full_name: fullName,
          p_login_name: loginDisplay || targetEmail,
          p_permissions: permissions,
          p_region_scope: regionScope || null,
          p_is_active: isActive,
          p_notes: notes,
        },
        clientHeaders,
      );
      if (!mgrRpc.ok) {
        if (created) {
          try { await deleteAuthUserById(supabaseUrl, serviceKey, targetUserId); } catch {}
        }
        return json(400, { error: mgrRpc.errMsg || 'upsert_manager_failed' });
      }

      return json(200, {
        user_id: targetUserId,
        email: targetEmail,
        login_name: loginDisplay || targetEmail,
        full_name: fullName,
        permissions,
        region_scope: regionScope,
        is_active: isActive,
        notes,
        created,
        temporary_password: temporaryPassword,
      });
    }

    if (action === 'delete_admin_manager') {
      if (!isSuperAdmin) {
        return json(403, { error: 'super_admin_required' });
      }
      const targetUserId = typeof body?.user_id === 'string' ? body.user_id.trim() : '';
      if (!UUID_RE.test(targetUserId)) {
        return json(400, { error: 'invalid_user_id' });
      }
      const delRpc = await rpcCall(
        supabaseUrl,
        'admin_delete_admin_manager',
        { p_user_id: targetUserId },
        clientHeaders,
      );
      if (!delRpc.ok) {
        return json(400, { error: delRpc.errMsg || 'delete_manager_failed' });
      }
      return json(200, { deleted: Boolean(delRpc.data), user_id: targetUserId });
    }

    if (action === 'list_users') {
      const canReadUsers = isSuperAdmin || (isAdminManager && adminPerms.some((p) => ['roles', 'verifications', 'orgs', 'licenses', 'payments'].includes(p)));
      if (!canReadUsers) {
        return json(403, { error: 'super_admin_required' });
      }
      const [authUsers, profRpc] = await Promise.all([
        listAllAuthUsers(supabaseUrl, serviceKey),
        rpcCall(supabaseUrl, 'service_list_user_profiles', {}, adminHeaders),
      ]);
      const profiles = profRpc.ok && Array.isArray(profRpc.data)
        ? (profRpc.data as Array<Record<string, unknown>>)
        : [];
      const profileMap = new Map<string, { full_name: string; preferred_lang: string; login_name: string }>();
      for (const p of profiles) {
        const uid = typeof p.user_id === 'string' ? p.user_id : '';
        if (!uid) continue;
        profileMap.set(uid, {
          full_name: typeof p.full_name === 'string' ? p.full_name : '',
          preferred_lang: typeof p.preferred_lang === 'string' ? p.preferred_lang : 'tg',
          login_name: typeof p.login_name === 'string' ? p.login_name : '',
        });
      }
      const users = authUsers.map((u) => {
        const prof = profileMap.get(u.id);
        const metaName = typeof u.user_metadata?.full_name === 'string' ? u.user_metadata.full_name : '';
        const metaLogin = typeof u.user_metadata?.login_name === 'string' ? u.user_metadata.login_name : '';
        const cleanLogin = prof?.login_name || metaLogin || (u.email.endsWith('@login.smartmaktab.tj') ? u.email.replace(/@login\.smartmaktab\.tj$/, '') : u.email);
        return {
          id: u.id,
          email: u.email,
          login_name: cleanLogin,
          full_name: prof?.full_name || metaName || '',
          preferred_lang: prof?.preferred_lang || 'tg',
          created_at: u.created_at,
          last_sign_in_at: u.last_sign_in_at,
          email_confirmed: Boolean(u.email_confirmed_at),
        };
      });
      return json(200, { users });
    }

    if (action === 'assign_or_create') {
      if (!hasAdminPerm('roles')) {
        return json(403, { error: 'super_admin_required' });
      }
      const rawUserId = typeof body?.user_id === 'string' ? body.user_id.trim() : '';
      const hasExplicitUserId = UUID_RE.test(rawUserId);
      const rawIdentifier = typeof body?.login === 'string' && body.login.trim()
        ? body.login.trim()
        : (typeof body?.email === 'string' ? body.email.trim() : '');
      const parsedLogin = rawIdentifier ? normalizeLoginOrEmail(rawIdentifier) : { valid: true, email: '', display: '' };
      const rawEmail = parsedLogin.email;
      const loginDisplay = parsedLogin.display;
      const orgId = typeof body?.org_id === 'string' ? body.org_id.trim() : '';
      let role = typeof body?.role === 'string' ? body.role.trim() : '';
      const primaryPosition = typeof body?.primary_position === 'string' && body.primary_position.trim()
        ? body.primary_position.trim().toLowerCase()
        : null;
      const extraPositions = Array.isArray(body?.extra_positions)
        ? body.extra_positions.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0).map((x: string) => x.trim().toLowerCase())
        : [];
      const rawMaxExtra = Number.isFinite(Number(body?.max_extra_positions))
        ? Math.trunc(Number(body.max_extra_positions))
        : extraPositions.length;
      const maxExtraPositions = Math.max(extraPositions.length, Math.min(19, Math.max(0, rawMaxExtra)));
      const defaultDevices = Math.min(40, Math.max(2, (1 + extraPositions.length) * 2));
      const rawMaxDev = Number.isFinite(Number(body?.max_devices)) ? Math.trunc(Number(body.max_devices)) : defaultDevices;
      const maxDevices = Math.max(1, Math.min(40, rawMaxDev));
      const accountActive = body?.account_active !== false;
      const aliyaEnabled = body?.aliya_enabled === true;
      const customMethodName = typeof body?.custom_method_name === 'string' ? body.custom_method_name.trim().slice(0, 120) : '';
      const grantDays = body?.grant_days !== undefined && body?.grant_days !== null && Number.isFinite(Number(body.grant_days))
        ? Math.max(0, Math.min(3650, Math.trunc(Number(body.grant_days))))
        : null;
      const storagePackCount = body?.storage_pack_count !== undefined && body?.storage_pack_count !== null && Number.isFinite(Number(body.storage_pack_count))
        ? Math.max(0, Math.min(20, Math.trunc(Number(body.storage_pack_count))))
        : null;
      const fullName = typeof body?.full_name === 'string' ? body.full_name.trim().slice(0, 160) : '';
      const preferredLang = body?.preferred_lang === 'ru' ? 'ru' : 'tg';
      const customPassword = typeof body?.password === 'string' ? body.password.trim() : '';
      const forceResetPassword = body?.reset_password === true;

      if (primaryPosition && !role) {
        const roleRpc = await rpcCall(
          supabaseUrl,
          'service_lookup_access_role',
          { p_position_code: primaryPosition },
          adminHeaders,
        );
        if (roleRpc.ok && typeof roleRpc.data === 'string' && roleRpc.data) {
          role = roleRpc.data;
        }
      }

      if (!UUID_RE.test(orgId) || !VALID_ROLES.has(role)) {
        return json(400, { error: 'invalid_org_or_role' });
      }
      if (!isSuperAdmin && managerRegionScope) {
        const orgRes = await sbFetch(
          `${supabaseUrl}/rest/v1/organizations?select=region_name&id=eq.${encodeURIComponent(orgId)}&limit=1`,
          { method: 'GET', headers: adminHeaders },
        );
        const orgRow = orgRes.ok && Array.isArray(orgRes.data) ? (orgRes.data[0] as { region_name?: string } | undefined) : undefined;
        if (!orgRow || String(orgRow.region_name || '').trim().toLowerCase() !== managerRegionScope) {
          return json(403, { error: 'region_scope_denied' });
        }
      }
      if (!rawEmail && !hasExplicitUserId) {
        return json(400, { error: 'email_or_user_id_required' });
      }
      if (!hasExplicitUserId && rawIdentifier && !parsedLogin.valid) {
        return json(400, { error: 'invalid_email' });
      }
      if (customPassword && customPassword.length < 6) {
        return json(400, { error: 'password_too_short' });
      }

      let existing = hasExplicitUserId ? await findAuthUserById(supabaseUrl, serviceKey, rawUserId) : null;
      if (!existing && !hasExplicitUserId && rawEmail) {
        const authUsers = await listAllAuthUsers(supabaseUrl, serviceKey);
        existing = authUsers.find((u) => u.email.toLowerCase() === rawEmail) ?? null;
      }

      if (existing && !isSuperAdmin) {
        const privRpc = await rpcCall(
          supabaseUrl,
          'service_is_privileged_admin',
          { p_user_id: existing.id },
          adminHeaders,
        );
        if (privRpc.ok && privRpc.data === true) {
          return json(403, { error: 'cannot_modify_privileged_account' });
        }
      }

      let targetUserId = existing?.id ?? '';
      let targetEmail = existing?.email ?? rawEmail;
      let created = false;
      let temporaryPassword: string | null = null;

      if (!existing) {
        if (!rawEmail) {
          return json(404, { error: 'user_not_found' });
        }
        temporaryPassword = customPassword || generateReadablePassword();
        const createdRes = await createAuthUser(supabaseUrl, serviceKey, {
          email: rawEmail,
          password: temporaryPassword,
          email_confirm: true,
          user_metadata: { full_name: fullName, login_name: loginDisplay },
        });
        if (!createdRes.user) {
          return json(400, { error: createdRes.error || 'create_user_failed' });
        }
        targetUserId = createdRes.user.id;
        targetEmail = createdRes.user.email || rawEmail;
        created = true;
      } else if (forceResetPassword || customPassword) {
        temporaryPassword = customPassword || generateReadablePassword();
        const upd = await updateAuthUserById(supabaseUrl, serviceKey, targetUserId, {
          password: temporaryPassword,
          email_confirm: true,
          ...(fullName ? { user_metadata: { ...existing.user_metadata, full_name: fullName } } : {}),
        });
        if (!upd.ok) {
          return json(400, { error: upd.error || 'update_password_failed' });
        }
      }

      const resolvedLoginDisplay = loginDisplay
        || (typeof existing?.user_metadata?.login_name === 'string' ? existing.user_metadata.login_name : '')
        || (targetEmail.endsWith('@login.smartmaktab.tj') ? targetEmail.replace(/@login\.smartmaktab\.tj$/, '') : targetEmail);

      if (fullName || resolvedLoginDisplay) {
        await rpcCall(
          supabaseUrl,
          'service_upsert_user_profile',
          {
            p_user_id: targetUserId,
            p_full_name: fullName || null,
            p_login_name: resolvedLoginDisplay || null,
            p_preferred_lang: preferredLang,
          },
          adminHeaders,
        );
      }

      const assignRpc = await rpcCall(
        supabaseUrl,
        'admin_assign_membership',
        {
          p_user_id: targetUserId,
          p_org_id: orgId,
          p_role: role,
          p_primary_position: primaryPosition,
          p_extra_positions: extraPositions,
          p_max_extra_positions: maxExtraPositions,
          p_max_devices: maxDevices,
          p_account_active: accountActive,
          p_aliya_enabled: aliyaEnabled,
          p_custom_method_name: customMethodName,
          p_grant_days: grantDays,
          p_storage_pack_count: storagePackCount,
        },
        clientHeaders,
      );
      if (!assignRpc.ok) {
        if (created) {
          try { await deleteAuthUserById(supabaseUrl, serviceKey, targetUserId); } catch {}
        }
        return json(400, { error: assignRpc.errMsg || 'assign_membership_failed' });
      }

      return json(200, {
        user_id: targetUserId,
        email: targetEmail,
        login_name: resolvedLoginDisplay || targetEmail,
        full_name: fullName,
        membership_id: assignRpc.data,
        organization_id: orgId,
        role,
        primary_position: primaryPosition,
        extra_positions: extraPositions,
        max_extra_positions: maxExtraPositions,
        max_devices: maxDevices,
        account_active: accountActive,
        aliya_enabled: aliyaEnabled,
        grant_days: grantDays,
        storage_pack_count: storagePackCount,
        created,
        temporary_password: temporaryPassword,
      });
    }

    if (action === 'delete_user') {
      if (!hasAdminPerm('roles')) {
        return json(403, { error: 'super_admin_required' });
      }
      const targetUserId = typeof body?.user_id === 'string' ? body.user_id.trim() : '';
      if (!UUID_RE.test(targetUserId)) {
        return json(400, { error: 'invalid_user_id' });
      }
      if (targetUserId === actorUserId) {
        return json(400, { error: 'cannot_delete_self_in_admin' });
      }

      const privRpc = await rpcCall(
        supabaseUrl,
        'service_is_privileged_admin',
        { p_user_id: targetUserId },
        adminHeaders,
      );
      if (!isSuperAdmin && privRpc.ok && privRpc.data === true) {
        return json(403, { error: 'cannot_modify_privileged_account' });
      }
      if (!isSuperAdmin && managerRegionScope) {
        const reg = await isUserOutsideManagerRegion(supabaseUrl, serviceKey, targetUserId, managerRegionScope);
        if (reg.count > 0 && reg.denied) {
          return json(403, { error: 'region_scope_denied' });
        }
      }

      const purgeOut = await purgeAndDeleteUserAccount(supabaseUrl, serviceKey, targetUserId);
      if (!purgeOut.ok) {
        return json(purgeOut.status, { error: purgeOut.error || 'delete_user_failed' });
      }
      return json(200, {
        deleted: true,
        user_id: targetUserId,
        storage_deleted_count: purgeOut.storage_deleted_count ?? 0,
      });
    }

    if (action === 'reset_password') {
      if (!hasAdminPerm('roles')) {
        return json(403, { error: 'super_admin_required' });
      }
      const rawUserId = typeof body?.user_id === 'string' ? body.user_id.trim() : '';
      const rawEmail = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      const customPassword = typeof body?.password === 'string' ? body.password.trim() : '';
      if (customPassword && customPassword.length < 6) {
        return json(400, { error: 'password_too_short' });
      }

      let target = UUID_RE.test(rawUserId) ? await findAuthUserById(supabaseUrl, serviceKey, rawUserId) : null;
      if (!target && rawEmail) {
        const authUsers = await listAllAuthUsers(supabaseUrl, serviceKey);
        target = authUsers.find((u) => u.email.toLowerCase() === rawEmail) ?? null;
      }
      if (!target) {
        return json(404, { error: 'user_not_found' });
      }
      if (!isSuperAdmin) {
        const privRpc = await rpcCall(
          supabaseUrl,
          'service_is_privileged_admin',
          { p_user_id: target.id },
          adminHeaders,
        );
        if (privRpc.ok && privRpc.data === true) {
          return json(403, { error: 'cannot_modify_privileged_account' });
        }
        if (managerRegionScope) {
          const reg = await isUserOutsideManagerRegion(supabaseUrl, serviceKey, target.id, managerRegionScope);
          const inRegion = reg.count > 0 && !reg.denied;
          if (!inRegion) {
            return json(403, { error: 'region_scope_denied' });
          }
        }
      }
      const nextPassword = customPassword || generateReadablePassword();
      const upd = await updateAuthUserById(supabaseUrl, serviceKey, target.id, {
        password: nextPassword,
        email_confirm: true,
      });
      if (!upd.ok) {
        return json(400, { error: upd.error || 'reset_password_failed' });
      }
      return json(200, {
        user_id: target.id,
        email: target.email,
        temporary_password: nextPassword,
      });
    }

    return json(400, { error: 'unsupported_action' });
  } catch (err) {
    return json(500, { error: err instanceof Error ? err.message : 'internal_error' });
  }
});
