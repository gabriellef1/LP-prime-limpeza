// Rodada 30/11/2026, itens 8 (validade do pacote, complemento 1) e 9 (50/50, complemento 2), contra a HOMOLOGAÇÃO
// (só fictícios). 8: paridade da validade (src/domain/pacotes.js x privado.pacote_validade), âncora na primeira diária
// (remarcar não move), pacote sem diária, prorrogação só da administração (nova data depois da atual, motivo, histórico),
// configuração lida pelo agendamento (cfg_v3 e conteudo_agendamento). 9: paridade do marco (marcoSegundaMetade x
// privado.v3_marco) com 1, 2, 4, 5 e 8 diárias; remarcação recalcula a 2ª parcela; a 2ª metade só é liberada com a 2ª
// parcela quitada (parcial não conta). Uso: bash scripts/cli.sh node22 scripts/testa-validade-5050-homolog.mjs
import { randomUUID } from 'node:crypto';
import { criarSuite, assert } from './lib-teste.mjs';
import { sql, fecharSql, limparFicticios, entrar, criarUsuario, emailTeste, cpfFicticio } from './lib-supabase.mjs';
import { validadePacote } from '../src/domain/pacotes.js';
import { marcoSegundaMetade } from '../src/domain/agendamento-v3.js';

const t = criarSuite('validade do pacote e 50/50 (homologação)');
await limparFicticios();
const padrao = () => sql(`update public.config_prime set valor = valor || '{"pacoteValidadeDias": 31}' where id`);
await padrao();
const ADM = await entrar(await criarUsuario('vd-adm', 'prime_admin'));
const ATD = await entrar(await criarUsuario('vd-atd', 'prime_atendimento'));
const [{ hoje }] = await sql("select to_char((now() at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD') hoje");
const dia = (n) => { const d = new Date(`${hoje}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const tel = () => `319${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
async function pacote(offsets, { v3 = false } = {}) {
  const [c] = await sql(`insert into public.clientes (tipo, nome, telefone, email, tipo_documento, documento, origem, ficticio) values ('residencial', 'Validade Fictícia', $1, $2, 'cpf', $3, 'site', true) returning id`, [tel(), emailTeste('vd-cli'), cpfFicticio()]);
  const total = 17500 * Math.max(offsets.length, 1);
  const [p] = await sql(`insert into public.pedidos (cliente_id, status, modalidade, pacote, total_centavos, ficticio) values ($1, 'aguardando_pagamento', 'pacote', $2::text::jsonb, $3, true) returning id`,
    [c.id, JSON.stringify({ tipoServico: 'residencial', frequencia: 'semanal', ...(v3 ? { versao: '3', pagamentoPacote: 'duas_etapas' } : {}) }), total]);
  const ats = [];
  for (const [i, n] of offsets.entries()) ats.push((await sql(`insert into public.atendimentos (pedido_id, sequencia, data, hora_inicio, duracao_minutos, valor_dia_centavos, status) values ($1, $2, $3, '08:00', 240, 17500, 'agendado') returning id`, [p.id, i + 1, dia(n)]))[0].id);
  return { pedido: p.id, ats, total };
}
const validadeSql = async (pedido) => (await sql('select privado.pacote_validade(pe) v from public.pedidos pe where pe.id = $1', [pedido]))[0].v;
const datasDe = async (pedido) => (await sql("select to_char(data, 'YYYY-MM-DD') d from public.atendimentos where pedido_id = $1 and status <> 'cancelado' order by data", [pedido])).map((x) => x.d);

t.teste('validade: 31 dias da primeira diária; JS e banco iguais; remarcar a primeira diária não move; sem diária não tem validade', async () => {
  const x = await pacote([2, 9, 16, 23]);
  const v = await validadeSql(x.pedido);
  assert.deepEqual(v, validadePacote({ inicio: dia(2), dias: 31, datas: await datasDe(x.pedido) }));
  assert.equal(v.ate, dia(33));
  await sql('update public.atendimentos set data = $1 where id = $2', [dia(5), x.ats[0]]); // remarca a primeira diária pra frente
  assert.equal((await validadeSql(x.pedido)).ate, dia(33), 'âncora fixa');
  await sql('update public.atendimentos set data = $1 where id = $2', [dia(40), x.ats[3]]); // uma diária além da validade
  const v2 = await validadeSql(x.pedido);
  assert.equal(v2.foraDaValidade, 1);
  assert.deepEqual(v2, validadePacote({ inicio: dia(2), dias: 31, datas: await datasDe(x.pedido) }));
  const vazio = await pacote([]);
  assert.equal((await validadeSql(vazio.pedido)).ate, null, 'sem diária agendada ainda');
  assert.equal((await ADM.rpc('pacote_acao', { p_id: vazio.pedido, p_dados: { acao: 'prorrogar_validade', ate: dia(60), motivo: 'Teste' }, p_chave: randomUUID() })).error?.message, 'CONDICAO_NAO_ATENDIDA');
});

t.teste('prorrogação: só administração, data depois da atual, motivo obrigatório; fica no histórico do pacote', async () => {
  const x = await pacote([3, 10]);
  const ate = (await validadeSql(x.pedido)).ate;
  assert.match((await ATD.rpc('pacote_acao', { p_id: x.pedido, p_dados: { acao: 'prorrogar_validade', ate: dia(50), motivo: 'Viagem da cliente' }, p_chave: randomUUID() })).error?.message || '', /ATOR_SEM_PERMISSAO/);
  assert.match((await ADM.rpc('pacote_acao', { p_id: x.pedido, p_dados: { acao: 'prorrogar_validade', ate, motivo: 'Viagem' }, p_chave: randomUUID() })).error?.message || '', /DADOS_INVALIDOS/);
  assert.match((await ADM.rpc('pacote_acao', { p_id: x.pedido, p_dados: { acao: 'prorrogar_validade', ate: dia(50), motivo: '' }, p_chave: randomUUID() })).error?.message || '', /DADOS_INVALIDOS/);
  const ok = await ADM.rpc('pacote_acao', { p_id: x.pedido, p_dados: { acao: 'prorrogar_validade', ate: dia(50), motivo: 'Viagem da cliente' }, p_chave: randomUUID() });
  assert.equal(ok.error, null, ok.error?.message);
  const v = await validadeSql(x.pedido);
  assert.deepEqual([v.ate, v.prorrogadaAte], [dia(50), dia(50)]);
  const [ev] = await sql("select dados from public.pacotes_eventos where pedido_id = $1 and tipo = 'validade_prorrogada'", [x.pedido]);
  assert.deepEqual([ev.dados.de, ev.dados.para, ev.dados.motivo], [ate, dia(50), 'Viagem da cliente']);
});

t.teste('configuração: a validade de Configurações da Prime chega ao agendamento (cfg_v3 e conteudo_agendamento)', async () => {
  assert.equal((await ADM.rpc('salvar_prazo_valor', { p_chave: 'pacoteValidadeDias', p_valor: 40 })).error, null);
  const [{ v }] = await sql("select privado.cfg_v3() #>> '{PRECOS,v3,pacote,validadeDias}' v");
  assert.equal(v, '40');
  assert.equal((await ADM.rpc('conteudo_agendamento')).data.pacoteValidadeDias, 40);
  await padrao();
  assert.equal((await ADM.rpc('conteudo_agendamento')).data.pacoteValidadeDias, 31);
});

t.teste('50/50: marco da 2ª parcela igual em JS e no banco com 1, 2, 4, 5 e 8 diárias (com 5, antes da 3ª)', async () => {
  for (const n of [1, 2, 4, 5, 8]) {
    const datas = Array.from({ length: n }, (_, i) => dia(3 + i * 7));
    const [{ m }] = await sql('select privado.v3_marco($1::text[]) m', [datas]);
    assert.equal(m ?? null, marcoSegundaMetade(datas), `${n} diárias`);
  }
  assert.equal(marcoSegundaMetade(Array.from({ length: 5 }, (_, i) => dia(3 + i * 7))), dia(17), '5 diárias: marco na 3ª');
});

t.teste('50/50: remarcar recalcula a 2ª parcela; a 2ª metade só sai com a 2ª parcela quitada (parcial não conta)', async () => {
  const x = await pacote([3, 10, 17, 24, 31], { v3: true });
  const parc = (await sql('select privado.v3_parcelas_do_pedido(pe) p from public.pedidos pe where pe.id = $1', [x.pedido]))[0].p;
  const m1 = parc.find((c) => c.parcela === 'metade_1'); const m2 = parc.find((c) => c.parcela === 'metade_2');
  assert.ok(m1 && m2, JSON.stringify(parc));
  assert.equal(m2.marcoData, dia(17));
  const ins = async (c) => (await sql(`insert into public.pagamentos (pedido_id, parcela, valor_centavos, metodo, status, vence_em, marco_data, envio_em, pix_txid) values ($1, $2, $3, 'pix', 'pendente', $4, $5, $6, $7) returning id`,
    [x.pedido, c.parcela, c.valorCentavos, c.venceEm, c.marcoData || null, c.envioEm || null, `VD${randomUUID().replace(/-/g, '').slice(0, 20)}`]))[0].id;
  const g1 = await ins(m1); const g2 = await ins(m2);
  // remarca a 3ª diária (o marco) pra frente: a 2ª parcela pendente acompanha
  await sql('update public.atendimentos set data = $1 where id = $2', [dia(20), x.ats[2]]);
  const [g2r] = await sql("select to_char(marco_data, 'YYYY-MM-DD') m from public.pagamentos where id = $1", [g2]);
  assert.equal(g2r.m, marcoSegundaMetade(await datasDe(x.pedido)));
  const status = async () => (await sql('select status from public.atendimentos where pedido_id = $1 order by data', [x.pedido])).map((y) => y.status);
  assert.equal((await ADM.rpc('confirmar_pagamento', { p_id: g1, p_chave: randomUUID() })).error, null);
  assert.deepEqual(await status(), ['confirmado', 'confirmado', 'agendado', 'agendado', 'agendado'], '1ª parcela libera só a 1ª metade');
  const [{ v2 }] = await sql('select valor_centavos v2 from public.pagamentos where id = $1', [g2]);
  assert.equal((await ADM.rpc('registrar_recebimento_parcial', { p_pagamento: g2, p_dados: { valorCentavos: v2 - 100 }, p_chave: randomUUID() })).error, null);
  assert.deepEqual(await status(), ['confirmado', 'confirmado', 'agendado', 'agendado', 'agendado'], 'parcial da 2ª parcela não libera');
  const fim = await ADM.rpc('registrar_recebimento_parcial', { p_pagamento: g2, p_dados: { valorCentavos: 100 }, p_chave: randomUUID() });
  assert.equal(fim.data?.quitada, true, fim.error?.message);
  assert.deepEqual(await status(), ['confirmado', 'confirmado', 'confirmado', 'confirmado', 'confirmado'], 'quitada, libera a 2ª metade');
});

t.teste('revisão do GPT: cancelar a primeira diária também não estende a validade', async () => {
  const x = await pacote([2, 9, 16]);
  const ate = (await validadeSql(x.pedido)).ate;
  await sql("update public.atendimentos set status = 'cancelado' where id = $1", [x.ats[0]]);
  assert.equal((await validadeSql(x.pedido)).ate, ate);
});

await t.fim();
await padrao();
await sql("delete from public.config_historico where chave = 'config_prime.pacoteValidadeDias' and em > now() - interval '15 minutes'");
console.log(`# limpeza: ${await limparFicticios({ soEstaExecucao: true })} usuários fictícios removidos; validade de volta a 31 dias`);
await fecharSql();
