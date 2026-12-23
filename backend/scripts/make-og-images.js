// make-og-images.js — makes the share pictures for the fixed pages (login, shop, about …) as files in IMAGES/og.
//
//   npm run og                    all pages          npm run og -- --only login,shop     just those
//
// Category pages (/shop/phones …) do NOT need this: the server draws them from the live catalogue (see src/lib/ogcard.js).
// Re-run it when you reword a card below or change the products shown, then upload the IMAGES/og folder.
const fs = require('fs');
const path = require('path');
const { renderJpeg, collage, iconArt, loadPhoto } = require('../src/lib/ogcard');

const OUT = path.join(__dirname, '..', '..', 'IMAGES', 'og');
// ── The cards ───────────────────────────────────────────────────────────────────────────────
// photo numbers refer to files in public/images/products, chosen because they are clean studio shots; edit freely.
const SHOWCASE = ['product-1761746998578.jpg', 'product-1762196536105.jpg', 'product-1761667577691.jpg', 'product-1762207272400.jpg'];   // phone, tablet, speaker, gimbal
const PAGES = {
  home:        { kicker: 'AUTHENTIC TECH · UGANDA', headline: ['Genuine phones,', 'laptops & gadgets.'], sub: ['Sealed, authentic and delivered', 'across Uganda.'], chips: ['Pay on delivery', 'MoMo & Airtel', 'Uganda-wide'], art: 'collage' },
  shop:        { kicker: 'SHOP', headline: ['Shop all', 'products'], sub: ['Phones, audio, power banks, gimbals', 'and more, priced in UGX.'], chips: ['New arrivals', 'Pay on delivery', 'Genuine stock'], art: 'collage' },
  login:       { kicker: 'WELCOME BACK', headline: ['Sign in to your', 'account'], sub: ['Track orders, save favourites', 'and check out faster.'], chips: ['Track orders', 'Wishlist', 'Faster checkout'], art: ['user', ['shield-halved', 'bag-shopping', 'heart']] },
  register:    { kicker: 'FREE ACCOUNT', headline: ['Create your', 'free account'], sub: ['Join Will\'s Tech Store in a minute:', 'orders, wishlist and faster checkout.'], chips: ['Free', 'Track orders', 'Wishlist'], art: ['user-plus', ['star', 'bag-shopping', 'heart']] },
  about:       { kicker: 'ABOUT US', headline: ['About Will\'s', 'Tech Store'], sub: ['Authentic gadgets from a Ugandan', 'store you can trust.'], chips: ['Authentic', 'Pay on delivery', 'Uganda-wide'], art: ['store', ['circle-check', 'truck-fast', 'mobile-screen']] },
  contact:     { kicker: 'CONTACT', headline: ['Talk to', 'Will\'s Tech'], sub: ['Questions about a product or an', 'order? Send us a message.'], chips: ['WhatsApp', 'Call', 'Email'], art: ['headset', ['envelope', 'phone', 'comments']] },
  faq:         { kicker: 'HELP CENTRE', headline: ['Questions?', 'We have answers'], sub: ['Ordering, delivery, payment', 'and warranty explained.'], chips: ['Ordering', 'Delivery', 'Payment'], art: ['circle-question', ['truck-fast', 'credit-card', 'shield-halved']] },
  shipping:    { kicker: 'DELIVERY', headline: ['Delivery across', 'Uganda'], sub: ['Tracked delivery to your door,', 'with pay on delivery.'], chips: ['Pay on delivery', 'Track your order'], art: ['truck-fast', ['location-dot', 'box', 'clock']] },
  returns:     { kicker: 'RETURNS', headline: ['Returns &', 'warranty'], sub: ['How returns, exchanges and', 'warranty work.'], chips: ['Genuine products', 'Clear policy'], art: ['rotate-left', ['shield-halved', 'box', 'circle-check']] },
  'track-order': { kicker: 'TRACK ORDER', headline: ['Track your', 'order'], sub: ['Enter your order number to see', 'where your order is.'], chips: ['Live status', 'Delivery date'], art: ['location-dot', ['truck-fast', 'box', 'clock']] },
  wishlist:    { kicker: 'WISHLIST', headline: ['Your', 'wishlist'], sub: ['Save what you love and come', 'back when you are ready.'], chips: ['Saved items', 'Price drops'], art: ['heart', ['star', 'bag-shopping', 'tag']] },
  cart:        { kicker: 'YOUR BAG', headline: ['Your', 'shopping bag'], sub: ['Review your items and check out', 'with pay on delivery.'], chips: ['Pay on delivery', 'Uganda-wide'], art: ['bag-shopping', ['tag', 'truck-fast', 'circle-check']] },
  account:     { kicker: 'MY ACCOUNT', headline: ['Your', 'account'], sub: ['Orders, details and wishlist', 'in one place.'], chips: ['Orders', 'Details', 'Wishlist'], art: ['user', ['bag-shopping', 'heart', 'shield-halved']] },
  privacy:     { kicker: 'LEGAL', headline: ['Privacy', 'policy'], sub: ['How we look after your', 'information.'], chips: ['Your data', 'Your choices'], art: ['shield-halved', ['lock', 'user', 'circle-check']] },
  terms:       { kicker: 'LEGAL', headline: ['Terms of', 'service'], sub: ['The rules for shopping with', 'Will\'s Tech Store.'], chips: ['Clear terms'], art: ['file-contract', ['scale-balanced', 'circle-check', 'bag-shopping']] },
  cookies:     { kicker: 'LEGAL', headline: ['Cookie', 'policy'], sub: ['What cookies we use and why.'], chips: ['Your choices'], art: ['cookie-bite', ['shield-halved', 'gear', 'circle-check']] },
};

async function showcase(files) { const out = []; for (const f of files) { try { out.push(await loadPhoto('/public/images/products/' + f)); } catch (e) { console.warn('  (skipped photo ' + f + ': ' + e.message + ')'); } } return out; }

(async () => {
  const args = process.argv.slice(2), oi = args.indexOf('--only');
  const only = oi >= 0 ? String(args[oi + 1] || '').split(',').filter(Boolean) : null;
  console.log('Making share images in IMAGES/og …');
  const photos = await showcase(SHOWCASE);
  const shop = await showcase(['product-1762207272400.jpg', 'product-1761757883947.jpg', 'product-1762239321177.jpg', 'product-1761746998578.jpg']);   // gimbal, speaker, earphones, phone
  for (const [name, c] of Object.entries(PAGES)) {
    if (only && !only.includes(name)) continue;
    const visual = c.art === 'collage' ? collage(name === 'shop' ? shop : photos) : iconArt(c.art[0], c.art[1]);
    const jpg = await renderJpeg(c, visual);
    fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, name + '.jpg'), jpg);
    console.log(`  ✓ ${name}.jpg  ${(jpg.length / 1024).toFixed(0)} KB${jpg.length > 280 * 1024 ? '  (over 280 KB: WhatsApp may skip it)' : ''}`);
  }
  console.log('Done. Upload the IMAGES/og folder.');
})().catch((e) => { console.error(e); process.exit(1); });
