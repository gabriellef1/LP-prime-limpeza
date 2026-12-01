// Rodada 30/11/2026, item 2 (menu da resposta 3 da Isa) e item 11 (Configurações da Prime > Prazos e valores), no mock:
// ordem exata, só três expansíveis, um submenu aberto por vez, recolher com o nome na dica (hover e foco do teclado),
// preferência por usuária, rotas antigas, Solicitações pelo Início, sem subtítulo permanente, permissão por perfil e
// histórico das configurações. node scripts/testa-menu-navegador.mjs
import { criarSuite, assert } from './lib-teste.mjs';
import { abrirNavegador, subirServidor } from './pw.mjs';
import { CREDENCIAIS_MOCK as C } from './fixtures/seed.js';

const t = criarSuite('menu e Configurações da Prime (mock)');
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
const ORDEM = ['Início', 'Agenda e Escala', 'Clientes', 'Profissionais', 'Pacotes', 'Financeiro', 'Gestão', 'Configurações da Prime'];

async function pagina({ largura = 1440, caminho = 'painel/', quem = C.prime[0], papel = 'prime_admin', ctx = null } = {}) {
  const contexto = ctx || await b.newContext({ viewport: { width: largura, height: 900 }, reducedMotion: 'reduce' });
  const p = await contexto.newPage(); p.erros = [];
  p.on('pageerror', (e) => p.erros.push(e.message)); p.on('console', (m) => m.type() === 'error' && p.erros.push(m.text()));
  await p.goto(base);
  await p.evaluate(([s]) => { localStorage.setItem('prime.seedDemo', 'agenda'); localStorage.setItem('prime.sessao', JSON.stringify(s)); }, [{ ator: 'prime', id: quem.id, nome: quem.nome, papel }]);
  await p.goto(`${base}${caminho}`); await p.waitForSelector('.p-casca');
  return p;
}
const dica = (p, sel) => p.locator(sel).evaluate((e) => getComputedStyle(e, '::after').content);

t.teste('ordem exata, Solicitações fora do menu, Ajuda e Treinamento separada embaixo; só três expansíveis', async () => {
  const p = await pagina();
  const nomes = await p.locator('.p-menu > .p-menu-lista > li > .p-menu-item .p-menu-rot').allInnerTexts();
  assert.deepEqual(nomes, ORDEM);
  assert.equal(await p.locator('.p-menu', { hasText: 'Solicitações' }).count(), 0, 'Solicitações não é item do menu');
  assert.equal(await p.locator('.p-menu-rodape [data-menu=ajuda]').innerText(), 'Ajuda e Treinamento');
  assert.deepEqual(await p.locator('.p-menu button[aria-controls^=p-sub-]').evaluateAll((l) => l.map((x) => x.dataset.menu)), ['financeiro', 'gestao', 'configuracoes']);
  assert.deepEqual(await p.locator('#p-sub-configuracoes a').allInnerTexts(), ['Prazos e valores', 'Configurações', 'Motivos e meta', 'Agenda e Escala', 'Preços e horários']);
  assert.deepEqual(await p.locator('#p-sub-gestao a').allInnerTexts(), ['Indicadores', 'Automações']);
  assert.deepEqual(p.erros, []);
});

t.teste('um submenu aberto por vez: abrir um fecha o outro', async () => {
  const p = await pagina();
  const fin = p.locator('[data-menu=financeiro]'); const ges = p.locator('[data-menu=gestao]'); const cfg = p.locator('[data-menu=configuracoes]');
  await fin.click(); assert.equal(await fin.getAttribute('aria-expanded'), 'true');
  await ges.click();
  assert.deepEqual([await fin.getAttribute('aria-expanded'), await ges.getAttribute('aria-expanded'), await cfg.getAttribute('aria-expanded')], ['false', 'true', 'false']);
  assert.equal(await p.locator('#p-sub-financeiro').isHidden(), true);
  await cfg.click();
  assert.deepEqual([await ges.getAttribute('aria-expanded'), await cfg.getAttribute('aria-expanded')], ['false', 'true']);
  await cfg.click(); assert.equal(await cfg.getAttribute('aria-expanded'), 'false', 'fecha de novo');
});

t.teste('recolher: só ícones, nome na dica no hover e no foco do teclado; lembrado por usuária; expansível recolhido expande o menu', async () => {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const p = await pagina({ ctx });
  await p.locator('.p-menu-alternar').click();
  assert.ok(await p.locator('.p-casca.p-casca-recolhida').count());
  assert.ok((await p.locator('.p-menu-col').evaluate((e) => e.getBoundingClientRect().width)) < 100, 'só ícones');
  await p.locator('[data-menu=clientes]').hover();
  assert.equal(await dica(p, '[data-menu=clientes]'), '"Clientes"');
  await p.mouse.move(900, 500);
  await p.locator('[data-menu=pacotes]').focus(); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.menu), 'pacotes');
  assert.equal(await dica(p, '[data-menu=pacotes]'), '"Pacotes"', 'dica no foco do teclado');
  assert.equal(await p.locator('[data-menu=pacotes]').evaluate((e) => e.getAttribute('aria-label') || e.textContent.trim()), 'Pacotes', 'nome acessível mesmo recolhido');
  await p.reload(); await p.waitForSelector('.p-casca');
  assert.ok(await p.locator('.p-casca.p-casca-recolhida').count(), 'lembrado depois de recarregar');
  // outra usuária no mesmo navegador: a preferência é de cada uma
  const outra = await pagina({ ctx, quem: C.prime[1] });
  assert.equal(await outra.locator('.p-casca.p-casca-recolhida').count(), 0, 'outra usuária: menu aberto');
  await outra.close();
  await p.evaluate((s) => localStorage.setItem('prime.sessao', JSON.stringify(s)), { ator: 'prime', id: C.prime[0].id, nome: C.prime[0].nome, papel: 'prime_admin' });
  await p.reload(); await p.waitForSelector('.p-casca.p-casca-recolhida');
  await p.locator('[data-menu=financeiro]').click();
  assert.equal(await p.locator('.p-casca.p-casca-recolhida').count(), 0, 'abrir um expansível recolhido expande o menu');
  assert.equal(await p.locator('[data-menu=financeiro]').getAttribute('aria-expanded'), 'true');
  await ctx.close();
});

t.teste('rotas antigas redirecionam; Solicitações continua, com acesso pelo Início; sem subtítulo permanente', async () => {
  const p = await pagina({ caminho: 'painel/?tela=gestao&sec=configuracoes' });
  await p.waitForURL(/tela=configuracoes/);
  assert.equal(await p.locator('h1').innerText(), 'Configurações da Prime');
  await p.goto(`${base}painel/?tela=gestao&sec=ajuda`); await p.waitForURL(/tela=ajuda/);
  assert.equal(await p.locator('h1').innerText(), 'Ajuda e Treinamento');
  assert.match(await p.locator('.p-conteudo').innerText(), /Em breve: vídeos, procedimentos e materiais de consulta/);
  await p.goto(`${base}painel/?aba=config`); await p.waitForSelector('.p-casca');
  assert.equal(await p.locator('h1').innerText(), 'Configurações da Prime');
  await p.goto(`${base}painel/?tela=inicio`);
  const link = p.locator('[data-sol-historico]');
  await link.waitFor();
  await link.click(); await p.waitForURL(/tela=solicitacoes&estado=todas/);
  assert.equal(await p.locator('h1').innerText(), 'Solicitações');
  for (const q of ['tela=financeiro', 'tela=configuracoes&aba=prazos', 'tela=clientes', 'tela=profissionais', 'tela=gestao&sec=indicadores', 'tela=solicitacoes']) {
    await p.goto(`${base}painel/?${q}`); await p.waitForSelector('.p-cabecalho h1');
    assert.equal(await p.locator('.p-cabecalho > div > p').count(), 0, `${q}: sem subtítulo`);
  }
  assert.deepEqual(p.erros, []);
});

t.teste('Prazos e valores: padrões da Isa; administração altera e o histórico mostra quem, de e para; aviso maior que o prazo recusado', async () => {
  const p = await pagina({ caminho: 'painel/?tela=configuracoes&aba=prazos' });
  await p.waitForSelector('[data-prazo=cobrancaJanelaDias]');
  const atual = (k) => p.locator(`[data-prazo="${k}"] [data-atual]`).innerText();
  assert.deepEqual(await Promise.all(['lgpd.diasPrazo', 'lgpd.diasAviso', 'cobrancaJanelaDias', 'pacoteValidadeDias', 'alimentacaoValorCentavos', 'renovacaoAutomatica'].map(atual)),
    ['15 dias', '3 dias', '7 dias', '31 dias', 'R$ 25,00', 'Ligada']); // na demonstração a renovação fica ligada (item 7); no homolog, desligada
  assert.match(await p.locator('[data-prazo=renovacaoAutomatica]').innerText(), /Desligada para clientes reais até a autorização da Isa/);
  await p.fill('#pv-cobrancaJanelaDias', '10');
  await p.locator('[data-prazo=cobrancaJanelaDias]').getByRole('button', { name: 'Salvar' }).click();
  await p.waitForFunction(() => /10 dias/.test(document.querySelector('[data-prazo=cobrancaJanelaDias] [data-atual]')?.textContent || ''));
  assert.match(await p.locator('.pv-hist').innerText(), /Equipe Prime: Pacotes: janela das próximas cobranças, de 7 para 10/);
  await p.fill('#pv-lgpd-diasAviso', '20');
  await p.locator('[data-prazo="lgpd.diasAviso"]').getByRole('button', { name: 'Salvar' }).click();
  await p.waitForFunction(() => /aviso tem que vir antes do vencimento/.test(document.body.textContent));
  assert.equal(await atual('lgpd.diasAviso'), '3 dias', 'não gravou');
  await p.fill('#pv-lgpd-porTipo-exclusao', '10');
  await p.locator('[data-prazo="lgpd.porTipo.exclusao"]').getByRole('button', { name: 'Salvar' }).click();
  await p.waitForFunction(() => /10 dias/.test(document.querySelector('[data-prazo="lgpd.porTipo.exclusao"] [data-atual]')?.textContent || ''));
  assert.equal(await atual('lgpd.diasPrazo'), '15 dias', 'o prazo geral continua');
  assert.deepEqual(p.erros, []);
});

t.teste('permissão por perfil: o atendimento vê Configurações da Prime, mas não altera', async () => {
  const p = await pagina({ caminho: 'painel/?tela=configuracoes&aba=prazos', papel: 'prime_atendimento' });
  await p.waitForSelector('[data-prazo=cobrancaJanelaDias]');
  assert.match(await p.locator('.p-conteudo').innerText(), /Só a administração altera estes valores/);
  assert.equal(await p.locator('.pv-tabela input, .pv-tabela button').count(), 0);
});

t.teste('celular: a gaveta tem o mesmo menu, um submenu por vez; 320 sem rolagem lateral', async () => {
  const p = await pagina({ largura: 390 });
  await p.locator('.p-barra-inferior').getByRole('button', { name: 'Menu' }).click();
  const g = p.getByRole('dialog', { name: 'Menu do painel' });
  assert.deepEqual(await g.locator('.p-menu-lista:not(.p-menu-baixo) > li > .p-menu-item .p-menu-rot').allInnerTexts(), ORDEM);
  await g.locator('[data-menu=financeiro]').click(); await g.locator('[data-menu=configuracoes]').click();
  assert.equal(await g.locator('[data-menu=financeiro]').getAttribute('aria-expanded'), 'false');
  assert.equal(await g.locator('[data-menu=configuracoes]').getAttribute('aria-expanded'), 'true');
  for (const q of ['tela=configuracoes&aba=prazos', 'tela=ajuda', 'tela=inicio']) {
    const x = await pagina({ largura: 320, caminho: `painel/?${q}` });
    await x.waitForTimeout(800);
    assert.ok(await x.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${q}: rolagem lateral em 320`);
  }
});

const falhas = await t.fim();
await b.close(); await fechar();
process.exit(falhas ? 1 : 0);
