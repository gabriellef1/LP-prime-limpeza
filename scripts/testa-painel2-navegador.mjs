// Painel v2 no navegador (mock, seed fictício). Cresce a cada entrega da etapa B.
// B2: casca (menu lateral e inferior com "Mais"), links antigos ?aba= viram a tela nova com a mesma seção, busca única,
// contador de solicitações e sino, menu da conta, sem rolagem lateral em 320/375/1440.
import { criarSuite, assert } from './lib-teste.mjs';
import { abrirNavegador, subirServidor, horarioComercial } from './pw.mjs';
import { dataNoFuso } from '../src/domain/calendario.js';
import { CONFIG_PRECOS } from '../src/config/precos.js';
import { CREDENCIAIS_MOCK as C } from './fixtures/seed.js';

const t = criarSuite('painel v2 no navegador (mock)');
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
async function paginaPrime(largura = 1440, caminho = 'painel/') {
  const ctx = await b.newContext({ viewport: { width: largura, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  p.erros = [];
  p.on('pageerror', (e) => p.erros.push(e.message));
  p.on('console', (m) => m.type() === 'error' && p.erros.push(m.text()));
  await p.goto(base);
  await p.evaluate((c) => localStorage.setItem('prime.sessao', JSON.stringify({ ator: 'prime', id: c.id, nome: c.nome, papel: 'prime_admin' })), C.prime[0]);
  await p.goto(`${base}${caminho}`);
  await p.waitForSelector('.p-casca');
  return p;
}

t.teste('B2 links antigos: ?aba=pagamentos abre Financeiro com a seção antiga; ?aba=precos abre Configurações da Prime na seção Preços', async () => {
  const p = await paginaPrime(1440, 'painel/?aba=pagamentos');
  await p.waitForSelector('.painel-legado');
  assert.equal(await p.locator('.p-submenu a[aria-current=page]').innerText(), 'Pagamentos');
  assert.equal(await p.locator('h1').innerText(), 'Financeiro');
  await p.goto(`${base}painel/?aba=precos`); await p.waitForSelector('.painel-legado');
  assert.equal(await p.locator('.p-submenu a[aria-current=page]').innerText(), 'Preços e horários');
  assert.equal(await p.locator('h1').innerText(), 'Configurações da Prime');
  assert.equal(await p.locator('nav[aria-label=Seções]').count(), 0, 'as seções navegam pelo submenu, sem abas repetidas na tela');
  assert.deepEqual(p.erros, []);
});

t.teste('B2 menu: Gestão abre e fecha o submenu (aria-expanded); o sino tem rótulo pro leitor de tela', async () => {
  const p = await paginaPrime();
  const g = p.locator('.p-menu button[aria-controls=p-sub-gestao]');
  const antes = await g.getAttribute('aria-expanded');
  await g.click();
  assert.notEqual(await g.getAttribute('aria-expanded'), antes);
  await p.waitForFunction(() => /pendências:/.test(document.querySelector('.p-topo a[aria-label*="endências"]')?.getAttribute('aria-label') || ''));
  assert.match(await p.locator('.p-topo a[aria-label*="pendências:"]').getAttribute('aria-label'), /^\d+ pendências: \d+ urgente/);
});

t.teste('B2 busca única: 3 letras mostram cliente e profissional; Enter abre o primeiro; termo curto não busca', async () => {
  const p = await paginaPrime();
  await p.fill('#p-busca', 'Fi');
  await p.waitForTimeout(500);
  assert.equal(await p.locator('#p-busca-res').isHidden(), true);
  await p.fill('#p-busca', 'Fictícia');
  await p.waitForSelector('#p-busca-res [role=option]');
  const texto = await p.locator('#p-busca-res').innerText();
  assert.match(texto, /Clientes[\s\S]*Ana Teste Fictícia/);
  await p.keyboard.press('ArrowDown');
  assert.equal(await p.locator('#p-busca-res [role=option]').first().getAttribute('aria-selected'), 'true');
  await p.keyboard.press('Enter');
  await p.waitForURL(/tela=clientes&cliente=/);
  await p.goto(`${base}painel/`); await p.waitForSelector('.p-casca');
  await p.fill('#p-busca', 'Fictícia'); await p.waitForSelector('#p-busca-res [role=option]');
  await p.fill('#p-busca', ''); await p.waitForTimeout(450);
  assert.equal(await p.locator('#p-busca-res').isHidden(), true, 'limpar a busca fecha os resultados');
  await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  assert.doesNotMatch(p.url(), /cliente=/, 'Enter com a busca vazia não abre resultado antigo');
  await p.fill('#p-busca', 'nenhumacoisa');
  await p.waitForFunction(() => /Nada encontrado/.test(document.querySelector('#p-busca-res')?.textContent || ''));
});

t.teste('B2 celular: atalhos embaixo + Menu; a gaveta tem o mesmo menu (ordem da Isa) e fecha com Esc; menu da conta tem Sair', async () => {
  const p = await paginaPrime(390);
  const barra = p.locator('.p-barra-inferior');
  assert.deepEqual((await barra.locator('a, button').allInnerTexts()).map((x) => x.replace(/\d+/g, '').trim()), ['Início', 'Agenda', 'Clientes', 'Pacotes', 'Menu']);
  await barra.getByRole('button', { name: 'Menu' }).click();
  const gaveta = p.getByRole('dialog', { name: 'Menu do painel' });
  assert.match(await gaveta.innerText(), /Início[\s\S]*Agenda e Escala[\s\S]*Clientes[\s\S]*Profissionais[\s\S]*Pacotes[\s\S]*Financeiro[\s\S]*Gestão[\s\S]*Configurações da Prime[\s\S]*Ajuda e Treinamento[\s\S]*Sair/);
  for (let i = 0; i < 14; i++) await p.keyboard.press('Tab');
  assert.ok(await p.evaluate(() => !!document.activeElement.closest('[role=dialog]')), 'Tab fica na gaveta');
  await gaveta.getByRole('button', { name: 'Fechar' }).click();
  assert.equal(await p.getByRole('dialog', { name: 'Menu do painel' }).count(), 0);
  await barra.getByRole('button', { name: 'Menu' }).click();
  await p.keyboard.press('Escape');
  assert.equal(await p.getByRole('dialog', { name: 'Menu do painel' }).count(), 0);
  await p.locator('.p-usuario').click();
  assert.equal(await p.locator('.p-topo [role=menu] button', { hasText: 'Sair' }).isVisible(), true);
});

t.teste('B2 sem rolagem lateral em 320, 375 e 1440 nas telas da casca', async () => {
  for (const w of [320, 375, 1440]) {
    for (const tela of ['inicio', 'solicitacoes', 'agenda', 'clientes', 'profissionais', 'financeiro', 'configuracoes', 'configuracoes&aba=prazos', 'ajuda']) {
      const p = await paginaPrime(w, `painel/?tela=${tela}`);
      await p.waitForSelector('.painel-legado, .p-vazio', { timeout: 15000 }).catch(() => {});
      const [sw, iw] = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
      assert.ok(sw <= iw, `${tela} em ${w}px: ${sw} > ${iw}`);
      assert.deepEqual(p.erros, [], `${tela} em ${w}px`);
      await p.context().close();
    }
  }
});

// ---------- B3: Início
const linhas = (p) => p.locator('[data-bloco=inicio-solicitacoes] tr.p-lin');
t.teste('B3 Início: o que precisa da equipe primeiro (solicitações novas e Precisa de você), depois o dia; cada um carrega sozinho; solicitações novas com a primeira camada e expansão', async () => {
  const p = await paginaPrime();
  await p.waitForSelector('[data-bloco=inicio-solicitacoes] tr.p-lin');
  const titulos = await p.locator('section.p-bloco:not([hidden]) h2').allInnerTexts();
  // ordem da imagem 05 da cliente (17/11/2026): solicitações, diárias de hoje e de amanhã, depois "Precisa de você"
  assert.deepEqual(titulos.filter((x) => ['Solicitações novas', 'Precisa de você', 'Diárias de hoje', 'Diárias de amanhã'].includes(x)), ['Solicitações novas', 'Diárias de hoje', 'Diárias de amanhã', 'Precisa de você']);
  // Motivos de cancelamento e Regiões mais atendidas saíram do Início a pedido da Isa (18/11/2026): só a meta fica
  assert.ok(titulos.includes('Meta de diárias') && !titulos.includes('Motivos de cancelamento') && !titulos.includes('Regiões mais atendidas'));
  assert.match(await p.locator('h1').innerText(), /^(Bom dia|Boa tarde|Boa noite), Equipe!$/);
  const l = linhas(p).first();
  // a data do seed é relativa a hoje: R$ 203,00 em dia comum e R$ 223,00 quando cai em sábado ou feriado (taxa de R$ 20,00).
  // O valor esperado sai da data que a própria linha mostra (em 18/11/2026 ela caía no feriado de 20/11 e o teste falhava).
  const [dd, mm] = (await l.innerText()).match(/(\d{2})\/(\d{2})/).slice(1);
  const hojeB3 = dataNoFuso(new Date(horarioComercial()).toISOString());
  let dataB3 = `${hojeB3.slice(0, 4)}-${mm}-${dd}`; if (dataB3 < hojeB3) dataB3 = `${Number(hojeB3.slice(0, 4)) + 1}-${mm}-${dd}`;
  const comTaxa = new Date(`${dataB3}T12:00:00Z`).getUTCDay() === 6 || CONFIG_PRECOS.feriados.includes(dataB3);
  assert.match(await l.innerText(), new RegExp(`Ana Teste Fictícia[\\s\\S]*Savassi - BH[\\s\\S]*Residencial[\\s\\S]*R\\$ ${comTaxa ? '223' : '203'},00`), `data ${dataB3}`);
  await l.getByRole('button', { name: /^Ver detalhes de/ }).click();
  await p.waitForFunction(() => /Nº da solicitação|Modalidade|Datas/.test(document.querySelector('[data-bloco=inicio-solicitacoes] tr.p-det')?.textContent || ''));
  assert.match(await p.locator('[data-bloco=inicio-solicitacoes] tr.p-det').innerText(), /Datas[\s\S]*Endereço/);
  assert.deepEqual(p.erros, []);
});

t.teste('B3 Aprovar é 1 clique a partir do Início: a linha sai e nasce a cobrança', async () => {
  const p = await paginaPrime();
  await p.waitForSelector('[data-bloco=inicio-solicitacoes] tr.p-lin');
  const antes = await linhas(p).count();
  await linhas(p).first().getByRole('button', { name: /^Aprovar a solicitação de/ }).click();
  await p.waitForFunction((n) => document.querySelectorAll('[data-bloco=inicio-solicitacoes] tr.p-lin').length === n - 1, antes);
  assert.deepEqual(p.erros, []);
});

t.teste('B3 Recusar pede motivo padronizado; Negociar data manda a proposta e marca a linha', async () => {
  const p = await paginaPrime();
  await p.waitForSelector('[data-bloco=inicio-solicitacoes] tr.p-lin');
  const l = linhas(p).first();
  await l.getByRole('button', { name: /^Negociar data com/ }).click();
  const dlg = p.getByRole('dialog');
  await dlg.getByRole('button', { name: 'Enviar proposta à cliente' }).click();
  assert.match(await dlg.innerText(), /Escolha a nova data/);
  const { somarDias } = await import('../src/domain/calendario.js');
  let d = somarDias(new Date().toISOString().slice(0, 10), 3); while (new Date(`${d}T12:00:00Z`).getUTCDay() === 0) d = somarDias(d, 1);
  await dlg.locator('#neg-data').fill(d);
  await dlg.getByRole('button', { name: 'Enviar proposta à cliente' }).click();
  await p.waitForFunction(() => /Data proposta:/.test(document.querySelector('[data-bloco=inicio-solicitacoes]')?.textContent || ''));
  const antes = await linhas(p).count();
  await linhas(p).first().getByRole('button', { name: /^Recusar a solicitação de/ }).click();
  const m = p.getByRole('dialog');
  await m.getByRole('button', { name: 'Recusar e avisar a cliente' }).click();
  assert.match(await m.innerText(), /Escolha o motivo/);
  await m.locator('select').selectOption({ index: 1 });
  await m.getByRole('button', { name: 'Recusar e avisar a cliente' }).click();
  await p.waitForFunction((n) => document.querySelectorAll('[data-bloco=inicio-solicitacoes] tr.p-lin').length === n - 1 || /Nenhuma solicitação nova/.test(document.querySelector('[data-bloco=inicio-solicitacoes]')?.textContent || ''), antes);
  assert.deepEqual(p.erros, []);
});

t.teste('B3 Precisa de você: item com ação direta, filtro por tipo; blocos vazios somem; indicadores com tabela alternativa', async () => {
  const p = await paginaPrime();
  await p.waitForSelector('[data-bloco=inicio-pendencias] .p-lista, [data-bloco=inicio-pendencias] .p-resolvido');
  const pend = p.locator('[data-bloco=inicio-pendencias]');
  if (await pend.locator('.p-lista li').count()) {
    assert.match(await pend.innerText(), /Cadastro de profissional pra analisar/);
    await pend.getByRole('button', { name: /^Contratos/ }).click();
    assert.ok(await pend.locator('.p-lista li[data-tipo=cadastro_profissional]').count() >= 1);
  }
  for (const b of ['inicio-standby', 'inicio-alertas', 'inicio-cadastros']) {
    const sec = p.locator(`[data-bloco=${b}]`);
    await p.waitForFunction((id) => { const s = document.querySelector(`[data-bloco=${id}]`); return s && (s.hidden || !s.querySelector('.esqueleto')); }, b);
    if (await sec.isVisible()) assert.ok(await sec.locator('.p-lista li').count() >= 1, `${b} visível só com itens`);
  }
  assert.equal(await p.locator('[data-bloco=inicio-motivos], [data-bloco=inicio-regioes]').count(), 0, 'motivos e regiões fora do Início (Isa, 18/11)');
  assert.deepEqual(p.erros, []);
});

// ---------- B4: demais telas
t.teste('B4 as 16 abas antigas abrem a tela nova com a mesma seção (nada some)', async () => {
  const p = await paginaPrime();
  // agenda e atribuir abrem a Agenda e Escala (tela própria, sem seção antiga); a agenda por profissional mora em Profissionais
  for (const aba of ['agenda', 'atribuir']) {
    await p.goto(`${base}painel/?aba=${aba}`); await p.waitForSelector('.ae-cab h1');
    assert.equal(await p.locator('h1').innerText(), 'Agenda e Escala', aba);
  }
  const MAPA = { solicitacoes: 'Solicitações', pagamentos: 'Financeiro', clientes: 'Clientes', prospeccao: 'Clientes', privacidade: 'Clientes',
    cadastros: 'Profissionais', avaliacoes: 'Profissionais', notificacoes: 'Automações', config: 'Configurações da Prime', precos: 'Configurações da Prime', ajuda: 'Ajuda e Treinamento' };
  for (const [aba, titulo] of Object.entries(MAPA)) {
    await p.goto(`${base}painel/?aba=${aba}`);
    await p.waitForSelector('.painel-legado, .p-vazio, .cl-inds, .p-bloco, .eq-tabela', { timeout: 15000 }); // Clientes (fase D) e Equipe de Profissionais (D1, 16/12): telas novas
    assert.equal(await p.locator('h1').innerText(), titulo, aba);
  }
  assert.deepEqual(p.erros, []);
});

t.teste('B4 Solicitações: filtro de situação na URL, lista com as ações e o link ?pedido= abre o painel lateral', async () => {
  const p = await paginaPrime(1440, 'painel/?tela=solicitacoes');
  await p.waitForSelector('[data-solicitacao]');
  assert.match(await p.locator('[role=status]').first().innerText(), /2 solicitações/);
  await p.getByRole('group', { name: 'Situação' }).getByRole('button', { name: 'Confirmadas' }).click();
  await p.waitForURL(/estado=confirmadas/); await p.waitForSelector('text=Nenhuma solicitação com esses filtros.');
  await p.goto(`${base}painel/?tela=solicitacoes&estado=todas`); await p.waitForSelector('[data-solicitacao]');
  const id = await p.locator('[data-solicitacao]').first().getAttribute('data-solicitacao');
  await p.goto(`${base}painel/?tela=solicitacoes&estado=todas&pedido=${id}`);
  await p.waitForSelector('aside.p-lateral');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('aside.p-lateral').count(), 0);
  assert.deepEqual(p.erros, []);
});

t.teste('Agenda e Escala no lugar da Escala do dia: solicitação aprovada aparece com Sugerida; revisar e enviar uma por uma', async () => {
  const p = await paginaPrime(1440, 'painel/?tela=solicitacoes');
  await p.waitForSelector('[data-solicitacao]');
  await p.locator('[data-solicitacao]').first().getByRole('button', { name: /^Aprovar a solicitação de/ }).click(); // Ana: diária avulsa
  await p.waitForFunction(() => document.querySelectorAll('[data-solicitacao]').length === 1);
  const data = await p.evaluate(async () => { const { api } = await import('/LP-prime-limpeza/src/services/api.js'); const r = await api.painelSolicitacoes({ estado: 'aguardando' }); return r.itens[0].primeiraData; });
  await p.goto(`${base}painel/?tela=agenda&data=${data}`);
  await p.waitForSelector('tr.ae-lin');
  const lin = p.locator('tr.ae-lin').first();
  assert.match(await lin.locator('.ae-pag').innerText(), /Pendente/, 'pagamento pendente não trava a escala');
  await lin.getByRole('button', { name: /^Revisar a diária/ }).click();
  await p.waitForFunction(() => document.querySelector('tr.ae-lin [data-acao=enviar]'));
  await p.locator('tr.ae-lin').first().locator('[data-acao=enviar]').click();
  await p.waitForFunction(() => /Enviada|Aguardando/.test(document.querySelector('tr.ae-lin .ae-status')?.textContent || ''));
  await p.goto(`${base}painel/?tela=profissionais&aba=agenda`); await p.waitForSelector('.painel-legado, .p-vazio');
  assert.equal(await p.locator('nav[aria-label=Seções] a[aria-current=page]').innerText(), 'Disponibilidade'); // spec de Profissionais (03/12): três abas, Equipe, Processo seletivo e Disponibilidade
  assert.deepEqual(p.erros, []);
});

t.teste('B4 Profissionais: habilidades salvas aparecem como ícones; Financeiro: registrar adiantamento e recusar com motivo; Gestão: motivo novo e meta', async () => {
  const p = await paginaPrime(1440, 'painel/?tela=profissionais');
  await p.waitForSelector('[data-profissional]');
  const linha = p.locator('[data-profissional]', { hasText: 'Maria Teste Fictícia' });
  await linha.getByRole('button', { name: 'Habilidades' }).click();
  await p.locator('#hab-passadoria').check();
  await p.getByRole('button', { name: 'Salvar habilidades' }).click();
  await p.waitForFunction(() => [...document.querySelectorAll('[data-profissional] .p-habilidades [role=img]')].some((x) => x.getAttribute('aria-label') === 'Passadoria'));
  await p.goto(`${base}painel/?tela=financeiro&aba=adiantamentos`);
  await p.getByRole('button', { name: 'Registrar pedido da profissional' }).click();
  await p.fill('#rp-valor', '80,00');
  await p.getByRole('button', { name: 'Registrar', exact: true }).click();
  await p.waitForSelector('[data-solicitacao]');
  await p.locator('[data-solicitacao]').first().getByRole('button', { name: 'Recusar' }).click();
  await p.getByRole('dialog').locator('textarea').fill('Fora da política (teste)');
  await p.getByRole('dialog').getByRole('button', { name: 'Recusar' }).click();
  await p.waitForFunction(() => /Recusado/.test(document.querySelector('[data-solicitacao]')?.textContent || ''));
  await p.goto(`${base}painel/?tela=configuracoes&aba=motivos`);
  await p.waitForSelector('#novo-cancelamento');
  await p.fill('#novo-cancelamento', 'Chuva forte (teste)');
  await p.locator('#novo-cancelamento').locator('xpath=../..').getByRole('button', { name: 'Adicionar' }).click();
  await p.waitForSelector('[data-motivo="cancelamento:chuva_forte_teste"]');
  await p.fill('#meta-pct', '15'); await p.getByRole('button', { name: 'Salvar meta' }).click();
  await p.waitForFunction(() => /Meta salva/.test(document.body.textContent));
  await p.goto(`${base}painel/?tela=inicio`);
  await p.waitForFunction(() => /\+15% sobre o mês anterior/.test(document.querySelector('[data-bloco=inicio-meta]')?.textContent || ''));
  assert.deepEqual(p.erros, []);
});

t.teste('B4 Clientes: a busca abre a ficha com a linha do tempo única e o resumo', async () => {
  const p = await paginaPrime();
  await p.fill('#p-busca', 'Ana Teste');
  await p.waitForSelector('#p-busca-res [role=option]');
  await p.keyboard.press('Enter');
  // fase E: a busca abre o perfil; a linha do tempo fica no Resumo, recolhida (7.5)
  await p.waitForSelector('.pf-hist-cli summary');
  await p.locator('.pf-hist-cli summary').click();
  await p.waitForSelector('#tl-titulo');
  const txt = await p.locator('main').innerText();
  assert.match(txt, /Ana Teste Fictícia[\s\S]*Solicitações[\s\S]*Diárias feitas[\s\S]*Linha do tempo[\s\S]*Solicitação enviada/);
  assert.ok(!/\bI01\b|\bC01\b/.test(txt), 'mensagens com a descrição, não o código; só as da cliente');
  assert.deepEqual(p.erros, []);
});

t.teste('demonstração (seed rico): todos os blocos do Início com dados, urgências marcadas, sem erro no console', async () => {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage(); const erros = [];
  p.on('pageerror', (e) => erros.push(e.message)); p.on('console', (m) => m.type() === 'error' && erros.push(m.text()));
  await p.goto(base);
  await p.evaluate((c) => { localStorage.setItem('prime.sessao', JSON.stringify({ ator: 'prime', id: c.id, nome: c.nome, papel: 'prime_admin' })); localStorage.setItem('prime.seedDemo', 'painel'); }, C.prime[1]);
  await p.goto(`${base}painel/?tela=inicio`);
  await p.waitForSelector('[data-bloco=inicio-solicitacoes] tr.p-lin', { timeout: 30000 });
  await p.waitForFunction(() => document.querySelectorAll('section.p-bloco').length >= 8 && document.querySelectorAll('section.p-bloco .esqueleto').length === 0, null, { timeout: 30000 });
  for (const b2 of ['inicio-solicitacoes', 'inicio-pendencias', 'inicio-alertas', 'inicio-cadastros']) assert.ok(await p.locator(`[data-bloco=${b2}] .p-lista li, [data-bloco=${b2}] tr.p-lin`).count() >= 1, b2);
  // imagem 05 da cliente (17/11/2026, "layout 100 por cento igual"): no computador todos os blocos começam abertos, lado a
  // lado (no celular os secundários continuam recolhidos, teste B6); recolher continua valendo e fica guardado
  for (const b2 of ['inicio-amanha', 'inicio-alertas', 'inicio-cadastros', 'inicio-meta']) assert.equal(await p.locator(`[data-bloco=${b2}] .p-recolher`).getAttribute('aria-expanded'), 'true', `${b2} começa aberto`);
  assert.match(await p.locator('[data-bloco=inicio-pendencias] .p-bloco-cab').innerText(), /\d+ urgentes?/);
  // pagamento pendente não trava nada (spec da Agenda, seção 7): no Início é atenção, nunca urgente vermelho
  assert.equal(await p.locator('[data-bloco=inicio-pendencias] li.urgente[data-tipo=pagamento_vencido]').count(), 0, 'pagamento vencido não é urgente');
  assert.match(await p.locator('[data-bloco=inicio-meta] .p-bloco-cab').innerText(), /\d+ de \d+ \(\d+%\)/);
  assert.match(await p.locator('[data-bloco=inicio-meta]').innerText(), /Mês anterior[\s\S]*\d+/);
  // a meta, sozinha na última fileira, ocupa a largura toda (sem os dois buracos de Motivos e Regiões)
  assert.ok(await p.evaluate(() => { const m = document.querySelector('[data-bloco=inicio-meta]').getBoundingClientRect(); const l = document.querySelector('.p-ini-l4').getBoundingClientRect(); return Math.abs(m.width - l.width) < 2; }), 'meta na largura toda');
  assert.match(await p.locator('.p-sistema-btn').innerText(), /\d+ ações automáticas hoje/);
  assert.deepEqual(erros, []);
  await ctx.close();
});

// ---------- B5: linguagem, ajuda e tour
t.teste('B5 tour: convite no 1º acesso (não cobre nada); "Agora não" some e lembra; pela Ajuda o tour passa pelos 5 passos e Esc fecha', async () => {
  const p = await paginaPrime();
  await p.waitForSelector('.p-tour-convite');
  await p.getByRole('button', { name: 'Agora não' }).click();
  await p.reload(); await p.waitForSelector('[data-bloco=inicio-solicitacoes] tr.p-lin');
  assert.equal(await p.locator('.p-tour-convite').count(), 0, 'lembra a escolha');
  await p.goto(`${base}painel/?tela=ajuda&aba=ajuda`);
  await p.getByRole('link', { name: 'Ver o tour de novo' }).click();
  await p.waitForSelector('.p-tour[role=dialog]');
  const titulos = [];
  for (let i = 0; i < 5; i++) {
    titulos.push(await p.locator('#p-tour-titulo').innerText());
    assert.equal(await p.locator('.p-tour-alvo').count(), 1, 'aponta pra algo real da tela');
    if (i < 4) await p.getByRole('button', { name: 'Próximo' }).click();
  }
  assert.deepEqual(titulos, ['As partes do painel', 'Uma busca só', 'Solicitações novas', 'Precisa de você', 'Sistema trabalhando por você']);
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.p-tour').count(), 0);
  assert.deepEqual(p.erros, []);
});

t.teste('B5 ajuda e linguagem: 14 tarefas partindo do Início, com imagem e link; nenhum termo técnico nas telas principais', async () => {
  const p = await paginaPrime(1440, 'painel/?tela=ajuda&aba=ajuda');
  await p.waitForSelector('.ajuda-tarefa');
  assert.equal(await p.locator('.ajuda-tarefa').count(), 14);
  const quebradas = await p.evaluate(async () => (await Promise.all([...document.querySelectorAll('.print-ajuda')].map(async (i) => ((await fetch(i.src)).ok ? null : i.src)))).filter(Boolean));
  assert.deepEqual(quebradas, []);
  for (const q of ['tela=inicio', 'tela=solicitacoes&estado=todas', 'tela=financeiro', 'tela=configuracoes&aba=config', 'tela=configuracoes&aba=prazos', 'tela=profissionais']) {
    await p.goto(`${base}painel/?${q}`); await p.waitForTimeout(1500);
    const txt = await p.locator('body').innerText();
    for (const j of [/\btxid\b/i, /\bworker\b/i, /\bmotor\b/i, /\bflag\b/i, /idempot/i, /\bRPC\b/, /\bpayload\b/i, /lgpd_|p\d_[a-z]/]) assert.ok(!j.test(txt), `${q}: ${j}`);
  }
});

// ---------- B6: celular
t.teste('B6 celular: indicadores e listas secundárias começam recolhidos; ações com alvo de 44 px; cartão sem coluna secundária; 320 sem rolagem lateral', async () => {
  for (const w of [390, 320]) {
    const p = await paginaPrime(w);
    await p.waitForSelector('[data-bloco=inicio-solicitacoes] tr.p-lin');
    for (const b2 of ['inicio-meta']) assert.equal(await p.locator(`[data-bloco=${b2}] .p-recolher`).getAttribute('aria-expanded'), 'false', `${b2} recolhido em ${w}`);
    assert.equal(await p.locator('[data-bloco=inicio-solicitacoes] .p-recolher').getAttribute('aria-expanded'), 'true', 'a prioridade fica aberta');
    const pequenos = await p.evaluate(() => [...document.querySelectorAll('[data-bloco=inicio-solicitacoes] .p-acoes-cel button, [data-bloco=inicio-pendencias] .p-acoes-item button, .p-recolher, .p-barra-inferior a, .p-barra-inferior button')]
      .filter((x) => x.getClientRects().length).map((x) => x.getBoundingClientRect()).filter((r) => r.height < 44 || r.width < 40).length);
    assert.equal(pequenos, 0, `alvos menores que 44 px em ${w}`);
    for (const td of await p.locator('[data-bloco=inicio-solicitacoes] tr.p-lin').first().locator('td.p-oculta-celular').all()) assert.equal(await td.isVisible(), false); // Local e Imóvel ficam no detalhe
    const [sw, iw] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    assert.ok(sw <= iw, `${w}: ${sw} > ${iw}`);
    assert.equal(await p.locator('.p-barra-inferior').evaluate((e) => getComputedStyle(e).position), 'fixed');
    assert.deepEqual(p.erros, []);
    await p.context().close();
  }
});

t.teste('entrega final: "..." abre a solicitação completa sem erro; Alertas recolhido mostra o primeiro alerta, específico', async () => {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage(); const erros = [];
  p.on('pageerror', (e) => erros.push(e.message));
  await p.goto(base);
  await p.evaluate((c) => { localStorage.setItem('prime.sessao', JSON.stringify({ ator: 'prime', id: c.id, nome: c.nome, papel: 'prime_admin' })); localStorage.setItem('prime.seedDemo', 'painel'); localStorage.setItem('prime.painel.tour', '"visto"'); }, C.prime[1]);
  await p.goto(`${base}painel/?tela=inicio`);
  await p.waitForSelector('[data-bloco=inicio-solicitacoes] tr.p-lin', { timeout: 30000 });
  for (let i = 0; i < Math.min(3, await p.locator('[data-bloco=inicio-solicitacoes] tr.p-lin').count()); i++) {
    await p.locator('[data-bloco=inicio-solicitacoes] tr.p-lin').nth(i).getByRole('button', { name: 'Ver a solicitação completa' }).click();
    const lat = p.locator('.p-lateral'); await lat.waitFor();
    await p.waitForFunction(() => !document.querySelector('.p-lateral .esqueleto'));
    assert.doesNotMatch(await lat.innerText(), /Não deu pra carregar/, `solicitação ${i + 1}`);
    await p.keyboard.press('Escape'); await lat.waitFor({ state: 'detached' });
  }
  await p.waitForFunction(() => !document.querySelector('[data-bloco=inicio-alertas] .esqueleto'));
  // no computador os alertas nascem abertos (imagem 05); recolhido, o cabeçalho mostra o primeiro alerta
  if (await p.locator('[data-bloco=inicio-alertas] .p-recolher').getAttribute('aria-expanded') === 'true') await p.locator('[data-bloco=inicio-alertas] .p-recolher').click();
  assert.match(await p.locator('[data-bloco=inicio-alertas] .p-bloco-cab').innerText(), /\S+.*(vence|Avaliação|Documento|pacote)/i, 'alerta específico no cabeçalho recolhido');
  assert.deepEqual(erros, []);
  await ctx.close();
});

await t.fim();
await b.close(); await fechar();
