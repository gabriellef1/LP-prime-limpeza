// Módulo Pacotes (fase F) contra a HOMOLOGAÇÃO, só fictícios: pacote criado pelo fluxo real (cadastro, solicitação,
// confirmação), lista e indicadores, ações rápidas sobre as MESMAS cobranças (sem cobrança por diária), NF antes da
// cobrança pra quem fatura, conferência, contador, renovação manual pela cotação (sem duplicar), rotina automática
// desligada por configuração e, ligada, só em fictícia; paridade das datas do próximo ciclo JS x SQL.
// Uso: bash scripts/cli.sh node22 scripts/testa-pacotes-homolog.mjs
import { randomUUID } from 'node:crypto';
import { criarSuite, assert } from './lib-teste.mjs';
import { sql, fecharSql, limparFicticios, conta, emailTeste, cpfFicticio, entrar, anonimo, admin, criarUsuario } from './lib-supabase.mjs';
import { datasRecorrencia } from '../src/domain/pacotes.js';

const t = criarSuite('pacotes (homologação)');
await limparFicticios();
const ADM = await entrar(await criarUsuario('pc-adm', 'prime_admin'));
const ATD = await entrar(await criarUsuario('pc-atd', 'prime_atendimento'));
const CLI = await entrar(await criarUsuario('pc-cli', 'cliente'));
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

t.teste('preparo: pacote de 5 diárias pelo fluxo real; antes de confirmar aparece "a confirmar" em gestão', async () => {
  S.p = await pacoteFicticio(5);
  const d = await rpc(ATD, 'pacote_detalhe', { p_id: S.p.id });
  assert.equal(d.situacao, 'a_confirmar'); assert.equal(d.emGestao, true); assert.match(d.codigo, /^PCT-\d{5}$/);
  assert.equal(d.periodo.contratadas, 5); assert.equal(d.financeiro.totalCentavos, S.p.total);
  assert.equal(d.financeiro.descontoCentavos, d.financeiro.brutoCentavos - S.p.total, 'desconto do pacote = bruto - líquido');
  await rpc(ATD, 'confirmar_disponibilidade', { p_id: S.p.id, p_dados: {}, p_chave: `cd-${randomUUID()}` });
});

t.teste('cliente e anônimo não leem pacotes nem fazem ações', async () => {
  for (const [n, a] of [['pacotes_lista', { p: {} }], ['pacote_detalhe', { p_id: S.p.id }], ['pacote_acao', { p_id: S.p.id, p_dados: { acao: 'encaminhar_contador' }, p_chave: randomUUID() }],
    ['gerar_renovacao', { p_id: S.p.id, p_dados: {}, p_chave: randomUUID() }], ['rodar_renovacoes_automaticas', { p_hoje: HOJE }]]) {
    assert.ok((await CLI.rpc(n, a)).error, `cliente: ${n}`); assert.ok((await anonimo().rpc(n, a)).error, `anônimo: ${n}`);
  }
});

t.teste('02: lista com indicadores; busca pelo código; parcelas são as cobranças do pedido (nenhuma por diária)', async () => {
  const d = await rpc(ATD, 'pacote_detalhe', { p_id: S.p.id });
  const l = await rpc(ATD, 'pacotes_lista', { p: { busca: d.codigo.toLowerCase() } });
  assert.equal(l.itens.length, 1); assert.equal(l.itens[0].id, S.p.id);
  for (const k of ['gestao', 'cobrar', 'cobrarCentavos', 'atraso', 'atrasoCentavos', 'nf', 'renovacoes', 'operacional']) assert.equal(typeof l.indicadores[k], 'number', k);
  const [{ n, diaria }] = await sql("select count(*)::int n, count(*) filter (where parcela in ('dia', 'diaria'))::int diaria from public.pagamentos where pedido_id = $1", [S.p.id]);
  assert.ok(n >= 1); assert.equal(diaria, 0);
  assert.equal(d.diarias.length, 5);
  assert.equal(d.diarias.reduce((s, x) => s + Number(x.valorCentavos), 0), S.p.total, 'valores proporcionais fecham no total líquido');
});

t.teste('7.4/7.6: registrar envio da cobrança (copiar não conta); programar; quitada não reenvia; vencimento só administração com motivo', async () => {
  const d = await rpc(ATD, 'pacote_detalhe', { p_id: S.p.id });
  const g = d.financeiro.parcelas.find((x) => x.status === 'pendente');
  await rpc(ATD, 'pacote_acao', { p_id: S.p.id, p_dados: { acao: 'programar_cobranca', pagamentoId: g.id, data: somarDias(HOJE, 1) }, p_chave: `pa-${randomUUID()}` });
  const dp = await rpc(ATD, 'pacote_detalhe', { p_id: S.p.id });
  assert.equal(dp.cobranca, 'programada'); assert.equal(dp.financeiro.aCobrar, false, 'programada pra amanhã não é "a cobrar" hoje (revisão do Codex)');
  await rpc(ATD, 'pacote_acao', { p_id: S.p.id, p_dados: { acao: 'registrar_envio_cobranca', pagamentoId: g.id, canal: 'whatsapp' }, p_chave: `pa-${randomUUID()}` });
  const d2 = await rpc(ATD, 'pacote_detalhe', { p_id: S.p.id });
  assert.equal(d2.cobranca, 'enviada'); assert.ok(d2.eventos.some((e) => e.tipo === 'cobranca_enviada' && e.dados.canal === 'whatsapp'));
  assert.equal((await ATD.rpc('pacote_acao', { p_id: S.p.id, p_dados: { acao: 'alterar_vencimento', pagamentoId: g.id, data: somarDias(HOJE, 3), motivo: 'Pediu' }, p_chave: randomUUID() })).error?.message, 'ATOR_SEM_PERMISSAO');
  assert.equal((await ADM.rpc('pacote_acao', { p_id: S.p.id, p_dados: { acao: 'alterar_vencimento', pagamentoId: g.id, data: somarDias(HOJE, 3) }, p_chave: randomUUID() })).error?.message, 'DADOS_INVALIDOS');
  await rpc(ADM, 'pacote_acao', { p_id: S.p.id, p_dados: { acao: 'alterar_vencimento', pagamentoId: g.id, data: somarDias(HOJE, 3), motivo: 'Combinado com a cliente' }, p_chave: `pa-${randomUUID()}` });
  await rpc(ATD, 'confirmar_pagamento', { p_id: g.id, p_chave: `cp-${randomUUID()}` });
  const neg = await ATD.rpc('pacote_acao', { p_id: S.p.id, p_dados: { acao: 'registrar_envio_cobranca', pagamentoId: g.id }, p_chave: randomUUID() });
  assert.equal(neg.error?.message, 'CONDICAO_NAO_ATENDIDA', 'quitada não reenvia');
});

t.teste('8.3: quem fatura só recebe cobrança depois da NF registrada; NF a emitir, pendente de envio e enviada', async () => {
  await sql('update public.pedidos set faturamento = true where id = $1', [S.p.id]);
  let d = await rpc(ATD, 'pacote_detalhe', { p_id: S.p.id });
  assert.equal(d.nf, 'nf_a_emitir');
  const g = d.financeiro.parcelas.find((x) => x.status === 'pendente');
  if (g) assert.equal((await ATD.rpc('pacote_acao', { p_id: S.p.id, p_dados: { acao: 'registrar_envio_cobranca', pagamentoId: g.id }, p_chave: randomUUID() })).error?.message, 'CONDICAO_NAO_ATENDIDA');
  assert.equal((await ATD.rpc('pacote_acao', { p_id: S.p.id, p_dados: { acao: 'registrar_envio_nf' }, p_chave: randomUUID() })).error?.message, 'CONDICAO_NAO_ATENDIDA');
  await rpc(ATD, 'pacote_acao', { p_id: S.p.id, p_dados: { acao: 'registrar_nf', numero: '1234', emitidaEm: HOJE, competencia: HOJE.slice(0, 7) }, p_chave: `nf-${randomUUID()}` });
  assert.equal((await rpc(ATD, 'pacote_detalhe', { p_id: S.p.id })).nf, 'nf_pendente_envio');
  assert.ok((await rpc(ATD, 'painel_pendencias', {})).itens.some((x) => x.tipo === 'pacote_nf' && x.ref?.pedidoId === S.p.id), 'NF no "Precisa de você"');
  await rpc(ATD, 'pacote_acao', { p_id: S.p.id, p_dados: { acao: 'registrar_envio_nf', canal: 'email' }, p_chave: `nf-${randomUUID()}` });
  d = await rpc(ATD, 'pacote_detalhe', { p_id: S.p.id });
  assert.equal(d.nf, 'nf_enviada'); assert.equal(d.nfDados.numero, '1234');
  await sql('update public.pedidos set faturamento = false where id = $1', [S.p.id]);
});

t.teste('5.2/8.2: conferência e contador ficam registrados com canal e responsável; versão inválida barrada', async () => {
  assert.equal((await ATD.rpc('pacote_acao', { p_id: S.p.id, p_dados: { acao: 'registrar_envio_conferencia', versao: 'x' }, p_chave: randomUUID() })).error?.message, 'DADOS_INVALIDOS');
  await rpc(ATD, 'pacote_acao', { p_id: S.p.id, p_dados: { acao: 'registrar_envio_conferencia', versao: 'abc12345', canal: 'whatsapp' }, p_chave: `cf-${randomUUID()}` });
  await rpc(ATD, 'pacote_acao', { p_id: S.p.id, p_dados: { acao: 'encaminhar_contador', canal: 'email' }, p_chave: `ct-${randomUUID()}` });
  const d = await rpc(ATD, 'pacote_detalhe', { p_id: S.p.id });
  assert.equal(d.conferencia.versao, 'abc12345');
  assert.ok(d.eventos.some((e) => e.tipo === 'contador_encaminhado' && e.porNome));
});

t.teste('9.2/9.5: renovação manual gera solicitação nova pela cotação (desconto recalculado), liga os pacotes e não duplica', async () => {
  const datas = [0, 7, 14].map((k) => ({ data: somarDias(D1, 70 + k), horaInicio: '09:00', duracaoMinutos: 240 }));
  const r = await rpc(ATD, 'gerar_renovacao', { p_id: S.p.id, p_dados: { datas }, p_chave: `rn-${randomUUID()}` });
  S.novo = r.id;
  const [n] = await sql('select status, total_centavos::int t, (select count(*)::int from public.atendimentos where pedido_id = $1) q from public.pedidos where id = $1', [r.id]);
  assert.equal(n.status, 'solicitado'); assert.equal(n.q, 3);
  const nd = await rpc(ATD, 'pacote_detalhe', { p_id: r.id });
  assert.equal(nd.renovacao.anterior.id, S.p.id); assert.equal(nd.financeiro.descontoCentavos, 2000, '3 diárias: R$ 20,00 (faixa recalculada)');
  const d = await rpc(ATD, 'pacote_detalhe', { p_id: S.p.id });
  assert.equal(d.renovacao.situacao, 'renovado'); assert.equal(d.renovacao.proximo.id, r.id);
  assert.equal((await ATD.rpc('gerar_renovacao', { p_id: S.p.id, p_dados: { datas }, p_chave: `rn-${randomUUID()}` })).error?.message, 'CONFLITO', 'sem renovação duplicada');
});

t.teste('9.1: rotina automática DESLIGADA por padrão; ligada, só fictícia; gera o mês seguinte inteiro', async () => {
  const off = await rpc(ADM, 'rodar_renovacoes_automaticas', { p_hoje: HOJE });
  assert.equal(off.ligada, false); assert.equal(off.geradas, 0);
  assert.equal((await ATD.rpc('rodar_renovacoes_automaticas', { p_hoje: HOJE })).error?.message, 'ATOR_SEM_PERMISSAO');
  const p2 = await pacoteFicticio(2);
  const [{ ult }] = await sql("select to_char(max(data), 'YYYY-MM-DD') ult from public.atendimentos where pedido_id = $1", [p2.id]);
  await rpc(ADM, 'pacote_acao', { p_id: p2.id, p_dados: { acao: 'renovacao', modo: 'automatica' }, p_chave: `rm-${randomUUID()}` });
  const ant = (await sql('select valor from public.config_pacotes where id'))[0].valor;
  try {
    await sql(`update public.config_pacotes set valor = jsonb_set(valor, '{renovacao,automaticaLigada}', 'true') where id`);
    const [a, m] = ult.split('-').map(Number);
    const fimMes = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
    const r = await rpc(ADM, 'rodar_renovacoes_automaticas', { p_hoje: somarDias(fimMes, -3) });
    assert.equal(r.ligada, true); assert.ok(r.geradas >= 1, JSON.stringify(r));
    const d = await rpc(ATD, 'pacote_detalhe', { p_id: p2.id });
    assert.ok(d.renovacao.proximo, 'gerou o próximo');
    const prox = await rpc(ATD, 'pacote_detalhe', { p_id: d.renovacao.proximo.id });
    const prox1 = { ano: m === 12 ? a + 1 : a, mes: m === 12 ? 1 : m + 1 };
    const dow = new Date(`${ult}T12:00:00Z`).getUTCDay();
    assert.deepEqual(prox.diarias.map((x) => x.data), datasRecorrencia([{ diaSemana: dow }], prox1.ano, prox1.mes).map((x) => x.data), 'todas as ocorrências do mês seguinte');
  } finally { await sql('update public.config_pacotes set valor = $1 where id', [ant]); }
});

t.teste('paridade JS x SQL das datas do próximo ciclo (meses de 2026 a 2028, recorrências variadas)', async () => {
  const modelos = [[{ diaSemana: 1 }], [{ diaSemana: 0 }, { diaSemana: 6 }], [{ diaSemana: 2, horaInicio: '08:00' }, { diaSemana: 4, horaInicio: '13:00' }], [0, 1, 2, 3, 4, 5, 6].map((d) => ({ diaSemana: d })),
    [{ diaSemana: 1, ultima: '2026-11-23' }, { diaSemana: 3, ultima: '2026-11-18' }]];
  for (let ano = 2026; ano <= 2028; ano++) for (let mes = 1; mes <= 12; mes++) for (const mo of modelos) for (const freq of ['semanal', 'quinzenal', 'mensal']) {
    const { data, error } = await admin.rpc('paridade_datas_recorrencia', { p_modelo: mo, p_ano: ano, p_mes: mes, p_freq: freq });
    if (error) throw new Error(error.message);
    assert.deepEqual(data.map((x) => x.data), datasRecorrencia(mo, ano, mes, { frequencia: freq }).map((x) => x.data), `${ano}-${mes} ${freq} ${JSON.stringify(mo)}`);
  }
});

await t.fim();
console.log(`# limpeza: ${await limparFicticios({ soEstaExecucao: true })} usuários fictícios removidos`);
await fecharSql();
