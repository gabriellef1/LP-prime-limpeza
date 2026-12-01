// Rodada 30/11/2026 no navegador (mock com o seed da demonstração, datas relativas a hoje): o que cada bloco mudou nas telas.
// B: LGPD (pendência no Precisa de você e destaque na lista) e Não prospectar (atendimento aplica/retira, histórico no perfil).
// node scripts/testa-rodada-navegador.mjs
import { criarSuite, assert } from './lib-teste.mjs';
import { abrirNavegador, subirServidor } from './pw.mjs';
import { CREDENCIAIS_MOCK as C } from './fixtures/seed.js';

const t = criarSuite('rodada 30/11 no navegador (mock)');
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();

async function pagina(caminho, { largura = 1440, papel = 'prime_admin' } = {}) {
  const ctx = await b.newContext({ viewport: { width: largura, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage(); p.erros = [];
  p.on('pageerror', (e) => p.erros.push(e.message)); p.on('console', (m) => m.type() === 'error' && p.erros.push(m.text()));
  await p.goto(base);
  await p.evaluate((s) => { localStorage.setItem('prime.seedDemo', 'agenda'); localStorage.setItem('prime.sessao', JSON.stringify(s)); }, { ator: 'prime', id: C.prime[0].id, nome: C.prime[0].nome, papel });
  await p.goto(`${base}${caminho}`); await p.waitForSelector('.p-casca');
  return p;
}
const semRolagem = (p) => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

t.teste('B LGPD: pedido perto do vencimento vira pendência no Precisa de você (filtro Pedidos de dados) e aparece em destaque na lista', async () => {
  const p = await pagina('painel/?tela=inicio');
  const item = p.locator('[data-tipo=lgpd_prazo]');
  await item.first().waitFor();
  assert.match(await item.first().innerText(), /Pedido de dados \(LGPD\): Otávio[\s\S]*Acesso aos dados · vence em/);
  assert.equal(await p.locator('[data-tipo=lgpd_prazo]', { hasText: 'Sônia' }).count(), 0, 'no prazo não vira pendência');
  await item.first().getByRole('link', { name: 'Ver' }).click();
  await p.waitForURL(/aba=privacidade/);
  await p.waitForFunction(() => /Prazo próximo/.test(document.querySelector('.p-conteudo')?.textContent || ''));
  assert.match(await p.locator('.p-conteudo').innerText(), /aviso 3 dias antes\. Configurável em Configurações da Prime/);
  assert.deepEqual(p.erros, []);
});

t.teste('B Não prospectar: o atendimento aplica sem motivo e retira; o histórico aparece no perfil com ação, quem, data e hora', async () => {
  const p = await pagina('painel/?tela=clientes', { papel: 'prime_atendimento' });
  await p.waitForSelector('table.cl-tabela tbody tr');
  await p.fill('.cl-barra input[type=search]', 'Helena Prado');
  await p.waitForFunction(() => document.querySelectorAll('table.cl-tabela tbody tr').length === 1);
  await p.locator('table.cl-tabela tbody tr').first().locator('a').first().click();
  await p.waitForSelector('[data-nao-prospectar] [data-situacao]');
  const q = p.locator('[data-nao-prospectar]');
  assert.equal(await q.locator('[data-situacao]').getAttribute('data-situacao'), 'inativa');
  assert.match(await q.innerText(), /Retirada em \d{2}\/\d{2}\/\d{4},? \d{2}:\d{2} por Atendimento Prime[\s\S]*Aplicada em \d{2}\/\d{2}\/\d{4},? \d{2}:\d{2} por Isa/);
  await q.getByRole('button', { name: 'Aplicar restrição' }).click();
  const painel = p.getByRole('dialog');
  await painel.locator('select').selectOption('nao_prospectar');
  await painel.getByRole('button', { name: 'Aplicar' }).click();
  await p.waitForFunction(() => /Motivo não informado/.test(document.querySelector('[role=dialog]')?.textContent || ''));
  await painel.locator('[data-alerta=nao_prospectar]').getByRole('button', { name: 'Retirar' }).click();
  await p.waitForFunction(() => /Sem alertas ativos|retirado em/i.test(document.querySelector('[role=dialog]')?.textContent || ''));
  assert.deepEqual(p.erros, []);
});

t.teste('B celular: perfil e LGPD sem rolagem lateral em 320', async () => {
  for (const q of ['painel/?tela=clientes&aba=privacidade', 'painel/?tela=inicio']) {
    const p = await pagina(q, { largura: 320 });
    await p.waitForTimeout(900);
    assert.ok(await semRolagem(p), q);
  }
});

const falhas = await t.fim();
await b.close(); await fechar();
process.exit(falhas ? 1 : 0);
