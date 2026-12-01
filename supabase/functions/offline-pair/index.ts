// Authenticated, one-device offline enrolment. Uses existing membership,
// personal-subscription and device-claim RPCs; no schema/service-role change.
import { createClient } from 'npm:@supabase/supabase-js@2.100.1';

const ORIGIN = 'https://smartmaktabtj.github.io';
const REQUEST_FORMAT = 'smartmaktab-offline-pair-request-v1';
const GRANT_FORMAT = 'smartmaktab-offline-grant-v1';
const DOMAIN = new TextEncoder().encode('SmartMaktab offline authorization v1\0');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;
const POSITION = /^(school|office|raesat)-[a-z0-9-]{2,80}$/;
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const b64url = (bytes: Uint8Array) => b64(bytes).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const unb64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const json = (status: number, body: Record<string, unknown>, origin = ORIGIN) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, apikey, content-type', 'access-control-allow-methods': 'POST, OPTIONS', 'vary': 'Origin' },
});
async function sha256(bytes: Uint8Array) { return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)); }
function canonical(payload: Record<string, unknown>) {
  const fields = ['format','grantId','requestId','challengeNonce','userId','organizationId','membershipId','cabinetId','primaryPosition','deviceId','devicePublicKey','dataEncryptionPublicKey','issuedAt','expiresAt','subscriptionStatus'];
  return new TextEncoder().encode(JSON.stringify(Object.fromEntries(fields.map(k => [k, payload[k]]))));
}
async function sign(payload: Record<string, unknown>) {
  const privateEncoded = Deno.env.get('OFFLINE_GRANT_SIGNING_PRIVATE_KEY_BASE64') || '';
  const publicEncoded = Deno.env.get('OFFLINE_GRANT_SIGNING_PUBLIC_KEY_BASE64') || '';
  if (!privateEncoded || !publicEncoded || privateEncoded.length > 4096 || publicEncoded.length > 2048) throw new Error('signing_not_configured');
  const privateKey = await crypto.subtle.importKey('pkcs8', unb64(privateEncoded), { name: 'Ed25519' }, false, ['sign']);
  const publicDer = unb64(publicEncoded);
  const publicKey = await crypto.subtle.importKey('spki', publicDer, { name: 'Ed25519' }, false, ['verify']);
  const keyId = [...await sha256(publicDer)].map(x => x.toString(16).padStart(2,'0')).join('');
  const payloadBytes = canonical(payload);
  const signed = new Uint8Array(DOMAIN.length + 32); signed.set(DOMAIN);
  signed.set(await sha256(payloadBytes), DOMAIN.length);
  const signature = new Uint8Array(await crypto.subtle.sign('Ed25519', privateKey, signed));
  if (!await crypto.subtle.verify('Ed25519', publicKey, signature, signed)) throw new Error('signing_key_mismatch');
  return { format: GRANT_FORMAT, keyId, payload: b64url(payloadBytes), signature: b64(signature) };
}
async function parseRequest(value: unknown, now: number) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_pair_request');
  const r = value as Record<string, unknown>;
  const names = Object.keys(r).sort().join(',');
  if (names !== 'challengeNonce,confirmationCode,createdAt,dataEncryptionPublicKey,deviceId,deviceLabel,devicePublicKey,expiresAt,format,requestId' ||
      r.format !== REQUEST_FORMAT || typeof r.requestId !== 'string' || !UUID.test(r.requestId) || typeof r.deviceId !== 'string' || !SHA256.test(r.deviceId) ||
      typeof r.challengeNonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(r.challengeNonce) || typeof r.devicePublicKey !== 'string' || r.devicePublicKey.length > 1024 ||
      typeof r.dataEncryptionPublicKey !== 'string' || r.dataEncryptionPublicKey.length > 2048 || typeof r.deviceLabel !== 'string' || r.deviceLabel.length > 80 ||
      typeof r.confirmationCode !== 'string' || !/^[A-F0-9]{8}$/.test(r.confirmationCode) || typeof r.createdAt !== 'string' || typeof r.expiresAt !== 'string') throw new Error('invalid_pair_request');
  const created = Date.parse(r.createdAt), expires = Date.parse(r.expiresAt);
  if (!Number.isFinite(created) || !Number.isFinite(expires) || new Date(created).toISOString() !== r.createdAt || new Date(expires).toISOString() !== r.expiresAt ||
      now < created - 30000 || now >= expires || expires <= created || expires - created > 15 * 60 * 1000) throw new Error('pair_request_expired');
  const pub = unb64(r.devicePublicKey), enc = unb64(r.dataEncryptionPublicKey);
  if (b64(pub) !== r.devicePublicKey || b64(enc) !== r.dataEncryptionPublicKey) throw new Error('invalid_pair_request');
  const fingerprint = [...await sha256(pub)].map(x => x.toString(16).padStart(2,'0')).join('');
  const confirmation = [...await sha256(new Uint8Array([...pub, ...new TextEncoder().encode(r.requestId)]))].map(x => x.toString(16).padStart(2,'0')).join('').slice(0,8).toUpperCase();
  if (fingerprint !== r.deviceId || confirmation !== r.confirmationCode) throw new Error('invalid_pair_request');
  const ed = await crypto.subtle.importKey('spki', pub, { name: 'Ed25519' }, false, ['verify']);
  const rsa = await crypto.subtle.importKey('spki', enc, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  if (ed.algorithm.name !== 'Ed25519' || (rsa.algorithm as RsaHashedKeyAlgorithm).modulusLength < 3072) throw new Error('invalid_pair_request');
  return { ...r, publicDer: pub, encryptionDer: enc, created, expires };
}
Deno.serve(async req => {
  const origin = req.headers.get('origin') || '';
  if (origin !== ORIGIN) return json(403, { error: 'origin_denied' }, ORIGIN);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
    'access-control-allow-origin': ORIGIN, 'access-control-allow-headers': 'authorization, apikey, content-type',
    'access-control-allow-methods': 'POST, OPTIONS', 'access-control-max-age': '600', 'vary': 'Origin' } });
  if (req.method !== 'POST' || req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json(405, { error: 'method_not_allowed' });
  const auth = req.headers.get('authorization') || '';
  const apiKey = req.headers.get('apikey') || '';
  const url = Deno.env.get('SUPABASE_URL') || '';
  // This is the same public key shipped in shared/cloud-config.mjs, never a service key.
  const publishable = 'sb_publishable_zhMg9NltEYFlGV84PR8sag_pmiaDkIb';
  if (!/^Bearer\s+\S+$/.test(auth) || !url || apiKey !== publishable) return json(401, { error: 'authentication_required' });
  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length < 1 || raw.length > 24_000) return json(413, { error: 'request_too_large' });
    body = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).sort().join(',') !== 'cabinetId,confirmationCode,organizationId,pairRequest') throw new Error('invalid_request');
  } catch { return json(400, { error: 'invalid_request' }); }
  const now = Date.now();
  let pair;
  try { pair = await parseRequest(body.pairRequest, now); } catch (error) { return json(400, { error: error instanceof Error ? error.message : 'invalid_pair_request' }); }
  const cabinetId = body.cabinetId;
  const orgId = body.organizationId;
  if (typeof cabinetId !== 'string' || !POSITION.test(cabinetId) || typeof orgId !== 'string' || !UUID.test(orgId) ||
      typeof body.confirmationCode !== 'string' || body.confirmationCode !== pair.confirmationCode) return json(400, { error: 'pair_confirmation_mismatch' });
  try {
    const client = createClient(url, publishable, { global: { headers: { Authorization: auth } }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data: authData, error: authError } = await client.auth.getUser(auth.slice(7));
    if (authError || !authData.user?.id) return json(401, { error: 'invalid_session' });
    const userId = authData.user.id;
    const { data: ctx, error: ctxError } = await client.rpc('get_my_workspace_context');
    if (ctxError || !ctx || ctx.user_id !== userId || ctx.is_super_admin === true || ctx.is_admin_manager === true) return json(403, { error: 'school_account_required' });
    const membership = (Array.isArray(ctx.memberships) ? ctx.memberships : []).find((m: Record<string, unknown>) => m.organization_id === orgId);
    if (!membership || membership.kind !== 'school' || membership.account_active !== true || membership.verification_status !== 'verified') return json(403, { error: 'verified_school_membership_required' });
    const positions = [membership.primary_position, ...(Array.isArray(membership.extra_positions) ? membership.extra_positions : [])].filter((x): x is string => typeof x === 'string');
    if (!membership.primary_position || !positions.includes(cabinetId)) return json(403, { error: 'position_not_allowed' });
    const { data: license, error: licenseError } = await client.rpc('get_license_status', { p_org_id: orgId });
    if (licenseError || !license || license.strict_personal !== true || license.configured !== true || license.organization_id !== orgId ||
        license.access_allowed !== true || license.test_locked === true || !['active','trial'].includes(license.effective_status) ||
        typeof license.expires_at !== 'string' || !Number.isFinite(Date.parse(license.expires_at)) || Date.now() >= Date.parse(license.expires_at)) return json(403, { error: 'personal_subscription_required' });
    const { data: claim, error: claimError } = await client.rpc('claim_device_session', { p_org_id: orgId, p_device_id: pair.deviceId,
      p_device_label: pair.deviceLabel, p_cabinet_id: cabinetId, p_device_kind: 'desktop' });
    if (claimError || !claim || claim.allowed !== true || claim.verification_status && claim.verification_status !== 'verified') return json(403, { error: claim?.reason || 'device_claim_denied' });
    // Normalize the database timestamp to the nearest representable millisecond.
    // Date parsing truncates sub-millisecond precision, so this can never extend
    // access beyond the exact PostgreSQL subscription end.
    const expiresAtMs = Date.parse(license.expires_at);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) return json(403, { error: 'personal_subscription_expired' });
    const expiresAt = new Date(expiresAtMs).toISOString();
    const payload = {
      format: GRANT_FORMAT, grantId: crypto.randomUUID(), requestId: pair.requestId, challengeNonce: pair.challengeNonce,
      userId, organizationId: orgId, membershipId: membership.membership_id, cabinetId,
      primaryPosition: membership.primary_position, deviceId: pair.deviceId,
      devicePublicKey: b64(pair.publicDer), dataEncryptionPublicKey: b64(pair.encryptionDer), issuedAt: new Date().toISOString(), expiresAt,
      subscriptionStatus: license.effective_status,
    };
    if (typeof payload.membershipId !== 'string' || !UUID.test(payload.membershipId)) return json(403, { error: 'membership_invalid' });
    const signedGrant = await sign(payload);
    return json(200, { grant: signedGrant, personalExpiresAt: expiresAt, serverNow: new Date().toISOString(), deviceKind: 'desktop' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'internal_error';
    const status = ['signing_not_configured','signing_key_mismatch'].includes(message) ? 503 : 500;
    return json(status, { error: status === 503 ? 'offline_pairing_unavailable' : 'pairing_failed' });
  }
});
