import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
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

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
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

async function listAllAuthUsers(adminClient: ReturnType<typeof createClient>) {
  const collected: Array<{
    id: string;
    email: string;
    created_at: string;
    last_sign_in_at: string | null;
    email_confirmed_at: string | null;
    user_metadata?: Record<string, unknown>;
  }> = [];
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    const batch = data?.users ?? [];
    for (const u of batch) {
      collected.push({
        id: u.id,
        email: u.email ?? '',
        created_at: u.created_at ?? '',
        last_sign_in_at: u.last_sign_in_at ?? null,
        email_confirmed_at: u.email_confirmed_at ?? null,
        user_metadata: (u.user_metadata ?? {}) as Record<string, unknown>,
      });
    }
    if (batch.length < 200) break;
  }
  return collected;
}

async function collectUserDraftStoragePaths(
  adminClient: ReturnType<typeof createClient>,
  userId: string,
): Promise<string[]> {
  const paths = new Set<string>();
  try {
    const { data: rootEntries, error } = await adminClient.storage
      .from('doc-drafts-private')
      .list(userId, { limit: 1000 });
    if (error || !Array.isArray(rootEntries)) return [];
    for (const entry of rootEntries) {
      if (!entry?.name) continue;
      if (entry.id) {
        paths.add(`${userId}/${entry.name}`);
      } else {
        const subPrefix = `${userId}/${entry.name}`;
        const { data: subEntries } = await adminClient.storage
          .from('doc-drafts-private')
          .list(subPrefix, { limit: 1000 });
        for (const sub of Array.isArray(subEntries) ? subEntries : []) {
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
  adminClient: ReturnType<typeof createClient>,
  targetUserId: string,
): Promise<{ ok: boolean; status: number; error?: string; storage_deleted_count?: number }> {
  const listedPaths = await collectUserDraftStoragePaths(adminClient, targetUserId);
  const { data: purgeRes, error: purgeErr } = await adminClient.rpc('service_purge_user_account', {
    p_target_user_id: targetUserId,
  });
  if (purgeErr) {
    const msg = purgeErr.message || 'purge_failed';
    const status = msg.includes('cannot_delete_super_admin') ? 403 : 400;
    return { ok: false, status, error: msg };
  }

  const dbDraftPaths = Array.isArray(purgeRes?.draft_storage_paths)
    ? purgeRes.draft_storage_paths.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const allPaths = [...new Set([...listedPaths, ...dbDraftPaths])];
  let storageDeletedCount = 0;
  for (let i = 0; i < allPaths.length; i += 100) {
    const batch = allPaths.slice(i, i + 100);
    if (!batch.length) continue;
    const { error: rmErr } = await adminClient.storage.from('doc-drafts-private').remove(batch);
    if (!rmErr) storageDeletedCount += batch.length;
  }

  const { error: authDelErr } = await adminClient.auth.admin.deleteUser(targetUserId);
  if (authDelErr && !/not\s*found/i.test(authDelErr.message || '')) {
    return { ok: false, status: 400, error: authDelErr.message || 'auth_delete_failed' };
  }

  return { ok: true, status: 200, storage_deleted_count: storageDeletedCount };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json(405, { error: 'method_not_allowed' });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return json(401, { error: 'unauthorized' });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return json(500, { error: 'missing_supabase_env' });
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: ctx, error: ctxError } = await userClient.rpc('get_my_workspace_context');
    if (ctxError || !ctx?.user_id) {
      return json(401, { error: ctxError?.message || 'unauthorized' });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === 'string' ? body.action.trim() : '';

    // -----------------------------------------------------------------------
    // Leadership 'Корбарон' actions (verified hierarchy checked in SQL RPC)
    // -----------------------------------------------------------------------
    if (action === 'manager_reset_password') {
      const targetUserId = typeof body?.user_id === 'string' ? body.user_id.trim() : '';
      const orgId = typeof body?.org_id === 'string' ? body.org_id.trim() : '';
      if (!/^[0-9a-f-]{36}$/i.test(targetUserId) || !/^[0-9a-f-]{36}$/i.test(orgId)) {
        return json(400, { error: 'invalid_user_or_org' });
      }

      const { data: perm, error: permErr } = await adminClient.rpc('service_check_manage_permission', {
        p_actor_id: ctx.user_id,
        p_target_user_id: targetUserId,
        p_org_id: orgId,
      });
      if (permErr) {
        return json(400, { error: permErr.message || 'permission_check_failed' });
      }
      if (!perm?.allowed) {
        return json(403, { error: 'user_management_denied' });
      }

      const tempPassword = generateReadablePassword();
      const { error: updErr } = await adminClient.auth.admin.updateUserById(targetUserId, {
        password: tempPassword,
        email_confirm: true,
      });
      if (updErr) {
        return json(400, { error: updErr.message || 'reset_password_failed' });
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
      if (!/^[0-9a-f-]{36}$/i.test(targetUserId) || !/^[0-9a-f-]{36}$/i.test(orgId)) {
        return json(400, { error: 'invalid_user_or_org' });
      }

      const { data: perm, error: permErr } = await adminClient.rpc('service_check_manage_permission', {
        p_actor_id: ctx.user_id,
        p_target_user_id: targetUserId,
        p_org_id: orgId,
      });
      if (permErr) {
        return json(400, { error: permErr.message || 'permission_check_failed' });
      }
      if (!perm?.allowed) {
        return json(403, { error: 'user_management_denied' });
      }

      const { data: delRes, error: delErr } = await adminClient.rpc('service_delete_managed_membership', {
        p_target_user_id: targetUserId,
        p_org_id: orgId,
      });
      if (delErr) {
        return json(400, { error: delErr.message || 'delete_membership_failed' });
      }

      let deletedAuth = false;
      if (delRes?.should_delete_auth_user) {
        const purgeOut = await purgeAndDeleteUserAccount(adminClient, targetUserId);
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
      const { data: isPriv } = await adminClient.rpc('service_is_privileged_admin', {
        p_user_id: ctx.user_id,
      });
      if (isPriv === true && ctx?.is_admin_manager !== true) {
        return json(403, { error: 'cannot_delete_super_admin' });
      }
      const purgeOut = await purgeAndDeleteUserAccount(adminClient, ctx.user_id);
      if (!purgeOut.ok) {
        return json(purgeOut.status, { error: purgeOut.error || 'delete_my_account_failed' });
      }
      return json(200, {
        deleted: true,
        user_id: ctx.user_id,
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
      const fullName = typeof body?.full_name === 'string' ? body.full_name.trim().slice(0, 160) : '';
      const customPassword = typeof body?.password === 'string' ? body.password.trim() : '';
      const forceResetPassword = body?.reset_password === true;
      const permissions = Array.isArray(body?.permissions)
        ? body.permissions.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0).map((x: string) => x.trim().toLowerCase())
        : [];
      const regionScope = typeof body?.region_scope === 'string' ? body.region_scope.trim().slice(0, 120) : '';
      const isActive = body?.is_active !== false;
      const notes = typeof body?.notes === 'string' ? body.notes.trim().slice(0, 400) : '';

      if (!rawEmail && !/^[0-9a-f-]{36}$/i.test(rawUserId)) {
        return json(400, { error: 'email_or_user_id_required' });
      }
      if (rawIdentifier && !parsedLogin.valid) {
        return json(400, { error: 'invalid_email' });
      }
      if (customPassword && customPassword.length < 6) {
        return json(400, { error: 'password_too_short' });
      }

      const authUsers = await listAllAuthUsers(adminClient);
      let existing = rawUserId ? authUsers.find((u) => u.id === rawUserId) : undefined;
      if (!existing && rawEmail) {
        existing = authUsers.find((u) => u.email.toLowerCase() === rawEmail);
      }

      let targetUserId = existing?.id ?? '';
      let targetEmail = existing?.email ?? rawEmail;
      let created = false;
      let temporaryPassword: string | null = null;

      if (!existing) {
        if (!rawEmail) return json(404, { error: 'user_not_found' });
        temporaryPassword = customPassword || generateReadablePassword();
        const { data: createdData, error: createErr } = await adminClient.auth.admin.createUser({
          email: rawEmail,
          password: temporaryPassword,
          email_confirm: true,
          user_metadata: { full_name: fullName, login_name: loginDisplay },
        });
        if (createErr || !createdData?.user) {
          return json(400, { error: createErr?.message || 'create_user_failed' });
        }
        targetUserId = createdData.user.id;
        targetEmail = createdData.user.email ?? rawEmail;
        created = true;
      } else if (forceResetPassword || customPassword) {
        temporaryPassword = customPassword || generateReadablePassword();
        const { error: updErr } = await adminClient.auth.admin.updateUserById(targetUserId, {
          password: temporaryPassword,
          email_confirm: true,
          ...(fullName ? { user_metadata: { ...(existing.user_metadata ?? {}), full_name: fullName } } : {}),
        });
        if (updErr) {
          return json(400, { error: updErr.message || 'update_password_failed' });
        }
      }

      if (fullName || loginDisplay) {
        await adminClient.rpc('service_upsert_user_profile', {
          p_user_id: targetUserId,
          p_full_name: fullName || null,
          p_login_name: loginDisplay || null,
          p_preferred_lang: 'ru',
        });
      }

      const { error: mgrErr } = await userClient.rpc('admin_upsert_admin_manager', {
        p_user_id: targetUserId,
        p_full_name: fullName,
        p_login_name: loginDisplay || targetEmail,
        p_permissions: permissions,
        p_region_scope: regionScope || null,
        p_is_active: isActive,
        p_notes: notes,
      });
      if (mgrErr) {
        if (created) {
          try { await adminClient.auth.admin.deleteUser(targetUserId); } catch {}
        }
        return json(400, { error: mgrErr.message || 'upsert_manager_failed' });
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
      if (!/^[0-9a-f-]{36}$/i.test(targetUserId)) {
        return json(400, { error: 'invalid_user_id' });
      }
      const { data: removed, error: delErr } = await userClient.rpc('admin_delete_admin_manager', {
        p_user_id: targetUserId,
      });
      if (delErr) {
        return json(400, { error: delErr.message || 'delete_manager_failed' });
      }
      return json(200, { deleted: Boolean(removed), user_id: targetUserId });
    }

    if (action === 'list_users') {
      const canReadUsers = isSuperAdmin || (isAdminManager && adminPerms.some((p) => ['roles', 'verifications', 'orgs', 'licenses', 'payments'].includes(p)));
      if (!canReadUsers) {
        return json(403, { error: 'super_admin_required' });
      }
      const authUsers = await listAllAuthUsers(adminClient);
      const { data: profiles } = await adminClient.rpc('service_list_user_profiles');
      const profileMap = new Map<string, { full_name: string; preferred_lang: string; login_name: string }>();
      for (const p of Array.isArray(profiles) ? profiles : []) {
        profileMap.set(p.user_id, {
          full_name: p.full_name ?? '',
          preferred_lang: p.preferred_lang ?? 'tg',
          login_name: p.login_name ?? '',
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
      const hasExplicitUserId = /^[0-9a-f-]{36}$/i.test(rawUserId);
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
        const { data: accessRole } = await adminClient.rpc('service_lookup_access_role', {
          p_position_code: primaryPosition,
        });
        if (typeof accessRole === 'string' && accessRole) role = accessRole;
      }

      if (!/^[0-9a-f-]{36}$/i.test(orgId) || !VALID_ROLES.has(role)) {
        return json(400, { error: 'invalid_org_or_role' });
      }
      if (!isSuperAdmin && managerRegionScope) {
        const { data: orgRow } = await adminClient
          .from('organizations')
          .select('region_name')
          .eq('id', orgId)
          .maybeSingle();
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

      const authUsers = await listAllAuthUsers(adminClient);
      let existing = hasExplicitUserId
        ? authUsers.find((u) => u.id === rawUserId)
        : undefined;
      if (!existing && rawEmail) {
        existing = authUsers.find((u) => u.email.toLowerCase() === rawEmail);
      }

      if (existing && !isSuperAdmin) {
        const { data: isPriv } = await adminClient.rpc('service_is_privileged_admin', {
          p_user_id: existing.id,
        });
        if (isPriv === true) {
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
        const { data: createdData, error: createErr } = await adminClient.auth.admin.createUser({
          email: rawEmail,
          password: temporaryPassword,
          email_confirm: true,
          user_metadata: { full_name: fullName, login_name: loginDisplay },
        });
        if (createErr || !createdData?.user) {
          return json(400, { error: createErr?.message || 'create_user_failed' });
        }
        targetUserId = createdData.user.id;
        targetEmail = createdData.user.email ?? rawEmail;
        created = true;
      } else if (forceResetPassword || customPassword) {
        temporaryPassword = customPassword || generateReadablePassword();
        const { error: updErr } = await adminClient.auth.admin.updateUserById(targetUserId, {
          password: temporaryPassword,
          email_confirm: true,
          ...(fullName ? { user_metadata: { ...(existing.user_metadata ?? {}), full_name: fullName } } : {}),
        });
        if (updErr) {
          return json(400, { error: updErr.message || 'update_password_failed' });
        }
      }

      const resolvedLoginDisplay = loginDisplay
        || (typeof existing?.user_metadata?.login_name === 'string' ? existing.user_metadata.login_name : '')
        || (targetEmail.endsWith('@login.smartmaktab.tj') ? targetEmail.replace(/@login\.smartmaktab\.tj$/, '') : targetEmail);

      if (fullName || resolvedLoginDisplay) {
        await adminClient.rpc('service_upsert_user_profile', {
          p_user_id: targetUserId,
          p_full_name: fullName || null,
          p_login_name: resolvedLoginDisplay || null,
          p_preferred_lang: preferredLang,
        });
      }

      const { data: membershipId, error: rpcErr } = await userClient.rpc('admin_assign_membership', {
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
      });
      if (rpcErr) {
        if (created) {
          try { await adminClient.auth.admin.deleteUser(targetUserId); } catch {}
        }
        return json(400, { error: rpcErr.message || 'assign_membership_failed' });
      }

      return json(200, {
        user_id: targetUserId,
        email: targetEmail,
        login_name: resolvedLoginDisplay || targetEmail,
        full_name: fullName,
        membership_id: membershipId,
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
      if (!/^[0-9a-f-]{36}$/i.test(targetUserId)) {
        return json(400, { error: 'invalid_user_id' });
      }
      if (targetUserId === ctx.user_id) {
        return json(400, { error: 'cannot_delete_self_in_admin' });
      }

      const { data: isPriv } = await adminClient.rpc('service_is_privileged_admin', {
        p_user_id: targetUserId,
      });
      if (!isSuperAdmin && isPriv === true) {
        return json(403, { error: 'cannot_modify_privileged_account' });
      }
      if (!isSuperAdmin && managerRegionScope) {
        const { data: memOrgs } = await adminClient
          .from('school_memberships')
          .select('organization_id, organizations!inner(region_name)')
          .eq('user_id', targetUserId);
        const rows = Array.isArray(memOrgs) ? memOrgs : [];
        if (rows.length > 0 && rows.some((r: Record<string, unknown>) => {
          const org = r.organizations as { region_name?: string } | undefined;
          return String(org?.region_name || '').trim().toLowerCase() !== managerRegionScope;
        })) {
          return json(403, { error: 'region_scope_denied' });
        }
      }

      const purgeOut = await purgeAndDeleteUserAccount(adminClient, targetUserId);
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
      const authUsers = await listAllAuthUsers(adminClient);
      const target = rawUserId
        ? authUsers.find((u) => u.id === rawUserId)
        : rawEmail
          ? authUsers.find((u) => u.email.toLowerCase() === rawEmail)
          : undefined;
      if (!target) {
        return json(404, { error: 'user_not_found' });
      }
      if (!isSuperAdmin) {
        const { data: isPriv } = await adminClient.rpc('service_is_privileged_admin', {
          p_user_id: target.id,
        });
        if (isPriv === true) {
          return json(403, { error: 'cannot_modify_privileged_account' });
        }
        if (managerRegionScope) {
          const { data: memOrgs } = await adminClient
            .from('school_memberships')
            .select('organization_id, organizations!inner(region_name)')
            .eq('user_id', target.id);
          const inRegion = (Array.isArray(memOrgs) ? memOrgs : []).some((r: Record<string, unknown>) => {
            const org = r.organizations as { region_name?: string } | undefined;
            return String(org?.region_name || '').trim().toLowerCase() === managerRegionScope;
          });
          if (!inRegion) {
            return json(403, { error: 'region_scope_denied' });
          }
        }
      }
      const nextPassword = customPassword || generateReadablePassword();
      const { error: updErr } = await adminClient.auth.admin.updateUserById(target.id, {
        password: nextPassword,
        email_confirm: true,
      });
      if (updErr) {
        return json(400, { error: updErr.message || 'reset_password_failed' });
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
