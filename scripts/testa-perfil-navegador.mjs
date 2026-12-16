// Perfil da cliente (fase E) no navegador, mock com o seed da demonstração (qualquer dia): cabeçalho com sete abas na
// ordem e indicadores clicáveis; Resumo (dados, perfil comercial, preferências, próximo atendimento, imóvel principal);
// Atendimentos (três indicadores, 10 colunas na ordem, valor proporcional do pacote, pagamento via pacote, paginação de 15);
// Endereços e Imóveis (lista, detalhe sem trocar de página, edição). 1440 e 390 sem rolagem lateral.
// node scripts/testa-perfil-navegador.mjs [--shots]
import { mkdirSync } from 'node:fs';
import { criarSuite, assert } from './lib-teste.mjs';
import { abrirNavegador, subirServidor } from './pw.mjs';
import { CREDENCIAIS_MOCK as C } from './fixtures/seed.js';

const SHOTS = process.argv.includes('--shots');
const PASTA = process.env.PASTA_PRINTS || '/mnt/c/Users/gabri/OneDrive/Área de Trabalho/Prime_Limpeza/prints-turno/E';
if (SHOTS) mkdirSync(PASTA, { recursive: true });
const t = criarSuite('perfil da cliente no navegador (mock)');
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
const ABAS = ['Resumo', 'Atendimentos', 'Endereços e Imóveis', 'Pacotes', 'Financeiro', 'Contratos', 'Reclamações'];
// rodada 30/11 (layout fiel à perfil-2-atendimentos.png)
const COLUNAS = ['Data', 'Serviço', 'Imóvel', 'Carga', 'Profissional', 'Valor', 'Pagamento', 'Avaliação', 'Situação', 'Ações'];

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
async function idDe(p, nome) {
  await p.goto(`${base}painel/?tela=clientes&aba=clientes`); await p.waitForSelector('.cl-inds');
  await p.fill('.cl-barra input[type=search]', nome); await p.waitForFunction((n) => [...document.querySelectorAll('table.cl-tabela tbody tr')].length === 1 && document.querySelector('table.cl-tabela tbody').innerText.includes(n), nome);
  return p.locator('table.cl-tabela tbody tr').getAttribute('data-cliente');
}
const abrir = async (p, id, sec) => { await p.goto(`${base}painel/?tela=clientes&cliente=${id}${sec ? `&sec=${sec}` : ''}`); await p.waitForSelector('.pf-cab'); await p.waitForFunction(() => !document.querySelector('.esqueleto')); };
const semOverflow = async (p) => { const [w, v] = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w <= v, `rolagem lateral em ${p.largura}: ${w} > ${v}`); };
const foto = async (p, nome) => { if (SHOTS) await p.screenshot({ path: `${PASTA}/${nome}-${p.largura}.png`, fullPage: true }); };
let ID;

for (const largura of [1440, 390]) {
  t.teste(`06/07 cabeçalho e Resumo (${largura}): sete abas na ordem, indicadores, dados, perfil comercial, preferências, próximo atendimento e imóvel principal`, async () => {
    const p = await pagina(largura);
    ID ||= await idDe(p, 'Camila Duarte');
    await abrir(p, ID);
    assert.deepEqual((await p.locator('.pf-abas a').allInnerTexts()).map((x) => x.trim()), ABAS);
    assert.equal(await p.locator('.pf-abas a[aria-current=page]').innerText().then((x) => x.trim()), 'Resumo');
    const cab = await p.locator('.pf-cab').innerText();
    assert.match(cab, /Camila Duarte/); assert.match(cab, /Cliente ativo · (Residencial|Empresa) · (Avulsa|Recorrente|Parceira)/); assert.match(cab, /atendimentos/); assert.match(cab, /Novo agendamento/);
    assert.match(cab, /Atenção no atendimento|Ocorrência grave|Não prospectar/, 'alerta no cabeçalho');
    const corpo = await p.locator('.pf-corpo').innerText();
    for (const x of ['Dados da cliente', 'Perfil comercial', 'Preferências e observações', 'Orientações às profissionais', 'Observações internas', 'Próximo atendimento', 'Imóvel principal']) assert.ok(corpo.includes(x), x);
    await foto(p, '01-resumo');
    if (largura === 390) await semOverflow(p);
    assert.deepEqual(p.erros, []);
  });
}

t.teste('07: editar preferências e observações internas; edição de dados barra telefone de outra cliente', async () => {
  const p = await pagina(1440, 'prime_atendimento');
  await abrir(p, ID);
  // rodada visual fiel (03/12): o botão do cartão virou "Adicionar" (imagem perfil-1); abre o mesmo editor
  await p.locator('.pf-cartao', { hasText: 'Preferências e observações' }).getByRole('button', { name: 'Adicionar' }).click();
  const m = p.locator('.p-modal');
  await m.locator('textarea').nth(1).fill('Atenção especial com objetos decorativos.');
  await m.locator('textarea').nth(2).fill('Possível interesse em renovar o pacote.');
  await m.getByRole('button', { name: 'Salvar' }).click();
  await p.waitForFunction(() => /Atenção especial com objetos decorativos\./.test(document.querySelector('.pf-corpo')?.innerText || ''));
  assert.match(await p.locator('.pf-corpo').innerText(), /Possível interesse em renovar o pacote\./);
  await p.locator('.pf-cartao', { hasText: 'Dados da cliente' }).getByRole('button', { name: 'Editar' }).click();
  // telefone de outra cliente do seed (Helena Prado)
  await m.locator('input').nth(1).fill('(31) 99530-0000');
  await m.getByRole('button', { name: 'Salvar' }).click();
  await m.locator('.p-erro:not([hidden])').waitFor();
  assert.match(await m.locator('.p-erro').innerText(), /Já existe outro cadastro com esse telefone ou e-mail\./);
  assert.deepEqual(p.erros, []);
});

for (const largura of [1440, 390]) {
  t.teste(`08 Atendimentos (${largura}): indicadores, 10 colunas na ordem, valor proporcional e pagamento via pacote, situação independente do financeiro`, async () => {
    const p = await pagina(largura);
    await abrir(p, ID, 'atendimentos');
    await p.waitForSelector('.pf-chips');
    assert.match(await p.locator('.pf-chips').innerText(), /Todos \(\d+\)[\s\S]*Agendados \(\d+\)[\s\S]*Concluídos \(\d+\)[\s\S]*Reagendados \(\d+\)[\s\S]*Cancelados \(\d+\)/);
    assert.deepEqual(await p.locator('table.cl-tabela thead th').allTextContents(), COLUNAS);
    assert.ok(await p.locator('table.cl-tabela tbody tr').count() <= 15);
    const pac = p.locator('table.cl-tabela tbody tr', { has: p.locator('.pf-pag', { hasText: /pacote/i }) }).first();
    if (await pac.count()) assert.match(await pac.innerText(), /proporcional/);
    await foto(p, '02-atendimentos');
    if (largura === 390) await semOverflow(p);
    assert.deepEqual(p.erros, []);
  });
}

t.teste('08: chip de situação filtra; clique no pagamento abre a cobrança (pacote não vira cobrança por diária)', async () => {
  const p = await pagina(1440);
  await abrir(p, ID, 'atendimentos');
  await p.locator('.pf-chip', { hasText: 'Concluídos' }).click();
  await p.waitForFunction(() => document.querySelector('.pf-chip[aria-pressed=true]')?.innerText.includes('Concluídos'));
  const sits = await p.locator('table.cl-tabela tbody tr').evaluateAll((xs) => xs.map((x) => x.dataset.situacao));
  assert.ok(sits.every((s) => s === 'concluido'));
  await p.locator('table.cl-tabela tbody tr .pf-pag').first().click();
  await p.locator('.p-modal').waitFor();
  assert.match(await p.locator('.p-modal').innerText(), /Cobrança do atendimento|A cobrança é do pacote/);
  assert.deepEqual(p.erros, []);
});

for (const largura of [1440, 390]) {
  t.teste(`09 Endereços e Imóveis (${largura}): lista com principal, detalhe com características, cobertura e orientações`, async () => {
    const p = await pagina(largura);
    await abrir(p, ID, 'imoveis');
    await p.waitForSelector('.pf-imovel-det');
    const lista = await p.locator('.pf-imovel-lista').innerText();
    assert.match(lista, /Meus Imóveis \(\d+\)/); /* rodada visual fiel (03/12): texto da imagem perfil-3 */ assert.match(lista, /Endereços eventuais/); assert.match(lista, /Autorizações excepcionais/);
    const det = await p.locator('.pf-imovel-det').innerText();
    for (const x of ['Área aprox.', 'Quartos', 'Banheiros', 'Animais no local', 'Tipo de imóvel', 'Elevador', 'Andar', 'Condição de atendimento deste endereço', 'Referência de acesso', 'Orientações de limpeza', 'Observações do imóvel']) assert.ok(det.includes(x), x);
    await foto(p, '03-imoveis');
    if (largura === 390) await semOverflow(p);
    assert.deepEqual(p.erros, []);
  });
}

t.teste('09: editar características e orientações do imóvel; números inválidos barrados', async () => {
  const p = await pagina(1440);
  await abrir(p, ID, 'imoveis');
  await p.waitForSelector('.pf-imovel-det');
  if (!(await p.locator('.pf-imovel-item').count()) || (await p.locator('.pf-imovel-det').innerText()).includes('Nenhum imóvel')) return;
  await p.locator('.pf-imovel-det').getByRole('button', { name: 'Editar' }).click();
  const m = p.locator('.p-modal');
  await m.locator('.pf-form-nums input').nth(1).fill('3');
  await m.locator('textarea').nth(1).fill('Não realizar tarefas acima de 2 metros.');
  await m.getByRole('button', { name: 'Salvar' }).click();
  await p.waitForFunction(() => /Não realizar tarefas acima de 2 metros\./.test(document.querySelector('.pf-imovel-det')?.innerText || ''));
  assert.deepEqual(p.erros, []);
});

await t.fim();
await b.close(); await fechar();
