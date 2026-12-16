// Módulo Clientes (fase D) no navegador, mock com o seed da demonstração (qualquer dia): abas, indicadores, faixa de
// reativação, colunas na ordem da spec, busca, filtros, paginação de 15, + Novo cliente com duplicidade, alertas (por escrito
// na lista e por ícone na Recuperação e na Agenda), Recuperação (9 colunas, ações) e LGPD. 1440 e 390 sem rolagem lateral.
// node scripts/testa-clientes-navegador.mjs [--shots]
import { mkdirSync } from 'node:fs';
import { criarSuite, assert } from './lib-teste.mjs';
import { abrirNavegador, subirServidor } from './pw.mjs';
import { CREDENCIAIS_MOCK as C } from './fixtures/seed.js';

const SHOTS = process.argv.includes('--shots');
const PASTA = '/mnt/c/Users/gabri/OneDrive/Área de Trabalho/Prime_Limpeza/prints-turno/D';
if (SHOTS) mkdirSync(PASTA, { recursive: true });
const t = criarSuite('clientes no navegador (mock)');
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
const COLUNAS = ['Cliente', 'Alertas e restrições', 'Contato', 'Endereço principal (área)', 'Serviços', 'Saldo do pacote', 'Diárias realizadas', 'Último atendimento', 'Próximo atendimento', 'Ações'];
const COLUNAS_REC = ['Cliente', 'Alerta', 'Histórico do cliente', 'Região/Cidade', 'Etapa em que parou', 'Preenchimento', 'Último contato', 'Situação', 'Ações'];

async function pagina(largura, papel = 'prime_admin') {
  const ctx = await b.newContext({ viewport: { width: largura, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  p.erros = []; p.largura = largura;
  p.on('pageerror', (e) => p.erros.push(e.message));
  p.on('console', (m) => m.type() === 'error' && p.erros.push(m.text()));
  await p.goto(base);
  await p.evaluate((s) => { localStorage.setItem('prime.seedDemo', 'agenda'); localStorage.setItem('prime.sessao', JSON.stringify(s)); }, { ator: 'prime', id: C.prime[0].id, nome: C.prime[0].nome, papel });
  return p;
}
const abrir = async (p, aba) => { await p.goto(`${base}painel/?tela=clientes&aba=${aba}`); await p.waitForSelector('.cl-inds'); await p.waitForFunction(() => !document.querySelector('.esqueleto')); };
// rodada visual fiel (03/12): o cabeçalho da lista geral mostra o total ao lado de "Cliente", como na imagem clientes-1
const cabecalhos = async (p) => (await p.locator('table.cl-tabela thead th').allTextContents()).map((x) => x.replace(/\s*\(\d[\d.]*\)$/, '').trim());
const semOverflow = async (p) => { const [w, v] = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w <= v, `rolagem lateral em ${p.largura}: ${w} > ${v}`); };
const foto = async (p, nome) => { if (SHOTS) await p.screenshot({ path: `${PASTA}/${nome}-${p.largura}.png`, fullPage: true }); };

for (const largura of [1440, 390]) {
  t.teste(`02 Clientes (${largura}): três abas, quatro indicadores clicáveis, reativação, 10 colunas na ordem, alertas por escrito, paginação de 15`, async () => {
    const p = await pagina(largura);
    await abrir(p, 'clientes');
    assert.deepEqual((await p.locator('nav.abas a').allTextContents()).map((x) => x.replace(/\d+$/, '').trim()), ['Clientes', 'Recuperação', 'Pedidos de dados (LGPD)']);
    assert.ok(!(await p.locator('main').innerText()).includes('Cadastros sem solicitação'), 'a aba antiga virou Recuperação');
    const inds = await p.locator('.cl-inds').innerText();
    for (const x of ['Total de clientes', 'Novos neste mês', 'Atendidos neste mês', 'Clientes com pacote ativo']) assert.ok(inds.includes(x), x);
    const reat = await p.locator('.cl-reat').innerText();
    assert.match(reat, /Clientes para reativação[\s\S]*Sem nova solicitação de atendimento\.[\s\S]*1 clientes[\s\S]*Há 30 a 59 dias[\s\S]*Há 60 a 89 dias[\s\S]*Há 90 dias ou mais[\s\S]*Acessar prospecção/);
    assert.deepEqual(await cabecalhos(p), COLUNAS);
    assert.ok(await p.locator('table.cl-tabela tbody tr').count() <= 15);
    assert.match(await p.locator('.cl-pag').innerText(), /Mostrando 1 – 15 de \d+ clientes/);
    // alertas por escrito, imediatamente após o nome; sem alerta, traço
    const larissa = p.locator('tr', { hasText: 'Larissa Nogueira' });
    assert.match(await larissa.locator('td').nth(1).innerText(), /Ocorrência grave[\s\S]*Não prospectar/);
    assert.equal((await p.locator('tr', { hasText: 'Beatriz Andrade' }).locator('td').nth(1).innerText()).trim(), '—');
    await foto(p, '01-clientes');
    await semOverflow(p); // visual fiel (16/12): também em 1440 (os filtros da Recuperação rolavam de lado no ar)
    assert.deepEqual(p.erros, []);
  });
}

t.teste('02: indicador e faixa filtram a lista; busca por telefone formatado e por bairro de qualquer endereço; filtros ativos removíveis', async () => {
  const p = await pagina(1440);
  await abrir(p, 'clientes');
  await p.locator('.cl-reat-item[data-reativacao="90+"]').click(); await p.waitForFunction(() => !document.querySelector('.esqueleto'));
  const nomes = await p.locator('table.cl-tabela tbody tr td:first-child').allInnerTexts();
  assert.ok(nomes.some((n) => n.includes('Sônia Batista')) && !nomes.some((n) => n.includes('Vera Lúcia')), '90+ sem quem tem "Não prospectar"');
  assert.match(await p.locator('.cl-ativos').innerText(), /Reativação: 90\+/);
  await p.locator('.cl-ativos button').click(); await p.waitForFunction(() => !document.querySelector('.esqueleto'));
  await p.fill('.cl-barra input[type=search]', 'Lourdes'); await p.waitForFunction(() => document.querySelectorAll('table.cl-tabela tbody tr').length === 1);
  assert.match(await p.locator('table.cl-tabela tbody').innerText(), /Helena Prado/);
  await p.fill('.cl-barra input[type=search]', '99 5300'); await p.waitForFunction(() => /Helena Prado/.test(document.querySelector('table.cl-tabela tbody')?.innerText || ''));
  await p.fill('.cl-barra input[type=search]', ''); await p.waitForTimeout(500);
  await p.locator('.cl-inds button', { hasText: 'Clientes com pacote ativo' }).click(); await p.waitForFunction(() => !document.querySelector('.esqueleto'));
  const saldos = await p.locator('table.cl-tabela tbody tr td:nth-child(6)').allInnerTexts();
  assert.ok(saldos.length && saldos.every((x) => /diária/.test(x)), 'só quem tem saldo de pacote');
  assert.deepEqual(p.erros, []);
});

t.teste('5.1 + Novo cliente: cadastra sem gerar nada e avisa duplicidade; 14 alertas: o atendimento também aplica "Não prospectar" (resposta 2 da Isa, 30/11)', async () => {
  const p = await pagina(1440, 'prime_atendimento');
  await abrir(p, 'clientes');
  await p.getByRole('button', { name: '+ Novo cliente' }).click();
  const dlg = p.locator('.p-modal');
  await dlg.locator('input').nth(0).fill('Bianca Fictícia Teles'); await dlg.locator('input').nth(1).fill('529.982.247-25');
  await dlg.locator('input').nth(2).fill('(31) 99555-1234'); await dlg.locator('input').nth(3).fill('bianca.teles@exemplo.com');
  await dlg.getByRole('button', { name: 'Cadastrar' }).click();
  await dlg.locator('.p-erro').waitFor(); // CPF da Ana do seed: duplicado
  assert.match(await dlg.innerText(), /Já existe um cadastro com esse documento, telefone ou e-mail\./);
  await dlg.locator('input').nth(1).fill('714.601.630-79');
  await dlg.locator('input').nth(2).fill('(31) 99555-9876');
  await dlg.getByRole('button', { name: 'Cadastrar' }).click();
  await p.waitForURL(/cliente=/);
  // alertas: desde 30/11 o atendimento aplica Atenção e também "Não prospectar"
  await abrir(p, 'clientes');
  await p.fill('.cl-barra input[type=search]', 'Bianca'); await p.waitForFunction(() => document.querySelectorAll('table.cl-tabela tbody tr').length === 1);
  await p.locator('table.cl-tabela tbody tr .ae-mais').click();
  await p.locator('.p-modal').getByRole('button', { name: 'Alertas e restrições' }).click();
  const lat = p.locator('.p-lateral');
  await lat.locator('select').waitFor();
  assert.deepEqual(await lat.locator('select option').allTextContents(), ['Tipo', 'Atenção no atendimento', 'Ocorrência grave', 'Não prospectar']);
  await lat.locator('select').selectOption('atencao'); await lat.locator('textarea').fill('Prefere contato por mensagem.');
  await lat.getByRole('button', { name: 'Aplicar' }).click();
  await lat.locator('[data-alerta=atencao]').waitFor();
  await foto(p, '02-alertas');
  assert.deepEqual(p.erros, []);
});

for (const largura of [1440, 390]) {
  t.teste(`03 Recuperação (${largura}): quatro indicadores, 9 colunas na ordem, alerta só por ícone, situações e ações`, async () => {
    const p = await pagina(largura);
    await abrir(p, 'recuperacao');
    const inds = await p.locator('.cl-inds').innerText();
    assert.match(inds, /Cadastros incompletos[\s\S]*4[\s\S]*cadastros[\s\S]*Primeira solicitação não enviada[\s\S]*Solicitações incompletas[\s\S]*1[\s\S]*Clientes já cadastrados[\s\S]*Disponíveis para contato[\s\S]*2[\s\S]*oportunidades[\s\S]*Elegíveis para recuperação[\s\S]*Recuperados neste mês[\s\S]*solicitações[\s\S]*Concluídas após interrupção/);
    assert.deepEqual(await cabecalhos(p), COLUNAS_REC);
    assert.match(await p.locator('nav.abas a', { hasText: 'Recuperação' }).innerText(), /5/, 'contador da aba sem somar os disponíveis de novo');
    const sits = await p.locator('table.cl-tabela tbody tr').evaluateAll((xs) => xs.map((x) => x.dataset.situacao));
    assert.ok(!sits.some((x) => ['recuperado', 'arquivado', 'sem_interesse'].includes(x)), 'fora da lista padrão');
    assert.equal(sits[0], 'retorno_programado', 'retorno atrasado primeiro');
    await foto(p, '03-recuperacao');
    await semOverflow(p); // visual fiel (16/12): também em 1440 (os filtros da Recuperação rolavam de lado no ar)
    assert.deepEqual(p.erros, []);
  });
}

t.teste('03: registrar contato com um clique; programar retorno; restrição desabilita ações comerciais; filtro mostra recuperados', async () => {
  const p = await pagina(1440);
  await abrir(p, 'recuperacao');
  const disp = p.locator('table.cl-tabela tbody tr[data-situacao=disponivel]').first();
  const nome = (await disp.locator('td').first().innerText()).split('\n')[0];
  await disp.locator('.ae-mais').click();
  await p.locator('.p-modal').getByRole('button', { name: 'Registrar contato' }).click();
  await p.waitForFunction((n) => [...document.querySelectorAll('table.cl-tabela tbody tr')].some((x) => x.innerText.includes(n) && x.dataset.situacao === 'contatado'), nome);
  await p.locator('table.cl-tabela tbody tr', { hasText: nome }).locator('.ae-mais').click();
  await p.locator('.p-modal').getByRole('button', { name: 'Programar retorno' }).click();
  const amanha = new Date(Date.now() + 86400000 + 3 * 3600000).toISOString().slice(0, 16);
  await p.locator('.p-modal input[type=datetime-local]').fill(amanha);
  await p.locator('.p-modal').getByRole('button', { name: 'Programar' }).click();
  await p.waitForFunction((n) => [...document.querySelectorAll('table.cl-tabela tbody tr')].some((x) => x.innerText.includes(n) && x.dataset.situacao === 'retorno_programado'), nome);
  // Larissa (Não prospectar) só aparece pelo filtro de arquivadas, com as ações comerciais desabilitadas
  await p.locator('.cl-barra select').nth(3).selectOption('arquivado'); await p.waitForFunction(() => !document.querySelector('.esqueleto'));
  const lar = p.locator('table.cl-tabela tbody tr', { hasText: 'Larissa Nogueira' });
  assert.equal(await lar.locator('.cl-alerta-ic').count(), 2, 'dois ícones, sem texto permanente');
  assert.match(await lar.locator('.cl-alerta-ic').first().getAttribute('title'), /Ocorrência grave: /);
  await lar.locator('.ae-mais').click();
  assert.equal(await p.locator('.p-modal').getByRole('button', { name: 'Registrar contato' }).isDisabled(), true);
  assert.equal(await p.locator('.p-modal').getByRole('button', { name: 'Programar retorno' }).isDisabled(), true);
  await p.keyboard.press('Escape');
  await abrir(p, 'recuperacao');
  await p.locator('.cl-inds button', { hasText: 'Recuperados neste mês' }).click(); await p.waitForFunction(() => !document.querySelector('.esqueleto'));
  assert.equal(await p.locator('table.cl-tabela tbody tr[data-situacao=recuperado]').count(), 2);
  assert.deepEqual(p.erros, []);
});

t.teste('04 LGPD e 14.1 na Agenda: indicadores e tabela; o ícone de alerta aparece ao lado do nome na Agenda e Escala', async () => {
  const p = await pagina(1440);
  await abrir(p, 'privacidade');
  assert.match(await p.locator('.cl-inds').innerText(), /Pedidos pendentes[\s\S]*Em análise[\s\S]*Com prazo próximo[\s\S]*Concluídos no mês/);
  await foto(p, '04-lgpd');
  await p.goto(`${base}painel/?tela=clientes&aba=prospeccao`); await p.waitForSelector('text=Em breve');
  await p.goto(`${base}painel/?tela=agenda&vista=semana`); await p.waitForSelector('.ae-tabela', { timeout: 20000 });
  await p.goto(`${base}painel/?tela=agenda`); await p.waitForSelector('.ae-tabela', { timeout: 20000 });
  if (await p.locator('.ae-cliente', { hasText: 'Larissa Nogueira' }).count()) {
    await p.locator('.ae-cliente', { hasText: 'Larissa Nogueira' }).first().locator('.cl-alerta-ic').first().waitFor();
  }
  assert.deepEqual(p.erros, []);
});

await t.fim();
await b.close(); await fechar();
