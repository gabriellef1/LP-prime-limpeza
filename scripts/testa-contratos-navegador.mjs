// Abas Contratos e Reclamações do perfil (clientes 12 e 13) no navegador, mock com o seed da demonstração: colunas na
// ordem, filtros rápidos com quantidades, registrar reclamação com recebimento, detalhe em seções, encerrar com resultado
// e resolução abaixo da situação; 1440 e 390 sem rolagem lateral. node scripts/testa-contratos-navegador.mjs [--shots]
import { mkdirSync } from 'node:fs';
import { criarSuite, assert } from './lib-teste.mjs';
import { abrirNavegador, subirServidor } from './pw.mjs';
import { CREDENCIAIS_MOCK as C } from './fixtures/seed.js';

const SHOTS = process.argv.includes('--shots');
const PASTA = process.env.PASTA_PRINTS || '/mnt/c/Users/gabri/OneDrive/Área de Trabalho/Prime_Limpeza/prints-turno/H';
if (SHOTS) mkdirSync(PASTA, { recursive: true });
const t = criarSuite('contratos e reclamações no navegador (mock)');
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
const CONTRATOS = ['Documento', 'Vínculo/Contratação', 'Origem', 'Envio', 'Aceite', 'Situação', 'Ações'];
const RECL = ['Registro', 'Atendimento', 'Motivo', 'Profissional', 'Origem', 'Situação', 'Prazo da reclamação', 'Ações'];

async function pagina(largura, papel = 'prime_admin') {
  const ctx = await b.newContext({ viewport: { width: largura, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage(); p.erros = []; p.largura = largura;
  p.on('pageerror', (e) => p.erros.push(e.message)); p.on('console', (m) => m.type() === 'error' && p.erros.push(m.text()));
  await p.goto(base);
  await p.evaluate((s) => { localStorage.setItem('prime.seedDemo', 'agenda'); localStorage.setItem('prime.sessao', JSON.stringify(s)); }, { ator: 'prime', id: C.prime[0].id, nome: C.prime[0].nome, papel });
  return p;
}
const pronto = (p) => p.waitForFunction(() => !document.querySelector('.esqueleto'));
let ID;
async function abrir(p, sec) {
  if (!ID) {
    await p.goto(`${base}painel/?tela=clientes&aba=clientes`); await p.waitForSelector('.cl-inds');
    await p.fill('.cl-barra input[type=search]', 'Camila Duarte'); await p.waitForFunction(() => document.querySelectorAll('table.cl-tabela tbody tr').length === 1);
    ID = await p.locator('table.cl-tabela tbody tr').getAttribute('data-cliente');
  }
  await p.goto(`${base}painel/?tela=clientes&cliente=${ID}&sec=${sec}`); await p.waitForSelector('.pf-cab'); await pronto(p); await p.waitForSelector('table.cl-tabela, .p-vazio');
}
const semOverflow = async (p) => { const [w, v] = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w <= v, `rolagem lateral em ${p.largura}: ${w} > ${v}`); };

for (const largura of [1440, 390]) {
  t.teste(`12 Contratos (${largura}): 7 colunas, filtros de situação e tipo com quantidades, versão abaixo do documento`, async () => {
    const p = await pagina(largura);
    await abrir(p, 'contratos');
    assert.match(await p.locator('.pc-barra-linha').innerText(), /Todos \(\d+\)[\s\S]*Aceitos \(\d+\)[\s\S]*Pendentes \(\d+\)[\s\S]*Termos de Contratação \(\d+\)[\s\S]*Contratos personalizados \(\d+\)/);
    if (await p.locator('table.cl-tabela').count()) assert.deepEqual(await p.locator('table.cl-tabela thead th').allTextContents(), CONTRATOS);
    if (SHOTS) await p.screenshot({ path: `${PASTA}/01-contratos-${largura}.png`, fullPage: true });
    if (largura === 390) await semOverflow(p);
    assert.deepEqual(p.erros, []);
  });
  t.teste(`13 Reclamações (${largura}): 8 colunas na ordem, filtros com quantidades, prazo da reclamação`, async () => {
    const p = await pagina(largura);
    await abrir(p, 'reclamacoes');
    assert.match(await p.locator('.pc-barra-linha').innerText(), /Todas \(\d+\)[\s\S]*Em aberto \(\d+\)[\s\S]*Em análise \(\d+\)[\s\S]*Encerradas \(\d+\)/);
    if (await p.locator('table.cl-tabela').count()) {
      assert.deepEqual(await p.locator('table.cl-tabela thead th').allTextContents(), RECL);
      assert.match(await p.locator('table.cl-tabela tbody tr').first().innerText(), /Fora do prazo estipulado|Dentro do prazo|A verificar|Após a liberação|Antes do início/);
    }
    if (SHOTS) await p.screenshot({ path: `${PASTA}/02-reclamacoes-${largura}.png`, fullPage: true });
    if (largura === 390) await semOverflow(p);
    assert.deepEqual(p.erros, []);
  });
}

t.teste('13.1/13.5: registrar reclamação interna, analisar e encerrar; resultado e resolução aparecem abaixo da situação', async () => {
  const p = await pagina(1440);
  await abrir(p, 'reclamacoes');
  const antes = await p.locator('table.cl-tabela tbody tr').count();
  await p.getByRole('button', { name: '+ Registrar reclamação' }).click();
  const m = p.locator('.p-modal');
  await m.locator('select').nth(0).selectOption({ index: 1 });
  await m.locator('select').nth(1).selectOption('atraso');
  await m.locator('textarea').fill('A profissional chegou 40 minutos depois do horário.');
  await m.locator('input[type=datetime-local]').fill(new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 16));
  await m.getByRole('button', { name: 'Registrar' }).click();
  await p.waitForFunction((n) => document.querySelectorAll('table.cl-tabela tbody tr').length === n + 1 || !document.querySelector('.p-modal .p-erro')?.hidden, antes);
  assert.ok(!(await p.locator('.p-modal .p-erro:not([hidden])').count()), await p.locator('.p-modal .p-erro').innerText().catch(() => ''));
  const linha = p.locator('table.cl-tabela tbody tr', { hasText: 'Atraso' }).first();
  assert.match(await linha.innerText(), /Interno[\s\S]*Em aberto/);
  await linha.getByRole('button', { name: 'Ver' }).click();
  assert.match(await p.locator('.p-modal').innerText(), /Identificação[\s\S]*Relato[\s\S]*Evidências[\s\S]*Manifestação da profissional[\s\S]*Apuração interna[\s\S]*Tratativas[\s\S]*Encerramento/);
  await p.locator('.p-modal').getByRole('button', { name: 'Encerrar' }).click();
  const e = p.locator('.p-modal');
  await e.locator('select').nth(0).selectOption('parcial'); await e.locator('select').nth(1).selectOption('resolvida');
  await e.getByRole('button', { name: 'Encerrar' }).click();
  await p.waitForFunction(() => /Encerrada[\s\S]*Parcialmente procedente · Resolvida/.test(document.querySelector('table.cl-tabela tbody')?.innerText || ''));
  assert.deepEqual(p.erros, []);
});

await t.fim();
await b.close(); await fechar();
