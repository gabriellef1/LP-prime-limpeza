// Fase I no navegador (mock com o seed da demonstração): perfil > Novo agendamento > cotar (mesmas regras do
// autoagendamento) > criar > gerar link de aceite > página pública aceite/?t= (token sai da barra) > aceitar > Contratos
// mostra Aceito. Link usado de novo: indisponível. 390 sem rolagem lateral na página do aceite.
// node scripts/testa-interno-navegador.mjs [--shots]
import { mkdirSync } from 'node:fs';
import { criarSuite, assert } from './lib-teste.mjs';
import { abrirNavegador, subirServidor } from './pw.mjs';
import { CREDENCIAIS_MOCK as C } from './fixtures/seed.js';

const SHOTS = process.argv.includes('--shots');
const PASTA = process.env.PASTA_PRINTS || '/mnt/c/Users/gabri/OneDrive/Área de Trabalho/Prime_Limpeza/prints-turno/I';
if (SHOTS) mkdirSync(PASTA, { recursive: true });
const t = criarSuite('agendamento pela equipe e aceite por link (mock)');
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
const pronto = (p) => p.waitForFunction(() => !document.querySelector('.esqueleto'));

t.teste('agendar pela equipe, gerar link, aceitar na página pública e ver Aceito em Contratos', async () => {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage(); const erros = [];
  p.on('pageerror', (e) => erros.push(e.message)); p.on('console', (m) => m.type() === 'error' && erros.push(m.text()));
  await p.goto(base);
  await p.evaluate((s) => { localStorage.setItem('prime.seedDemo', 'agenda'); localStorage.setItem('prime.sessao', JSON.stringify(s)); }, { ator: 'prime', id: C.prime[0].id, nome: C.prime[0].nome, papel: 'prime_admin' });
  await p.goto(`${base}painel/?tela=clientes&aba=clientes`); await p.waitForSelector('.cl-inds');
  await p.fill('.cl-barra input[type=search]', 'Helena Prado'); await p.waitForFunction(() => document.querySelectorAll('table.cl-tabela tbody tr').length === 1);
  const id = await p.locator('table.cl-tabela tbody tr').getAttribute('data-cliente');
  await p.goto(`${base}painel/?tela=clientes&cliente=${id}`); await p.waitForSelector('.pf-cab'); await pronto(p);
  await p.locator('.pf-novo').click();
  await p.waitForSelector('.ai'); await pronto(p);
  if (!(await p.locator('.ai select').nth(2).locator('option[value=""]').count())) {
    const d = new Date(Date.now() + 20 * 86400000); while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
    await p.locator('.ai-data input[type=date]').fill(d.toISOString().slice(0, 10));
    await p.getByRole('button', { name: 'Cotar' }).click();
    await p.waitForSelector('.ai-cot, .ai .p-erro:not([hidden])');
    assert.ok(!(await p.locator('.ai .p-erro:not([hidden])').count()), await p.locator('.ai .p-erro').innerText().catch(() => ''));
    assert.match(await p.locator('.ai-cot').innerText(), /Total: R\$/);
    const chk = p.locator('.ai-cot input[type=checkbox]'); if (await chk.count()) { await chk.check(); await p.waitForTimeout(500); }
    if (SHOTS) await p.screenshot({ path: `${PASTA}/01-agendar-1440.png`, fullPage: true });
    await p.getByRole('button', { name: 'Criar solicitação' }).click();
    await p.waitForSelector('text=criada');
    await p.getByRole('button', { name: 'Gerar link de aceite' }).click();
    const link = (await p.locator('.p-modal .pc-pre').innerText()).trim();
    assert.match(link, /\/aceite\/\?t=[0-9a-f]{48}$/);
    // página pública (outro "aparelho": sem sessão da equipe; mesmo navegador do mock pros dados)
    await p.evaluate(() => localStorage.removeItem('prime.sessao'));
    await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(link); await p.waitForSelector('#leu-termos');
    assert.equal(new URL(p.url()).search, '', 'token sai da barra de endereço');
    assert.match(await p.locator('main').innerText(), /Olá, Helena[\s\S]*Valor total: R\$/);
    const [w, v] = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w <= v);
    if (SHOTS) await p.screenshot({ path: `${PASTA}/02-aceite-390.png`, fullPage: true });
    await p.getByRole('button', { name: 'Aceitar e confirmar' }).click();
    await p.waitForSelector('text=Marque', { timeout: 2000 }).catch(() => {});
    await p.locator('#leu-termos').check();
    await p.getByRole('button', { name: 'Aceitar e confirmar' }).click();
    await p.waitForSelector('text=Aceite registrado');
    await p.goto(link); await p.waitForSelector('text=Link indisponível');
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.evaluate((s) => localStorage.setItem('prime.sessao', JSON.stringify(s)), { ator: 'prime', id: C.prime[0].id, nome: C.prime[0].nome, papel: 'prime_admin' });
    await p.goto(`${base}painel/?tela=clientes&cliente=${id}&sec=contratos`); await p.waitForSelector('table.cl-tabela'); await pronto(p);
    assert.match(await p.locator('table.cl-tabela tbody tr').first().innerText(), /Termo de Contratação[\s\S]*Interno \(Prime\)[\s\S]*Aceito/);
  }
  assert.deepEqual(erros.filter((e) => !/LINK_INVALIDO|Link inválido/.test(e)), []);
});

await t.fim();
await b.close(); await fechar();
