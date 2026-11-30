// Aba Financeiro do perfil (clientes 11), fase G, contra a HOMOLOGAÇÃO (só fictícios): extrato sobre as MESMAS cobranças,
// A receber x Próximas sem contar duas vezes, a faturar separado, envio separado da situação financeira, pagamento pela
// equipe com forma e data reais (sem segundo pagamento), lançamentos só da administração, tratativas com retorno no
// "Precisa de você". Uso: bash scripts/cli.sh node22 scripts/testa-financeiro-homolog.mjs
import { randomUUID } from 'node:crypto';
import { criarSuite, assert } from './lib-teste.mjs';
import { sql, fecharSql, limparFicticios, conta, emailTeste, cpfFicticio, entrar, anonimo, admin, criarUsuario } from './lib-supabase.mjs';

const t = criarSuite('financeiro da cliente (homologação)');
await limparFicticios();
const ADM = await entrar(await criarUsuario('fg-adm', 'prime_admin'));
const ATD = await entrar(await criarUsuario('fg-atd', 'prime_atendimento'));
const CLI = await entrar(await criarUsuario('fg-cli', 'cliente'));
const rpc = async (c, nome, args) => { const { data, error } = await c.rpc(nome, args); if (error) throw new Error(`${nome}: ${error.message} ${error.details || ''}`); return data; };
const rpcAnon = async (nome, args) => { const { data, error } = await anonimo().rpc(nome, args); return error ? { erro: error.message, detalhes: error.details } : { ok: data }; };
const { VERSAO_CONDICOES, VERSAO_LEGAL } = await import('../src/config/legal.js');
const { proximaDataSemTaxa } = await import('./fixtures/seed.js');
const { CONFIG_PRECOS } = await import('../src/config/precos.js');
const { dataNoFuso, somarDias } = await import('../src/domain/calendario.js');
const HOJE = dataNoFuso(new Date().toISOString());
const D1 = proximaDataSemTaxa(HOJE, 5, CONFIG_PRECOS);
const ENDN = { cep: '30130010', logradouro: 'Rua Fictícia Pacote', bairro: 'Savassi', cidade: 'Belo Horizonte', uf: 'MG', tipoImovel: 'Apartamento', complemento: 'Apto 101' };
const CAR = { metragem: 45, ambientes: { quartos: 1 }, animais: { tem: false } };
const S = {};
async function celularLivre() { for (;;) { const tel = `319${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`; if (!(await sql('select 1 from public.clientes where telefone = $1', [tel])).length) return tel; } }

async function pacoteFicticio(n = 5) {
  await sql('delete from privado.cadastros_ip');
  const cli = { tipo: 'residencial', nome: 'Paula Pacote Fictícia', telefone: await celularLivre(), email: emailTeste('pc'), cpf: cpfFicticio(), dataNascimento: '1990-03-07' };
  const { ticket } = (await conta('cadastrar_v3', { cliente: cli, chave: `pc-${randomUUID()}` })).corpo;
  const at = Array.from({ length: n }, (_, i) => ({ servico: 'residencial', caracteristicas: CAR, duracaoHoras: 4, data: somarDias(D1, 7 * i), horaInicio: '08:30', endereco: { ref: 'novo:0' }, localRefeicao: true }));
  const dados = { ticket, pedido: { segmento: 'residencial', modalidade: 'pacote', frequencia: 'semanal', pagamentoPacote: 'duas_etapas', atendimentos: at },
    enderecosNovos: { 'novo:0': { ...ENDN, numero: String(100 + Math.floor(Math.random() * 800)), uso: 'salvar', apelido: 'Casa' } } };
  const cot = await rpcAnon('cotar_v3', { p_dados: dados }); assert.ok(cot.ok, JSON.stringify(cot));
  const r = await rpcAnon('solicitar_v3', { p_dados: { ...dados, aceite: { condicoes: VERSAO_CONDICOES, legal: VERSAO_LEGAL, leuTermos: true }, valorEsperadoCentavos: cot.ok.totalCentavos }, p_chave: `pc-${randomUUID()}` });
  assert.ok(r.ok, JSON.stringify(r));
  return { id: r.ok.pedido.id, total: cot.ok.totalCentavos };
}


const fin = (p = {}) => rpc(ATD, 'perfil_financeiro', { p_cliente: S.cli, p });

t.teste('preparo: pacote de 5 diárias em duas etapas, confirmado (1ª parcela a receber, 2ª futura)', async () => {
  S.p = await pacoteFicticio(5);
  S.cli = (await sql('select cliente_id from public.pedidos where id = $1', [S.p.id]))[0].cliente_id;
  await rpc(ATD, 'confirmar_disponibilidade', { p_id: S.p.id, p_dados: {}, p_chave: `cd-${randomUUID()}` });
});

t.teste('cliente e anônimo fora; atendimento não cria lançamento', async () => {
  for (const [n, a] of [['perfil_financeiro', { p_cliente: S.cli, p: {} }], ['tratativas_financeiras', { p_cliente: S.cli }], ['registrar_pagamento_manual', { p_pagamento: S.cli, p_dados: {}, p_chave: randomUUID() }]]) {
    assert.ok((await CLI.rpc(n, a)).error, `cliente: ${n}`); assert.ok((await anonimo().rpc(n, a)).error, `anônimo: ${n}`);
  }
  assert.equal((await ATD.rpc('criar_lancamento_financeiro', { p_cliente: S.cli, p_dados: { tipo: 'multa', valorCentavos: 1000, motivo: 'Teste' }, p_chave: randomUUID() })).error?.message, 'ATOR_SEM_PERMISSAO');
});

t.teste('11.2/11.4: extrato com as cobranças do pacote; 2ª parcela é Próxima e não entra em A receber', async () => {
  const r = await fin();
  const [p1, p2] = ['metade_1', 'metade_2'].map((k) => r.itens.find((x) => x.parcela === k));
  assert.ok(p1 && p2, JSON.stringify(r.itens.map((x) => x.parcela)));
  assert.equal(p1.situacao, 'aberto'); assert.equal(p2.situacao, 'futura'); assert.equal(p2.origem, 'prevista', 'ainda não é cobrança');
  assert.equal(r.indicadores.abertoCentavos, p1.valorCentavos); assert.equal(r.indicadores.proximasCentavos, p2.valorCentavos);
  assert.match(p1.referencia, /^PCT-\d{5}$/);
  assert.equal(p1.formaEfetiva, null, 'sem pagamento, nada de forma confirmada');
  assert.equal(p1.envio.situacao, 'nao_enviada');
  assert.equal((await fin({ rapido: 'proximas' })).itens.length, 1);
  S.p1 = p1;
});

t.teste('11.5: registrar envio dá "manual" com data; situação financeira não muda', async () => {
  await rpc(ATD, 'registrar_envio_cobranca', { p_pagamento: S.p1.id, p_dados: { canal: 'whatsapp' }, p_chave: `re-${randomUUID()}` });
  const it = (await fin()).itens.find((x) => x.id === S.p1.id);
  assert.equal(it.envio.situacao, 'manual'); assert.ok(it.envio.em); assert.equal(it.situacao, 'aberto');
});

t.teste('11.8: pagamento pela equipe com forma e data reais; valor diferente barrado; sem segundo pagamento', async () => {
  const neg = await ATD.rpc('registrar_pagamento_manual', { p_pagamento: S.p1.id, p_dados: { valorCentavos: S.p1.valorCentavos - 1, forma: 'pix' }, p_chave: randomUUID() });
  assert.equal(neg.error?.message, 'CONDICAO_NAO_ATENDIDA');
  await rpc(ATD, 'registrar_pagamento_manual', { p_pagamento: S.p1.id, p_dados: { valorCentavos: S.p1.valorCentavos, forma: 'transferencia', pagoEm: HOJE, observacao: 'Comprovante no WhatsApp' }, p_chave: `pm-${randomUUID()}` });
  const r = await fin();
  const it = r.itens.find((x) => x.id === S.p1.id);
  assert.equal(it.situacao, 'pago'); assert.equal(it.formaEfetiva, 'transferencia'); assert.equal(it.envio.situacao, 'manual');
  assert.equal(r.indicadores.pagoCentavos, S.p1.valorCentavos);
  assert.equal((await ATD.rpc('registrar_pagamento_manual', { p_pagamento: S.p1.id, p_dados: { valorCentavos: S.p1.valorCentavos }, p_chave: randomUUID() })).error?.message, 'CONFLITO');
  assert.equal((await ATD.rpc('registrar_envio_cobranca', { p_pagamento: S.p1.id, p_dados: {}, p_chave: randomUUID() })).error?.message, 'CONDICAO_NAO_ATENDIDA', 'paga não reenvia');
});

t.teste('11.12: lançamentos da administração (multa a receber, crédito a favor); pagar e cancelar com motivo', async () => {
  const m = await rpc(ADM, 'criar_lancamento_financeiro', { p_cliente: S.cli, p_dados: { tipo: 'multa', valorCentavos: 3500, motivo: 'Cancelamento fora do prazo', venceEm: HOJE, pedidoId: S.p.id }, p_chave: `lf-${randomUUID()}` });
  const c = await rpc(ADM, 'criar_lancamento_financeiro', { p_cliente: S.cli, p_dados: { tipo: 'credito', valorCentavos: 2000, motivo: 'Compensação de atraso' }, p_chave: `lf-${randomUUID()}` });
  let r = await fin();
  assert.equal(r.itens.find((x) => x.id === m.id).situacao, 'aberto'); assert.equal(r.itens.find((x) => x.id === c.id).situacao, 'credito');
  assert.equal(r.indicadores.creditoCentavos, 2000);
  assert.equal((await ATD.rpc('acao_lancamento_financeiro', { p_id: c.id, p_dados: { acao: 'registrar_pagamento' }, p_chave: randomUUID() })).error?.message, 'CONDICAO_NAO_ATENDIDA');
  await rpc(ATD, 'acao_lancamento_financeiro', { p_id: m.id, p_dados: { acao: 'registrar_pagamento', forma: 'pix' }, p_chave: `al-${randomUUID()}` });
  assert.equal((await ATD.rpc('acao_lancamento_financeiro', { p_id: c.id, p_dados: { acao: 'cancelar', motivo: 'x' }, p_chave: randomUUID() })).error?.message, 'ATOR_SEM_PERMISSAO');
  const c2 = await rpc(ADM, 'criar_lancamento_financeiro', { p_cliente: S.cli, p_dados: { tipo: 'credito', valorCentavos: 1000, motivo: 'Bônus' }, p_chave: `lf-${randomUUID()}` });
  const antes = (await fin()).indicadores.pagoCentavos;
  await rpc(ATD, 'acao_lancamento_financeiro', { p_id: c2.id, p_dados: { acao: 'aplicar' }, p_chave: `al-${randomUUID()}` });
  const depois = await fin();
  assert.equal(depois.indicadores.pagoCentavos, antes, 'crédito aplicado não é dinheiro recebido (revisão do Codex)');
  assert.equal(depois.itens.find((x) => x.id === c2.id).situacao, 'aplicado');
  await rpc(ADM, 'acao_lancamento_financeiro', { p_id: c.id, p_dados: { acao: 'cancelar', motivo: 'Lançado em duplicidade' }, p_chave: `al-${randomUUID()}` });
  r = await fin();
  assert.equal(r.itens.find((x) => x.id === m.id).situacao, 'pago'); assert.equal(r.itens.find((x) => x.id === c.id).situacao, 'cancelado');
});

t.teste('11.11: tratativa com retorno entra no "Precisa de você"; reagendar e concluir; observação nasce concluída', async () => {
  assert.equal((await ATD.rpc('salvar_tratativa_financeira', { p_cliente: S.cli, p_dados: { tipo: 'retorno', descricao: 'Ligar sobre a 2ª parcela' }, p_chave: randomUUID() })).error?.message, 'DADOS_INVALIDOS');
  const t1 = await rpc(ATD, 'salvar_tratativa_financeira', { p_cliente: S.cli, p_dados: { tipo: 'retorno', descricao: 'Ligar sobre a 2ª parcela', retornoEm: new Date(Date.now() - 60000).toISOString(), proximaProvidencia: 'Confirmar data do pagamento' }, p_chave: `tf-${randomUUID()}` });
  const t2 = await rpc(ATD, 'salvar_tratativa_financeira', { p_cliente: S.cli, p_dados: { tipo: 'observacao', descricao: 'Prefere pagar por transferência' }, p_chave: `tf-${randomUUID()}` });
  assert.equal(t1.situacao, 'pendente'); assert.equal(t2.situacao, 'concluida');
  assert.ok((await rpc(ATD, 'painel_pendencias', {})).itens.some((x) => x.ref?.tratativaId === t1.id && x.urgente));
  await rpc(ATD, 'acao_tratativa_financeira', { p_id: t1.id, p_dados: { acao: 'reagendar', retornoEm: new Date(Date.now() + 3 * 86400000).toISOString() }, p_chave: `at-${randomUUID()}` });
  assert.ok(!(await rpc(ATD, 'painel_pendencias', {})).itens.some((x) => x.ref?.tratativaId === t1.id), 'reagendado pra depois sai do "Precisa de você"');
  await rpc(ATD, 'acao_tratativa_financeira', { p_id: t1.id, p_dados: { acao: 'concluir' }, p_chave: `at-${randomUUID()}` });
  const l = await rpc(ATD, 'tratativas_financeiras', { p_cliente: S.cli });
  assert.deepEqual(l.map((x) => x.situacao).sort(), ['concluida', 'concluida']);
  assert.equal(l.find((x) => x.id === t1.id).historico.length, 2);
});

t.teste('11.2: faturamento sem NF é "a faturar" (fora de A receber)', async () => {
  const p2 = await pacoteFicticio(2);
  await sql('update public.pedidos set faturamento = true where id = $1', [p2.id]);
  await rpc(ATD, 'confirmar_disponibilidade', { p_id: p2.id, p_dados: {}, p_chave: `cd-${randomUUID()}` });
  const cli2 = (await sql('select cliente_id from public.pedidos where id = $1', [p2.id]))[0].cliente_id;
  const r = await rpc(ATD, 'perfil_financeiro', { p_cliente: cli2, p: {} });
  assert.ok(r.itens.length && r.itens.every((x) => x.situacao === 'a_faturar' || x.situacao === 'futura'), JSON.stringify(r.itens.map((x) => x.situacao)));
  assert.equal(r.indicadores.abertoCentavos, 0); assert.ok(r.indicadores.aFaturarCentavos > 0);
});

await t.fim();
console.log(`# limpeza: ${await limparFicticios({ soEstaExecucao: true })} usuários fictícios removidos`);
await fecharSql();
