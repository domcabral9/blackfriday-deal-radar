// Code node "Formatar alerta".
//
// Monta a mensagem no subset de HTML aceito pela Bot API (b, i, a, code) e os
// dois botões: link da oferta e post original no canal.

const TZ = 'America/Sao_Paulo';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function brl(value) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

function stamp(date) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(date).replace(',', '');
}

// Compara com a faixa pesquisada fora dos canais: diz se é oferta de verdade
function refPriceLine(price, refPrice) {
  if (!Array.isArray(refPrice) || refPrice.length !== 2) return null;
  const [low, high] = refPrice;
  const range = `${brl(low).replace(/,00$/, '')} a ${brl(high).replace(/,00$/, '')}`;
  if (price < low) {
    const pct = Math.round((1 - price / low) * 100);
    return `📊 <b>${pct}% abaixo</b> da sua faixa (${range}) 🔥`;
  }
  return `📊 Dentro da sua faixa (${range})`;
}

const DAY = 86400000;
const REGRET_DAYS = 7; // direito de arrependimento em compra online (CDC, art. 49)

// Produto já arrematado: mostra o que foi pago e compara com a oferta nova.
// Mais barato dentro dos 7 dias de arrependimento vale devolver e recomprar.
function purchaseLines(offer, purchases, now = new Date()) {
  const id = offer.products[0].id;
  const mine = (purchases || []).filter((pu) => pu.id === id);
  if (!mine.length) return [];
  const sameSize = mine.filter((pu) => !offer.size || !pu.size || pu.size === offer.size);
  const pu = (sameSize.length ? sameSize : mine).slice(-1)[0];
  const lines = [`✅ <b>Já arrematado</b> em ${stamp(pu.boughtAt).slice(0, 5)} por ${brl(pu.price)}${pu.size ? ` (${pu.size}")` : ''} · em monitoramento`];
  if (offer.price === null || offer.price === undefined || !sameSize.length) return lines;
  const diff = offer.price - pu.price;
  if (diff < -0.5) {
    const deadline = pu.boughtAt + REGRET_DAYS * DAY;
    const within = now.getTime() <= deadline;
    lines.push(`🔻 <b>${brl(-diff)} mais barato</b> do que você pagou` +
      (within ? ` · ainda dá para usar o arrependimento (até ${stamp(deadline).slice(0, 5)})` : ''));
  } else if (diff > 0.5) {
    lines.push(`🔺 ${brl(diff)} acima do que você pagou 👍`);
  } else {
    lines.push('➖ Mesmo preço que você pagou');
  }
  return lines;
}

function formatAlert(offer, now = new Date(), purchases = []) {
  const [main, ...others] = offer.products;
  const lines = [];
  if (offer.highlight) lines.push('⭐⭐ <b>COMPRA PLANEJADA</b> ⭐⭐');
  if (offer.retro && offer.postedAt) {
    lines.push(`⏪ <i>Retroativo: postado em ${stamp(Date.parse(offer.postedAt))}, pode ter esgotado</i>`);
  }
  lines.push(`🎯 <b>${esc(main.label)}</b>`);
  if (others.length) lines.push(`<i>também: ${esc(others.map((p) => p.label).join(', '))}</i>`);
  if (offer.title) lines.push(esc(offer.title));
  if (offer.ramWarning) lines.push(`⚠️ <i>${esc(offer.ramWarning)}</i>`);
  lines.push('');

  if (offer.price !== null) {
    let priceLine = `💰 <b>${brl(offer.price)}</b>`;
    const inst = offer.installment;
    if (inst && Math.abs(inst.total - offer.price) > 0.01) {
      priceLine += ` ou ${inst.times}x de ${brl(inst.each)}`;
    } else if (inst) {
      priceLine += ` em ${inst.times}x de ${brl(inst.each)}`;
    }
    lines.push(priceLine);
    const ref = refPriceLine(offer.price, offer.refPrice);
    if (ref) lines.push(ref);
  } else {
    lines.push('💰 <i>preço não identificado no post</i>');
  }

  const bought = purchaseLines(offer, purchases, now);
  if (bought.length) lines.push(...bought);

  lines.push(offer.coupon ? `🎟 Cupom: <code>${esc(offer.coupon)}</code>` : '🎟 Sem cupom');
  lines.push(`📣 Fonte: <b>${esc(offer.source?.title)}</b>`);
  lines.push(`🕒 ${stamp(now)}`);

  const offerUrl = offer.offerUrl || offer.postUrl;
  return {
    text: lines.join('\n'),
    offerUrl,
    postUrl: offer.postUrl,
  };
}

// Guarda o alerta enviado, para o botão "🛒 Arrematei" achar o anúncio
// completo depois (o callback do Telegram só carrega 64 bytes)
function rememberAlert(store, offer, formatted) {
  const key = `${offer.source?.channel_id}:${offer.messageId}`;
  store.alerted = (store.alerted || []).filter((a) => a.key !== key);
  store.alerted.push({
    key,
    id: offer.products[0].id,
    label: offer.products[0].label,
    title: offer.title,
    price: offer.price,
    installment: offer.installment || null,
    coupon: offer.coupon || null,
    offerUrl: formatted.offerUrl,
    postUrl: offer.postUrl,
    source: offer.source?.title || '',
    postedAt: offer.postedAt,
    size: offer.size || null,
  });
  store.alerted = store.alerted.slice(-200);
  return key;
}

if (typeof module !== 'undefined') module.exports = { formatAlert, purchaseLines, rememberAlert, refPriceLine, esc, brl, stamp };

if (typeof $input !== 'undefined') {
  const store = $getWorkflowStaticData('global');
  return $input.all().map((item) => {
    const formatted = formatAlert(item.json, new Date(), store.purchases || []);
    const alertKey = rememberAlert(store, item.json, formatted);
    return { json: { ...item.json, ...formatted, alertKey } };
  });
}
