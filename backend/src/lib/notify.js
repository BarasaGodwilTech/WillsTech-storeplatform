// notify.js — put a message in a customer's in-site notification bell. Never throws: a failed notice must not break an order or sign-in.
async function notify(db, userId, { kind = 'info', title, body = null, link = null }) {
  if (!userId || !title) return;
  try {
    await db.query('INSERT INTO notifications (user_id, kind, title, body, link) VALUES ($1, $2, $3, $4, $5)', [userId, kind, String(title).slice(0, 120), body && String(body).slice(0, 300), link]);
    await db.query(`DELETE FROM notifications WHERE user_id = $1 AND id NOT IN (SELECT id FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 60)`, [userId]);
  } catch (e) { console.warn('[notify] skipped:', e.message); }
}
const ORDER_NOTICE = {
  confirmed: ['Order confirmed', 'We have confirmed your order and are getting it ready.'],
  shipped:   ['Your order is on its way', 'It has left our shop and is heading to you.'],
  completed: ['Order delivered', 'Your order is complete. Thank you for shopping with us!'],
  cancelled: ['Order cancelled', 'Your order was cancelled. Contact us if this is a surprise.'],
};
const orderNotice = (order, status) => {
  const [title, body] = ORDER_NOTICE[status] || ['Order update', `Your order is now ${String(status).replace(/_/g, ' ')}.`];
  return { kind: 'order', title: `${title} · #${order.order_number}`, body, link: '/account' };
};
module.exports = { notify, orderNotice };
