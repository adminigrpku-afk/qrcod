import crypto from 'node:crypto';

export function midtransClient({ serverKey, isProduction = false, snapBase, apiBase, fetchImpl = fetch }) {
  snapBase ??= isProduction ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com';
  apiBase ??= isProduction ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
  const auth = 'Basic ' + Buffer.from(serverKey + ':').toString('base64');

  async function call(url, opt = {}) {
    const r = await fetchImpl(url, {
      ...opt,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: auth },
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = body.error_messages?.join('; ') || body.status_message || r.statusText;
      const err = new Error(`Midtrans ${r.status}: ${msg}`);
      err.status = r.status;
      throw err;
    }
    return body;
  }

  return {
    createSnap: payload => call(snapBase + '/snap/v1/transactions', { method: 'POST', body: JSON.stringify(payload) }),
    status: orderId => call(apiBase + '/v2/' + encodeURIComponent(orderId) + '/status'),
    // signature_key = SHA512(order_id + status_code + gross_amount + server_key)
    verify(n) {
      if (!n || typeof n.signature_key !== 'string') return false;
      const expected = crypto
        .createHash('sha512')
        .update(`${n.order_id}${n.status_code}${n.gross_amount}${serverKey}`)
        .digest('hex');
      const a = Buffer.from(expected);
      const b = Buffer.from(n.signature_key);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    },
  };
}

// Status Midtrans -> status pesanan kita
export function mapStatus(n) {
  const s = n.transaction_status;
  if (s === 'capture') return n.fraud_status === 'accept' ? 'paid' : n.fraud_status === 'challenge' ? 'pending' : 'failed';
  if (s === 'settlement') return 'paid';
  if (s === 'pending') return 'pending';
  if (['deny', 'cancel', 'expire', 'failure'].includes(s)) return 'failed';
  if (['refund', 'partial_refund', 'chargeback', 'partial_chargeback'].includes(s)) return 'refunded';
  return null;
}
