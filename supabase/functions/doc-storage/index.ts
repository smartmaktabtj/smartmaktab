const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SbResult {
  ok: boolean;
  status: number;
  data: unknown;
  errMsg: string;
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
  return { ok: res.ok, status: res.status, data, errMsg };
}

async function storageUpload(
  supabaseUrl: string,
  serviceKey: string,
  bucket: string,
  objectPath: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<{ ok: boolean; error: string }> {
  const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
  const headers: Record<string, string> = {
    apikey: serviceKey,
    'Content-Type': contentType,
    'x-upsert': 'true',
  };
  if (serviceKey && !serviceKey.startsWith('sb_secret_') && !serviceKey.startsWith('sb_publishable_')) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }
  const res = await fetch(`${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`, {
    method: 'POST',
    headers,
    body: bytes as unknown as BodyInit,
  });
  if (res.ok) return { ok: true, error: '' };
  const errJson = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return {
    ok: false,
    error: String(errJson?.message || errJson?.error || `storage_upload_failed_${res.status}`),
  };
}

async function storageDownload(
  supabaseUrl: string,
  serviceKey: string,
  bucket: string,
  objectPath: string,
): Promise<{ ok: boolean; bytes: Uint8Array | null; error: string }> {
  const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
  const headers: Record<string, string> = { apikey: serviceKey };
  if (serviceKey && !serviceKey.startsWith('sb_secret_') && !serviceKey.startsWith('sb_publishable_')) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }
  const res = await fetch(`${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`, {
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return {
      ok: false,
      bytes: null,
      error: String(errJson?.message || errJson?.error || `storage_download_failed_${res.status}`),
    };
  }
  return { ok: true, bytes: new Uint8Array(await res.arrayBuffer()), error: '' };
}

async function storageList(
  supabaseUrl: string,
  serviceKey: string,
  bucket: string,
  prefix: string,
): Promise<Array<{ name?: string }>> {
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
  return res.ok && Array.isArray(res.data) ? (res.data as Array<{ name?: string }>) : [];
}

async function storageRemove(
  supabaseUrl: string,
  serviceKey: string,
  bucket: string,
  prefixes: string[],
): Promise<void> {
  if (!prefixes.length) return;
  await sbFetch(`${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}`, {
    method: 'DELETE',
    headers: serviceHeaders(serviceKey),
    body: JSON.stringify({ prefixes }),
  });
}

function b64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function isSafeStoragePath(path: string): boolean {
  return Boolean(path) && !path.includes('..') && !path.startsWith('/') && path.length <= 400;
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

    const ctxRes = await sbFetch(`${supabaseUrl}/rest/v1/rpc/get_my_workspace_context`, {
      method: 'POST',
      headers: clientHeaders,
      body: '{}',
    });
    const ctx = ctxRes.data && typeof ctxRes.data === 'object' ? (ctxRes.data as Record<string, unknown>) : null;
    if (!ctxRes.ok || !ctx?.user_id) {
      return json(401, { error: ctxRes.errMsg || 'unauthorized' });
    }

    const userId = String(ctx.user_id);
    const isSuperAdmin = ctx.is_super_admin === true;
    const adminPerms = Array.isArray(ctx.admin_permissions) ? ctx.admin_permissions.map(String) : [];
    const canManageDocs = isSuperAdmin || (ctx.is_admin_manager === true && adminPerms.includes('documents'));
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = typeof body?.action === 'string' ? body.action.trim() : '';

    if (action === 'save_draft') {
      const templateId = typeof body?.template_id === 'string' ? body.template_id.trim() : '';
      const rawFolderId = typeof body?.folder_id === 'string' ? body.folder_id.trim() : '';
      const folderId = rawFolderId ? rawFolderId : null;
      const customTitle = typeof body?.custom_title === 'string' ? body.custom_title.trim().slice(0, 180) : '';
      const gzipB64 = typeof body?.gzip_b64 === 'string' ? body.gzip_b64.trim() : '';
      const sizeBytes = Math.max(0, Number(body?.size_bytes) || 0);

      if (!UUID_RE.test(templateId) || (folderId && !UUID_RE.test(folderId))) {
        return json(400, { error: 'invalid_ids' });
      }
      if (!gzipB64 || gzipB64.length > 700000) {
        return json(400, { error: 'invalid_or_oversized_payload' });
      }

      const tplRes = await sbFetch(
        `${supabaseUrl}/rest/v1/document_templates?select=id,doc_format&id=eq.${encodeURIComponent(templateId)}&limit=1`,
        { method: 'GET', headers: adminHeaders },
      );
      const tplCheck = tplRes.ok && Array.isArray(tplRes.data)
        ? (tplRes.data[0] as { id?: string; doc_format?: string } | undefined)
        : undefined;
      if (!tplCheck) {
        return json(404, { error: 'template_not_found' });
      }
      if (tplCheck.doc_format === 'pdf') {
        return json(400, { error: 'pdf_readonly_cannot_save_draft' });
      }

      const folderFilter = folderId ? `folder_id=eq.${encodeURIComponent(folderId)}` : 'folder_id=is.null';
      const itemRes = await sbFetch(
        `${supabaseUrl}/rest/v1/user_document_items?select=id,has_draft&user_id=eq.${encodeURIComponent(userId)}&template_id=eq.${encodeURIComponent(templateId)}&${folderFilter}&limit=1`,
        { method: 'GET', headers: adminHeaders },
      );
      const existingItem = itemRes.ok && Array.isArray(itemRes.data)
        ? (itemRes.data[0] as { id?: string; has_draft?: boolean } | undefined)
        : undefined;
      const existingHasDraft = Boolean(existingItem?.has_draft);

      const quota = (ctx.document_quota ?? {}) as { drafts_used?: number; drafts_limit?: number };
      if (!existingHasDraft && Number(quota.drafts_used ?? 0) >= Number(quota.drafts_limit ?? 50)) {
        return json(403, { error: 'draft_quota_exceeded', quota });
      }

      const bytes = b64ToBytes(gzipB64);
      if (bytes.byteLength > 524288) {
        return json(400, { error: 'draft_exceeds_512kb_compressed' });
      }

      const objectPath = `${userId}/${folderId || 'root'}/${templateId}.gz`;
      const up = await storageUpload(supabaseUrl, serviceKey, 'doc-drafts-private', objectPath, bytes, 'application/gzip');
      if (!up.ok) {
        return json(500, { error: up.error });
      }

      const rpcRes = await sbFetch(`${supabaseUrl}/rest/v1/rpc/save_user_document_draft`, {
        method: 'POST',
        headers: clientHeaders,
        body: JSON.stringify({
          p_template_id: templateId,
          p_folder_id: folderId,
          p_custom_title: customTitle,
          p_draft_storage_path: objectPath,
          p_draft_gzip_b64: '',
          p_size_bytes: sizeBytes || bytes.byteLength,
        }),
      });
      if (!rpcRes.ok) {
        if (!existingHasDraft) {
          await storageRemove(supabaseUrl, serviceKey, 'doc-drafts-private', [objectPath]).catch(() => {});
        }
        return json(rpcRes.errMsg?.includes('quota') ? 403 : 400, { error: rpcRes.errMsg || 'save_draft_failed' });
      }
      const rpcObj = rpcRes.data && typeof rpcRes.data === 'object' ? (rpcRes.data as Record<string, unknown>) : null;

      return json(200, {
        ok: true,
        storage_path: objectPath,
        item: rpcObj?.item ?? null,
        quota: rpcObj?.quota ?? ctx.document_quota,
      });
    }

    if (action === 'load_draft') {
      const storagePath = typeof body?.storage_path === 'string' ? body.storage_path.trim() : '';
      if (!isSafeStoragePath(storagePath)) {
        return json(400, { error: 'invalid_storage_path' });
      }
      if (!isSuperAdmin && !storagePath.startsWith(`${userId}/`)) {
        return json(403, { error: 'forbidden' });
      }
      const dl = await storageDownload(supabaseUrl, serviceKey, 'doc-drafts-private', storagePath);
      if (!dl.ok || !dl.bytes) {
        return json(404, { error: dl.error || 'draft_not_found' });
      }
      return json(200, { ok: true, gzip_b64: bytesToB64(dl.bytes) });
    }

    if (action === 'delete_draft') {
      const itemId = typeof body?.item_id === 'string' ? body.item_id.trim() : '';
      const storagePath = typeof body?.storage_path === 'string' ? body.storage_path.trim() : '';
      let rpcObj: Record<string, unknown> = {};
      if (UUID_RE.test(itemId)) {
        const rpcRes = await sbFetch(`${supabaseUrl}/rest/v1/rpc/reset_user_document_draft`, {
          method: 'POST',
          headers: clientHeaders,
          body: JSON.stringify({ p_item_id: itemId }),
        });
        if (!rpcRes.ok) return json(400, { error: rpcRes.errMsg || 'reset_draft_failed' });
        if (rpcRes.data && typeof rpcRes.data === 'object') {
          rpcObj = rpcRes.data as Record<string, unknown>;
        }
      }
      if (isSafeStoragePath(storagePath) && (isSuperAdmin || storagePath.startsWith(`${userId}/`))) {
        await storageRemove(supabaseUrl, serviceKey, 'doc-drafts-private', [storagePath]).catch(() => {});
      }
      return json(200, { ok: true, ...rpcObj });
    }

    if (action === 'save_template_blob') {
      if (!canManageDocs) {
        return json(403, { error: 'super_admin_required' });
      }
      const templateId = typeof body?.template_id === 'string' ? body.template_id.trim() : '';
      const version = Math.max(1, Number(body?.version) || 1);
      const gzipB64 = typeof body?.gzip_b64 === 'string' ? body.gzip_b64.trim() : '';
      if (!UUID_RE.test(templateId) || !gzipB64) {
        return json(400, { error: 'invalid_template_blob' });
      }
      const bytes = b64ToBytes(gzipB64);
      if (bytes.byteLength > 5242880) {
        return json(400, { error: 'template_exceeds_5mb' });
      }
      const objectPath = `templates/${templateId}/v${version}.gz`;
      const up = await storageUpload(supabaseUrl, serviceKey, 'doc-templates-private', objectPath, bytes, 'application/gzip');
      if (!up.ok) {
        return json(500, { error: up.error });
      }
      return json(200, { ok: true, storage_path: objectPath, size_bytes: bytes.byteLength });
    }

    if (action === 'load_template_blob') {
      const templateId = typeof body?.template_id === 'string' ? body.template_id.trim() : '';
      if (!UUID_RE.test(templateId)) {
        return json(400, { error: 'invalid_template_id' });
      }
      const tplRes = await sbFetch(
        `${supabaseUrl}/rest/v1/document_templates?select=id,storage_path,status&id=eq.${encodeURIComponent(templateId)}&limit=1`,
        { method: 'GET', headers: clientHeaders },
      );
      const tpl = tplRes.ok && Array.isArray(tplRes.data)
        ? (tplRes.data[0] as { id?: string; storage_path?: string } | undefined)
        : undefined;
      if (!tplRes.ok || !tpl) {
        return json(404, { error: 'template_not_found' });
      }
      const storagePath = typeof body?.storage_path === 'string' && isSafeStoragePath(body.storage_path.trim())
        ? body.storage_path.trim()
        : String(tpl.storage_path || '');
      if (!storagePath || (!canManageDocs && !storagePath.startsWith(`templates/${templateId}/`))) {
        return json(404, { error: 'template_blob_not_found' });
      }
      const dl = await storageDownload(supabaseUrl, serviceKey, 'doc-templates-private', storagePath);
      if (!dl.ok || !dl.bytes) {
        return json(404, { error: dl.error || 'template_blob_missing' });
      }
      return json(200, { ok: true, gzip_b64: bytesToB64(dl.bytes) });
    }

    if (action === 'save_template_pdf') {
      if (!canManageDocs) {
        return json(403, { error: 'super_admin_required' });
      }
      const templateId = typeof body?.template_id === 'string' ? body.template_id.trim() : '';
      const version = Math.max(1, Number(body?.version) || 1);
      const pdfB64 = typeof body?.pdf_b64 === 'string' ? body.pdf_b64.trim() : '';
      if (!UUID_RE.test(templateId) || !pdfB64) {
        return json(400, { error: 'invalid_template_pdf' });
      }
      const bytes = b64ToBytes(pdfB64);
      if (bytes.byteLength < 8 || bytes.byteLength > 15728640) {
        return json(400, { error: 'pdf_exceeds_15mb_or_empty' });
      }
      const isPdfHeader =
        bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
      if (!isPdfHeader) {
        return json(400, { error: 'invalid_pdf_signature' });
      }
      const objectPath = `templates/${templateId}/v${version}.pdf`;
      const up = await storageUpload(supabaseUrl, serviceKey, 'doc-templates-private', objectPath, bytes, 'application/pdf');
      if (!up.ok) {
        return json(500, { error: up.error });
      }
      return json(200, { ok: true, pdf_storage_path: objectPath, size_bytes: bytes.byteLength });
    }

    if (action === 'load_template_pdf') {
      const templateId = typeof body?.template_id === 'string' ? body.template_id.trim() : '';
      if (!UUID_RE.test(templateId)) {
        return json(400, { error: 'invalid_template_id' });
      }
      const tplRes = await sbFetch(
        `${supabaseUrl}/rest/v1/document_templates?select=id,pdf_storage_path,doc_format,status&id=eq.${encodeURIComponent(templateId)}&limit=1`,
        { method: 'GET', headers: clientHeaders },
      );
      const tpl = tplRes.ok && Array.isArray(tplRes.data)
        ? (tplRes.data[0] as { id?: string; pdf_storage_path?: string } | undefined)
        : undefined;
      if (!tplRes.ok || !tpl) {
        return json(404, { error: 'template_not_found' });
      }
      const pdfPath = typeof body?.pdf_storage_path === 'string' && isSafeStoragePath(body.pdf_storage_path.trim())
        ? body.pdf_storage_path.trim()
        : String(tpl.pdf_storage_path || '');
      if (!pdfPath || (!canManageDocs && !pdfPath.startsWith(`templates/${templateId}/`))) {
        return json(404, { error: 'template_pdf_not_found' });
      }
      const dl = await storageDownload(supabaseUrl, serviceKey, 'doc-templates-private', pdfPath);
      if (!dl.ok || !dl.bytes) {
        return json(404, { error: dl.error || 'template_pdf_missing' });
      }
      return json(200, { ok: true, pdf_b64: bytesToB64(dl.bytes), size_bytes: dl.bytes.byteLength });
    }

    if (action === 'delete_template_blob') {
      if (!canManageDocs) {
        return json(403, { error: 'super_admin_required' });
      }
      const templateId = typeof body?.template_id === 'string' ? body.template_id.trim() : '';
      const storagePath = typeof body?.storage_path === 'string' ? body.storage_path.trim() : '';
      const pdfStoragePath = typeof body?.pdf_storage_path === 'string' ? body.pdf_storage_path.trim() : '';
      const explicitPaths = [storagePath, pdfStoragePath].filter((p) => isSafeStoragePath(p));
      if (explicitPaths.length) {
        await storageRemove(supabaseUrl, serviceKey, 'doc-templates-private', explicitPaths).catch(() => {});
      }
      if (UUID_RE.test(templateId)) {
        const list = await storageList(supabaseUrl, serviceKey, 'doc-templates-private', `templates/${templateId}`);
        const paths = list.map((f) => (f?.name ? `templates/${templateId}/${f.name}` : '')).filter(Boolean);
        if (paths.length) {
          await storageRemove(supabaseUrl, serviceKey, 'doc-templates-private', paths).catch(() => {});
        }
      }
      return json(200, { ok: true });
    }

    return json(400, { error: 'unknown_action' });
  } catch (err) {
    return json(500, { error: err instanceof Error ? err.message : 'internal_error' });
  }
});
