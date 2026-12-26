// Harness local dos Code nodes. Executa o mesmo arquivo que vai colado no n8n.
//
//   node n8n/tests/run.mjs              # casos de fixtures.json
//   node n8n/tests/run.mjs corpus.jsonl # roda posts reais e imprime o que alertaria

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const codeDir = join(here, '..', 'code');

const catalog = new Function(readFileSync(join(codeDir, 'catalog.js'), 'utf8'))()[0].json.catalog;
const mod = { exports: {} };
new Function('module', readFileSync(join(codeDir, 'analyze-offer.js'), 'utf8'))(mod);
const { analyze } = mod.exports;

function load(file) {
  const m = { exports: {} };
  new Function('module', readFileSync(join(codeDir, file), 'utf8'))(m);
  return m.exports;
}
const { isDuplicate } = load('dedup.js');
const { formatAlert } = load('format-message.js');

const corpusPath = process.argv[2];

if (corpusPath === '--preview') {
  const cases = JSON.parse(readFileSync(join(here, 'fixtures.json'), 'utf8'));
  for (const c of cases) {
    const r = analyze({ codes: [], urls: [], source: { title: 'Canal de exemplo' }, post_url: 'https://t.me/c/1/1', ...c.post }, catalog);
    if (r.status !== 'alerta') continue;
    const msg = formatAlert(r);
    console.log(`----- ${c.name}\n${msg.text}\n[Abrir oferta] ${msg.offerUrl}   [Post original] ${msg.postUrl}\n`);
  }
} else if (corpusPath) {
  // Ignora linhas corrompidas (o arquivo do listener já teve uma, gravada no
  // dia em que o disco da VM travou) e posts repetidos entre arquivos
  const seenKeys = new Set();
  const posts = readFileSync(corpusPath, 'utf8').split('\n').flatMap((l) => {
    try {
      const p = JSON.parse(l);
      const key = `${p.source?.channel_id}:${p.message_id}`;
      if (seenKeys.has(key)) return [];
      seenKeys.add(key);
      return [p];
    } catch {
      return [];
    }
  });
  const tally = {};
  for (const post of posts) {
    const r = analyze(post, catalog);
    tally[r.status] = (tally[r.status] || 0) + 1;
    if (r.status !== 'sem_produto') {
      const price = r.price ?? '?';
      console.log(`[${r.status}] ${(r.products || r.matched).map((p) => p.id || p).join(',')} | R$ ${price} | ${r.coupon || ''}`);
      console.log(`   ${post.text.split('\n')[0].slice(0, 100)}`);
    }
  }
  console.log('\nResumo:', tally, `(${posts.length} posts)`);
} else {
  const cases = JSON.parse(readFileSync(join(here, 'fixtures.json'), 'utf8'));
  let failed = 0;
  for (const c of cases) {
    const post = { codes: [], urls: [], ...c.post };
    const r = analyze(post, catalog, c.settings, c.now ? Date.parse(c.now) : undefined);
    const errors = [];
    for (const [key, expected] of Object.entries(c.expect)) {
      const actual = key === 'product' ? r.products?.[0]?.id ?? null : r[key] ?? null;
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        errors.push(`${key}: esperado ${JSON.stringify(expected)}, veio ${JSON.stringify(actual)}`);
      }
    }
    if (errors.length) {
      failed++;
      console.log(`FALHOU  ${c.name}\n        ${errors.join('\n        ')}`);
    } else {
      console.log(`ok      ${c.name}`);
    }
  }
  // Dedup: mesma oferta vinda do outro canal com outro link
  const store = {};
  const base = { products: [{ id: 'galaxy-s26' }], price: 4299, offerUrl: 'https://a' };
  const t0 = Date.UTC(2026, 10, 27, 12);
  const dedupChecks = [
    ['primeira ocorrência passa', isDuplicate(store, base, t0) === false],
    ['mesma oferta, outro link, é duplicata', isDuplicate(store, { ...base, offerUrl: 'https://b' }, t0 + 60e3) === true],
    ['preço diferente passa', isDuplicate(store, { ...base, price: 3999 }, t0 + 120e3) === false],
    ['depois de 12h passa de novo', isDuplicate(store, base, t0 + 13 * 3600e3) === false],
  ];
  for (const [name, ok] of dedupChecks) {
    if (!ok) failed++;
    console.log(`${ok ? 'ok     ' : 'FALHOU '} dedup: ${name}`);
  }
  // Saúde: linha do tempo simulada (horários em UTC; BRT = UTC-3)
  const { onBeat, evaluate } = load('health.js');
  const h = {};
  const at = (hhmmUtc) => Date.parse(`2026-11-27T${hhmmUtc}:00Z`);
  const beat = (startedAt, lastMsg) => ({ started_at: startedAt, last_message_at: lastMsg, connected: true, channels: 2 });
  const S1 = '2026-11-27T12:00:00Z';
  const healthChecks = [
    ['primeiro batimento avisa online', /Radar online/.test(onBeat(h, beat(S1, null), at('12:00')).join())],
    ['primeira avaliação só calibra', evaluate(h, at('12:01')).length === 0],
    ['batimento recente, nada a avisar', onBeat(h, beat(S1, '2026-11-27T12:04:00Z'), at('12:05')).length === 0 && evaluate(h, at('12:06')).length === 0],
    ['14 min sem batimento ainda ok', evaluate(h, at('12:19')).length === 0],
    ['16+ min sem batimento avisa queda', /sem sinal/.test(evaluate(h, at('12:22')).join())],
    ['queda avisada uma vez só', evaluate(h, at('12:27')).length === 0],
    ['volta do listener avisa', /de volta/.test(onBeat(h, beat('2026-11-27T12:30:00Z', '2026-11-27T12:30:00Z'), at('12:30')).join())],
    ['3h sem posts às 15h30 BRT avisa silêncio', (() => {
      for (let m = 35; m <= 60 * 3 + 35; m += 5) {
        const t = at('12:30') + (m - 30) * 60000;
        onBeat(h, beat('2026-11-27T12:30:00Z', '2026-11-27T12:30:00Z'), t);
        const out = evaluate(h, t + 1000);
        if (out.length) return /Nenhum post/.test(out.join());
      }
      return false;
    })()],
    ['post novo encerra o silêncio', /voltaram/.test(onBeat(h, beat('2026-11-27T12:30:00Z', '2026-11-27T15:50:00Z'), at('15:50')).join())],
    ['VM fora por horas não acusa queda na volta', (() => {
      const out = evaluate(h, at('23:50'));
      return out.length === 0;
    })()],
  ];
  // Incidente de 27/11: batimento normal, Telegram travado, de madrugada
  const z = {};
  const zAt = (iso) => Date.parse(iso);
  const zBeat = (tgIso, nowIso) => onBeat(z, { started_at: '2026-11-27T00:00:00Z', last_message_at: '2026-11-27T04:37:00Z', last_telegram_ok: tgIso, connected: true, channels: 2 }, zAt(nowIso));
  zBeat('2026-11-27T04:40:00Z', '2026-11-27T04:40:00Z');
  evaluate(z, zAt('2026-11-27T04:41:00Z'));
  const zombie = [
    ['Telegram travado 10 min ainda não alerta', (() => { zBeat('2026-11-27T04:42:00Z', '2026-11-27T04:50:00Z'); return evaluate(z, zAt('2026-11-27T04:52:00Z')).length === 0; })()],
    ['Telegram travado 16 min alerta mesmo às 01h58 BRT', (() => { zBeat('2026-11-27T04:42:00Z', '2026-11-27T04:57:00Z'); return /Telegram sem resposta/.test(evaluate(z, zAt('2026-11-27T04:58:30Z')).join()); })()],
    ['alerta de Telegram travado sai uma vez só', (() => { zBeat('2026-11-27T04:42:00Z', '2026-11-27T05:02:00Z'); return evaluate(z, zAt('2026-11-27T05:03:00Z')).length === 0; })()],
    ['Telegram voltando avisa normalização', /normalizada/.test(zBeat('2026-11-27T05:10:00Z', '2026-11-27T05:10:00Z').join())],
  ];
  healthChecks.push(...zombie);

  for (const [name, ok] of healthChecks) {
    if (!ok) failed++;
    console.log(`${ok ? 'ok     ' : 'FALHOU '} saúde: ${name}`);
  }

  // Comandos do bot: comando -> catálogo recalculado -> post analisado
  const { handleCommand } = load('commands.js');
  const botStore = {};
  const catalogSrc = readFileSync(join(codeDir, 'catalog.js'), 'utf8');
  const currentCatalog = () => new Function('$getWorkflowStaticData', catalogSrc)(() => botStore)[0].json.catalog;
  const cmd = (text) => handleCommand(text, botStore, { catalog: currentCatalog(), listener: { started_at: '2026-11-27T12:00:00Z', last_message_at: new Date().toISOString(), messages_since_start: 42 } });
  const statusOf = (text) => analyze({ text, urls: [], codes: [] }, currentCatalog()).status;
  const firstProduct = (text) => analyze({ text, urls: [], codes: [] }, currentCatalog()).products?.[0]?.id;
  const botChecks = [
    ['/pausar iphone-16e responde', /Pausado/.test(cmd('/pausar iphone-16e'))],
    ['produto pausado não alerta', statusOf('iPhone 16e 128GB R$ 3.199') === 'sem_produto'],
    ['/produtos mostra pausado', /⏸ <code>iphone-16e/.test(cmd('/produtos'))],
    ['/ativar volta a alertar', /Ativado/.test(cmd('/ativar iphone-16e')) && statusOf('iPhone 16e 128GB R$ 3.199') === 'alerta'],
    ['/teto sobe o limite', /R\$\s?6\.000/.test(cmd('/teto iphone-17 6000')) && statusOf('Apple iPhone 17 256GB\nR$ 5.273') === 'alerta'],
    ['/add cria produto novo', /Monitorando/.test(cmd('/add Galaxy S25 FE -ultra teto=2600'))],
    ['produto do /add bate', firstProduct('📱 Celular Samsung Galaxy S25 FE 5G, 128GB\n\n💰 R$ 2.582,10') === 'galaxy-s25-fe'],
    ['exclusão do /add funciona', statusOf('Galaxy S25 FE Ultra Edition R$ 2.400') === 'sem_produto'],
    ['teto do /add funciona', statusOf('Galaxy S25 FE 256GB R$ 2.899') === 'acima_do_teto'],
    ['/add duplicado é recusado', /Já existe/.test(cmd('/add galaxy s25 fe'))],
    ['/remover de base é recusado', /não são removidos/.test(cmd('/remover iphone-17'))],
    ['/remover do /add funciona', /Removido/.test(cmd('/remover galaxy-s25-fe')) && statusOf('Galaxy S25 FE R$ 2.400') === 'sem_produto'],
    ['/teto com valor inválido explica uso', /Uso:/.test(cmd('/teto iphone-17 abc'))],
    ['/minimo baixa o piso', /Mínimo de Kindle: R\$\s?150/.test(cmd('/minimo kindle 150'))],
    ['com piso menor, Kindle barato vira alerta', statusOf('Kindle 16GB oferta relâmpago\nR$ 199') === 'alerta'],
    ['/produtos mostra a faixa com o mínimo', /kindle<\/code> Kindle · R\$\s?150 a R\$\s?800/.test(cmd('/produtos'))],
    ['/minimo maior que o teto é recusado', /menor que o teto/.test(cmd('/minimo kindle 900'))],
    ['/teto menor que o mínimo é recusado', /maior que o mínimo/.test(cmd('/teto kindle 100'))],
    ['/minimo com valor inválido explica uso', /Uso:/.test(cmd('/minimo kindle abc'))],
    ['id desconhecido sugere /produtos', /não encontrado/.test(cmd('/pausar xpto'))],
    ['/status mostra posts', /Posts desde o início: 42/.test(cmd('/status'))],
  ];
  for (const [name, ok] of botChecks) {
    if (!ok) failed++;
    console.log(`${ok ? 'ok     ' : 'FALHOU '} bot: ${name}`);
  }

  // Histórico de preços: registro + resumo
  const { recordPrice } = load('price-history.js');
  const { summarizeHistory } = load('commands.js');
  const hs = {};
  const hNow = Date.parse('2026-11-27T12:00:00Z');
  const rec = (price, iso, msg, status = 'alerta') => recordPrice(hs,
    status === 'alerta' ? { status, products: [{ id: 'iphone-16e' }], price } : { status, matched: ['iphone-16e'], price },
    { posted_at: iso, message_id: msg, source: { channel_id: 1, title: 'Ofertas Rodrigo Moreira' } }, hNow);
  rec(3299, '2026-11-23T15:00:00Z', 1);
  rec(3099, '2026-11-25T15:00:00Z', 2);
  rec(2856, '2026-11-27T11:03:00Z', 3);
  rec(2784, '2026-11-27T12:18:00Z', 4);
  const hist3 = summarizeHistory({ id: 'iphone-16e', label: 'iPhone 16e' }, hs.history['iphone-16e'], 3, hNow);
  const histChecks = [
    ['mesmo post não é registrado duas vezes', rec(2784, '2026-11-27T12:18:00Z', 4) === false && hs.history['iphone-16e'].length === 4],
    ['acessório não entra no histórico', recordPrice(hs, { status: 'acessorio', matched: ['iphone-16e'], price: 50 }, { posted_at: '2026-11-27T10:00:00Z', message_id: 9, source: { channel_id: 1 } }, hNow) === false],
    ['acima do teto entra no histórico', rec(5289, '2026-11-27T04:44:00Z', 5, 'acima_do_teto') === true],
    ['janela de 3 dias ignora o post de 23/11', /Ofertas vistas: 3/.test(hist3)],
    ['queda desde a primeira oferta em %', /🔻 Desde a primeira \(R\$\s?3\.099,00.*10,2% de queda/.test(hist3)],
    ['preço mais recente marcado como o menor', /O preço mais recente é o menor/.test(hist3)],
    ['sem dados sugere aumentar a janela', /Nenhuma oferta vista/.test(summarizeHistory({ id: 'kindle', label: 'Kindle' }, [], 3, hNow))],
    ['/historico responde pelo bot', /Histórico: iPhone 16e/.test(handleCommand('/historico iphone-16e 3', { history: hs.history }, { catalog: currentCatalog() }, hNow))],
  ];
  // Histórico por tamanho: 55" e 65" resumidos separados
  const tvHist = [
    { k: 'a', t: Date.parse('2026-11-23T11:10:00Z'), p: 1969.99, s: 'VRL', z: 55 },
    { k: 'b', t: Date.parse('2026-11-26T23:10:00Z'), p: 1857, s: 'Rodrigo', z: 55 },
    { k: 'c', t: Date.parse('2026-11-24T10:00:00Z'), p: 2899, s: 'VRL', z: 65 },
    { k: 'd', t: Date.parse('2026-11-29T20:11:00Z'), p: 2500, s: 'VRL', z: 65 },
  ];
  const tvSum = summarizeHistory({ id: 'tv-qled-55-65', label: 'TV QLED' }, tvHist, 7, Date.parse('2026-11-29T21:00:00Z'));
  histChecks.push(
    ['TV: resumo separado por tamanho', /📺 <b>55"<\/b>[\s\S]*📺 <b>65"<\/b>/.test(tvSum)],
    ['TV: 65" compara só com 65" (queda de 13,8%)', /65"[\s\S]*13,8% de queda/.test(tvSum)],
    ['TV: nenhuma "alta" falsa misturando tamanhos', !/de alta/.test(tvSum)],
  );

  // Arremates: alerta guardado -> botão -> registro -> próximos alertas
  const { formatAlert, rememberAlert } = load('format-message.js');
  const ps = {};
  const tvOffer = {
    products: [{ id: 'tv-qled-55-65', label: 'Smart TV QLED / QD-Mini LED 55" ou 65"' }], title: 'Smart Tv 65" QLED 4K Modelo Teste',
    price: 2500, installment: null, coupon: 'CUPOMTESTE', source: { channel_id: 1310551396, title: 'VRL Melhores Promoções' },
    messageId: 12345, postUrl: 'https://t.me/vrlofertas/12345', offerUrl: 'https://example.com/oferta-teste', postedAt: '2026-11-29T20:11:00Z', size: 65,
  };
  const key = rememberAlert(ps, tvOffer, formatAlert(tvOffer));
  const bNow = Date.parse('2026-11-29T21:00:00Z');
  const buyCmd = (k) => handleCommand(`/arrematei ${k}`, ps, { catalog: currentCatalog() }, bNow);
  const later = (price, size, iso) => formatAlert({ ...tvOffer, price, size, messageId: 1 }, new Date(iso), ps.purchases).text;
  const purchaseChecks = [
    ['alerta guardado com chave canal:mensagem', key === '1310551396:12345' && ps.alerted.length === 1],
    ['botão registra o arremate', /Arremate registrado/.test(buyCmd(key)) && ps.purchases.length === 1],
    ['segundo toque não duplica', /já estava registrado/.test(buyCmd(key)) && ps.purchases.length === 1],
    ['alerta antigo sem registro explica', /Não encontrei esse alerta/.test(buyCmd('1:999'))],
    ['/arremates lista anúncio, cupom e links', /QLED 4K Modelo Teste[\s\S]*CUPOMTESTE[\s\S]*example\.com\/oferta-teste[\s\S]*Total:/.test(handleCommand('/arremates', ps, { catalog: currentCatalog() }, bNow))],
    ['/produtos marca o produto como arrematado', /tv-qled-55-65<\/code>[^\n]*🛒 arrematado/.test(handleCommand('/produtos', ps, { catalog: currentCatalog() }, bNow))],
    ['/historico mostra o arremate', /🛒 Você arrematou/.test(handleCommand('/historico tv-qled-55-65', ps, { catalog: currentCatalog() }, bNow))],
    ['próximo alerta mostra que já foi arrematado', /Já arrematado<\/b> em 29\/11 por R\$\s?2\.500,00 \(65"\)/.test(later(2899, 65, '2026-11-30T12:00:00Z'))],
    ['mais barato dentro de 7 dias lembra o arrependimento', /R\$\s?180,00 mais barato<\/b>[^\n]*arrependimento \(até 06\/12\)/.test(later(2320, 65, '2026-12-02T12:00:00Z'))],
    ['mais barato depois de 7 dias não fala em arrependimento', !/arrependimento/.test(later(2320, 65, '2026-12-10T12:00:00Z'))],
    ['mais caro mostra que valeu a pena', /acima do que você pagou 👍/.test(later(2899, 65, '2026-11-30T12:00:00Z'))],
    ['outro tamanho não compara preço', !/mais barato|acima do que/.test(later(1800, 55, '2026-11-30T12:00:00Z'))],
    ['/arremates apagar desfaz', /Arremate apagado/.test(handleCommand('/arremates apagar 1', ps, { catalog: currentCatalog() }, bNow)) && ps.purchases.length === 0],
  ];
  histChecks.push(...purchaseChecks);

  for (const [name, ok] of histChecks) {
    if (!ok) failed++;
    console.log(`${ok ? 'ok     ' : 'FALHOU '} histórico: ${name}`);
  }
  console.log('\n' + hist3 + '\n');

  const total = cases.length + dedupChecks.length + healthChecks.length + botChecks.length + histChecks.length;
  console.log(`\n${total - failed}/${total} casos passaram`);
  process.exit(failed ? 1 : 0);
}
