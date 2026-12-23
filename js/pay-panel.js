/** pay-panel.js — merchant payment steps for an order that is paid up front. */
(function () {
  'use strict';
  WT.payPanel = async function (el, o, contact) {
    if (!el || o.payTiming !== 'instant' || o.paymentStatus !== 'unpaid' || o.status === 'cancelled') return;
    let cfg = {}; try { cfg = await window.apiFetch('/shop/config'); } catch (e) { /* shown below */ }
    const m = cfg.merchant && cfg.merchant[o.paymentMethod];
    const net = o.paymentMethod === 'airtel' ? 'Airtel Money' : 'MTN MoMo';
    if (!m || !m.code) { el.innerHTML = '<div class="callout"><i class="fa-solid fa-circle-info"></i><span>This order is waiting for payment. Please contact us for the payment details.</span></div>'; return; }
    el.innerHTML = `<div class="panel"><h2><i class="fa-solid fa-mobile-screen-button"></i> Pay with ${net}</h2>
      <p>Open ${net} on your phone, choose to pay a merchant, and use these details:</p>
      <div class="sum-row"><span>Merchant code</span><b style="font-size:22px">${escapeHTML(m.code)} <button type="button" class="btn btn-secondary btn-sm" data-copy>Copy</button></b></div>
      ${m.name ? `<div class="sum-row"><span>Name you should see</span><b>${escapeHTML(m.name)}</b></div>` : ''}
      <div class="sum-row"><span>Amount</span><b>${formatPrice(o.total)}</b></div>
      <div class="sum-row"><span>Reference, if asked</span><b>${escapeHTML(o.orderNumber)}</b></div>
      ${o.deliveryFee ? '' : '<p class="text-muted">The delivery fee is not included. We confirm it separately and you pay it on delivery.</p>'}
      <form data-form style="display:grid;gap:10px;margin-top:16px">
        <label class="form-label" for="txn">Transaction ID from your payment SMS</label>
        <input class="form-input" id="txn" maxlength="40" autocomplete="off" value="${escapeHTML(o.customerTxnId || '')}" required>
        <button class="btn btn-primary" type="submit">Send transaction ID</button>
        <p role="status" data-msg>${o.customerTxnId ? 'Received. We are checking it.' : ''}</p>
      </form></div>`;
    el.querySelector('[data-copy]').addEventListener('click', async () => { try { await navigator.clipboard.writeText(m.code); showNotification('Merchant code copied', 'success'); } catch (e) { /* the code is visible */ } });
    el.querySelector('[data-form]').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = el.querySelector('[data-msg]'), btn = e.target.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        const r = await window.apiFetch('/orders/payment-proof', { method: 'POST', body: JSON.stringify({ number: o.orderNumber, contact, txnId: el.querySelector('#txn').value }) });
        o.customerTxnId = r.customerTxnId; msg.textContent = 'Received. We are checking it and will confirm your order.';
      } catch (x) { msg.textContent = x.message || 'Could not send it. Please try again.'; }
      btn.disabled = false;
    });
  };
})();
