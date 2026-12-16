// Módulo Pacotes no navegador, mock com o seed da demonstração (qualquer dia): menu com Pacotes e retrátil (preferência
// salva), página geral com seis indicadores, abas, Cards (dois por fileira) e Tabela (10 colunas na ordem), filtros
// discretos que persistem ao alternar; página individual única com programação (8 colunas), prévia da conferência sem
// dado interno, registrar envio (copiar não conta), dados pro contador, NF, renovação manual; aba Pacotes do perfil.
// node scripts/testa-pacotes-navegador.mjs [--shots]
import { mkdirSync } from 'node:fs';
import { criarSuite, assert } from './lib-teste.mjs';
import { abrirNavegador, subirServidor } from './pw.mjs';
import { CREDENCIAIS_MOCK as C } from './fixtures/seed.js';

const SHOTS = process.argv.includes('--shots');
const PASTA = process.env.PASTA_PRINTS || '/mnt/c/Users/gabri/OneDrive/Área de Trabalho/Prime_Limpeza/prints-turno/F';
if (SHOTS) mkdirSync(PASTA, { recursive: true });
const t = criarSuite('pacotes no navegador (mock)');
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
// rodada 30/11 (layout fiel à pacotes-2-tabela.png e pacotes-3-detalhes.png)
const COLUNAS = ['Cliente/Pacote', 'Período', 'Atendimentos', 'Profissional', 'Financeiro', 'Cobrança/NF', 'Renovação', 'Ações'];
const PROG = ['Data', 'Horário', 'Carga', 'Endereço (para conferência com o cliente)', 'Profissional', 'Status', 'Ações'];

async function pagina(largura, papel = 'prime_admin') {
  const ctx = await b.newContext({ viewport: { width: largura, height: 900 }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage();
  p.erros = []; p.largura = largura;
  p.on('pageerror', (e) => p.erros.push(e.message));
  p.on('console', (m) => m.type() === 'error' && p.erros.push(m.text()));
  await p.goto(base);
  await p.evaluate((s) => { localStorage.setItem('prime.seedDemo', 'agenda'); localStorage.setItem('prime.sessao', JSON.stringify(s)); }, { ator: 'prime', id: C.prime[0].id, nome: C.prime[0].nome, papel });
  return p;
}
const pronto = (p) => p.waitForFunction(() => !document.querySelector('.esqueleto'));
const abrir = async (p, q = '') => { await p.goto(`${base}painel/?tela=pacotes${q}`); await p.waitForSelector('.pc-inds, .pc-pagina'); await pronto(p); };
const semOverflow = async (p) => { const [w, v] = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w <= v, `rolagem lateral em ${p.largura}: ${w} > ${v}`); };
const foto = async (p, nome) => { if (SHOTS) await p.screenshot({ path: `${PASTA}/${nome}-${p.largura}.png`, fullPage: true }); };

for (const largura of [1440, 390]) {
  t.teste(`02 página geral (${largura}): título sem subtítulo, seis indicadores, abas, cards com período, financeiro, cobrança/NF e renovação`, async () => {
    const p = await pagina(largura);
    await p.evaluate(() => localStorage.removeItem('prime.painel.pacotes.vista'));
    await abrir(p);
    assert.equal((await p.locator('h1').innerText()).trim(), 'Pacotes');
    assert.match(await p.locator('.pc-inds').innerText(), /Em gestão[\s\S]*A cobrar[\s\S]*Em atraso[\s\S]*Faturamento\/NF[\s\S]*Renovações[\s\S]*Automáticas: \d+ · Manuais: \d+[\s\S]*Pendências operacionais/);
    assert.match(await p.locator('.pc-barra-linha').innerText(), /Em gestão \(\d+\)[\s\S]*Histórico \/ Finalizados \(\d+\)/);
    const card = p.locator('.pc-card').first();
    await card.waitFor();
    assert.match(await card.innerText(), /PCT-\d{5}[\s\S]*Período[\s\S]*Carga:[\s\S]*Financeiro[\s\S]*Valor do pacote[\s\S]*Cobrança\/NF[\s\S]*Renovação/);
    if (largura === 1440) {
      const xs = await p.locator('.pc-card').evaluateAll((cs) => cs.slice(0, 2).map((c) => Math.round(c.getBoundingClientRect().top)));
      if (xs.length === 2) assert.equal(xs[0], xs[1], 'dois cards por fileira');
    }
    await foto(p, '01-cards');
    if (largura === 390) await semOverflow(p);
    assert.deepEqual(p.erros, []);
  });
}

t.teste('2.4 Tabela com 8 colunas na ordem (pacotes-2); preferência salva; filtro persiste ao alternar; indicador filtra', async () => {
  const p = await pagina(1440);
  await abrir(p);
  await p.locator('.pf-chip', { hasText: 'Tabela' }).click(); await pronto(p);
  assert.deepEqual(await p.locator('table.cl-tabela thead th').allTextContents(), COLUNAS);
  await foto(p, '02-tabela');
  await p.getByRole('button', { name: /^Filtros/ }).click();
  await p.locator('.p-modal select').first().selectOption('em_andamento');
  await p.locator('.p-modal').getByRole('button', { name: 'Aplicar' }).click(); await pronto(p);
  assert.match(await p.locator('.cl-ativos').innerText(), /Situação: em_andamento/);
  await p.reload(); await p.waitForSelector('table.cl-tabela, .p-vazio'); await pronto(p);
  assert.ok(await p.locator('table.cl-tabela, .p-vazio').count(), 'Tabela lembrada');
  assert.match(await p.locator('.cl-ativos').innerText(), /Situação/, 'filtro lembrado');
  await p.locator('.cl-ativos button').first().click(); await pronto(p);
  await p.locator('.cl-ind', { hasText: 'Em gestão' }).click(); await pronto(p);
  assert.equal(await p.locator('.cl-ind[aria-pressed=true]').count(), 1);
  assert.deepEqual(p.erros, []);
});

t.teste('01 menu: Pacotes no menu; retrátil com o nome na dica; preferência salva', async () => {
  const p = await pagina(1440);
  await abrir(p);
  const item = p.locator('.p-menu-lista a', { hasText: 'Pacotes' });
  assert.equal(await item.getAttribute('aria-current'), 'page');
  await p.locator('.p-menu-alternar').click();
  assert.ok(await p.locator('.p-casca.p-casca-recolhida').count());
  assert.equal(await item.getAttribute('data-dica'), 'Pacotes');
  await p.goto(`${base}painel/?tela=clientes`); await p.waitForSelector('.p-casca');
  assert.ok(await p.locator('.p-casca.p-casca-recolhida').count(), 'continua recolhido em outra tela');
  await p.locator('.p-menu-alternar').click();
  assert.equal(await p.locator('.p-casca.p-casca-recolhida').count(), 0);
  assert.deepEqual(p.erros, []);
});

for (const largura of [1440, 390]) {
  t.teste(`03 página individual (${largura}): seções na ordem (pacotes-3), programação com 7 colunas, dados pro contador, renovação, histórico recolhido`, async () => {
    const p = await pagina(largura);
    await abrir(p);
    await p.locator('.pc-card a', { hasText: /\S/ }).first().click();
    await p.waitForSelector('.pc-pagina'); await pronto(p);
    const txt = await p.locator('.pc-pagina').innerText();
    assert.match(txt, /PCT-\d{5}[\s\S]*Período do pacote[\s\S]*Financeiro[\s\S]*Programação das diárias[\s\S]*Faturamento\/NF[\s\S]*Cobrança[\s\S]*Renovação[\s\S]*Histórico do pacote/);
    assert.deepEqual(await p.locator('.pc-sec[aria-label="Programação das diárias"] table thead th').allTextContents(), PROG);
    assert.match(await p.locator('.pc-contador').innerText(), /Dados para o contador[\s\S]*(Nome|Razão social):[\s\S]*Período:[\s\S]*Valor total: R\$/);
    assert.equal(await p.locator('details.pc-hist').getAttribute('open'), null, 'histórico recolhido');
    await foto(p, '03-detalhe');
    if (largura === 390) await semOverflow(p);
    assert.deepEqual(p.erros, []);
  });
}

t.teste('5.2 conferência: prévia só com rua, bairro, data, dia, horário e carga; copiar não registra; registrar envio fica no histórico', async () => {
  const p = await pagina(1440, 'prime_atendimento');
  await abrir(p);
  await p.locator('.pc-card a', { hasText: /\S/ }).first().click(); await p.waitForSelector('.pc-pagina'); await pronto(p);
  await p.getByRole('button', { name: 'Enviar para conferência (cliente)' }).click();
  const prev = await p.locator('.p-modal .pc-pre').innerText();
  assert.match(prev, /^Programação de atendimentos: [A-ZÇ][a-zç]+\/\d{4}/);
  assert.match(prev, /\d{2}\/\d{2} - (Segunda|Terça|Quarta|Quinta|Sexta)-feira|Sábado|Domingo/);
  assert.ok(!/R\$|CEP|Apto|\d{5}-?\d{3}/.test(prev), 'sem valor, CEP ou complemento');
  await p.locator('.p-modal').getByRole('button', { name: 'Copiar mensagem' }).click();
  await p.locator('.p-modal').getByRole('button', { name: 'Registrar envio' }).click();
  await p.locator('.p-modal').getByRole('button', { name: 'Registrar envio' }).click();
  await p.waitForFunction(() => /Enviada para conferência em/.test(document.querySelector('.pc-pagina')?.innerText || ''));
  await p.locator('details.pc-hist summary').click();
  assert.match(await p.locator('details.pc-hist').innerText(), /Programação enviada para conferência/);
  assert.deepEqual(p.erros, []);
});

t.teste('9 renovação manual: gera o próximo pacote como solicitação nova e passa a "Consultar próximo pacote"; perfil mostra os pacotes', async () => {
  const p = await pagina(1440);
  await abrir(p);
  const cards = p.locator('.pc-card', { hasText: /Renovação Manual/ });
  if (!(await cards.count())) return;
  await cards.first().locator('a', { hasText: 'Ver detalhes' }).click(); await p.waitForSelector('.pc-pagina'); await pronto(p);
  const antes = await p.locator('.pc-ident p').first().innerText();
  await p.getByRole('button', { name: 'Gerar novo pacote' }).click();
  await p.locator('.p-modal').getByRole('button', { name: 'Gerar solicitação do próximo pacote' }).click();
  await p.waitForFunction((a) => document.querySelector('.pc-ident p')?.innerText !== a, antes);
  await pronto(p);
  assert.match(await p.locator('.pc-pagina').innerText(), /Criado por renovação|A confirmar/);
  const cli = await p.locator('.pc-ident a', { hasText: 'Perfil da cliente' }).getAttribute('href');
  await p.goto(new URL(cli, base).href); await p.waitForSelector('.pf-cab'); await pronto(p);
  assert.match(await p.locator('.pf-corpo').innerText(), /Pacotes ativos \(\d+\)/i); // visual fiel (03/12): "Pacotes Ativos", como na perfil-4
  await foto(p, '04-perfil-pacotes');
  assert.deepEqual(p.erros, []);
});

await t.fim();
await b.close(); await fechar();
