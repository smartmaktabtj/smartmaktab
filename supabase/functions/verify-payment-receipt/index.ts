const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function parseReceiptDate(text: string): string | null {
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
        return `${yyyy}-${mm}-${dd}T${hh.padStart(2, '0')}:${min}:${(sec || '00').padStart(2, '0')}+05:00`;
      }
      return `${yyyy}-${mm}-${dd}T12:00:00+05:00`;
    }
  }
  const isoTime = clean.match(/\b(20\d{2})-(\d{2})-(\d{2})[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (isoTime) {
    const [, yyyy, mm, dd, hh, min, sec] = isoTime;
    return `${yyyy}-${mm}-${dd}T${hh.padStart(2, '0')}:${min}:${(sec || '00').padStart(2, '0')}+05:00`;
  }
  return null;
}

function parseReceiptText(raw: string, fallbackProvider = 'dcity') {
  const rawStr = String(raw || '');
  const clean = rawStr.replace(/\r/g, ' ').replace(/\s+/g, ' ').trim();

  const labeledAmt = clean.match(
    /(?:сумма\s+операции|сумма\s+списания|сумма\s+перевода|сумма\s+оплаты|сумма\s+платежа|сумма|мабла[ғг][а-яёӣӯқҳҷғ]*)\s*:+\s*(\d{1,6}(?:[.,]\d{1,2})?)/iu,
  );
  const currencyMatches = [...clean.matchAll(/(\d{1,6}(?:[.,]\d{1,2})?)\s*(?:сомон[иӣ]?|TJS|смн|с\.)/giu)];
  const amounts = currencyMatches.map((m) => Number(m[1].replace(',', '.'))).filter((n) => Number.isFinite(n) && n > 0);
  const labeledVal = labeledAmt ? Number(labeledAmt[1].replace(',', '.')) : null;
  const amount = labeledVal !== null && Number.isFinite(labeledVal) && Number(labeledVal) > 0
    ? labeledVal
    : amounts.length
      ? Math.max(...amounts)
      : null;

  const txPrimary = clean.match(
    /(?:номер\s+транзакции|номер\s+операции|id\s+транзакции|id\s+операции|код\s+операции|рақами\s+транзаксия|рақами\s+амалиёт|transaction\s*id)\s*[:№º#-]?\s*([A-Z0-9-]{5,40})/iu,
  );
  const txSecondary = clean.match(/(?:чек|квитанция|расид)\s*[№º#:-]?\s*([A-Z0-9-]{5,40})/iu);
  const txRaw = txPrimary?.[1] || txSecondary?.[1] || null;
  const txId = txRaw && /\d/.test(txRaw) ? txRaw.toUpperCase() : null;

  const explicitTarget = clean.replace(/[\s()-]/g, '').match(/(?:992)?(907972295)/);
  const labeledRecipPrimary = clean.match(
    /(?:сч[её]т\s+получателя|сч[её]т\s+зачисления|кошел[её]к\s+получателя|телефон\s+получателя|получатель|абонент|ҳисоби\s+гиранда|ба\s+ҳисоби|қабулкунанда|гиранда)\s*[:=-]+\s*\+?([\d\s()-]{9,20})/iu,
  );
  const labeledRecipSecondary = !labeledRecipPrimary
    ? clean.match(/(?:на\s+номер|реквизит[а-яё]*)\s*[:=-]+\s*\+?([\d\s()-]{9,20})/iu)
    : null;
  let recipient: string | null = null;
  const recipMatch = labeledRecipPrimary || labeledRecipSecondary;
  if (recipMatch) {
    const digits = recipMatch[1].replace(/\D/g, '');
    recipient = digits.length === 9 ? '992' + digits : digits.length >= 10 && digits.length <= 15 ? digits : null;
  } else if (explicitTarget) {
    recipient = '992' + explicitTarget[1];
  }

  const senderMatch = rawStr.match(
    /(?:сч[её]т\s+отправителя|сч[её]т\s+списания|кошел[её]к\s+отправителя|карта\s+списания|телефон\s+отправителя|отправитель|плательщик|с\s+карты|аз\s+ҳисоби|рақами\s+фиристанда)\s*[:=-]+\s*([^\r\n]{4,48})/iu,
  );
  const senderAccount = senderMatch ? senderMatch[1].trim().slice(0, 64) : null;

  const receiptPaidAt = parseReceiptDate(rawStr);

  let detectedProvider = fallbackProvider || 'dcity';
  if (
    /амонатбонк|амонат|\bamo\*+|(?:сч[её]т\s+зачисления[\s\S]*сч[её]т\s+списания)/iu.test(clean)
  ) {
    detectedProvider = 'amonat';
  } else if (
    /душанбе\s+сити|dushanbe\s+city|510022404|\bdc\s+city\b|\bdc\s+cry\b|dc\s*\(по\s+номеру|dc\s+next/iu.test(
      clean,
    )
  ) {
    detectedProvider = 'dcity';
  } else if (/алиф|alif/iu.test(clean)) detectedProvider = 'alif';
  else if (/эсхата|eskhata/iu.test(clean)) detectedProvider = 'eskhata';

  const hasRejectWord =
    /(?:в\s+ожидани[ия]|ожидани[ея]|в\s+обработк[еи]|обрабатывается|отказ|ошибка|отклонен[оа]?|отменен[оа]?|не\s+выполнен|не\s+исполнен|неуспешн|рад\s+шуд|хатогӣ|дар\s+интизор|pending|failed|rejected|declined)/iu.test(
      clean,
    );

  // Strict DC City status rule: bottom status MUST explicitly be "Статус: Успешный".
  const dcityStatusMatch = clean.match(/статус\s*:+\s*([а-яёa-z0-9_-]+(?:\s+[а-яёa-z0-9_-]+)?)/iu);
  const dcityStatusRaw = dcityStatusMatch ? dcityStatusMatch[1].trim() : '';
  const dcityStatusSuccess = Boolean(
    dcityStatusRaw && /^успешн(?:ый|о)(?![а-яёa-z0-9_])/iu.test(dcityStatusRaw),
  );

  let statusConfirmed = false;
  if (hasRejectWord) {
    statusConfirmed = false;
  } else if (detectedProvider === 'dcity') {
    statusConfirmed = dcityStatusSuccess;
  } else if (detectedProvider === 'amonat') {
    statusConfirmed =
      /(?:(?<![а-яёa-z0-9_])исполнен[ао]?(?![а-яёa-z0-9_])|успешн[а-яё]*\s+выполнен[а-яё]*|статус\s*:+\s*успешн[а-яё]*)/iu.test(
        clean,
      );
  } else {
    statusConfirmed =
      /(?:успешн[а-яё]*|операция\s+выполнена|(?<![а-яёa-z0-9_])исполнен[ао]?(?![а-яёa-z0-9_])|выполнен[а-яё]*|проведен[а-яё]*|оплачен[а-яё]*|принят[а-яё]*|муваффақ[а-яёӣӯқҳҷғ]*|пардохт\s+шуд|иҷро\s+шуд|бомуваффақият|completed|paid|success)/iu.test(
        clean,
      );
  }

  return {
    amount_declared: Number.isFinite(amount) && (amount as number) > 0 ? amount : null,
    transaction_id: txId,
    recipient_account: recipient,
    sender_account: senderAccount,
    receipt_paid_at: receiptPaidAt,
    provider_code: detectedProvider,
    status_text: dcityStatusRaw || null,
    status_confirmed: statusConfirmed,
  };
}

async function callOcrSpace(ocrKey: string, imageBase64: string, engine: '2' | '1', isPdf: boolean) {
  const form = new FormData();
  form.set('base64Image', imageBase64);
  form.set('language', 'rus');
  form.set('isOverlayRequired', 'false');
  form.set('scale', 'true');
  form.set('OCREngine', engine);
  if (isPdf) form.set('filetype', 'PDF');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch('https://api.ocr.space/parse/image', {
      method: 'POST',
      headers: { apikey: ocrKey },
      body: form,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && !data?.IsErroredOnProcessing, data };
  } catch (err) {
    return { ok: false, data: { ErrorMessage: [(err as Error)?.message || 'ocr_timeout'] } };
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const authHeader = (req.headers.get('Authorization') || '').trim();
    if (!authHeader.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'missing_bearer_token' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
    const publicKey =
      Deno.env.get('SUPABASE_ANON_KEY') ||
      Deno.env.get('SUPABASE_PUBLISHABLE_KEY') ||
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
      '';
    const ocrKey = Deno.env.get('OCR_SPACE_API_KEY') || '';

    const body = await req.json();
    const orgId = String(body.org_id || body.organization_id || '').trim();
    const receiptHash = String(body.receipt_hash || '').trim().toLowerCase();
    const inputProvider = String(body.provider_code || 'dcity').trim().toLowerCase();
    const planCode = String(body.plan_code || 'trial_10').trim();
    const primaryPosition = body.primary_position ? String(body.primary_position).trim().toLowerCase() : null;
    const extraPositions = Array.isArray(body.extra_positions)
      ? body.extra_positions.map((x: unknown) => String(x || '').trim().toLowerCase()).filter(Boolean)
      : [];
    const includeAliya = Boolean(body.include_aliya);
    const monthsRaw = Number(body.months);
    const months = [1, 3, 6, 9, 12].includes(monthsRaw) ? monthsRaw : 1;
    const storagePacksRaw = Number(body.storage_pack_count);
    const storagePackCount = Number.isFinite(storagePacksRaw) ? Math.max(0, Math.min(20, Math.trunc(storagePacksRaw))) : 0;
    const imageBase64 = String(body.image_base64 || '').trim();
    const previewImageData = String(body.preview_image_data || imageBase64 || '').trim();
    const clientParsed = body.client_parsed && typeof body.client_parsed === 'object' ? body.client_parsed : {};
    const clientText = String(body.ocr_text || body.client_text || '').trim();

    if (!/^[0-9a-f-]{36}$/i.test(orgId) || !/^[a-f0-9]{64}$/.test(receiptHash)) {
      return new Response(JSON.stringify({ error: 'invalid_parameters' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (imageBase64.length > 5_500_000) {
      return new Response(JSON.stringify({ error: 'receipt_too_large' }), {
        status: 413,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    let ocrText = clientText;
    let ocrConfidence: number | null = typeof body.ocr_confidence === 'number' ? body.ocr_confidence : clientText ? 0.9 : null;
    let ocrSource = clientText ? 'pdf_text' : 'client_fallback';
    let ocrWarning: string | null = null;
    const isPdf = imageBase64.startsWith('data:application/pdf');

    if (ocrKey && imageBase64.length > 32) {
      let ocrAttempt = await callOcrSpace(ocrKey, imageBase64, '2', isPdf);
      if (!ocrAttempt.ok) {
        ocrAttempt = await callOcrSpace(ocrKey, imageBase64, '1', isPdf);
      }
      if (ocrAttempt.ok) {
        const parsedResults = Array.isArray(ocrAttempt.data?.ParsedResults) ? ocrAttempt.data.ParsedResults : [];
        const extracted = parsedResults.map((r: { ParsedText?: string }) => r?.ParsedText || '').join('\n').trim();
        if (extracted) {
          ocrText = extracted;
          ocrConfidence = 0.92;
          ocrSource = 'ocr_space';
        }
      } else {
        ocrWarning = Array.isArray(ocrAttempt.data?.ErrorMessage)
          ? ocrAttempt.data.ErrorMessage.join('; ')
          : String(ocrAttempt.data?.ErrorMessage || 'ocr_degraded_to_manual_review');
      }
    }

    const parsed = parseReceiptText(ocrText, inputProvider);
    const isAuthoritativeOcr = ocrSource === 'ocr_space';
    const finalAmount = isAuthoritativeOcr
      ? parsed.amount_declared
      : (parsed.amount_declared ??
        (Number(body.amount_declared) > 0
          ? Number(body.amount_declared)
          : Number(clientParsed.amount_declared) > 0
            ? Number(clientParsed.amount_declared)
            : null));
    const finalTx = isAuthoritativeOcr
      ? parsed.transaction_id
      : (parsed.transaction_id ||
        (body.transaction_id ? String(body.transaction_id) : clientParsed.transaction_id ? String(clientParsed.transaction_id) : null));
    const finalRecip = isAuthoritativeOcr
      ? parsed.recipient_account
      : (parsed.recipient_account ||
        (body.recipient_account ? String(body.recipient_account) : clientParsed.recipient_account ? String(clientParsed.recipient_account) : null));
    const finalSender =
      parsed.sender_account ||
      (body.sender_account ? String(body.sender_account) : clientParsed.sender_account ? String(clientParsed.sender_account) : null);
    const finalPaidAt =
      parsed.receipt_paid_at ||
      (body.receipt_paid_at ? String(body.receipt_paid_at) : clientParsed.receipt_paid_at ? String(clientParsed.receipt_paid_at) : null);
    const finalProvider = parsed.provider_code || inputProvider || 'dcity';
    const finalConfirmed = isAuthoritativeOcr || ocrText.length > 0
      ? Boolean(parsed.status_confirmed)
      : Boolean(body.status_confirmed === true);

    const storedImage =
      previewImageData.startsWith('data:image/') && previewImageData.length <= 420_000 ? previewImageData : null;

    const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/submit_payment_receipt_v2`, {
      method: 'POST',
      headers: {
        apikey: publicKey,
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_org_id: orgId,
        p_receipt_hash: receiptHash,
        p_provider_code: finalProvider,
        p_amount_declared: finalAmount,
        p_currency: String(body.currency || 'TJS'),
        p_ocr_text: ocrText.slice(0, 12000),
        p_ocr_confidence: ocrConfidence,
        p_ocr_payload: {
          source: ocrSource,
          ocr_warning: ocrWarning,
          amount: finalAmount,
          transaction_id: finalTx,
          recipient_account: finalRecip,
          sender_account: finalSender,
          receipt_paid_at: finalPaidAt,
          status_confirmed: finalConfirmed,
        },
        p_transaction_id: finalTx,
        p_recipient_account: finalRecip,
        p_sender_account: finalSender,
        p_receipt_paid_at: finalPaidAt,
        p_status_confirmed: finalConfirmed,
        p_plan_code: planCode,
        p_primary_position: primaryPosition,
        p_extra_positions: extraPositions,
        p_include_aliya: includeAliya,
        p_months: months,
        p_storage_pack_count: storagePackCount,
        p_receipt_image_data: storedImage,
      }),
    });

    const rpcData = await rpcRes.json().catch(() => null);
    if (!rpcRes.ok) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: rpcData?.message || rpcData?.code || 'rpc_submit_failed',
          details: rpcData,
        }),
        { status: rpcRes.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    return new Response(
      JSON.stringify({
        ...(rpcData && typeof rpcData === 'object' ? rpcData : { ok: true, submission_id: rpcData }),
        ocr_source: ocrSource,
        ocr_warning: ocrWarning,
        parsed: {
          amount_declared: finalAmount,
          transaction_id: finalTx,
          recipient_account: finalRecip,
          sender_account: finalSender,
          receipt_paid_at: finalPaidAt,
          provider_code: finalProvider,
          status_confirmed: finalConfirmed,
        },
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: (err as Error)?.message || 'internal_error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
