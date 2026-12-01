// Autoagendamento v3 no navegador (mock), spec-agendamento-v3 + 56 itens da cliente. Cresce a cada entrega (V2 a V5).
// node scripts/testa-v3-navegador.mjs [--shots]   (--shots grava as telas em 375 e 1440 em ~/.claude/build/build-20261006-agendamento-v3/shots/)
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { criarSuite, assert } from './lib-teste.mjs';
import { abrirNavegador, subirServidor, horarioComercial } from './pw.mjs';
import { CREDENCIAIS_MOCK as C } from './fixtures/seed.js';
import { dataNoFuso } from '../src/domain/calendario.js';
import { TIPOS_IMOVEL, T3 } from '../src/config/agendamento-v3.js';

const SHOTS = process.argv.includes('--shots');
const PASTA = `${homedir()}/.claude/build/build-20261006-agendamento-v3/shots`;
if (SHOTS) mkdirSync(PASTA, { recursive: true });
const t = criarSuite('agendamento v3 navegador (mock)');
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();
const HOJE = dataNoFuso(horarioComercial());
const VIACEP = {
  30130010: { logradouro: 'Rua Fictícia', bairro: 'Savassi', localidade: 'Belo Horizonte', uf: 'MG' },
  32010000: { logradouro: 'Avenida Exemplo', bairro: 'Centro', localidade: 'Contagem', uf: 'MG' },
  35400000: { logradouro: 'Rua Direita', bairro: 'Centro', localidade: 'Ouro Preto', uf: 'MG' },
  34000000: { logradouro: 'Alameda Teste', bairro: 'Centro', localidade: 'Nova Lima', uf: 'MG' },
};
const URL_V3 = () => `${base}autoagendamento/`;

async function novaPagina(largura = 375, { atrasar } = {}) {
  const ctx = await b.newContext({ viewport: { width: largura, height: 860 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  p.erros = []; p.largura = largura;
  p.on('console', (m) => m.type() === 'error' && !/viacep/.test(m.location()?.url || '') && p.erros.push(m.text()));
  p.on('pageerror', (e) => p.erros.push(e.message));
  await ctx.route('https://viacep.com.br/**', async (route) => {
    const cep = route.request().url().match(/ws\/(\d{8})/)[1];
    if (cep === '99999999') return route.abort();
    if (atrasar?.[cep]) await new Promise((r) => setTimeout(r, atrasar[cep]));
    return route.fulfill({ json: VIACEP[cep] || { erro: true } });
  });
  await ctx.route('**/src/config/prime.js', (route) => route.fulfill({ path: 'src/config/prime.teste.js', contentType: 'text/javascript' }));
  return p;
}
const titulo = (p) => p.locator('#titulo-passo').textContent();
const passo = (p) => p.locator('[data-passo]').first().getAttribute('data-passo');
const continuar = (p) => p.getByRole('button', { name: 'Continuar', exact: true }).click();
const marcar = (p, nome, valor) => p.locator(`input[name="${nome}"][value="${valor}"]`).evaluate((i) => { if (!i.checked) i.click(); });
async function foto(p, nome) { if (SHOTS) await p.screenshot({ path: `${PASTA}/${nome}-${p.largura}.png`, fullPage: true }); }
async function semOverflow(p) {
  const larg = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert.ok(larg[0] <= larg[1], `overflow horizontal em ${p.largura}px: ${larg[0]} > ${larg[1]}`);
}

async function ateIdentificacao(p, { segmento = 'residencial', servico = 'residencial' } = {}) {
  await p.goto(URL_V3()); await p.waitForSelector('[data-passo=servico]');
  await marcar(p, 'segmento', segmento); await marcar(p, 'servico', servico); await continuar(p);
  await p.waitForSelector('[data-passo=identificacao]');
}
async function cadastroNovo(p, { nome = 'Ana Nova Fictícia', cpf = '36192847509', email = `nova-${Date.now()}@exemplo.com`, empresa = false } = {}) {
  await marcar(p, 'identificacao', 'novo'); await continuar(p); await p.waitForSelector('[data-passo=cadastro]');
  if (empresa) { await marcar(p, 'tipoCadastro', 'pf'); await p.waitForSelector('#cpf'); } // 2.4: PF num atendimento empresarial
  await p.fill('#nome', nome); await p.fill('#telefone', '31955554444');

  await p.fill('#email', email); await p.fill('#cpf', cpf); await p.fill('#dataNascimento', '1990-03-07');
  await continuar(p); await p.waitForSelector('[data-passo=endereco]');
}
async function enderecoNovo(p, { cep = '30130010', uso = 'salvar', apelido = '', tipo = 'Apartamento' } = {}) {
  await p.fill('#cep', cep); await p.waitForSelector('[data-regiao=atendida]');
  await p.fill('#numero', '100'); await p.selectOption('#tipoImovel', tipo); await p.fill('#complemento', 'Apto 101');
  await marcar(p, 'usoEndereco', uso);
  if (apelido) await p.fill('#apelido', apelido);
}

t.teste('V2 serviço: "Onde será realizado o atendimento?", cabeçalho novo, "Ver mais" de cada card só com as restrições daquele serviço', async () => {
  const p = await novaPagina(375);
  await p.goto(URL_V3()); await p.waitForSelector('[data-passo=servico]');
  const corpo = await p.evaluate(() => document.body.innerText);
  assert.match(corpo, /Onde será o atendimento\?[\s\S]*Selecione o tipo de espaço\./); // literais da layout-1 (rodada 30/11)
  // definitivo 1: cabeçalho novo; "Solicite seu atendimento" e "Falta pouco" saem do início
  assert.match(corpo, /Seu atendimento começa aqui\./);
  assert.match(corpo, /Informe os detalhes do serviço, confira seu orçamento e avance para a contratação\./);
  assert.ok(!/Leva uns 3 minutos|Onde será realizada a limpeza|Ver detalhes do serviço|Solicite seu atendimento|Falta pouco/.test(corpo), 'textos antigos sumiram');
  await marcar(p, 'segmento', 'residencial');
  assert.equal(await p.locator('[data-ver-mais]').count(), 4, 'um "Ver mais" por card');
  await foto(p, '01-servico');
  await p.locator('[data-ver-mais=passadoria]').click();
  const painel = await p.locator('dialog.painel-lateral').innerText();
  assert.match(painel, /lavagem de roupas/);
  assert.ok(!/piscina|jardinagem|remoção de cera|cozinha industrial/.test(painel), 'restrições de limpeza fora da passadoria');
  await p.getByRole('button', { name: 'Fechar' }).click();
  await p.locator('[data-ver-mais=residencial]').click();
  assert.match(await p.locator('dialog.painel-lateral').innerText(), /piscina/);
  await p.getByRole('button', { name: 'Fechar' }).click();
  await semOverflow(p);
  assert.deepEqual(p.erros, []);
});

t.teste('V2 identificação: JÁ SOU CLIENTE / AINDA NÃO SOU CLIENTE, sem pedir CEP antes; "já sou" abre o login sem sair do fluxo', async () => {
  const p = await novaPagina(375);
  await ateIdentificacao(p);
  const corpo = await p.evaluate(() => document.body.innerText);
  for (const x of ['JÁ SOU CLIENTE', 'Já tenho cadastro', 'AINDA NÃO SOU CLIENTE', 'Quero me cadastrar']) assert.ok(corpo.includes(x), x);
  assert.equal(await p.locator('#cep').count(), 0, 'sem CEP antes da identificação');
  await continuar(p);
  assert.match(await p.locator('[data-campo=identificacao] .erro-campo').textContent(), /Escolha uma opção/);
  await marcar(p, 'identificacao', 'cliente');
  await p.waitForSelector('#entrar-identificador');
  await continuar(p);
  assert.match(await p.locator('.alerta-erro[role=alert]:not([hidden])').textContent(), /Entre com seus dados de acesso/);
  await p.fill('#entrar-identificador', C.clientes[0].email); await p.fill('#entrar-senha', C.clientes[0].senha);
  await p.getByRole('button', { name: 'Entrar', exact: true }).click();
  await p.waitForSelector('[data-passo=endereco]');
  await foto(p, '03-endereco-salvo');
  // endereço salvo do cadastro, com substituir e solicitar remoção (WhatsApp com o endereço na mensagem)
  assert.equal(await p.locator('[data-acao=substituir]').count(), 1);
  const href = await p.locator('[data-acao=solicitar-remocao]').getAttribute('href');
  assert.match(decodeURIComponent(href), /Olá! Gostaria de solicitar a remoção deste endereço do meu cadastro na Prime: Rua Fictícia, 100, apto 201 - Savassi, Belo Horizonte\/MG\./);
  await continuar(p);
  assert.notEqual(await passo(p), 'endereco', 'endereço salvo segue');
  assert.deepEqual(p.erros, []);
});

t.teste('V2 cadastro: nome de uma palavra, CPF só valida com 11 dígitos (check "CPF válido"), menor de idade e WhatsApp confirmado na mesma tela', async () => {
  const p = await novaPagina(375);
  await ateIdentificacao(p);
  await marcar(p, 'identificacao', 'novo'); await continuar(p); await p.waitForSelector('[data-passo=cadastro]');
  await p.fill('#nome', 'Isabela'); await p.fill('#telefone', '31955554444');
  await p.fill('#email', 'isa@exemplo.com'); await p.fill('#dataNascimento', '1990-03-07');
  await p.fill('#cpf', '529.982');
  assert.equal(await p.locator('[data-campo=cpf] .erro-campo').textContent(), '', 'incompleto: sem erro');
  await p.fill('#cpf', '52998224724');
  assert.equal(await p.locator('[data-campo=cpf] .erro-campo').textContent(), 'CPF inválido. Confira o número informado.');
  await p.fill('#cpf', '52998224725');
  assert.equal(await p.locator('#cpf-ok').isVisible(), true);
  assert.match(await p.locator('#cpf-ok').textContent(), /CPF válido/);
  assert.equal(await p.locator('#cpf').inputValue(), '529.982.247-25', 'máscara');
  // WhatsApp: a confirmação aparece depois do número válido, na mesma tela
  assert.match(await p.locator('#confirma-whatsapp').innerText(), /Confirme seu WhatsApp[\s\S]*\(31\) 95555-4444/);
  await foto(p, '02-cadastro');
  await continuar(p);
  assert.equal(await p.locator('[data-campo=nome] .erro-campo').textContent(), 'Informe seu nome completo.');
  await p.fill('#nome', 'Isabela Souza');
  // definitivo 2.1: o aviso some quando o nome fica completo; 2.2: descrição nova, número em destaque, só "Corrigir"
  assert.equal(await p.locator('[data-campo=nome] .erro-campo').count() ? (await p.locator('[data-campo=nome] .erro-campo').textContent()).trim() : '', '');
  const quadro = await p.locator('#confirma-whatsapp').innerText();
  assert.ok(quadro.includes(T3.confirmeWhatsappTexto), 'descrição 2.2');
  assert.equal(await p.locator('#confirma-whatsapp button').count(), 1, 'só o Corrigir');
  assert.equal(await p.getByRole('button', { name: 'Confirmar número' }).count(), 0, 'sem Confirmar número');
  // menor de idade pela data completa: faz 18 amanhã
  const y = Number(HOJE.slice(0, 4)) - 18; const amanha = new Date(Date.parse(`${HOJE}T12:00:00Z`) + 86400000).toISOString().slice(5, 10);
  await p.fill('#dataNascimento', `${y}-${amanha}`); await p.locator('#dataNascimento').blur();
  assert.equal(await p.locator('[data-campo=dataNascimento] .erro-campo').textContent(), 'É necessário ter 18 anos ou mais para realizar uma solicitação.');
  await continuar(p);
  assert.equal(await passo(p), 'cadastro', 'menor não segue');
  await p.fill('#dataNascimento', `${y}-${HOJE.slice(5, 10)}`); // 18 hoje
  await continuar(p);
  await p.waitForSelector('[data-passo=endereco]');
  // cadastro salvo: CPF e nascimento nunca no aparelho
  const ls = await p.evaluate(() => JSON.stringify(localStorage));
  assert.ok(!ls.includes('52998224725') && !ls.includes('529.982.247-25'), 'CPF fora do localStorage');
  assert.match(ls, /"ticket\\?":\\?"[0-9a-f]{64}/, 'ticket do cadastro salvo no rascunho');
  assert.deepEqual(p.erros, []);
});

t.teste('V2 cadastro salvo mesmo sem enviar (item 34): CPF existente responde igual (ticket do mesmo formato), sem mexer no cadastro', async () => {
  const p = await novaPagina(375);
  await ateIdentificacao(p);
  await cadastroNovo(p, { nome: 'Outra Pessoa Fictícia', cpf: C.clientes[0].cpf, email: `outra-${Date.now()}@exemplo.com` });
  const ticket = await p.evaluate(() => JSON.parse(localStorage.getItem('prime.rascunho.agendamento.v3')).ticket);
  assert.match(ticket, /^[0-9a-f]{64}$/);
  // a cliente dona do CPF continua com o nome dela (entra e confere em Minha conta pelo adapter)
  const nome = await p.evaluate(async () => {
    const { api } = await import(new URL('src/services/api.js', document.baseURI.replace(/autoagendamento\/.*$/, '')).href);
    return (await api.obterMeuCadastro({ sessao: { ator: 'cliente', id: '00000000-0000-4000-8000-00000000c001' } })).nome;
  });
  assert.equal(nome, C.clientes[0].nome);
  assert.deepEqual(p.erros, []);
});

t.teste('V2 endereço: CEP fora da área (texto do item 6 + "Falar com a Prime", não segue); atendido abre os campos; tipo do imóvel por segmento; "Outro"; apelido só no salvo', async () => {
  const p = await novaPagina(375);
  await ateIdentificacao(p);
  await cadastroNovo(p);
  assert.equal(await titulo(p), 'Informe o CEP do local do atendimento');
  assert.match(await p.locator('.sub-passo').textContent(), /Vamos verificar se atendemos sua região\./);
  // definitivo 3.1: CEP que não existe é diferente de CEP fora da cobertura
  await p.fill('#cep', '30999999'); await p.waitForFunction(() => /Não foi possível localizar esse CEP\. Confira os números informados\./.test(document.querySelector('[data-campo=cep]')?.innerText || ''));
  assert.equal(await p.locator('[data-regiao=nao-atendida]').count(), 0, 'CEP inexistente não vira fora da área');
  await p.fill('#cep', '35400000'); await p.waitForSelector('[data-regiao=nao-atendida]');
  const fora = await p.locator('[data-regiao=nao-atendida]').innerText();
  assert.match(fora, /Ainda não realizamos agendamentos automáticos nessa região\.[\s\S]*Se quiser confirmar a possibilidade de atendimento para este endereço, entre em contato diretamente com a Prime\./);
  assert.equal(await p.locator('[data-regiao=nao-atendida] [data-whatsapp=manual]').count(), 1);
  assert.match(await p.locator('[data-regiao=nao-atendida] [data-whatsapp=manual]').innerText(), /Falar com a Prime/);
  await continuar(p); assert.equal(await passo(p), 'endereco');
  assert.ok(!/No momento, não atendemos esta região/.test(await p.evaluate(() => document.body.innerText)), 'texto antigo do 3.1 saiu');
  await p.fill('#cep', '30130010'); await p.waitForSelector('[data-regiao=atendida]');
  assert.match(await p.locator('[data-regiao=atendida]').innerText(), /Atendimento disponível para o CEP informado\./);
  assert.match(await p.locator('.detalhes-endereco').innerText(), /Informe o endereço do atendimento[\s\S]*Informe bloco, torre, andar, apartamento ou sala, se houver\.[\s\S]*Ponto de referência[\s\S]*O objetivo é facilitar a localização pela profissional\./);
  const opcoes = await p.locator('#tipoImovel option').allTextContents();
  assert.deepEqual(opcoes.slice(1), TIPOS_IMOVEL.residencial, 'tipos do residencial');
  await p.selectOption('#tipoImovel', 'Outro');
  await p.waitForSelector('#tipoImovelOutro');
  assert.match(await p.locator('label[for=tipoImovelOutro]').textContent(), /Informe o tipo do imóvel/);
  await p.fill('#numero', '12');
  await continuar(p);
  assert.match(await p.locator('[data-campo=tipoImovelOutro] .erro-campo').textContent(), /Informe o tipo do imóvel/);
  await p.fill('#tipoImovelOutro', 'Sítio');
  await continuar(p);
  assert.match(await p.locator('[data-campo=usoEndereco] .erro-campo').textContent(), /Escolha como deseja utilizar/);
  // definitivo 4.2 e 4.3
  const uso = await p.locator('[data-campo=usoEndereco]').innerText();
  for (const x of [T3.salvar, T3.salvarSub, T3.unico, T3.unicoSub]) assert.ok(uso.includes(x), x);
  assert.ok((await p.evaluate(() => document.body.innerText)).includes(T3.outrosImoveis), '4.3');
  await marcar(p, 'usoEndereco', 'unico');
  assert.equal(await p.locator('#apelido').count(), 0, 'uso único não pede identificação');
  await marcar(p, 'usoEndereco', 'salvar');
  assert.match(await p.locator('[data-campo=apelido]').innerText(), /Identificação do endereço \(opcional\)[\s\S]*Ex\.: Minha casa, Escritório, Galpão \(bairro\)\./);
  await foto(p, '03-endereco-novo');
  await semOverflow(p);
  await continuar(p);
  assert.equal(await passo(p), 'local');
  assert.deepEqual(p.erros, []);
});

t.teste('C 3.2: CEP fora da cobertura: "Entrei em contato com a Prime", código individual do CEP (errado e certo), adicional regional na revisão, uso único', async () => {
  const p = await novaPagina(375);
  await ateIdentificacao(p); await cadastroNovo(p);
  await p.fill('#cep', '35400000'); await p.waitForSelector('[data-regiao=nao-atendida]');
  await p.getByRole('button', { name: 'Entrei em contato com a Prime' }).click();
  await p.waitForSelector('input[id^=codigo-cep-]');
  // a equipe vê no "Precisa de você" (cliente, CEP, situação) e gera o código com o adicional, sem digitar endereço
  const api = (fn, ...args) => p.evaluate(async ({ fn, args }) => {
    const { api } = await import(new URL('src/services/api.js', document.baseURI.replace(/autoagendamento\/.*$/, '')).href);
    return api[fn](...args);
  }, { fn, args });
  const pend = await api('painelPendencias', { sessao: { ator: 'prime' } });
  const item = pend.itens.find((x) => x.tipo === 'autorizacao_cep');
  assert.ok(item && /35400-000/.test(item.sub), 'pendência com o CEP');
  const g = await api('gerarCodigoCep', item.ref.autorizacaoId, { taxaCentavos: 3500 }, { sessao: { ator: 'prime' }, chave: 'gera-cep-0001' });
  assert.match(g.codigo, /^[A-Z2-9]{8}$/);
  await p.fill('input[id^=codigo-cep-]', 'ERRADO12'); await p.getByRole('button', { name: 'Usar código' }).click();
  await p.waitForFunction(() => /Código inválido ou vencido/.test(document.querySelector('.codigo-cep')?.innerText || ''));
  await p.fill('input[id^=codigo-cep-]', g.codigo.toLowerCase()); await p.getByRole('button', { name: 'Usar código' }).click();
  await p.waitForSelector('[data-regiao=autorizada]');
  assert.equal(await p.locator('[data-regiao=autorizada]').innerText(), T3.cepAutorizado);
  await p.fill('#numero', '7'); await p.selectOption('#tipoImovel', 'Casa'); await marcar(p, 'usoEndereco', 'salvar');
  await continuar(p); await p.waitForSelector('[data-passo=local]');
  await p.fill('#metragem', '45'); await p.getByRole('button', { name: 'Aumentar quartos' }).click();
  await marcar(p, 'animais', 'nao'); await marcar(p, 'localRefeicao', 'sim'); await continuar(p); await p.waitForSelector('[data-passo=modalidade]');
  await marcar(p, 'modalidade', 'avulsa'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  await escolherData(p, diaUtil(4)); await horario(p, 'horario', '09', '00');
  await continuar(p); await p.waitForSelector('[data-valor=total]');
  assert.match(await p.locator('[data-bloco=valores]').innerText(), /Adicional de deslocamento, Adicional regional autorizado[\s\S]*\+ R\$35,00/);
  assert.equal(await p.locator('[data-valor=total]').textContent(), 'R$210,00');
  await aceitarEEnviar(p);
  // uso único: o mesmo código não vale de novo
  const de2 = await p.evaluate(async () => {
    const { api } = await import(new URL('src/services/api.js', document.baseURI.replace(/autoagendamento\/.*$/, '')).href);
    const l = await api.autorizacoesCepPendentes({ sessao: { ator: 'prime' } });
    return l.length;
  });
  assert.equal(de2, 0, 'saiu do "Precisa de você" depois de usada');
  assert.deepEqual(p.erros, []);
});

t.teste('C 22: rascunho no servidor a cada etapa; recarregar devolve o endereço; outro aparelho, depois de entrar, vê "Encontramos uma solicitação não concluída."', async () => {
  const p = await novaPagina(1440);
  const email = `rasc-${Date.now()}@exemplo.com`;
  await ateIdentificacao(p); await cadastroNovo(p, { email, cpf: '71460163079' });
  await enderecoNovo(p); await continuar(p); await p.waitForSelector('[data-passo=local]');
  // no aparelho: nada de endereço; no servidor: o rascunho com a etapa
  assert.ok(!(await p.evaluate(() => localStorage.getItem('prime.rascunho.agendamento.v3'))).includes('Rua Fictícia'), 'endereço fora do aparelho');
  await p.waitForFunction(async () => {
    const { api } = await import(new URL('src/services/api.js', document.baseURI.replace(/autoagendamento\/.*$/, '')).href);
    const t = JSON.parse(localStorage.getItem('prime.rascunho.agendamento.v3')).ticket;
    const r = await api.meuRascunho({ ticket: t });
    return r?.etapa === 'local' && r.dados.endereco.novo.logradouro === 'Rua Fictícia' && !JSON.stringify(r).includes('71460163079');
  });
  await p.fill('#metragem', '45'); await p.getByRole('button', { name: 'Aumentar quartos' }).click();
  await marcar(p, 'animais', 'nao'); await marcar(p, 'localRefeicao', 'sim'); await continuar(p); await p.waitForSelector('[data-passo=modalidade]');
  await p.reload(); await p.waitForSelector('[data-passo=modalidade]');
  await marcar(p, 'modalidade', 'avulsa'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  await escolherData(p, diaUtil(4)); await horario(p, 'horario', '09', '00');
  await continuar(p); await p.waitForSelector('[data-valor=total]');
  assert.match(await p.locator('[data-bloco=atendimentos]').innerText(), /Rua Fictícia, 100/, 'endereço voltou do servidor depois de recarregar');
  // "outro aparelho": sem o rascunho local; entra com e-mail e senha (identidade verificada) e escolhe continuar
  await p.evaluate(() => localStorage.removeItem('prime.rascunho.agendamento.v3'));
  await p.goto(URL_V3()); await p.waitForSelector('[data-passo=servico]');
  await marcar(p, 'segmento', 'residencial'); await marcar(p, 'servico', 'residencial'); await continuar(p); await p.waitForSelector('[data-passo=identificacao]');
  await marcar(p, 'identificacao', 'cliente'); await p.waitForSelector('#entrar-identificador');
  await p.fill('#entrar-identificador', email); await p.fill('#entrar-senha', '714601');
  await p.getByRole('button', { name: 'Entrar', exact: true }).click();
  await p.waitForSelector('dialog[data-dialogo=retomada]');
  assert.match(await p.locator('dialog[data-dialogo=retomada]').innerText(), /Encontramos uma solicitação não concluída\.[\s\S]*Última etapa preenchida: (Data e horário|Revisão)[\s\S]*Continuar de onde parei[\s\S]*Iniciar nova solicitação/);
  await foto(p, '14-rascunho');
  await p.getByRole('button', { name: 'Continuar de onde parei' }).click();
  await p.waitForSelector('[data-valor=total]');
  assert.deepEqual(p.erros, []);
});

t.teste('V2 empresarial: tipos de imóvel empresariais; responsável com nome completo e CNPJ', async () => {
  const p = await novaPagina(1440);
  await ateIdentificacao(p, { segmento: 'empresa', servico: 'empresarial' });
  await marcar(p, 'identificacao', 'novo'); await continuar(p); await p.waitForSelector('[data-passo=cadastro]');
  await p.fill('#responsavel', 'Carlos'); await p.fill('#razaoSocial', 'Empresa Nova Ltda'); await p.fill('#cnpj', '11222333000181');
  await p.fill('#telefone', '31955554444'); await p.fill('#email', `emp-${Date.now()}@exemplo.com`);
  await continuar(p);
  assert.equal(await p.locator('[data-campo=responsavel] .erro-campo').textContent(), 'Informe o nome completo do responsável.');
  await p.fill('#responsavel', 'Carlos Lima'); await continuar(p);
  await p.waitForSelector('[data-passo=endereco]');
  await p.fill('#cep', '32010000'); await p.waitForSelector('[data-regiao=atendida]');
  assert.deepEqual((await p.locator('#tipoImovel option').allTextContents()).slice(1), TIPOS_IMOVEL.empresa);
  await foto(p, '03-endereco-empresa');
  assert.deepEqual(p.erros, []);
});

t.teste('V2 voltar do navegador e recarregar mantêm o rascunho (sem CPF); deep link ?servico= cai na identificação', async () => {
  const p = await novaPagina(375);
  await p.goto(`${base}autoagendamento/?servico=passadoria`);
  await p.waitForSelector('[data-passo=identificacao]');
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('prime.rascunho.agendamento.v3')).servico), 'passadoria');
  assert.equal(await p.evaluate(() => location.search), '', 'a URL perde o ?servico=');
  await p.goto(URL_V3()); await p.waitForSelector('[data-passo=identificacao]');
  await marcar(p, 'identificacao', 'novo'); await continuar(p); await p.waitForSelector('[data-passo=cadastro]');
  await p.fill('#nome', 'Bia Rascunho'); await p.fill('#cpf', '52998224725');
  // seção 6 do turno e 22: nada pessoal no aparelho (nome, telefone, e-mail, endereço); a etapa e as escolhas voltam
  assert.ok(!(await p.evaluate(() => JSON.stringify(localStorage))).includes('Bia Rascunho'), 'nome fora do localStorage');
  await p.reload(); await p.waitForSelector('[data-passo=cadastro]');
  assert.equal(await p.locator('#cpf').inputValue(), '', 'CPF não volta do aparelho');
  await p.goBack(); await p.waitForSelector('[data-passo=identificacao]');
  assert.deepEqual(p.erros, []);
});

async function ateLocal(p, { segmento = 'residencial', servico = 'residencial' } = {}) {
  await ateIdentificacao(p, { segmento, servico });
  await cadastroNovo(p, segmento === 'empresa' ? { empresa: true } : {});
  await enderecoNovo(p, { cep: segmento === 'empresa' ? '32010000' : '30130010', tipo: segmento === 'empresa' ? 'Escritório' : 'Apartamento' });
  await continuar(p); await p.waitForSelector('[data-passo=local]');
}
const animaisNao = (p) => marcar(p, 'animais', 'nao');
const refeicao = (p, v = 'sim') => marcar(p, 'localRefeicao', v);
const sugestao = (p) => p.locator('#quadro-recomendacao [data-sugestao]').getAttribute('data-sugestao');

// Bug da cliente (20/10/2026): "não consigo voltar pra etapa 1; só vai pra frente". O Voltar era history.back(): quem abre o
// agendamento com o rascunho já adiantado (fechou e abriu, link da home com ?servico=) não tem a etapa anterior no histórico,
// e o Voltar saía da página; ao voltar pelo "Agendar", o rascunho reabria na mesma etapa.
const naPagina = (p) => assert.match(p.url(), /autoagendamento\/(\?|$)/, `saiu do agendamento: ${p.url()}`);
const passoAtual = (p) => p.locator('[data-passo]').first().getAttribute('data-passo');
async function voltarAte(p, alvo, max = 8) {
  for (let i = 0; i < max && (await passoAtual(p)) !== alvo; i++) {
    await p.getByRole('button', { name: 'Voltar', exact: true }).click();
    await p.waitForTimeout(150); naPagina(p);
  }
  assert.equal(await passoAtual(p), alvo);
}
for (const largura of [390, 1440]) {
  t.teste(`voltar nunca prende (${largura}): rascunho reaberto, link da home, recarregar no meio e o voltar do navegador chegam na etapa 1`, async () => {
    // fechar e abrir de novo (rascunho salvo)
    const p = await novaPagina(largura);
    await ateIdentificacao(p);
    const q = await p.context().newPage(); await p.close();
    await q.goto(URL_V3()); await q.waitForSelector('[data-passo=identificacao]');
    await voltarAte(q, 'servico');
    // o rascunho continua: a escolha da etapa 1 está lá
    assert.equal(await q.locator('input[name=servico][value=residencial]').isChecked(), true);
    // voltar do navegador, com a página reaberta no meio, também volta uma etapa (e não sai do site)
    await continuar(q); await q.waitForSelector('[data-passo=identificacao]');
    const r = await q.context().newPage(); await q.close();
    await r.goto(URL_V3()); await r.waitForSelector('[data-passo=identificacao]');
    await r.goBack(); await r.waitForSelector('[data-passo=servico]'); naPagina(r);
    // link da home com ?servico=: cai na identificação e o Voltar leva ao serviço
    await r.goto(`${URL_V3()}?servico=passadoria`); await r.waitForSelector('[data-passo=identificacao]');
    await voltarAte(r, 'servico');
    assert.equal(await r.locator('input[name=servico][value=passadoria]').isChecked(), true);
    // recarregar no meio do fluxo (características do local) e voltar até o começo, etapa por etapa
    const s = await novaPagina(largura);
    await ateLocal(s);
    await s.reload(); await s.waitForSelector('[data-passo=local]');
    await voltarAte(s, 'servico');
    assert.deepEqual(s.erros, []);
  });
}

t.teste('indicador de passos: etapas já feitas são botões e levam de volta; a atual e as futuras não', async () => {
  const p = await novaPagina(390);
  await ateLocal(p);
  const ind = p.locator('.progresso-fluxo');
  assert.equal(await ind.getByRole('navigation', { name: 'Etapas da solicitação' }).getByRole('button').count(), 3, 'Serviço, Identificação e Endereço');
  assert.equal(await ind.locator('[aria-current=step]').innerText(), T3.etapas[3]);
  await ind.getByRole('button', { name: `Voltar para a etapa 1: ${T3.etapas[0]}` }).click();
  await p.waitForSelector('[data-passo=servico]'); naPagina(p);
  await p.goBack(); await p.waitForSelector('[data-passo=local]');
  // voltar pelo indicador e depois Voltar: vai pra etapa anterior à do indicador, nunca de volta pra frente
  await p.locator('.progresso-fluxo').getByRole('button', { name: `Voltar para a etapa 3: ${T3.etapas[2]}` }).click();
  await p.waitForSelector('[data-passo=endereco]');
  await p.getByRole('button', { name: 'Voltar', exact: true }).click();
  await p.waitForSelector('[data-passo=cadastro]'); naPagina(p);
});

t.teste('começar de novo: visível depois da etapa 1, pede confirmação, apaga o rascunho e volta ao começo', async () => {
  const p = await novaPagina(390);
  await ateIdentificacao(p);
  const q = await p.context().newPage(); await p.close();
  await q.goto(URL_V3()); await q.waitForSelector('[data-passo=identificacao]');
  const btn = q.getByRole('button', { name: 'Começar de novo' });
  assert.ok(await btn.isVisible());
  await btn.click();
  await q.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' }).click();
  assert.equal(await passoAtual(q), 'identificacao', 'cancelar não apaga nada');
  await btn.click();
  await q.getByRole('alertdialog').getByRole('button', { name: 'Começar de novo' }).click();
  await q.waitForSelector('[data-passo=servico]');
  assert.equal(await q.locator('input[name=servico]:checked').count(), 0, 'rascunho apagado');
  assert.equal(await q.getByRole('button', { name: 'Começar de novo' }).count(), 0, 'na etapa 1 o botão some');
  // o voltar do navegador depois de recomeçar não leva pra uma etapa do rascunho antigo
  await marcar(q, 'segmento', 'residencial');
  await q.goBack(); await q.waitForTimeout(400);
  assert.equal(await passoAtual(q), 'servico'); naPagina(q);
});

t.teste('entrar no meio do fluxo (identificação some): Voltar e o voltar do navegador vão pro serviço, nunca pra frente', async () => {
  const p = await novaPagina(390);
  await ateIdentificacao(p);
  await marcar(p, 'identificacao', 'cliente'); await p.waitForSelector('#entrar-identificador');
  await p.fill('#entrar-identificador', C.clientes[0].email); await p.fill('#entrar-senha', C.clientes[0].senha);
  await p.getByRole('button', { name: 'Entrar', exact: true }).click();
  await p.waitForSelector('[data-passo=endereco]', { timeout: 20000 });
  await p.goBack(); await p.waitForSelector('[data-passo=servico]'); naPagina(p);
  await continuar(p); await p.waitForSelector('[data-passo=endereco]');
  await voltarAte(p, 'servico');
});

t.teste('cliente logada: Voltar do endereço vai pro serviço (sem identificação no meio) e o indicador também leva', async () => {
  const p = await novaPagina(1440);
  await p.goto(URL_V3());
  await p.evaluate((c) => { localStorage.setItem('prime.sessao', JSON.stringify({ ator: 'cliente', id: c.id, nome: c.nome })); localStorage.removeItem('prime.rascunho.agendamento.v3'); }, C.clientes[0]);
  await p.goto(`${URL_V3()}?servico=residencial`); await p.waitForSelector('[data-passo=endereco]');
  // logada não tem identificação: só a etapa 1 vira botão no indicador (nada de botão que não leva a lugar nenhum)
  assert.equal(await p.getByRole('navigation', { name: 'Etapas da solicitação' }).getByRole('button').count(), 1);
  await voltarAte(p, 'servico');
  await continuar(p); await p.waitForSelector('[data-passo=endereco]');
  await p.locator('.progresso-fluxo').getByRole('button', { name: `Voltar para a etapa 1: ${T3.etapas[0]}` }).click();
  await p.waitForSelector('[data-passo=servico]');
});

t.teste('resumo lateral no computador (some no celular) e foco no primeiro campo com erro ao tentar avançar', async () => {
  const p = await novaPagina(1440);
  await ateLocal(p);
  const resumo = p.getByRole('complementary', { name: 'Resumo da solicitação' });
  assert.ok(await resumo.isVisible());
  assert.match(await resumo.innerText(), /Serviço[\s\S]*Limpeza Residencial[\s\S]*Local[\s\S]*Rua/);
  await continuar(p);
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'metragem', 'o foco vai pro primeiro campo com problema');
  const c = await novaPagina(390);
  await ateLocal(c);
  assert.equal(await c.getByRole('complementary', { name: 'Resumo da solicitação' }).isVisible(), false);
  await semOverflow(c);
});

t.teste('V3 residencial (definitivo 7, 8 e D1): 4, 6 e 8 horas, recomendada pré-selecionada com o selo, quadro único abaixo, sem aviso de 120 m² nem "limpeza mais detalhada", refeição com o texto novo', async () => {
  const p = await novaPagina(375);
  await ateLocal(p);
  assert.equal(await titulo(p), 'Conte um pouco sobre o local');
  const corpo = await p.evaluate(() => document.body.innerText);
  assert.ok(!/Não sei a metragem/.test(corpo));
  assert.match(corpo, /Metragem aproximada \(m²\)[\s\S]*Não precisa ser exata\. Uma estimativa aproximada já é suficiente\./);
  assert.match(corpo, /Há um local disponível para guardar e aquecer a refeição da profissional\?[\s\S]*Será aplicada uma taxa adicional de R\$25,00 para que a prestadora possa pedir sua refeição\./);
  assert.ok(!/Precisa de uma limpeza mais detalhada|Para imóveis acima de 120 m²|Será aplicada taxa adicional de R\$25,00\.|sugerimos uma diária|Essa sugestão serve apenas/.test(corpo), 'textos e blocos que saíram');
  assert.deepEqual(await p.locator('input[name=duracaoHoras]').evaluateAll((xs) => xs.map((x) => x.value)), ['4', '6', '8'], 'residencial sem 2 horas');
  await p.fill('#metragem', '45');
  await p.getByRole('button', { name: 'Aumentar quartos' }).click();
  assert.equal(await sugestao(p), '4');
  assert.match(await p.locator('#quadro-recomendacao').innerText(), /Tempo recomendado: 4 horas[\s\S]*Estimativa baseada nas informações do imóvel\./);
  assert.equal(await p.locator('input[name=duracaoHoras]:checked').getAttribute('value'), '4', 'recomendada pré-selecionada');
  assert.match(await p.locator('input[name=duracaoHoras][value="4"]').evaluate((i) => i.closest('label').innerText), /RECOMENDADO/);
  for (let i = 0; i < 5; i++) await p.getByRole('button', { name: 'Aumentar banheiros' }).click();
  assert.equal(await sugestao(p), '6', 'ambientes acima do esperado sobem uma faixa');
  assert.equal(await p.locator('input[name=duracaoHoras]:checked').getAttribute('value'), '6', 'acompanha a recomendação enquanto a cliente não escolhe');
  // o quadro fica abaixo dos cards, depois da divisória
  assert.ok(await p.evaluate(() => { const d = document.getElementById('duracoes'); const q = document.getElementById('quadro-recomendacao'); return !!(d.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING) && !!document.querySelector('hr.divisoria'); }));
  await animaisNao(p); await refeicao(p);
  await foto(p, '04-local');
  await semOverflow(p);
  await continuar(p); await p.waitForSelector('[data-passo=modalidade]');
  assert.deepEqual(p.erros, []);
});

t.teste('V3 duração inferior (8.3): alerta no mesmo quadro, pergunta, campo opcional com o exemplo e ciência obrigatória só nesse caso; compatível tira a exigência', async () => {
  const p = await novaPagina(375);
  await ateLocal(p);
  await p.fill('#metragem', '100'); await p.getByRole('button', { name: 'Aumentar quartos' }).click();
  await animaisNao(p); await refeicao(p);
  assert.equal(await sugestao(p), '8');
  await marcar(p, 'duracaoHoras', '4');
  const a = await p.locator('#quadro-recomendacao [data-alerta=duracao-menor]').innerText();
  for (const x of [T3.alertaMenor, T3.alertaPergunta, T3.ciente]) assert.ok(a.includes(x), x);
  assert.equal(await p.locator('#justificativa').getAttribute('placeholder'), 'Ex.: desejo limpar apenas alguns cômodos.');
  assert.ok(!/Atenção!|A duração escolhida é menor que a sugerida|Estou ciente e quero continuar/.test(a), 'textos antigos');
  await foto(p, '04-alerta');
  await continuar(p); assert.equal(await passo(p), 'local', 'não segue sem a ciência');
  assert.match(await p.locator('#ciente-erro').textContent(), /ciente/);
  await p.locator('#ciente-duracao').check();
  await continuar(p); await p.waitForSelector('[data-passo=modalidade]');
  await p.goBack(); await p.waitForSelector('[data-passo=local]');
  // mudar a característica recalcula e invalida a ciência (23.2)
  await p.getByRole('button', { name: 'Aumentar banheiros' }).click();
  assert.equal(await p.locator('#ciente-duracao').isChecked(), false, 'ciência invalidada');
  await marcar(p, 'duracaoHoras', '8');
  assert.equal(await p.locator('[data-alerta=duracao-menor]').count(), 0, 'igual ou maior não alerta');
  await continuar(p); await p.waitForSelector('[data-passo=modalidade]');
  assert.deepEqual(p.erros, []);
});

t.teste('V3 passadoria (resposta 1 da Isa): quatro categorias com contador digitável, total de peças, faixas sem arredondar pra baixo, recomendada pré-selecionada, ciência e acima de 480 min', async () => {
  const p = await novaPagina(375);
  await ateLocal(p, { servico: 'passadoria' });
  const corpo = await p.evaluate(() => document.body.innerText);
  assert.ok(!/Metragem|Quartos|Banheiros|Precisa de uma limpeza mais detalhada|Quantas peças, mais ou menos|Mistas|minutos/.test(corpo), 'sem campos antigos nem minutos');
  for (const x of ['Passadoria', 'Informe as peças para planejarmos seu atendimento.', 'Quantas peças deseja passar?', 'Informe a quantidade aproximada por tipo de peça.',
    'Roupas do dia a dia', 'Camisetas, bermudas, pijamas e peças simples.', 'Roupas de cama, mesa e banho', 'Lençóis, fronhas e toalhas de mesa e banho.',
    'Roupas sociais', 'Camisas, calças sociais e peças com vincos.', 'Peças de maior complexidade', 'Lençóis de elástico, vestidos elaborados, linho, jeans grosso e tecidos delicados.',
    'Total estimado de peças:', 'O rendimento da passadoria varia conforme o tipo, a complexidade das peças e a duração contratada.']) assert.ok(corpo.includes(x), x);
  assert.deepEqual(await p.locator('input[name=duracaoHoras]').evaluateAll((xs) => xs.map((x) => x.value)), ['2', '4', '6', '8']);
  assert.match(await p.locator('[data-total]').innerText(), /0 peças/);
  await animaisNao(p); await refeicao(p);
  await continuar(p); assert.equal(await passo(p), 'local', 'zerado não avança');
  // 20 do dia a dia = 100 min + 10% = 110: 2 horas; 22 = 121: 4 horas (nunca pra baixo)
  await p.fill('#pecas-diaADia', '20'); await p.locator('#pecas-diaADia').blur();
  assert.match(await p.locator('[data-total]').innerText(), /20 peças/);
  assert.equal(await p.locator('input[name=duracaoHoras]:checked').getAttribute('value'), '2');
  await p.fill('#pecas-diaADia', '22'); await p.locator('#pecas-diaADia').blur();
  assert.equal(await p.locator('input[name=duracaoHoras]:checked').getAttribute('value'), '4');
  assert.match(await p.locator('input[name=duracaoHoras][value="4"]').evaluate((i) => i.closest('label').innerText), /RECOMENDADO/);
  await marcar(p, 'duracaoHoras', '2');
  assert.equal(await p.locator('[data-alerta=duracao-menor]').count(), 1, 'menor pede ciência');
  await p.locator('#ciente-duracao').check();
  await p.getByRole('button', { name: 'Aumentar roupas sociais' }).click();
  assert.equal(await p.locator('#ciente-duracao').isChecked(), false, 'quantidade nova invalida a ciência');
  // 50 sociais = 450 + 10% = 495 min: acima de 480, orientação da Prime
  await p.fill('#pecas-diaADia', '0'); await p.fill('#pecas-sociais', '50'); await p.locator('#pecas-sociais').blur();
  assert.match(await p.locator('#quadro-recomendacao').innerText(), /Recomendação da Prime[\s\S]*Recomendamos avaliar mais de uma profissional ou mais de uma diária\./);
  await foto(p, '04-passadoria');
  await semOverflow(p);
  assert.deepEqual(p.erros, []);
});

t.teste('V3 mudança (definitivo 11): residencial + 0 / 2 / 4 horas, uma vez, e acima de 8 a estimativa real com a orientação; eventos no mesmo quadro', async () => {
  const p = await novaPagina(375);
  await ateLocal(p, { servico: 'pre_pos_mudanca' });
  assert.deepEqual(await p.locator('input[name=duracaoHoras]').evaluateAll((xs) => xs.map((x) => x.value)), ['4', '6', '8']);
  await p.fill('#metragem', '45'); await p.getByRole('button', { name: 'Aumentar quartos' }).click();
  await marcar(p, 'mobiliado', 'mobiliado');
  for (const [c, h] of [['leve', '4'], ['moderada', '6'], ['intensa', '8'], ['leve', '4']]) { await marcar(p, 'condicao', c); assert.equal(await sugestao(p), h, c); }
  await p.fill('#metragem', '100'); await marcar(p, 'condicao', 'moderada');
  const q8 = await p.locator('#quadro-recomendacao').innerText();
  assert.match(q8, /10 horas estimadas[\s\S]*Pelas características informadas, uma única diária de até 8 horas poderá não ser suficiente para realizar todo o serviço\.[\s\S]*Você poderá escolher essas opções na próxima etapa, em Modalidade de contratação\./);
  await marcar(p, 'condicao', 'intensa');
  assert.match(await p.locator('#quadro-recomendacao').innerText(), /12 horas estimadas/);
  await foto(p, '04-mudanca-acima-8h');
  const q = await novaPagina(375);
  await ateLocal(q, { servico: 'pre_pos_evento' });
  assert.deepEqual(await q.locator('input[name=duracaoHoras]').evaluateAll((xs) => xs.map((x) => x.value)), ['4', '6', '8']);
  assert.equal(await q.locator('input[name=condicao]').count(), 0, 'condição só depois de "Após o evento"');
  await marcar(q, 'momento', 'depois');
  assert.match(await q.evaluate(() => document.body.innerText), /Como você estima que estará o espaço após o evento\?/);
  await q.fill('#metragem', '45'); for (let i = 0; i < 3; i++) await q.getByRole('button', { name: 'Aumentar quantidade aproximada de ambientes utilizados' }).click();
  await marcar(q, 'condicao', 'intenso'); assert.equal(await sugestao(q), '8');
  assert.match(await q.locator('#quadro-recomendacao').innerText(), /Tempo recomendado: 8 horas/);
  await marcar(q, 'momento', 'antes'); assert.equal(await sugestao(q), '4');
  assert.deepEqual([...p.erros, ...q.erros], []);
});

t.teste('B 2.4, 9 e 10: PF com imóvel empresarial (razão social e CNPJ no imóvel), formulário empresarial e condominial com contadores próprios, sem animais', async () => {
  const p = await novaPagina(1440);
  await ateIdentificacao(p, { segmento: 'empresa', servico: 'empresarial' });
  await marcar(p, 'identificacao', 'novo'); await continuar(p); await p.waitForSelector('[data-passo=cadastro]');
  assert.match(await p.locator('[data-campo=tipoCadastro]').innerText(), /Pessoa jurídica[\s\S]*CNPJ[\s\S]*Pessoa física[\s\S]*CPF/);
  assert.equal(await p.locator('#cnpj').count(), 1, 'PJ por padrão');
  await marcar(p, 'tipoCadastro', 'pf'); await p.waitForSelector('#cpf');
  assert.equal(await p.locator('#cnpj').count(), 0, 'PF: sem CNPJ no cadastro');
  await p.fill('#nome', 'Paula Fictícia Souza'); await p.fill('#telefone', '31955554444'); await p.fill('#email', `pf-emp-${Date.now()}@exemplo.com`);
  await p.fill('#cpf', '36192847509'); await p.fill('#dataNascimento', '1990-03-07');
  await continuar(p); await p.waitForSelector('[data-passo=endereco]');
  await p.fill('#cep', '30130010'); await p.waitForSelector('[data-regiao=atendida]');
  const bloco = await p.locator('[data-bloco=imovel-empresarial]').innerText();
  for (const x of ['Informações do imóvel empresarial', 'Razão social', 'CNPJ da empresa', T3.imovelEmpresarialNota]) assert.ok(bloco.includes(x), x);
  await p.fill('#numero', '500'); await p.selectOption('#tipoImovel', 'Escritório'); await marcar(p, 'usoEndereco', 'salvar');
  await continuar(p);
  assert.match(await p.locator('[data-campo=empresaRazaoSocial] .erro-campo').textContent(), /razão social/);
  await p.fill('#empresaRazaoSocial', 'Empresa Exemplo Ltda'); await p.fill('#empresaCnpj', '11222333000181');
  await continuar(p); await p.waitForSelector('[data-passo=local]');
  // 9: formulário empresarial
  const corpo = await p.locator('[data-passo=local]').innerText();
  for (const x of ['Informações do ambiente empresarial', 'Informe os espaços que deverão ser considerados na estimativa.', 'Salas e escritórios', 'Banheiros', 'Copas e cozinhas', 'Recepção', 'Áreas de circulação', 'Outros ambientes']) assert.ok(corpo.includes(x), x);
  assert.ok(!/Quartos|Há animais no local/.test(corpo), 'sem campos residenciais nem animais');
  assert.deepEqual(await p.locator('input[name=duracaoHoras]').evaluateAll((xs) => xs.map((x) => x.value)), ['2', '4', '6', '8']);
  await p.fill('#metragem', '30'); await p.getByRole('button', { name: 'Aumentar salas e escritórios' }).click();
  assert.equal(await sugestao(p), '2');
  await marcar(p, 'localRefeicao', 'sim');
  await foto(p, '04-empresarial');
  await continuar(p); await p.waitForSelector('[data-passo=modalidade]');
  await marcar(p, 'modalidade', 'avulsa'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  await escolherData(p, diaUtil(4)); await horario(p, 'horario', '09', '00');
  await continuar(p); await p.waitForSelector('[data-valor=total]');
  await aceitarEEnviar(p).catch(async (e) => { throw new Error(`envio: ${await p.locator('.revisao-v3 .alerta-erro').textContent().catch(() => '')} ${e.message}`); });
  const end = await p.evaluate(async () => {
    const { api } = await import(new URL('src/services/api.js', document.baseURI.replace(/autoagendamento\/.*$/, '')).href);
    const { itens } = await api.listarPedidos({}, { sessao: { ator: 'prime' } });
    return itens.find((x) => x.endereco?.numero === '500')?.endereco;
  });
  assert.equal(end?.empresaCnpj, '11222333000181', 'CNPJ fica no imóvel');
  // 10: condominial
  const q = await novaPagina(375);
  await ateLocal(q, { segmento: 'empresa', servico: 'condominial' });
  const cq = await q.locator('[data-passo=local]').innerText();
  for (const x of ['Informações das áreas condominiais', 'Qual é a área aproximada a ser limpa?', T3.metragemCondominialAjuda, 'Hall e recepção', 'Corredores', 'Escadarias', 'Elevadores', 'Banheiros comuns', 'Salão de festas', 'Outras áreas comuns']) assert.ok(cq.includes(x), x);
  assert.ok(!/Metragem aproximada \(m²\)|Quartos|Há animais no local/.test(cq), 'rótulo genérico e perguntas residenciais saíram');
  await foto(q, '04-condominial');
  await semOverflow(q);
  assert.deepEqual([...p.erros, ...q.erros], []);
});

t.teste('V3 animais: Não esconde as quantidades; Sim abre cães, gatos e outros; outros > 0 pede "Qual?"', async () => {
  const p = await novaPagina(375);
  await ateLocal(p);
  assert.equal(await p.locator('[data-contador=animal-caes]').count(), 0);
  await marcar(p, 'animais', 'sim');
  assert.equal(await p.locator('[data-contador=animal-caes]').count(), 1);
  await p.getByRole('button', { name: 'Aumentar outros animais' }).click();
  await p.waitForSelector('#outrosQual');
  await p.fill('#metragem', '45'); await p.getByRole('button', { name: 'Aumentar quartos' }).click(); await refeicao(p, 'nao');
  await continuar(p);
  assert.match(await p.locator('.alerta-erro[role=alert]:not([hidden])').textContent(), /Informe qual animal/);
  await p.fill('#outrosQual', 'Calopsita'); await continuar(p);
  await p.waitForSelector('[data-passo=modalidade]');
  assert.deepEqual(p.erros, []);
});

// ---------- V4: modalidade, datas, horário, configuração ----------
const FERIADOS = (await import('../src/config/precos.js')).CONFIG_PRECOS.feriados;
const { somarDias: soma, diaDaSemana: dds } = await import('../src/domain/calendario.js');
function diaUtil(n) { let d = soma(HOJE, n); while ([0, 6].includes(dds(d)) || FERIADOS.includes(d)) d = soma(d, 1); return d; }
function proximoSabado(n = 2) { let d = soma(HOJE, n); while (dds(d) !== 6 || FERIADOS.includes(d)) d = soma(d, 1); return d; }
function proximoDomingo() { let d = soma(HOJE, 2); while (dds(d) !== 0) d = soma(d, 1); return d; }
const FERIADO = FERIADOS.find((d) => d > soma(HOJE, 1) && dds(d) !== 0 && d < soma(HOJE, 110));
async function mostrarMes(p, d) { for (let i = 0; i < 6 && !(await p.locator(`.cal-dia[data-dia="${d}"]`).count()); i++) { const b = p.getByRole('button', { name: 'Próximo mês' }); if (!(await b.count()) || await b.isDisabled()) return; await b.click(); } }
async function escolherData(p, d) { await mostrarMes(p, d); await p.locator(`.cal-dia[data-dia="${d}"]`).click(); }
async function horario(p, id, hh, mm) { await p.selectOption(`#${id}-hora`, hh); await p.selectOption(`#${id}-min`, mm); }
async function ateModalidade(p, op = {}) {
  await ateLocal(p, op);
  if (op.servico === 'passadoria') { await p.fill('#pecas-diaADia', '30'); await p.locator('#pecas-diaADia').blur(); } else {
    await p.fill('#metragem', '45'); await p.getByRole('button', { name: 'Aumentar quartos' }).click();
  }
  await marcar(p, 'animais', 'nao'); await marcar(p, 'localRefeicao', 'sim');
  await continuar(p); await p.waitForSelector('[data-passo=modalidade]');
}

t.teste('V4 modalidade (definitivo 6): cards compactos com ícone, título, descrição, pagamento e descontos; pacote pede 50% + 50% ou 100%; endereço eventual bloqueia o pacote (5.2)', async () => {
  const p = await novaPagina(375);
  await ateModalidade(p);
  const cards = await p.locator('.cards-modalidade').innerText();
  for (const k of ['avulsa', 'multi_profissional', 'pacote']) {
    const m = T3.modalidades[k];
    for (const x of [m.titulo, m.sub, m.pagamento, ...m.desconto]) assert.ok(cards.includes(x), x);
  }
  assert.equal(await p.locator('.cards-modalidade svg').count() >= 3, true, 'ícone discreto em cada card');
  assert.ok(!/DIÁRIA AVULSA|MAIS DE UMA PROFISSIONAL|DESCONTO A PARTIR|Informações da modalidade|segunda metade/.test(cards), 'textos antigos');
  assert.equal(await p.locator('[data-info-modalidade]').count(), 0);
  assert.equal(await p.locator('[data-aviso=endereco-eventual-pacote]').count(), 0, 'aviso do 5.2 só na tentativa');
  await marcar(p, 'modalidade', 'pacote');
  assert.match(await p.locator('.cards-forma-pagamento').innerText(), /Pagamento em duas etapas: 50% \+ 50%[\s\S]*Pagamento integral antecipado: 100%/);
  await continuar(p); assert.equal(await passo(p), 'modalidade', 'sem forma de pagamento não segue');
  await marcar(p, 'pagamentoPacote', 'integral');
  await foto(p, '05-modalidade');
  await semOverflow(p);
  await continuar(p); await p.waitForSelector('[data-passo=datas]');
  // 5.2: com o endereço "Usar somente nesta contratação" o pacote não segue
  const q = await novaPagina(1440);
  await ateIdentificacao(q); await cadastroNovo(q);
  await enderecoNovo(q, { uso: 'unico' }); await continuar(q); await q.waitForSelector('[data-passo=local]');
  await q.fill('#metragem', '45'); await q.getByRole('button', { name: 'Aumentar quartos' }).click();
  await marcar(q, 'animais', 'nao'); await marcar(q, 'localRefeicao', 'sim'); await continuar(q); await q.waitForSelector('[data-passo=modalidade]');
  await marcar(q, 'modalidade', 'avulsa');
  assert.equal(await q.locator('[data-aviso=endereco-eventual-pacote]').count(), 0);
  await marcar(q, 'modalidade', 'pacote');
  assert.equal(await q.locator('[data-aviso=endereco-eventual-pacote]').innerText(), T3.enderecoEventualPacote);
  await continuar(q); assert.equal(await passo(q), 'modalidade', 'eventual não entra em pacote');
  assert.deepEqual([...p.erros, ...q.erros], []);
});

t.teste('V4 avulsa: domingo bloqueado, feriado e sábado marcados (e escolhíveis); 8h oferece só 08 a 10 e às 10 só 00, 15 e 30', async () => {
  const p = await novaPagina(375);
  await ateModalidade(p);
  await marcar(p, 'modalidade', 'avulsa'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  const dom = proximoDomingo(); await mostrarMes(p, dom);
  assert.equal(await p.locator(`.cal-dia[data-dia="${dom}"]`).getAttribute('aria-disabled'), 'true');
  if (FERIADO) { await mostrarMes(p, FERIADO); assert.match(await p.locator(`.cal-dia[data-dia="${FERIADO}"]`).getAttribute('class'), /cal-feriado/); }
  await p.goto(URL_V3()); await p.waitForSelector('[data-passo=datas]');
  const sab = proximoSabado(); await escolherData(p, sab);
  assert.match(await p.locator(`.cal-dia[data-dia="${sab}"]`).getAttribute('aria-label'), /taxa adicional de R\$20,00/);
  const d = diaUtil(3); await escolherData(p, d);
  assert.equal(await p.locator('.cal-dia.escolhido').count(), 1, 'avulsa: uma data');
  // duração 8h: volta e escolhe 8h
  await p.goBack(); await p.waitForSelector('[data-passo=modalidade]'); await p.goBack(); await p.waitForSelector('[data-passo=local]');
  await marcar(p, 'duracaoHoras', '8'); await continuar(p); await p.waitForSelector('[data-passo=modalidade]'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  assert.deepEqual(await p.locator('#horario-hora option').allTextContents(), ['--', '08', '09', '10']);
  await p.selectOption('#horario-hora', '10');
  assert.deepEqual(await p.locator('#horario-min option').allTextContents(), ['--', '00', '15', '30']);
  assert.match(await p.locator('.bloco-horario').innerText(), /HORÁRIO DE INÍCIO[\s\S]*Os atendimentos são realizados exclusivamente dentro do horário comercial\./);
  await p.selectOption('#horario-min', '30');
  await foto(p, '06-datas-avulsa');
  await continuar(p); await p.waitForSelector('[data-passo=revisao]');
  assert.deepEqual(p.erros, []);
});

t.teste('V4 pacote semanal: a 1ª data gera as ocorrências, quantidade sincronizada com calendário e chips (+, −, lixeira, clique), "Alterar frequência?" zera', async () => {
  const p = await novaPagina(375);
  await ateModalidade(p);
  await marcar(p, 'modalidade', 'pacote'); await marcar(p, 'pagamentoPacote', 'duas_etapas'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  await marcar(p, 'frequencia', 'semanal');
  const d1 = diaUtil(3); await escolherData(p, d1);
  const qtd = () => p.locator('#qtd-diarias-valor').textContent();
  const chips = () => p.locator('.chips-datas li').count();
  assert.equal(await chips(), 4); assert.equal(await qtd(), '4');
  assert.equal(await p.locator('.cal-dia.escolhido').count() >= 1, true);
  await p.getByRole('button', { name: 'Aumentar quantidade de diárias' }).click();
  assert.equal(await chips(), 5); assert.equal(await qtd(), '5');
  await p.getByRole('button', { name: 'Diminuir quantidade de diárias' }).click();
  assert.equal(await chips(), 4);
  await p.locator('.chips-datas li').nth(1).getByRole('button').click();
  assert.equal(await chips(), 3); assert.equal(await qtd(), '3');
  assert.match(await p.locator('.chip-remover').first().getAttribute('aria-label'), /^Remover \d\d\/\d\d\/\d{4}$/);
  const extra = soma(d1, 1); await escolherData(p, dds(extra) === 0 ? soma(extra, 1) : extra);
  assert.equal(await qtd(), '4', 'data marcada no calendário soma');
  // resposta 3 da Isa (visual-18): só Semanal e Datas avulsas, com o aviso da validade (31 dias desde o complemento 1, 30/11)
  assert.deepEqual(await p.locator('input[name=frequencia]').evaluateAll((xs) => xs.map((x) => x.value)), ['semanal', 'datas']);
  const blocoF = await p.locator('[data-passo=datas]').innerText();
  for (const x of ['Datas sugeridas semanalmente, com opção de ajuste.', 'Escolha cada data individualmente.', 'Os pacotes possuem validade de 31 dias corridos, a partir da primeira diária.']) assert.ok(blocoF.includes(x), x);
  assert.ok(!/Quinzenal|Mensal/.test(blocoF), 'quinzenal e mensal suspensas');
  // datas além de 31 dias da primeira ficam indisponíveis (riscadas)
  const fora = soma(d1, 32); await mostrarMes(p, fora);
  if (await p.locator(`.cal-dia[data-dia="${fora}"]`).count()) assert.equal(await p.locator(`.cal-dia[data-dia="${fora}"]`).getAttribute('aria-disabled'), 'true', 'fora da validade');
  await p.goto(URL_V3()); await p.waitForSelector('[data-passo=datas]');
  // troca de frequência com datas: diálogo literal; Cancelar mantém; Alterar zera
  await marcar(p, 'frequencia', 'datas');
  await p.waitForSelector('dialog.dialogo-confirmar');
  assert.match(await p.locator('dialog.dialogo-confirmar').innerText(), /Alterar frequência\?[\s\S]*Ao alterar a frequência, as datas selecionadas serão removidas para que você faça uma nova configuração\./);
  await p.getByRole('button', { name: 'Cancelar' }).click();
  assert.equal(await chips(), 4);
  await p.waitForFunction(() => document.querySelector('input[name=frequencia][value=semanal]')?.checked);
  await marcar(p, 'frequencia', 'datas'); await p.getByRole('button', { name: 'Alterar', exact: true }).click();
  await p.waitForFunction(() => !document.querySelector('.chips-datas'));
  assert.equal(await chips(), 0);
  // datas avulsas: cada clique é uma data
  for (const dd of [d1, diaUtil(5), diaUtil(9), diaUtil(12)]) await escolherData(p, dd);
  assert.equal(await chips(), 4);
  const datas = await p.evaluate(() => JSON.parse(localStorage.getItem('prime.rascunho.agendamento.v3')).datas);
  await horario(p, 'horario', '08', '30');
  await marcar(p, 'manterHorario', 'nao');
  assert.equal(await p.locator('.linha-horario').count(), 4, 'um seletor por data, na mesma tela');
  for (const dd of datas.slice(1)) await horario(p, `horario-${dd}`, '09', '00');
  await foto(p, '06-datas-pacote');
  await semOverflow(p);
  await continuar(p); await p.waitForSelector('[data-passo=configuracao]');
  assert.equal(await p.locator('details.card-config').count(), 4);
  assert.equal(await p.locator('details.card-config[open]').count(), 1, 'só a primeira aberta');
  // definitivo 14.1 (visual-07): título, orientação e cada card com número, endereço em destaque, serviço e duração, data e horário e lápis
  assert.match(await p.locator('[data-passo=configuracao]').innerText(), /Configure suas diárias[\s\S]*Confira o endereço de cada diária e altere quando necessário\./);
  assert.match(await p.locator('details.card-config summary').first().innerText(), /Diária 1[\s\S]*Rua Fictícia, 100[\s\S]*Limpeza Residencial · 4 horas[\s\S]*\d\d\/\d\d às 08:30/);
  assert.equal(await p.locator('details.card-config summary .config-lapis svg').count(), 4, 'lápis em cada card');
  // 14.3: todas no mesmo endereço, uma orientação só
  assert.equal(await p.locator('[data-aviso=mesmo-endereco]').count(), 1);
  assert.equal(await p.locator('[data-aviso=mesmo-endereco]').innerText(), T3.mesmoEndereco);
  // 15: Meus imóveis dentro da diária 2 e cadastro em duas partes
  const c2 = p.locator('details.card-config').nth(1);
  await c2.locator('summary').click();
  const imoveis = await c2.locator('.meus-imoveis').innerText();
  for (const x of ['Meus imóveis', T3.meusImoveisTexto, T3.meusImoveisOrientacao, '+ Cadastrar novo imóvel']) assert.ok(imoveis.includes(x), x);
  await c2.getByRole('button', { name: '+ Cadastrar novo imóvel' }).click();
  assert.match(await c2.locator('.endereco-extra').innerText(), /Parte 1: Endereço/);
  await p.locator(`#cep-${datas[1]}`).fill('32010000'); await p.waitForSelector('.endereco-extra [data-regiao=atendida]');
  await p.fill(`#num-${datas[1]}`, '9'); await p.selectOption(`#tipo-${datas[1]}`, 'Casa');
  await c2.getByRole('button', { name: 'Continuar para características' }).click();
  assert.match(await c2.locator('.endereco-extra').innerText(), /Parte 2: Características do imóvel/);
  await p.fill(`#met-${datas[1]}`, '100'); await c2.getByRole('button', { name: 'Aumentar quartos' }).click(); await marcar(p, `animais-${datas[1]}`, 'nao');
  await marcar(p, `uso-${datas[1]}`, 'unico');
  assert.match(await p.locator('[data-aviso=pacote-endereco-novo]').innerText(), /Novo endereço no pacote[\s\S]*A utilização deste endereço ficará sujeita à validação da Prime antes da confirmação da solicitação\./);
  // 5.2 / 15.4: o endereço eventual não entra no pacote (mensagem literal só nessa tentativa)
  assert.equal(await p.locator('.endereco-extra [data-aviso=endereco-eventual-pacote]').innerText(), T3.enderecoEventualPacote);
  await c2.getByRole('button', { name: 'Concluir e usar nesta diária' }).click();
  assert.equal(await c2.locator('.endereco-extra').count(), 1, 'eventual não conclui no pacote');
  await marcar(p, `uso-${datas[1]}`, 'salvar');
  assert.equal(await p.locator('.endereco-extra [data-aviso=endereco-eventual-pacote]').count(), 0);
  await c2.getByRole('button', { name: 'Concluir e usar nesta diária' }).click();
  // 15.3: volta pra diária 2 com o imóvel novo selecionado e a duração recalculada; as demais não mudam
  await p.waitForFunction(() => !document.querySelector('.endereco-extra'));
  assert.match(await c2.locator('summary').innerText(), /Diária 2[\s\S]*Avenida Exemplo, 9[\s\S]*8 horas/);
  for (const n of [0, 2, 3]) assert.match(await p.locator('details.card-config summary').nth(n).innerText(), /Rua Fictícia, 100[\s\S]*4 horas/, `diária ${n + 1} preservada`);
  assert.equal(await p.locator('[data-aviso=mesmo-endereco]').count(), 0, 'endereços diferentes: sem a orientação');
  await foto(p, '07-configuracao-pacote');
  await semOverflow(p);
  await continuar(p); await p.waitForSelector('[data-passo=revisao]');
  assert.deepEqual(p.erros, []);
});

t.teste('B 15.2 (revisão do Codex): imóvel novo numa diária de mudança pede mobiliado e condição; reaproveitado numa diária de passadoria pede as peças; animais com quantidade', async () => {
  const p = await novaPagina(1440);
  await ateModalidade(p);
  await marcar(p, 'modalidade', 'pacote'); await marcar(p, 'pagamentoPacote', 'duas_etapas'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  await marcar(p, 'frequencia', 'semanal'); await escolherData(p, diaUtil(3));
  await p.getByRole('button', { name: 'Diminuir quantidade de diárias' }).click();
  await horario(p, 'horario', '08', '00'); await marcar(p, 'manterHorario', 'sim');
  await continuar(p); await p.waitForSelector('[data-passo=configuracao]');
  const datas = await p.evaluate(() => JSON.parse(localStorage.getItem('prime.rascunho.agendamento.v3')).datas);
  const c2 = p.locator('details.card-config').nth(1); await c2.locator('summary').click();
  await c2.locator('select[id^=serv-]').selectOption('pre_pos_mudanca');
  await c2.getByRole('button', { name: '+ Cadastrar novo imóvel' }).click();
  await p.locator(`#cep-${datas[1]}`).fill('32010000'); await p.waitForSelector('.endereco-extra [data-regiao=atendida]');
  await p.fill(`#num-${datas[1]}`, '9'); await p.selectOption(`#tipo-${datas[1]}`, 'Casa');
  await c2.getByRole('button', { name: 'Continuar para características' }).click();
  await p.fill(`#met-${datas[1]}`, '60'); await c2.getByRole('button', { name: 'Aumentar quartos' }).click();
  await marcar(p, `animais-${datas[1]}`, 'sim'); await marcar(p, `uso-${datas[1]}`, 'salvar');
  await c2.getByRole('button', { name: 'Concluir e usar nesta diária' }).click();
  assert.match(await c2.locator('.endereco-extra .erro-campo').last().textContent(), /imóvel|animais|condição|mobiliado/i, 'sem os campos da mudança não conclui');
  await marcar(p, `mobiliado-${datas[1]}`, 'vazio'); await marcar(p, `condicao-${datas[1]}`, 'moderada');
  await c2.getByRole('button', { name: 'Aumentar cães' }).click();
  await c2.getByRole('button', { name: 'Concluir e usar nesta diária' }).click();
  await p.waitForFunction(() => !document.querySelector('.endereco-extra'));
  // diária 3: mesmo imóvel, serviço passadoria: a parte 2 volta pedindo as peças
  const c3 = p.locator('details.card-config').nth(2); await c3.locator('summary').click();
  await c3.locator('select[id^=serv-]').selectOption('passadoria');
  await marcar(p, `imovel-${datas[2]}`, 'extra:0');
  await c3.locator('.endereco-extra').waitFor();
  assert.match(await c3.locator('.endereco-extra').innerText(), /Roupas do dia a dia/);
  await p.fill(`#pecas-${datas[2]}-diaADia`, '20'); await p.locator(`#pecas-${datas[2]}-diaADia`).blur();
  await marcar(p, `animais-${datas[2]}`, 'nao');
  await c3.getByRole('button', { name: 'Concluir e usar nesta diária' }).click();
  await p.waitForFunction(() => !document.querySelector('.endereco-extra'));
  await continuar(p); await p.waitForSelector('[data-valor=total]');
  assert.equal(await p.locator('.atendimento-revisao').count(), 3);
  assert.deepEqual(p.erros, []);
});

t.teste('V4 várias profissionais: uma data, quantidade, "mesmo horário para as demais?" e cards por profissional com "+ Adicionar profissional"', async () => {
  const p = await novaPagina(375);
  await ateModalidade(p);
  await marcar(p, 'modalidade', 'multi_profissional'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  await escolherData(p, diaUtil(4));
  await p.getByRole('button', { name: 'Aumentar quantidade de profissionais' }).click();
  await horario(p, 'horario', '08', '00');
  assert.match(await p.locator('[data-campo=manterHorario]').innerText(), /Deseja utilizar este mesmo horário para as demais profissionais\?[\s\S]*Não, definir individualmente/);
  await marcar(p, 'manterHorario', 'nao');
  await continuar(p); await p.waitForSelector('[data-passo=configuracao]');
  assert.equal(await p.locator('details.card-config').count(), 3);
  await p.getByRole('button', { name: '+ Adicionar profissional' }).click();
  assert.equal(await p.locator('details.card-config').count(), 4);
  await continuar(p);
  assert.match(await p.locator('.alerta-erro[role=alert]:not([hidden])').textContent(), /Profissional 2: escolha o horário/);
  for (const i of [1, 2, 3]) {
    const c = p.locator('details.card-config').nth(i); if (!(await c.getAttribute('open') !== null)) await c.locator('summary').click();
    await horario(p, `hora-p${i}`, '10', '00');
  }
  const c3 = p.locator('details.card-config').nth(2);
  await c3.locator('select[id^=serv-]').selectOption('passadoria');
  await foto(p, '07-configuracao-multi');
  await continuar(p); await p.waitForSelector('[data-passo=revisao]');
  assert.deepEqual(p.erros, []);
});

t.teste('V4 320 px: datas e configuração sem rolagem lateral', async () => {
  const p = await novaPagina(320);
  await ateModalidade(p);
  await marcar(p, 'modalidade', 'pacote'); await marcar(p, 'pagamentoPacote', 'duas_etapas'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  await marcar(p, 'frequencia', 'semanal'); await escolherData(p, diaUtil(3));
  await semOverflow(p);
  await horario(p, 'horario', '08', '00'); await marcar(p, 'manterHorario', 'sim');
  await continuar(p); await p.waitForSelector('[data-passo=configuracao]');
  await semOverflow(p);
  assert.deepEqual(p.erros, []);
});

// ---------- V5: revisão, aceite único, envio e tela final ----------
async function ateRevisaoAvulsa(p, op = {}) {
  await ateModalidade(p, op);
  await marcar(p, 'modalidade', 'avulsa'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  await escolherData(p, op.data || diaUtil(3)); await horario(p, 'horario', '08', '30');
  await continuar(p); await p.waitForSelector('[data-passo=revisao]');
  await p.waitForSelector('[data-valor=total]');
}
async function aceitarEEnviar(p) {
  if (await p.locator('#ciente-final').count()) await p.locator('#ciente-final').check();
  await p.getByRole('button', { name: 'Ler Termos de Contratação' }).click();
  await p.waitForSelector('#termos-inline .texto-modal h2');
  await p.locator('#aceite-termos-v3').check();
  await p.getByRole('button', { name: 'ENVIAR SOLICITAÇÃO' }).click();
  await p.waitForSelector('[data-passo=enviado]');
}

t.teste('V5 avulsa (definitivo 17 a 21): blocos com lápis, resumo financeiro, condição de pagamento, cupom expansível, Termos na própria página (checkbox só depois de abrir) e tela final', async () => {
  const p = await novaPagina(375);
  await ateRevisaoAvulsa(p);
  assert.equal(await titulo(p), 'Revise sua solicitação');
  const corpo = await p.locator('[data-passo=revisao]').innerText();
  for (const x of ['Confira os dados antes de enviar.', 'Serviço e modalidade', 'Limpeza Residencial · Diária avulsa', 'Residencial • 45 m² • 1 ambiente', 'Endereço e atendimento',
    'às 08:30', 'Limpeza Residencial · 4 horas', 'Resumo financeiro', 'Valor dos serviços', 'Total estimado', 'Condição de pagamento', 'Integral após confirmação.', T3.pagamentoTexto,
    '+ Adicionar cupom', 'Como você conheceu a Prime?', 'Antes de contratar, conheça as regras da Prime', T3.aceiteTexto, 'Ler Termos de Contratação', 'Li e concordo com os Termos de Contratação.',
    'Falta pouco para concluir sua solicitação.']) assert.ok((await p.evaluate(() => document.body.innerText)).includes(x) || corpo.includes(x), x);
  for (const x of ['Valores e pagamento', 'Tem um cupom de desconto?', 'Leia e aceite os Termos e Condições do atendimento', 'Importante: o envio registra', 'Após a confirmação da disponibilidade pela Prime, você receberá']) assert.ok(!corpo.includes(x), `saiu: ${x}`);
  assert.ok(!/Quero receber novidades/i.test(corpo), 'sem checkbox de marketing (item 54)');
  assert.ok(await p.locator('.btn-lapis').count() >= 2, 'lápis nos blocos editáveis');
  assert.equal(await p.locator('[data-valor=total]').textContent(), 'R$175,00');
  // cupom: o campo só aparece depois do "+ Adicionar cupom"
  assert.equal(await p.locator('#cupom').isVisible(), false);
  await p.getByRole('button', { name: '+ Adicionar cupom' }).click();
  assert.equal(await p.locator('#cupom').isVisible(), true);
  const enviar = p.getByRole('button', { name: 'ENVIAR SOLICITAÇÃO' });
  assert.equal(await enviar.isDisabled(), true);
  assert.equal(await p.locator('#aceite-termos-v3').isDisabled(), true, 'checkbox só habilita depois de abrir os Termos');
  await p.getByRole('button', { name: 'Ler Termos de Contratação' }).click();
  await p.waitForSelector('#termos-inline .texto-modal h2');
  assert.equal(await p.locator('dialog.painel-lateral').count(), 0, 'abre na própria página');
  const termos = await p.locator('#termos-inline').innerText();
  for (const x of ['Termos de Contratação', 'Lavagem de tapetes.', 'Remoção de cera.', 'Os produtos, materiais, equipamentos e EPIs necessários ao atendimento deverão ser fornecidos pelo cliente.']) assert.ok(termos.includes(x), x);
  assert.equal(await enviar.isDisabled(), true, 'aberto mas sem marcar');
  await p.locator('#aceite-termos-v3').check();
  assert.equal(await enviar.isDisabled(), false);
  await marcar(p, 'origem', 'indicacao');
  await p.fill('#quemIndicou', 'Vizinha');
  await foto(p, '08-revisao');
  await semOverflow(p);
  // duplo clique: uma solicitação só
  await enviar.dblclick();
  await p.waitForSelector('[data-passo=enviado]');
  const fim = await p.locator('[data-passo=enviado]').innerText();
  assert.match(fim, /Solicitação recebida![\s\S]*Aguardando confirmação da Prime[\s\S]*Nº da solicitação: \d{6}[\s\S]*Nossa equipe verificará a disponibilidade e enviará pelo WhatsApp as orientações para pagamento\.[\s\S]*O atendimento será confirmado após a validação da Prime e a identificação do pagamento\./);
  assert.ok(!/Agora a Prime verificará/.test(fim));
  await foto(p, '09-enviado');
  const n = await p.evaluate(async () => {
    const { api } = await import(new URL('src/services/api.js', document.baseURI.replace(/autoagendamento\/.*$/, '')).href);
    const { itens } = await api.listarPedidos({}, { sessao: { ator: 'prime' } });
    return itens.filter((x) => x.endereco?.numero === '100' && x.modalidade === 'avulsa').length;
  });
  assert.equal(n, 1, 'duplo clique não duplica');
  assert.equal(await p.evaluate(() => localStorage.getItem('prime.rascunho.agendamento.v3')), null, 'rascunho apagado depois do envio');
  assert.deepEqual(p.erros, []);
});

t.teste('V5 pacote semanal de 5 com desconto, taxa de sábado separada e o texto de pagamento do pacote; cupom inválido com a mensagem literal', async () => {
  const p = await novaPagina(1440);
  await ateModalidade(p);
  await marcar(p, 'modalidade', 'pacote'); await marcar(p, 'pagamentoPacote', 'duas_etapas'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  await marcar(p, 'frequencia', 'semanal');
  const sab = proximoSabado(3); await escolherData(p, sab);
  await p.getByRole('button', { name: 'Aumentar quantidade de diárias' }).click();
  assert.equal(await p.locator('.chips-datas li').count(), 5);
  await horario(p, 'horario', '08', '00'); await marcar(p, 'manterHorario', 'sim');
  await continuar(p); await p.waitForSelector('[data-passo=configuracao]'); await continuar(p);
  await p.waitForSelector('[data-passo=revisao]'); await p.waitForSelector('[data-valor=total]');
  const valores = await p.locator('[data-bloco=valores]').innerText();
  assert.match(valores, /Valor dos serviços \(5 diárias\)[\s\S]*R\$875,00/);
  assert.match(valores, /Adicional de sábado \(\d×\)/);
  assert.match(valores, /Desconto do pacote[\s\S]*– R\$40,00/);
  const pag = await p.locator('[data-bloco=pagamento]').innerText();
  assert.ok(pag.includes('Pagamento em duas etapas: 50% + 50%') && pag.includes(T3.pagamentoTexto), 'condição do pacote');
  assert.match(pag, /A segunda parcela deverá ser paga antes da terceira diária \(\d\d\/\d\d(\/\d{4})?\)\./, '6.4: 5 diárias, antes da 3ª');
  assert.match(await p.locator('[data-bloco=servico]').innerText(), /Pacote de 5 diárias/);
  assert.equal(await p.locator('.atendimento-revisao').count(), 5, '18.3: cada diária com o próprio bloco');
  await p.getByRole('button', { name: '+ Adicionar cupom' }).click();
  await p.fill('#cupom', 'naoexiste'); await p.getByRole('button', { name: 'Aplicar' }).click();
  await p.waitForFunction(() => document.querySelector('#cupom-msg')?.textContent);
  assert.equal(await p.locator('#cupom-msg').textContent(), 'Cupom inválido ou indisponível.');
  await foto(p, '08-revisao-pacote');
  await aceitarEEnviar(p);
  assert.deepEqual(p.erros, []);
});

t.teste('V5 cliente que já tem cadastro: entra, usa o endereço salvo e envia; a solicitação aparece no acompanhamento', async () => {
  const p = await novaPagina(375);
  await ateIdentificacao(p);
  await marcar(p, 'identificacao', 'cliente');
  await p.fill('#entrar-identificador', C.clientes[0].email); await p.fill('#entrar-senha', C.clientes[0].senha);
  await p.getByRole('button', { name: 'Entrar', exact: true }).click();
  await p.waitForSelector('[data-passo=endereco]'); await continuar(p); await p.waitForSelector('[data-passo=local]');
  await p.fill('#metragem', '45'); await p.getByRole('button', { name: 'Aumentar quartos' }).click();
  await marcar(p, 'animais', 'nao'); await marcar(p, 'localRefeicao', 'nao');
  await continuar(p); await p.waitForSelector('[data-passo=modalidade]');
  await marcar(p, 'modalidade', 'avulsa'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  await escolherData(p, diaUtil(4)); await horario(p, 'horario', '09', '15');
  await continuar(p); await p.waitForSelector('[data-valor=total]');
  assert.match(await p.locator('[data-bloco=valores]').innerText(), /Adicional de refeição[\s\S]*\+ R\$25,00/);
  assert.match(await p.locator('[data-bloco=atendimentos]').innerText(), /Rua Fictícia, 100/);
  await aceitarEEnviar(p);
  assert.equal(await p.getByRole('link', { name: 'Acompanhar a solicitação' }).count(), 1);
  // definitivo 23.3: alteração depois do envio vai pra revisão da Prime; o original fica guardado
  await p.getByRole('link', { name: 'Acompanhar a solicitação' }).click();
  await p.waitForSelector('[data-bloco=alteracao]');
  await p.locator('[data-bloco=alteracao] summary').click();
  await p.getByRole('button', { name: 'Enviar pedido de alteração' }).click();
  assert.match(await p.locator('#erro-alteracao').textContent(), /Escolha o que deseja alterar/);
  await p.locator('input[name=campo-alteracao][value=horario]').check();
  await p.fill('#descricao-alteracao', 'Preciso começar às 10:00');
  await p.getByRole('button', { name: 'Enviar pedido de alteração' }).click();
  await p.waitForSelector('[data-alteracao][data-situacao=pendente]');
  assert.match(await p.locator('[data-alteracao]').innerText(), /Horário: Preciso começar às 10:00[\s\S]*Em revisão pela Prime/);
  const r = await p.evaluate(async () => {
    const { api } = await import(new URL('src/services/api.js', document.baseURI.replace(/acompanhamento\/.*$/, '')).href);
    const [a] = await api.alteracoesPendentes({ sessao: { ator: 'prime' } });
    const resp = await api.responderAlteracao(a.id, { situacao: 'atendida', resposta: 'Ajustado para 10:00' }, { sessao: { ator: 'prime' }, chave: 'resp-alt-0001' });
    const dup = await api.responderAlteracao(a.id, { situacao: 'recusada' }, { sessao: { ator: 'prime' }, chave: 'resp-alt-0002' }).then(() => 'ok', (e) => e.codigo);
    return { situacao: resp.situacao, original: !!a.original?.atendimentos?.length, dup };
  });
  assert.deepEqual(r, { situacao: 'atendida', original: true, dup: 'TRANSICAO_PROIBIDA' });
  await p.reload(); await p.waitForSelector('[data-bloco=alteracao]'); await p.locator('[data-bloco=alteracao] summary').click();
  await p.waitForSelector('[data-alteracao][data-situacao=atendida]');
  assert.match(await p.locator('[data-alteracao]').innerText(), /Atendida: Ajustado para 10:00/);
  assert.deepEqual(p.erros, []);
});

t.teste('CEP: resposta atrasada do ViaCEP não sobrescreve o CEP digitado depois; ViaCEP fora do ar cai na escolha da cidade', async () => {
  const p = await novaPagina(375, { atrasar: { 30130010: 1500 } });
  await ateIdentificacao(p); await cadastroNovo(p);
  await p.fill('#cep', '30130010'); await p.fill('#cep', '32010000');
  const cidade = () => p.locator('#cidade').inputValue();
  await p.waitForSelector('[data-regiao=atendida]'); await p.waitForFunction(() => document.querySelector('#cidade')?.value === 'Contagem');
  await p.waitForTimeout(1800);
  assert.equal(await cidade(), 'Contagem', 'resposta velha não sobrescreve');
  await p.fill('#cep', '99999999'); await p.waitForSelector('#cidade-manual');
  await p.selectOption('#cidade-manual', 'Belo Horizonte'); await p.waitForSelector('[data-regiao=atendida]');
  assert.deepEqual(p.erros, []);
});

// ---------- V6: painel ----------
t.teste('V6 painel (mock): solicitação v3 com número, modalidade, diárias e valores; recusa com motivo padronizado; cadastros sem solicitação; parcelas do pacote', async () => {
  const p = await novaPagina(1440);
  // um pacote enviado por cliente nova e um cadastro que não enviou nada
  await ateModalidade(p);
  await marcar(p, 'modalidade', 'pacote'); await marcar(p, 'pagamentoPacote', 'duas_etapas'); await continuar(p); await p.waitForSelector('[data-passo=datas]');
  await marcar(p, 'frequencia', 'semanal'); await escolherData(p, diaUtil(3));
  await horario(p, 'horario', '08', '00'); await marcar(p, 'manterHorario', 'sim');
  await continuar(p); await p.waitForSelector('[data-passo=configuracao]'); await continuar(p);
  await p.waitForSelector('[data-valor=total]');
  await marcar(p, 'origem', 'instagram');
  await aceitarEEnviar(p);
  const numero = await p.locator('[data-numero]').getAttribute('data-numero');
  await p.goto(URL_V3()); await p.waitForSelector('[data-passo]');
  await p.evaluate(() => localStorage.removeItem('prime.rascunho.agendamento.v3'));
  await ateIdentificacao(p); await cadastroNovo(p, { nome: 'Prospecção Fictícia', cpf: '11144477735', email: `prosp-${Date.now()}@exemplo.com` });
  // painel
  await p.evaluate((c) => localStorage.setItem('prime.sessao', JSON.stringify({ ator: 'prime', id: c.id, nome: c.nome })), C.prime[0]);
  await p.goto(`${base}painel/?aba=solicitacoes`); await p.waitForSelector('[data-solicitacao]');
  const card = p.locator('[data-solicitacao]').filter({ has: p.locator(`[data-numero="${numero}"]`) });
  const txt = await card.innerText();
  assert.match(txt, new RegExp(`Nº da solicitação\\s+${numero.padStart(6, '0')}`, 'i'));
  assert.match(txt, /Pacote de diárias · Semanal · 4 diárias/);
  assert.match(txt, /Instagram/);
  assert.match(txt, /Valor dos serviços \(4 diárias\)[\s\S]*R\$700,00/);
  assert.equal(await card.locator('select[id$=-motivo] option').count() > 3, true, 'motivos padronizados');
  await foto(p, '10-painel-solicitacao');
  await card.getByRole('button', { name: 'Confirmar disponibilidade' }).click();
  await p.waitForFunction((n) => !document.querySelector(`[data-numero="${n}"]`), numero);
  await p.goto(`${base}painel/?aba=pagamentos`); await p.waitForSelector('[data-parcelas-pedido]');
  const parc = await p.locator('[data-parcelas-pedido]').first().innerText();
  assert.match(parc, /1ª parte do pacote[\s\S]*Pendente[\s\S]*2ª parte do pacote[\s\S]*Prevista/i);
  // clientes 03: "Cadastros sem solicitação" virou Recuperação (o cadastro que parou aparece lá)
  await p.goto(`${base}painel/?tela=clientes&aba=recuperacao`); await p.waitForSelector('.cl-inds');
  await p.locator('.cl-barra select').nth(3).selectOption('em_preenchimento');
  await p.waitForFunction(() => /Prospecção Fictícia/.test(document.querySelector('table.cl-tabela')?.innerText || ''));
  await foto(p, '11-painel-prospeccao');
  assert.deepEqual(p.erros, []);
});

await t.fim();
await b.close();
await fechar();
