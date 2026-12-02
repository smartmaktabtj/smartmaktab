import { validateOfflinePairRequest } from '../../../shared/offline-pair-request.mjs';
import { assertOfflineDeviceClaim, assertOfflineMemberScope, assertPersonalOfflineSubscription, resolveOfflineReplayGrant } from '../../../shared/offline-grant-policy.mjs';
// Authenticated, one-device offline enrolment. Uses existing membership,
// personal-subscription and device-claim RPCs plus a private service-role replay guard.
import { createClient } from 'npm:@supabase/supabase-js@2.100.1';

const ORIGIN = 'https://smartmaktabtj.github.io';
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
async function verifySignedGrant(envelope: unknown) {
  const candidate = envelope as Record<string, unknown>;
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) || Object.keys(candidate).sort().join(',') !== 'format,keyId,payload,signature' ||
      candidate.format !== GRANT_FORMAT || typeof candidate.keyId !== 'string' || !SHA256.test(candidate.keyId) ||
      typeof candidate.payload !== 'string' || !/^[A-Za-z0-9_-]+$/.test(candidate.payload) || typeof candidate.signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(candidate.signature)) throw new Error('request_replay_guard_unavailable');
  const publicEncoded = Deno.env.get('OFFLINE_GRANT_SIGNING_PUBLIC_KEY_BASE64') || '';
  if (!publicEncoded) throw new Error('signing_not_configured');
  const publicDer = unb64(publicEncoded);
  const publicKey = await crypto.subtle.importKey('spki', publicDer, { name: 'Ed25519' }, false, ['verify']);
  const expectedKeyId = [...await sha256(publicDer)].map(x => x.toString(16).padStart(2,'0')).join('');
  if (candidate.keyId !== expectedKeyId) throw new Error('request_replay_guard_unavailable');
  const encodedPayload = candidate.payload.replace(/-/g, '+').replace(/_/g, '/');
  const payloadBytes = unb64(encodedPayload + '='.repeat((4 - encodedPayload.length % 4) % 4));
  const payload = JSON.parse(new TextDecoder().decode(payloadBytes)) as Record<string, unknown>;
  const canonicalBytes = canonical(payload);
  if (canonicalBytes.length !== payloadBytes.length || canonicalBytes.some((v, i) => v !== payloadBytes[i])) throw new Error('request_replay_guard_unavailable');
  const signature = unb64(candidate.signature);
  const signed = new Uint8Array(DOMAIN.length + 32); signed.set(DOMAIN); signed.set(await sha256(payloadBytes), DOMAIN.length);
  if (signature.length !== 64 || !await crypto.subtle.verify('Ed25519', publicKey, signature, signed)) throw new Error('request_replay_guard_unavailable');
  return payload;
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
  const request = await validateOfflinePairRequest(value, now) as Record<string, unknown>;
  const publicDer = unb64(request.devicePublicKey as string);
  const encryptionDer = unb64(request.dataEncryptionPublicKey as string);
  return { ...request, publicDer, encryptionDer, created: Date.parse(request.createdAt as string), expires: Date.parse(request.expiresAt as string) };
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
    if (ctxError || !ctx) return json(403, { error: 'school_account_required' });
    let membership: Record<string, any>;
    try { membership = assertOfflineMemberScope({ userId, context: ctx, organizationId: orgId, cabinetId }); }
    catch (error) { return json(403, { error: (error as Error).message }); }
    const { data: license, error: licenseError } = await client.rpc('get_license_status', { p_org_id: orgId });
    if (licenseError) return json(403, { error: 'personal_subscription_required' });
    let subscription: { expiresAtMs: number; subscriptionStatus: string };
    try { subscription = assertPersonalOfflineSubscription(license, orgId, Date.now()); }
    catch (error) {
      const reason = (error as Error).message;
      return json(403, { error: reason === 'personal_subscription_expired' ? reason : 'personal_subscription_required' });
    }
    // Normalize the database timestamp to the nearest representable millisecond.
    // Date parsing truncates sub-millisecond precision, so this can never extend
    // access beyond the exact PostgreSQL subscription end.
    const expiresAt = new Date(subscription.expiresAtMs).toISOString();
    const payload = {
      format: GRANT_FORMAT, grantId: crypto.randomUUID(), requestId: pair.requestId, challengeNonce: pair.challengeNonce,
      userId, organizationId: orgId, membershipId: membership.membership_id, cabinetId,
      primaryPosition: membership.primary_position, deviceId: pair.deviceId,
      devicePublicKey: b64(pair.publicDer), dataEncryptionPublicKey: b64(pair.encryptionDer), issuedAt: new Date().toISOString(), expiresAt,
      subscriptionStatus: license.effective_status,
    };
    if (typeof payload.membershipId !== 'string' || !UUID.test(payload.membershipId)) return json(403, { error: 'membership_invalid' });
    const signedGrant = await sign(payload);
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (!serviceRoleKey) return json(503, { error: 'offline_pairing_unavailable' });
    const { data: claim, error: claimError } = await client.rpc('claim_device_session', { p_org_id: orgId, p_device_id: pair.deviceId,
      p_device_label: pair.deviceLabel, p_cabinet_id: cabinetId, p_device_kind: 'desktop' });
    if (claimError) return json(403, { error: 'device_claim_denied' });
    try { assertOfflineDeviceClaim(claim); }
    catch (error) { return json(403, { error: (error as Error).message }); }
    // Reserve the signed PC request exactly once using a private service-role RPC.
    // The bearer token and this key are never included in the grant or USB files.
    const serviceClient = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data: replayResult, error: consumeError } = await serviceClient.rpc('consume_offline_pair_request', {
      p_request_id: pair.requestId, p_device_id: pair.deviceId, p_user_id: userId, p_organization_id: orgId,
      p_expires_at: pair.expiresAt, p_grant_envelope: signedGrant,
    });
    const recoveredGrant = resolveOfflineReplayGrant(replayResult, consumeError);
    if (!recoveredGrant) return json(409, { error: 'pair_request_already_used' });
    let recoveredClaims: Record<string, unknown>;
    try { recoveredClaims = await verifySignedGrant(recoveredGrant); }
    catch { throw new Error('request_replay_guard_unavailable'); }
    if (recoveredClaims.requestId !== pair.requestId || recoveredClaims.challengeNonce !== pair.challengeNonce || recoveredClaims.userId !== userId ||
        recoveredClaims.organizationId !== orgId || recoveredClaims.cabinetId !== cabinetId || recoveredClaims.deviceId !== pair.deviceId ||
        recoveredClaims.devicePublicKey !== b64(pair.publicDer) || recoveredClaims.dataEncryptionPublicKey !== b64(pair.encryptionDer) || typeof recoveredClaims.expiresAt !== 'string') {
      throw new Error('request_replay_guard_unavailable');
    }
    const recoveredExpiry = Date.parse(recoveredClaims.expiresAt);
    if (!Number.isFinite(recoveredExpiry) || new Date(recoveredExpiry).toISOString() !== recoveredClaims.expiresAt) throw new Error('request_replay_guard_unavailable');
    if (Date.now() >= recoveredExpiry) return json(409, { error: 'pair_request_already_used' });
    return json(200, { grant: recoveredGrant, personalExpiresAt: recoveredClaims.expiresAt, serverNow: new Date().toISOString(), deviceKind: 'desktop' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'internal_error';
    const status = ['signing_not_configured','signing_key_mismatch','request_replay_guard_unavailable'].includes(message) ? 503 : 500;
    return json(status, { error: status === 503 ? 'offline_pairing_unavailable' : 'pairing_failed' });
  }
});
