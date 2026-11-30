// Fechamento item 1 no navegador (mock com o seed da demonstração): anexar fotos na reclamação (evidência interna), PDF do
// contrato personalizado, arquivo da NF no pacote e comprovante no Financeiro; arquivo com tipo trocado é recusado na
// tela; 1440 e 390 sem rolagem lateral. node scripts/testa-anexos-navegador.mjs [--shots]
import { mkdirSync } from 'node:fs';
import { criarSuite, assert } from './lib-teste.mjs';
import { abrirNavegador, subirServidor } from './pw.mjs';
import { CREDENCIAIS_MOCK as C } from './fixtures/seed.js';

const SHOTS = process.argv.includes('--shots');
const PASTA = process.env.PASTA_PRINTS || '/mnt/c/Users/gabri/OneDrive/Área de Trabalho/Prime_Limpeza/prints-turno/fechamento';
if (SHOTS) mkdirSync(PASTA, { recursive: true });
const t = criarSuite('anexos no navegador (mock)');
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 3000 }, (_, i) => i % 251), 0xff, 0xd9]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const pronto = (p) => p.waitForFunction(() => !document.querySelector('.esqueleto'));
async function pagina(largura) {
  const ctx = await b.newContext({ viewport: { width: largura, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage(); p.erros = []; p.largura = largura;
  p.on('pageerror', (e) => p.erros.push(e.message)); p.on('console', (m) => m.type() === 'error' && p.erros.push(m.text()));
  await p.goto(base);
  await p.evaluate((s) => { localStorage.setItem('prime.seedDemo', 'agenda'); localStorage.setItem('prime.sessao', JSON.stringify(s)); }, { ator: 'prime', id: C.prime[0].id, nome: C.prime[0].nome, papel: 'prime_admin' });
  return p;
}
let ID;
async function perfil(p, sec) {
  if (!ID) {
    await p.goto(`${base}painel/?tela=clientes&aba=clientes`); await p.waitForSelector('.cl-inds');
    await p.fill('.cl-barra input[type=search]', 'Camila Duarte'); await p.waitForFunction(() => document.querySelectorAll('table.cl-tabela tbody tr').length === 1);
    ID = await p.locator('table.cl-tabela tbody tr').getAttribute('data-cliente');
  }
  await p.goto(`${base}painel/?tela=clientes&cliente=${ID}&sec=${sec}`); await p.waitForSelector('.pf-cab'); await pronto(p);
}

for (const largura of [1440, 390]) {
  t.teste(`reclamação (${largura}): anexar duas fotos de evidência interna; aparecem na lista; tipo trocado é recusado`, async () => {
    const p = await pagina(largura);
    await perfil(p, 'reclamacoes');
    await p.locator('table.cl-tabela tbody tr').first().getByRole('button', { name: 'Ver' }).click();
    const ax = p.locator('.p-modal [data-anexos=reclamacao]');
    await ax.waitFor();
    await ax.locator('input[type=file]').setInputFiles([{ name: 'a.jpg', mimeType: 'image/jpeg', buffer: JPG }, { name: 'b.jpg', mimeType: 'image/jpeg', buffer: JPG }]);
    await p.waitForFunction(() => document.querySelectorAll('.p-modal [data-anexos=reclamacao] li[data-anexo]').length >= 2);
    assert.match(await ax.innerText(), /Foto 1[\s\S]*interno[\s\S]*Foto 2/);
    await ax.locator('input[type=file]').setInputFiles({ name: 'falsa.jpg', mimeType: 'image/jpeg', buffer: PDF });
    await ax.locator('.p-erro:not([hidden])').waitFor();
    assert.match(await ax.locator('.p-erro').innerText(), /não confere com o formato/);
    if (SHOTS) await p.screenshot({ path: `${PASTA}/01-reclamacao-anexos-${largura}.png`, fullPage: true });
    if (largura === 390) { const [w, v] = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w <= v); }
    assert.deepEqual(p.erros, []);
  });
}

t.teste('contrato personalizado: PDF anexado e aberto; foto recusada no contrato', async () => {
  const p = await pagina(1440);
  await perfil(p, 'contratos');
  await p.getByRole('button', { name: '+ Contrato personalizado' }).click();
  await p.locator('.p-modal input').first().fill('Acordo especial de horário');
  await p.locator('.p-modal').getByRole('button', { name: 'Criar contrato' }).click();
  await p.locator('.pf-chip', { hasText: 'Contratos personalizados' }).click(); await pronto(p);
  await p.locator('table.cl-tabela tbody tr').first().locator('.ae-mais').click();
  await p.locator('.p-modal').getByRole('button', { name: 'PDF do contrato' }).click();
  const ax = p.locator('.p-modal [data-anexos=contrato]');
  await ax.locator('input[type=file]').setInputFiles({ name: 'contrato.pdf', mimeType: 'application/pdf', buffer: PDF });
  await ax.locator('li[data-anexo]').waitFor();
  assert.match(await ax.innerText(), /contrato\.pdf|Arquivo PDF/);
  await ax.locator('input[type=file]').setInputFiles({ name: 'x.jpg', mimeType: 'image/jpeg', buffer: JPG });
  await ax.locator('.p-erro:not([hidden])').waitFor();
  assert.match(await ax.locator('.p-erro').innerText(), /PDF/);
  if (SHOTS) await p.screenshot({ path: `${PASTA}/02-contrato-pdf-1440.png` });
  assert.deepEqual(p.erros, []);
});

t.teste('comprovante no Financeiro da cliente e arquivo da NF no pacote faturado', async () => {
  const p = await pagina(1440);
  await perfil(p, 'financeiro');
  await p.locator('table.cl-tabela tbody tr').first().locator('.pf-pag').click();
  const ax = p.locator('.p-modal [data-anexos=comprovante]');
  await ax.locator('input[type=file]').setInputFiles({ name: 'comprovante.pdf', mimeType: 'application/pdf', buffer: PDF });
  await ax.locator('li[data-anexo]').waitFor();
  if (SHOTS) await p.screenshot({ path: `${PASTA}/03-comprovante-1440.png` });
  await p.goto(`${base}painel/?tela=pacotes`); await p.waitForSelector('.pc-inds'); await pronto(p);
  await p.locator('.cl-ind', { hasText: 'Faturamento/NF' }).click(); await pronto(p);
  const card = p.locator('.pc-card').first();
  if (await card.count()) {
    await card.locator('a', { hasText: 'Ver detalhes' }).click(); await p.waitForSelector('.pc-pagina'); await pronto(p);
    const nf = p.locator('[data-anexos=nf]');
    await nf.locator('input[type=file]').setInputFiles({ name: 'nf-001276.pdf', mimeType: 'application/pdf', buffer: PDF });
    await nf.locator('li[data-anexo]').waitFor();
    if (SHOTS) await p.screenshot({ path: `${PASTA}/04-nf-1440.png`, fullPage: true });
  }
  assert.deepEqual(p.erros, []);
});

await t.fim();
await b.close(); await fechar();
