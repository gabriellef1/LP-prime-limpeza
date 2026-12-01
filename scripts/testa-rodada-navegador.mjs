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

t.teste('C cobranças dos pacotes: três grupos com contador e filtro próprios (Próximas, A cobrar = a enviar, Em atraso); cada cobrança num grupo só', async () => {
  const p = await pagina('painel/?tela=pacotes');
  await p.waitForSelector('.pc-inds');
  const txt = await p.locator('.pc-inds').innerText();
  assert.match(txt, /Próximas cobranças[\s\S]*próximos 7 dias[\s\S]*A cobrar[\s\S]*cobranças a enviar[\s\S]*Em atraso/);
  await p.locator('.pc-inds button', { hasText: 'Próximas cobranças' }).click();
  await p.waitForFunction(() => !document.querySelector('.esqueleto'));
  const primeiro = p.locator('[data-pacote]').first();
  await primeiro.waitFor(); // demonstração com ao menos uma próxima cobrança
  await p.goto(`${base}painel/?tela=pacotes&pacote=${await primeiro.getAttribute('data-pacote')}`);
  await p.waitForSelector('.pc-parcela');
  const grupos = await p.locator('.pc-parcela [data-grupo]').evaluateAll((l) => l.map((x) => x.dataset.grupo));
  assert.ok(grupos.includes('proximas'), JSON.stringify(grupos));
  for (const li of await p.locator('.pc-parcela').all()) assert.ok((await li.locator('[data-grupo]').count()) <= 1, 'uma cobrança num grupo só');
  assert.deepEqual(p.erros, []);
});

t.teste('C pagamento parcial: a administração registra valor menor; vira "Parcialmente paga" com saldo e histórico; o atendimento não tem a opção', async () => {
  const p = await pagina('painel/?tela=clientes');
  await p.waitForSelector('table.cl-tabela tbody tr');
  await p.fill('.cl-barra input[type=search]', 'Marcos Vieira');
  await p.waitForFunction(() => document.querySelectorAll('table.cl-tabela tbody tr').length === 1);
  const id = await p.locator('table.cl-tabela tbody tr').getAttribute('data-cliente');
  await p.goto(`${base}painel/?tela=clientes&cliente=${id}&sec=financeiro`); await p.waitForSelector('.fn-inds');
  await p.waitForFunction(() => !document.querySelector('.esqueleto'));
  await p.locator('.pf-chip', { hasText: 'Pendências' }).click(); await p.waitForFunction(() => !document.querySelector('.esqueleto'));
  const linha = p.locator('table.cl-tabela tbody tr', { has: p.locator('.selo', { hasText: /Em aberto/ }) }).filter({ hasNotText: 'Multa' }).first();
  await linha.waitFor();
  const lid = await linha.getAttribute('data-lancamento');
  await linha.locator('.ae-mais').click();
  await p.locator('.p-modal').getByRole('button', { name: 'Registrar recebimento parcial' }).click();
  await p.fill('#rp-parcial-valor', '50,00');
  await p.locator('.p-modal').getByRole('button', { name: 'Registrar', exact: true }).click();
  const nova = p.locator(`table.cl-tabela tbody tr[data-lancamento="${lid}"]`);
  await p.waitForFunction((x) => /Parcialmente paga/.test(document.querySelector(`tr[data-lancamento="${x}"]`)?.textContent || ''), lid);
  await nova.locator('.ae-mais').click();
  await p.locator('.p-modal').getByRole('button', { name: 'Ver detalhes' }).click();
  await p.waitForFunction(() => /Recebido \(parcial\)[\s\S]*R\$ 50,00[\s\S]*Saldo restante/.test(document.querySelector('.p-modal')?.textContent || ''));
  await p.waitForSelector('[data-recebimentos] li:not(.p-sec)');
  assert.match(await p.locator('[data-recebimentos]').innerText(), /R\$ 50,00 · registrado por Equipe Prime/);
  const a = await pagina(`painel/?tela=clientes&cliente=${id}&sec=financeiro`, { papel: 'prime_atendimento' });
  await a.waitForSelector('.fn-inds'); await a.waitForFunction(() => !document.querySelector('.esqueleto'));
  await a.locator(`table.cl-tabela tbody tr[data-lancamento="${lid}"] .ae-mais`).click();
  assert.equal(await a.locator('.p-modal').getByRole('button', { name: 'Registrar recebimento parcial' }).count(), 0);
  assert.deepEqual(p.erros, []);
});

t.teste('E adicional de alimentação: pendência com nome, valor e Pix; OK confirma; lançamento separado no Financeiro e na Carteira', async () => {
  const p = await pagina('painel/?tela=inicio');
  const item = p.locator('[data-tipo=adicional_alimentacao]').first();
  await item.waitFor();
  assert.match(await item.innerText(), /Adicional de alimentação: [\s\S]*R\$ 25,00 · Pix: pix\.profissional\d+@exemplo\.com · repasse integral no próprio dia, antes do almoço/);
  const nome = (await item.locator('b').innerText()).replace(/^Urgente: /, '').replace('Adicional de alimentação: ', '');
  await item.getByRole('button', { name: /confirmar o pagamento/ }).click();
  await p.waitForFunction(() => !document.querySelector('[data-tipo=adicional_alimentacao]'));
  await p.goto(`${base}painel/?tela=financeiro&aba=adiantamentos`);
  await p.waitForSelector('[data-adicionais] table');
  const linhas = await p.locator('[data-adicionais] tbody tr').allInnerTexts();
  assert.ok(linhas.filter((l) => /Adicional de alimentação/.test(l) && /Pago/.test(l)).length >= 2, linhas.join(' | '));
  await p.goto(`${base}painel/?tela=profissionais`);
  await p.waitForSelector('[data-profissional]');
  await p.locator('[data-profissional]', { hasText: nome }).getByRole('button', { name: `Carteira de ${nome}` }).click();
  await p.waitForSelector('[data-carteira] table');
  assert.match(await p.locator('#cart-pix').inputValue(), /^pix\.profissional\d+@exemplo\.com$/);
  assert.match(await p.locator('[data-carteira]').innerText(), /Adicional de alimentação[\s\S]*não desconta do repasse habitual[\s\S]*R\$ 25,00[\s\S]*Pago/);
  assert.deepEqual(p.erros, []);
});

t.teste('F layout fiel às imagens: perfil (cabeçalho numa linha, Agendados, Filtros recolhidos), pacotes (tabela e detalhes)', async () => {
  const p = await pagina('painel/?tela=clientes');
  await p.waitForSelector('table.cl-tabela tbody tr');
  const id = await p.locator('table.cl-tabela tbody tr').first().getAttribute('data-cliente');
  await p.goto(`${base}painel/?tela=clientes&cliente=${id}&sec=atendimentos`); await p.waitForSelector('.pf-chips');
  const [nome, inds, novo] = await Promise.all(['.pf-id', '.pf-inds', '.pf-novo'].map((s) => p.locator(s).evaluate((e) => Math.round(e.getBoundingClientRect().top))));
  assert.ok(Math.abs(nome - inds) < 40 && Math.abs(inds - novo) < 40, `cabeçalho numa linha: ${nome} ${inds} ${novo}`);
  assert.equal(await p.locator('#pf-at-filtros').isHidden(), true, 'filtros recolhidos');
  await p.getByRole('button', { name: /^Filtros/ }).click();
  assert.equal(await p.locator('#pf-at-filtros').isVisible(), true);
  await p.getByRole('button', { name: /^Agendados \(/ }).click();
  await p.waitForFunction(() => /^\s*Agendados/.test(document.querySelector('.pf-chip[aria-pressed=true]')?.innerText || ''));
  const sits = await p.locator('tr[data-atendimento]').evaluateAll((l) => l.map((x) => x.dataset.situacao));
  assert.ok(sits.length && sits.every((x) => x === 'agendado'), JSON.stringify(sits));
  await p.goto(`${base}painel/?tela=pacotes`); await p.evaluate(() => localStorage.setItem('prime.painel.pacotes.vista', 'tabela')); await p.reload();
  await p.waitForSelector('table tbody tr[data-pacote]');
  assert.deepEqual(await p.locator('table thead th').allTextContents(), ['Cliente/Pacote', 'Período', 'Atendimentos', 'Profissional', 'Financeiro', 'Cobrança/NF', 'Renovação', 'Ações']);
  const pid = await p.locator('table tbody tr[data-pacote]').first().getAttribute('data-pacote');
  await p.goto(`${base}painel/?tela=pacotes&pacote=${pid}`); await p.waitForSelector('.pc-parcela');
  const secoes = await p.locator('.pc-sec h2').allInnerTexts();
  assert.ok(secoes.indexOf('Período do pacote') >= 0 && secoes.indexOf('Financeiro') === secoes.indexOf('Período do pacote') + 1, JSON.stringify(secoes));
  assert.ok(await p.getByRole('button', { name: 'Enviar para conferência (cliente)' }).count());
  assert.match(await p.locator('[data-hist-resumo]').innerText(), /Principais ações e tratativas\./);
  assert.deepEqual(p.erros, []);
});

const falhas = await t.fim();
await b.close(); await fechar();
process.exit(falhas ? 1 : 0);
