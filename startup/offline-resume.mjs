// Resume only a previously verified personal entitlement for this same account,
// school and cabinet. This does not create an account or authorize a new PC.
import { readCachedLicenseForUser, evaluateLicenseState } from '../shared/license-guard.mjs';

export function mayResumeOffline({ orgId, userId, cabinetId, storage, now = Date.now() }) {
  if (!orgId || !userId || !cabinetId || !storage) return false;
  try {
    const record = readCachedLicenseForUser(orgId, userId, storage, now, true);
    if (!record?.strict_personal || !record.configured || record.owner_user_id !== userId || record.organization_id !== orgId) return false;
    if (!record.primary_position && !record.role) return false;
    return evaluateLicenseState({ ...record, is_super_admin: false }, now, cabinetId).allowed === true;
  } catch { return false; }
}
