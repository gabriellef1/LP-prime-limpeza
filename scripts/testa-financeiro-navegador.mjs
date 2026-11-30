// Aba Financeiro do perfil (clientes 11) no navegador, mock com o seed da demonstração: três indicadores, quatro filtros
// rápidos, extrato com 7 colunas na ordem, envio separado da situação, registrar pagamento com forma e data reais,
// Novo lançamento só pra administração, tratativas em janela com pendentes e histórico; 1440 e 390 sem rolagem lateral.
// node scripts/testa-financeiro-navegador.mjs [--shots]
import { mkdirSync } from 'node:fs';
import { criarSuite, assert } from './lib-teste.mjs';
import { abrirNavegador, subirServidor } from './pw.mjs';
import { CREDENCIAIS_MOCK as C } from './fixtures/seed.js';

const SHOTS = process.argv.includes('--shots');
const PASTA = process.env.PASTA_PRINTS || '/mnt/c/Users/gabri/OneDrive/Área de Trabalho/Prime_Limpeza/prints-turno/G';
if (SHOTS) mkdirSync(PASTA, { recursive: true });
const t = criarSuite('financeiro da cliente no navegador (mock)');
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
const COLUNAS = ['Descrição', 'Vencimento', 'Valor', 'Forma de pagamento', 'Situação', 'Envio da cobrança', 'Ações'];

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
async function abrir(p) {
  if (!ID) {
    await p.goto(`${base}painel/?tela=clientes&aba=clientes`); await p.waitForSelector('.cl-inds');
    await p.fill('.cl-barra input[type=search]', 'Camila Duarte'); await p.waitForFunction(() => document.querySelectorAll('table.cl-tabela tbody tr').length === 1);
    ID = await p.locator('table.cl-tabela tbody tr').getAttribute('data-cliente');
  }
  await p.goto(`${base}painel/?tela=clientes&cliente=${ID}&sec=financeiro`); await p.waitForSelector('.fn-inds'); await pronto(p);
}
const semOverflow = async (p) => { const [w, v] = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w <= v, `rolagem lateral em ${p.largura}: ${w} > ${v}`); };

for (const largura of [1440, 390]) {
  t.teste(`11 (${largura}): três indicadores, quatro filtros rápidos, 7 colunas na ordem, envio com traço quando não se aplica`, async () => {
    const p = await pagina(largura);
    await abrir(p);
    assert.match(await p.locator('.fn-inds').innerText(), /Total pago[\s\S]*A receber[\s\S]*em atraso[\s\S]*em aberto[\s\S]*Próximas cobranças/);
    assert.deepEqual((await p.locator('.pf-chip').allInnerTexts()).map((x) => x.trim()), ['Extrato financeiro', 'Pendências', 'Próximas cobranças', 'Faturamentos']);
    assert.deepEqual(await p.locator('table.cl-tabela thead th').allTextContents(), COLUNAS);
    assert.ok(await p.locator('table.cl-tabela tbody tr').count() <= 15);
    assert.match(await p.locator('table.cl-tabela tbody').innerText(), /Multa por cancelamento fora do prazo[\s\S]*\u2014/);
    if (SHOTS) await p.screenshot({ path: `${PASTA}/01-financeiro-${largura}.png`, fullPage: true });
    if (largura === 390) await semOverflow(p);
    assert.deepEqual(p.erros, []);
  });
}

t.teste('11.8: registrar pagamento de uma cobrança em aberto com forma real; vira Pago com a forma usada', async () => {
  const p = await pagina(1440);
  await abrir(p);
  await p.locator('.pf-chip', { hasText: 'Pendências' }).click(); await pronto(p);
  const linha = p.locator('table.cl-tabela tbody tr:not([data-lancamento*=":"])', { has: p.locator('.selo', { hasText: /Em aberto|Em atraso/ }) }).filter({ hasNotText: 'Multa' }).first();
  if (!(await linha.count())) return;
  const id = await linha.getAttribute('data-lancamento');
  await linha.locator('.ae-mais').click();
  await p.locator('.p-modal').getByRole('button', { name: 'Registrar pagamento' }).click();
  await p.locator('.p-modal select').selectOption('transferencia');
  await p.locator('.p-modal').getByRole('button', { name: 'Confirmar recebimento' }).click();
  await p.locator('.pf-chip', { hasText: 'Extrato financeiro' }).waitFor();
  await p.locator('.pf-chip', { hasText: 'Extrato financeiro' }).click(); await pronto(p);
  const l2 = p.locator(`table.cl-tabela tbody tr[data-lancamento="${id}"]`);
  await l2.waitFor();
  assert.match(await l2.innerText(), /Transferência[\s\S]*Pago/);
  assert.deepEqual(p.erros, []);
});

t.teste('11.11 tratativas: janela com pendentes e histórico; concluir; 11.6 atendimento não vê Novo lançamento', async () => {
  const p = await pagina(1440, 'prime_atendimento');
  await abrir(p);
  assert.equal(await p.getByRole('button', { name: 'Novo lançamento' }).count(), 0);
  await p.getByRole('button', { name: /Tratativas financeiras/ }).click();
  const m = p.locator('.p-modal');
  assert.match(await m.innerText(), /Pendentes \(1\)[\s\S]*Ligar para combinar o pagamento em atraso\.[\s\S]*Histórico \(0\)/);
  if (SHOTS) await p.screenshot({ path: `${PASTA}/02-tratativas-1440.png` });
  await m.getByRole('button', { name: 'Concluir' }).click();
  await p.waitForFunction(() => /Pendentes \(0\)/.test(document.querySelector('.p-modal')?.innerText || ''));
  assert.deepEqual(p.erros, []);
});

await t.fim();
await b.close(); await fechar();
