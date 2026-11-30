import { getCloudConfig } from './cloud-config.mjs';

export const OFFICIAL_RECIPIENT_LAST9 = '907972295';
export const OFFICIAL_RECIPIENT_ACCOUNT = '992907972295';

export const DEFAULT_PAYMENT_TARIFF = Object.freeze({
  code: 'trial_10',
  priceTjs: 10,
  durationDays: 30,
  recipientPhone: '+992 907972295',
  recipientAccount: OFFICIAL_RECIPIENT_ACCOUNT,
  providers: Object.freeze(['amonat', 'dcity']),
});

export function normalizeRecipientAccount(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 9) return `992${digits}`;
  if (digits.length >= 10 && digits.length <= 15) return digits;
  return null;
}

export function isOfficialRecipientAccount(raw, expectedLast9 = OFFICIAL_RECIPIENT_LAST9) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 9) return false;
  return digits.slice(-9) === String(expectedLast9 || OFFICIAL_RECIPIENT_LAST9).replace(/\D/g, '').slice(-9);
}

export async function hashReceiptBytes(bytes) {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', input);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export const sha256Hex = hashReceiptBytes;

export function parseReceiptDate(text) {
  const clean = String(text || '');
  const dmyTime =
    clean.match(
      /(?:Дата(?:\s+и\s+время|\s+операции)?|Сана|Время(?:\s+операции)?)\s*[:=-]?\s*(\d{2})[./-](\d{2})[./-](20\d{2})(?:\s+(?:Время(?:\s+операции)?\s*[:=-]?\s*)?(\d{1,2}):(\d{2})(?::(\d{2}))?)?/i,
    ) || clean.match(/\b(\d{2})[./-](\d{2})[./-](20\d{2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\b/);
  if (dmyTime) {
    const [, dd, mm, yyyy, hh, min, sec] = dmyTime;
    const mNum = Number(mm);
    const dNum = Number(dd);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      if (hh !== undefined && min !== undefined) {
        return `${yyyy}-${mm}-${dd}T${String(hh).padStart(2, '0')}:${min}:${String(sec || '00').padStart(2, '0')}+05:00`;
      }
      return `${yyyy}-${mm}-${dd}T12:00:00+05:00`;
    }
  }
  const isoTime = clean.match(/\b(20\d{2})-(\d{2})-(\d{2})[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (isoTime) {
    const [, yyyy, mm, dd, hh, min, sec] = isoTime;
    return `${yyyy}-${mm}-${dd}T${String(hh).padStart(2, '0')}:${min}:${String(sec || '00').padStart(2, '0')}+05:00`;
  }
  return null;
}

export function parseReceiptText(text) {
  const rawStr = String(text || '');
  const normalized = rawStr.replace(/\s+/g, ' ').trim();

  // Bank/provider detection (check Amonatbonk / AMO*** / Счет зачисления+списания first because transfers to DC Wallet include "DC Кошелек").
  let detectedProvider = null;
  if (
    /амонатбонк|амонат|\bamo\*+|(?:сч[её]т\s+зачисления[\s\S]*сч[её]т\s+списания)/iu.test(normalized)
  ) {
    detectedProvider = 'amonat';
  } else if (
    /душанбе\s+сити|dushanbe\s+city|510022404|\bdc\s+city\b|\bdc\s+cry\b|dc\s*\(по\s+номеру|dc\s+next/iu.test(
      normalized,
    )
  ) {
    detectedProvider = 'dcity';
  } else if (/алиф|alif/iu.test(normalized)) detectedProvider = 'alif';
  else if (/эсхата|eskhata/iu.test(normalized)) detectedProvider = 'eskhata';
  else if (/спитамен|spitamen/iu.test(normalized)) detectedProvider = 'spitamen';

  // Primary amount extraction prefers explicit operation/debit labels before falling back to currency tokens.
  const labeledAmount = normalized.match(
    /(?:сумма\s+операции|сумма\s+списания|сумма\s+перевода|сумма\s+оплаты|сумма\s+платежа|сумма|мабла[ғг][а-яёӣӯқҳҷғ]*)\s*:+\s*(\d{1,6}(?:[.,]\d{1,2})?)/iu,
  );
  const currencyMatches = [...normalized.matchAll(/(\d{1,6}(?:[.,]\d{1,2})?)\s*(?:сомон[иӣ]?|tjs|смн|с\.|руб|usd)/giu)];
  const amounts = currencyMatches.map(m => Number(m[1].replace(',', '.'))).filter(n => Number.isFinite(n) && n > 0);
  const labeledValue = labeledAmount ? Number(labeledAmount[1].replace(',', '.')) : null;
  const detectedAmount =
    Number.isFinite(labeledValue) && labeledValue > 0 ? labeledValue : amounts.length ? Math.max(...amounts) : null;

  const dateMatch = normalized.match(/\b(\d{2}[./-]\d{2}[./-]20\d{2})\b/);
  const timeMatch = normalized.match(/\b([012]?\d:[0-5]\d(?::[0-5]\d)?)\b/);

  // Prefer explicit transaction number before fallback Чек № / Nº
  const txPrimary = normalized.match(
    /(?:номер\s+транзакции|номер\s+операции|id\s+операции|код\s+операции|рақами\s+транзаксия|рақами\s+амалиёт)[\s:#№º-]*([a-z0-9-]{5,32})/iu,
  );
  const txSecondary = normalized.match(
    /(?:чек\s*[№º]?|trx|tx|id|квитанц[а-яё]*|рақам[а-яёӣӯқҳҷғ]*|операц[а-яё]*)[\s:#№º-]*([a-z0-9-]{5,32})/iu,
  );
  const detectedReference = txPrimary?.[1] || txSecondary?.[1] || null;

  const recipientPrimary = normalized.match(
    /(?:сч[её]т\s+получателя|сч[её]т\s+зачисления|кошел[её]к\s+получателя|телефон\s+получателя|получатель|абонент|ҳисоби\s+гиранда|қабулкунанда|гиранда)\s*[:=-]+\s*(\+?[\d\s()-]{9,20})/iu,
  );
  const recipientSecondary = !recipientPrimary
    ? normalized.match(/(?:на\s+номер|реквизит[а-яё]*)\s*[:=-]+\s*(\+?[\d\s()-]{9,20})/iu)
    : null;
  const explicitTarget = normalized.replace(/[\s()-]/g, '').match(/(?:992)?(907972295)/);
  const labeledRecipClean = normalizeRecipientAccount(recipientPrimary?.[1] || recipientSecondary?.[1] || '');
  const detectedRecipient = labeledRecipClean || (explicitTarget ? `992${explicitTarget[1]}` : null);
  const isOfficialRecipient = isOfficialRecipientAccount(detectedRecipient);

  const senderMatch = rawStr.match(
    /(?:сч[её]т\s+отправителя|сч[её]т\s+списания|кошел[её]к\s+отправителя|карта\s+списания|телефон\s+отправителя|отправитель|плательщик|с\s+карты|аз\s+ҳисоби|рақами\s+фиристанда)\s*[:=-]+\s*([^\r\n]{4,48})/iu,
  );
  const senderAccount = senderMatch ? senderMatch[1].trim().slice(0, 64) : null;

  const cardMatch = normalized.match(/(?:\*{2,4}|x{2,4}|•{2,4})\s*(?:amo\*{2,4}\s*)?(\d{4})/i);
  const hasRejectWord =
    /(?:в\s+ожидани[ия]|ожидани[ея]|в\s+обработк[еи]|обрабатывается|отказ|ошибка|отклонен[оа]?|отменен[оа]?|не\s+выполнен|не\s+исполнен|неуспешн|рад\s+шуд|хатогӣ|дар\s+интизор|pending|failed|rejected|declined)/iu.test(
      normalized,
    );

  // Strict DC City status rule: bottom status MUST explicitly be "Статус: Успешный".
  const dcityStatusMatch = normalized.match(/статус\s*:+\s*([а-яёa-z0-9_-]+(?:\s+[а-яёa-z0-9_-]+)?)/iu);
  const dcityStatusRaw = dcityStatusMatch ? dcityStatusMatch[1].trim() : '';
  const dcityStatusSuccess = Boolean(
    dcityStatusRaw && /^успешн(?:ый|о)(?![а-яёa-z0-9_])/iu.test(dcityStatusRaw),
  );

  let statusConfirmed = false;
  let statusRejectReason = null;
  if (hasRejectWord) {
    statusConfirmed = false;
    statusRejectReason = detectedProvider === 'dcity' ? 'dcity_status_not_successful' : 'status_not_successful';
  } else if (detectedProvider === 'dcity') {
    statusConfirmed = dcityStatusSuccess;
    if (!statusConfirmed) statusRejectReason = 'dcity_status_not_successful';
  } else if (detectedProvider === 'amonat') {
    statusConfirmed =
      /(?:(?<![а-яёa-z0-9_])исполнен[ао]?(?![а-яёa-z0-9_])|успешн[а-яё]*\s+выполнен[а-яё]*|статус\s*:+\s*успешн[а-яё]*)/iu.test(
        normalized,
      );
    if (!statusConfirmed) statusRejectReason = 'status_not_successful';
  } else {
    const hasExplicitSuccess =
      /(?:успешн[а-яё]*|операция\s+выполнена|(?<![а-яёa-z0-9_])исполнен[ао]?(?![а-яёa-z0-9_])|выполнен[а-яё]*|проведен[а-яё]*|оплачен[а-яё]*|муваффақ[а-яёӣӯқҳҷғ]*|иҷро\s+шуд|бомуваффақият)/iu.test(
        normalized,
      );
    statusConfirmed = hasExplicitSuccess;
    if (!statusConfirmed) statusRejectReason = 'status_not_successful';
  }
  const receiptPaidAt = parseReceiptDate(rawStr);

  return {
    normalized,
    amounts,
    detectedProvider,
    detectedAmount,
    detectedDate: dateMatch ? dateMatch[1] : null,
    detectedTime: timeMatch ? timeMatch[1] : null,
    detectedReference,
    detectedRecipient,
    isOfficialRecipient,
    senderAccount,
    receiptPaidAt,
    cardLast4: cardMatch ? cardMatch[1] : null,
    statusText: dcityStatusRaw || null,
    statusConfirmed,
    statusRejectReason,
  };
}

export async function runClientOcr(fileOrBlob, recognizeFn = null) {
  if (typeof recognizeFn === 'function') {
    const out = await recognizeFn(fileOrBlob);
    return {
      text: String(out?.text || out?.data?.text || '').trim(),
      confidence:
        typeof out?.confidence === 'number'
          ? out.confidence
          : typeof out?.data?.confidence === 'number'
            ? out.data.confidence
            : null,
    };
  }
  if (globalThis.Tesseract?.recognize) {
    const res = await globalThis.Tesseract.recognize(fileOrBlob, 'rus+eng');
    return {
      text: String(res?.data?.text || '').trim(),
      confidence: typeof res?.data?.confidence === 'number' ? res.data.confidence : null,
    };
  }
  return { text: '', confidence: null };
}

export function bytesToDataUrl(bytes, mimeType = 'image/jpeg') {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    binary += String.fromCharCode(...u8.subarray(i, i + chunk));
  }
  const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(u8).toString('base64');
  return `data:${mimeType || 'image/jpeg'};base64,${b64}`;
}

export async function compressReceiptImageFile(file) {
  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const mime = String(file.type || '').toLowerCase();
  const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  const rawDataUrl = bytesToDataUrl(rawBytes, isPdf ? 'application/pdf' : mime || 'image/jpeg');

  if (isPdf || typeof document === 'undefined' || !mime.startsWith('image/')) {
    return {
      bytes: rawBytes,
      ocrDataUrl: rawDataUrl.length <= 1_300_000 ? rawDataUrl : '',
      previewDataUrl: !isPdf && rawDataUrl.length <= 360_000 ? rawDataUrl : '',
    };
  }

  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = err => reject(err);
      el.src = rawDataUrl;
    });
    const srcW = Number(img.naturalWidth || img.width || 0);
    const srcH = Number(img.naturalHeight || img.height || 0);
    if (!srcW || !srcH) {
      return {
        bytes: rawBytes,
        ocrDataUrl: rawDataUrl.length <= 1_300_000 ? rawDataUrl : '',
        previewDataUrl: rawDataUrl.length <= 360_000 ? rawDataUrl : '',
      };
    }

    const renderScaled = (maxEdge, quality, mimeOut = 'image/jpeg') => {
      const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
      const w = Math.max(1, Math.round(srcW * scale));
      const h = Math.max(1, Math.round(srcH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return rawDataUrl;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const encoded = canvas.toDataURL(mimeOut, quality);
      if (mimeOut === 'image/webp' && !encoded.startsWith('data:image/webp')) {
        return canvas.toDataURL('image/jpeg', quality);
      }
      return encoded;
    };

    let ocrDataUrl = renderScaled(1400, 0.84, 'image/jpeg');
    if (ocrDataUrl.length > 900_000) ocrDataUrl = renderScaled(1150, 0.74, 'image/jpeg');
    if (ocrDataUrl.length > 900_000) ocrDataUrl = renderScaled(960, 0.65, 'image/jpeg');

    // Convert stored receipt preview to lightweight WebP (~25-65 KB, fallback compact JPEG)
    let previewDataUrl = renderScaled(880, 0.62, 'image/webp');
    if (previewDataUrl.length > 180_000) previewDataUrl = renderScaled(740, 0.54, 'image/webp');
    if (previewDataUrl.length > 180_000) previewDataUrl = renderScaled(640, 0.50, 'image/jpeg');

    return { bytes: rawBytes, ocrDataUrl, previewDataUrl };
  } catch {
    return {
      bytes: rawBytes,
      ocrDataUrl: rawDataUrl.length <= 1_300_000 ? rawDataUrl : '',
      previewDataUrl: rawDataUrl.length <= 360_000 ? rawDataUrl : '',
    };
  }
}

export async function submitReceiptForVerification({
  accessToken,
  client = null,
  organizationId,
  bytes,
  imageBase64 = '',
  previewImageData = '',
  providerCode = 'manual',
  amountDeclared = null,
  currency = 'TJS',
  ocrText = '',
  ocrConfidence = null,
  planCode = DEFAULT_PAYMENT_TARIFF.code,
  primaryPosition = null,
  extraPositions = [],
  includeAliya = false,
  storagePackCount = 0,
  months = 1,
  config = getCloudConfig(),
  fetchImpl = globalThis.fetch,
}) {
  const token = accessToken || client?.getSession?.()?.access_token || client?.session?.access_token || '';
  if (!token && typeof client?.invokeFunction !== 'function') throw new Error('Authentication token required');
  if (!organizationId) throw new Error('Organization ID required');
  const receiptHash = await hashReceiptBytes(bytes);
  const parsedLocal = parseReceiptText(ocrText);
  const resolvedProvider = parsedLocal.detectedProvider || providerCode || 'dcity';
  const cleanMonths = [1, 3, 6, 9, 12].includes(Number(months)) ? Number(months) : 1;
  const cleanPacks = Math.max(0, Math.min(20, Number(storagePackCount) || 0));

  const bodyPayload = {
    organization_id: organizationId,
    org_id: organizationId,
    receipt_hash: receiptHash,
    image_base64: imageBase64 || undefined,
    preview_image_data: previewImageData || imageBase64 || undefined,
    provider_code: resolvedProvider,
    amount_declared: amountDeclared ?? parsedLocal.detectedAmount,
    currency,
    ocr_text: ocrText,
    ocr_confidence: ocrConfidence,
    transaction_id: parsedLocal.detectedReference || undefined,
    recipient_account: parsedLocal.detectedRecipient || undefined,
    sender_account: parsedLocal.senderAccount || undefined,
    receipt_paid_at: parsedLocal.receiptPaidAt || undefined,
    status_confirmed: parsedLocal.statusConfirmed,
    plan_code: planCode,
    primary_position: primaryPosition || undefined,
    extra_positions: Array.isArray(extraPositions) && extraPositions.length ? extraPositions : undefined,
    include_aliya: Boolean(includeAliya),
    storage_pack_count: cleanPacks,
    months: cleanMonths,
  };

  if (client && typeof client.invokeFunction === 'function') {
    try {
      const data = await client.invokeFunction('verify-payment-receipt', bodyPayload);
      return { ...(data || {}), receipt_hash: receiptHash };
    } catch (edgeErr) {
      if (edgeErr?.status === 401 || edgeErr?.status === 403 || edgeErr?.status === 413) {
        throw edgeErr;
      }
      if (typeof client.submitPaymentReceiptV2 === 'function') {
        const v2 = await client.submitPaymentReceiptV2({
          p_org_id: organizationId,
          p_receipt_hash: receiptHash,
          p_provider_code: resolvedProvider,
          p_amount_declared: amountDeclared ?? parsedLocal.detectedAmount,
          p_currency: currency,
          p_ocr_text: ocrText,
          p_ocr_confidence: ocrConfidence,
          p_ocr_payload: {
            source: ocrText ? 'client_text' : 'client_fallback',
            amount: amountDeclared ?? parsedLocal.detectedAmount,
            transaction_id: parsedLocal.detectedReference,
            recipient_account: parsedLocal.detectedRecipient,
            sender_account: parsedLocal.senderAccount,
            receipt_paid_at: parsedLocal.receiptPaidAt,
            status_confirmed: parsedLocal.statusConfirmed,
          },
          p_transaction_id: parsedLocal.detectedReference,
          p_recipient_account: parsedLocal.detectedRecipient,
          p_sender_account: parsedLocal.senderAccount,
          p_receipt_paid_at: parsedLocal.receiptPaidAt,
          p_status_confirmed: parsedLocal.statusConfirmed,
          p_plan_code: planCode,
          p_primary_position: primaryPosition || null,
          p_extra_positions: Array.isArray(extraPositions) ? extraPositions : [],
          p_include_aliya: Boolean(includeAliya),
          p_months: cleanMonths,
          p_storage_pack_count: cleanPacks,
          p_receipt_image_data: (previewImageData || imageBase64 || '').slice(0, 420_000) || null,
        });
        return { ...(v2 || {}), fallback_saved: true, receipt_hash: receiptHash };
      }
      throw edgeErr;
    }
  }

  const response = await fetchImpl(`${config.url}/functions/v1/verify-payment-receipt`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: config.publishableKey,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(bodyPayload),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(payload?.error || `Receipt submission failed (${response.status})`);
    err.status = response.status;
    err.code = payload?.error || 'request_failed';
    throw err;
  }
  return { ...payload, receipt_hash: receiptHash };
}

function dataUrlToFile(dataUrl, fileName = 'shared-receipt.jpg', fallbackMime = 'image/jpeg') {
  const str = String(dataUrl || '');
  const m = str.match(/^data:([^;]+);base64,(.+)$/);
  const mime = m?.[1] || fallbackMime;
  const b64 = m ? m[2] : str;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], fileName, { type: mime });
}

export async function consumePendingSharedReceipt() {
  if (typeof window === 'undefined') return null;

  try {
    const rawNative = window.SmartMaktabNative?.consumeSharedReceipt?.();
    if (rawNative) {
      const parsed = typeof rawNative === 'string' ? JSON.parse(rawNative) : rawNative;
      if (parsed?.dataUrl) {
        const file = dataUrlToFile(parsed.dataUrl, parsed.name || 'bank-receipt.jpg', parsed.mimeType || 'image/jpeg');
        return { file, dataUrl: parsed.dataUrl, source: 'android_intent' };
      }
    }
  } catch {}

  if (typeof indexedDB !== 'undefined') {
    try {
      const record = await new Promise(resolve => {
        const req = indexedDB.open('smartmaktab_shared_receipts', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('inbox')) db.createObjectStore('inbox');
        };
        req.onerror = () => resolve(null);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('inbox')) {
            db.close();
            resolve(null);
            return;
          }
          const tx = db.transaction('inbox', 'readwrite');
          const store = tx.objectStore('inbox');
          const getReq = store.get('latest');
          getReq.onsuccess = () => {
            const val = getReq.result || null;
            if (val) store.delete('latest');
            resolve(val);
          };
          getReq.onerror = () => resolve(null);
          tx.oncomplete = () => db.close();
        };
      });
      if (record?.bytes) {
        const mime = record.type || 'image/jpeg';
        const file = new File([record.bytes], record.name || 'shared-receipt.jpg', { type: mime });
        const dataUrl = bytesToDataUrl(new Uint8Array(record.bytes), mime);
        return { file, dataUrl, source: 'pwa_share_target' };
      }
    } catch {}
  }

  return null;
}
