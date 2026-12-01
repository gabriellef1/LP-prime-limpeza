// Rodada 30/11/2026, itens 5 (grupos das cobranças, resposta 4) e 6 (pagamento parcial, resposta 5), contra a HOMOLOGAÇÃO
// (só fictícios). Paridade JS x SQL do grupo (src/domain/cobrancas.js x privado.grupo_cobranca) numa matriz de casos e as
// bordas pedidas: dia do vencimento, condição comercial diferenciada (envio programado), pacote pausado, cobrança já
// enviada. Parcial: só administração, saldo, idempotência (a mesma chave não duplica), não libera a diária até quitar,
// quitação libera; aparece no Financeiro e no pacote. Uso: bash scripts/cli.sh node22 scripts/testa-cobrancas-homolog.mjs
import { randomUUID } from 'node:crypto';
import { criarSuite, assert } from './lib-teste.mjs';
import { sql, fecharSql, limparFicticios, entrar, criarUsuario, emailTeste, cpfFicticio } from './lib-supabase.mjs';
import { grupoCobranca } from '../src/domain/cobrancas.js';

const t = criarSuite('cobranças e pagamento parcial (homologação)');
await limparFicticios();
const ADM = await entrar(await criarUsuario('cb-adm', 'prime_admin'));
const ATD = await entrar(await criarUsuario('cb-atd', 'prime_atendimento'));
const [{ hoje }] = await sql("select to_char((now() at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD') hoje");
const dia = (n) => { const d = new Date(`${hoje}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const tel = () => `319${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
async function pedidoFicticio({ pacote = true, atendimentos = [3], valor = 17500, parcela = 'integral', vence = 2, envio = null, enviado = false } = {}) {
  const [c] = await sql(`insert into public.clientes (tipo, nome, telefone, email, tipo_documento, documento, origem, ficticio) values ('residencial', 'Cobrança Fictícia', $1, $2, 'cpf', $3, 'site', true) returning id`, [tel(), emailTeste('cb-cli'), cpfFicticio()]);
  const [p] = await sql(`insert into public.pedidos (cliente_id, status, modalidade, pacote, total_centavos, ficticio) values ($1, 'aguardando_pagamento', $2, '{"tipoServico":"residencial","frequencia":"semanal"}', $3, true) returning id`, [c.id, pacote ? 'pacote' : 'avulsa', valor]);
  const ats = [];
  for (const [i, n] of atendimentos.entries()) ats.push((await sql(`insert into public.atendimentos (pedido_id, sequencia, data, hora_inicio, duracao_minutos, valor_dia_centavos, status) values ($1, $2, $3, '08:00', 240, $4, 'agendado') returning id`, [p.id, i + 1, dia(n), Math.round(valor / atendimentos.length)]))[0].id);
  const [g] = await sql(`insert into public.pagamentos (pedido_id, parcela, valor_centavos, metodo, status, vence_em, envio_em, enviado_em, pix_txid) values ($1, $2, $3, 'pix', 'pendente', $4, $5, $6, $7) returning id`,
    [p.id, parcela, valor, vence === null ? null : dia(vence), envio === null ? null : dia(envio), enviado ? new Date().toISOString() : null, `CB${randomUUID().replace(/-/g, '').slice(0, 20)}`]);
  return { cliente: c.id, pedido: p.id, ats, pagamento: g.id };
}
const pacoteJ = async (id) => (await sql('select privado.pacote_j(pe) j from public.pedidos pe where pe.id = $1', [id]))[0].j;

t.teste('paridade do grupo da cobrança: matriz de casos igual em JS e no banco', async () => {
  let n = 0;
  for (const status of ['pendente', 'informado_pelo_cliente', 'confirmado', 'cancelado']) {
    for (const vence of [null, -1, 0, 3, 7, 8]) {
      for (const envio of [null, -1, 0, 2]) {
        for (const enviado of [false, true]) {
          for (const saldo of [0, 100]) {
            for (const janela of [7, 0]) {
              const x = { status, venceEm: vence === null ? null : dia(vence), envioEm: envio === null ? null : dia(envio), enviadoEm: enviado ? '2026-11-30T10:00:00Z' : null, saldoCentavos: saldo };
              const js = grupoCobranca(x, hoje, janela);
              const [{ g }] = await sql('select privado.grupo_cobranca($1, $2::date, $3::date, $4::timestamptz, $5, $6::date, $7) g', [status, x.venceEm, x.envioEm, x.enviadoEm, saldo, hoje, janela]);
              assert.equal(g, js, JSON.stringify({ ...x, janela })); n += 1;
            }
          }
        }
      }
    }
  }
  assert.equal(n, 768);
});

t.teste('bordas: dia do vencimento, já enviada, condição diferenciada (envio programado) e pacote pausado; cada cobrança num grupo só', async () => {
  const venceHoje = await pedidoFicticio({ vence: 0 });
  assert.equal((await pacoteJ(venceHoje.pedido)).financeiro.parcelas[0].grupo, 'a_enviar', 'vence hoje e não foi enviada: a enviar (não é atraso)');
  const enviadaHoje = await pedidoFicticio({ vence: 0, enviado: true });
  assert.equal((await pacoteJ(enviadaHoje.pedido)).financeiro.parcelas[0].grupo, 'proximas', 'vence hoje e já enviada: próxima');
  const venceu = await pedidoFicticio({ vence: -1, enviado: true });
  const jv = await pacoteJ(venceu.pedido);
  assert.equal(jv.financeiro.parcelas[0].grupo, 'atraso'); assert.equal(jv.financeiro.vencidoCentavos, 17500); assert.equal(jv.financeiro.aCobrar, false);
  const programada = await pedidoFicticio({ vence: 5, envio: 2 }); // condição comercial: envio só daqui a 2 dias
  const jp = await pacoteJ(programada.pedido);
  assert.deepEqual([jp.financeiro.parcelas[0].grupo, jp.financeiro.aCobrar, jp.financeiro.proximas], ['proximas', false, true]);
  const programadaLonge = await pedidoFicticio({ vence: 20, envio: 15 });
  assert.equal((await pacoteJ(programadaLonge.pedido)).financeiro.parcelas[0].grupo, null, 'programada e fora da janela: nenhum grupo');
  const envioHoje = await pedidoFicticio({ vence: 20, envio: 0 });
  assert.equal((await pacoteJ(envioHoje.pedido)).financeiro.parcelas[0].grupo, 'a_enviar', 'programação chegou: a enviar');
  const pausado = await pedidoFicticio({ vence: 4 });
  const antes = (await pacoteJ(pausado.pedido)).financeiro.parcelas[0].grupo;
  await sql("insert into public.pacotes_gestao (pedido_id, renovacao_situacao) values ($1, 'pausada') on conflict (pedido_id) do update set renovacao_situacao = 'pausada'", [pausado.pedido]);
  assert.equal((await pacoteJ(pausado.pedido)).financeiro.parcelas[0].grupo, antes, 'renovação pausada não muda a cobrança do ciclo atual');
  // indicadores da lista: "A cobrar" conta só a enviar; próximas e atraso à parte
  const ind = (await ADM.rpc('pacotes_lista', { p: { aba: 'todas', tamanho: 50 } })).data.indicadores;
  assert.ok(ind.proximas >= 2 && ind.cobrar >= 2 && ind.atraso >= 1 && ind.janelaDias === 7, JSON.stringify(ind));
  const soCobrar = (await ADM.rpc('pacotes_lista', { p: { aba: 'todas', indicador: 'cobrar', tamanho: 50 } })).data.itens.map((x) => x.id);
  assert.ok(soCobrar.includes(venceHoje.pedido) && !soCobrar.includes(programada.pedido) && !soCobrar.includes(venceu.pedido));
  const soProx = (await ADM.rpc('pacotes_lista', { p: { aba: 'todas', indicador: 'proximas', tamanho: 50 } })).data.itens.map((x) => x.id);
  assert.ok(soProx.includes(programada.pedido) && soProx.includes(enviadaHoje.pedido) && !soProx.includes(venceHoje.pedido));
});

t.teste('pagamento parcial: só administração; saldo; mesma chave não duplica; parcial não libera a diária; quitação libera', async () => {
  const x = await pedidoFicticio({ vence: 3, atendimentos: [4] });
  const neg = await ATD.rpc('registrar_recebimento_parcial', { p_pagamento: x.pagamento, p_dados: { valorCentavos: 5000 }, p_chave: `rp-${randomUUID()}` });
  assert.match(neg.error?.message || '', /ATOR_SEM_PERMISSAO/);
  const k1 = `rp-${randomUUID()}`;
  const r1 = await ADM.rpc('registrar_recebimento_parcial', { p_pagamento: x.pagamento, p_dados: { valorCentavos: 5000, observacao: 'Cliente pagou parte no Pix' }, p_chave: k1 });
  assert.equal(r1.error, null, r1.error?.message);
  assert.deepEqual([r1.data.recebidoCentavos, r1.data.saldoCentavos, r1.data.quitada], [5000, 12500, false]);
  const rep = await ADM.rpc('registrar_recebimento_parcial', { p_pagamento: x.pagamento, p_dados: { valorCentavos: 5000, observacao: 'Cliente pagou parte no Pix' }, p_chave: k1 });
  assert.equal(rep.data.recebidoCentavos, 5000, 'repetir a mesma chave não grava de novo');
  assert.equal((await sql('select count(*)::int n from public.recebimentos_parciais where pagamento_id = $1', [x.pagamento]))[0].n, 1);
  const [st] = await sql('select (select status from public.pagamentos where id = $1) g, (select status from public.atendimentos where id = $2) a', [x.pagamento, x.ats[0]]);
  assert.deepEqual([st.g, st.a], ['pendente', 'agendado'], 'parcial não libera a diária');
  const maior = await ADM.rpc('registrar_recebimento_parcial', { p_pagamento: x.pagamento, p_dados: { valorCentavos: 12501 }, p_chave: `rp-${randomUUID()}` });
  assert.match(maior.error?.message || '', /DADOS_INVALIDOS/);
  const jp = await pacoteJ(x.pedido);
  assert.deepEqual([jp.financeiro.pagoCentavos, jp.financeiro.saldoCentavos, jp.financeiro.parcelas[0].recebidoCentavos, jp.financeiro.parcelas[0].saldoCentavos], [5000, 12500, 5000, 12500]);
  const fin = (await ADM.rpc('perfil_financeiro', { p_cliente: x.cliente, p: {} })).data;
  const linha = fin.itens.find((y) => y.id === x.pagamento);
  assert.deepEqual([linha.situacao, linha.recebidoCentavos], ['parcial', 5000]);
  assert.equal(fin.indicadores.abertoCentavos, 12500);
  const hist = (await ADM.rpc('recebimentos_da_cobranca', { p_pagamento: x.pagamento })).data;
  assert.equal(hist.recebimentos.length, 1); assert.ok(hist.recebimentos[0].por);
  const r2 = await ADM.rpc('registrar_recebimento_parcial', { p_pagamento: x.pagamento, p_dados: { valorCentavos: 12500 }, p_chave: `rp-${randomUUID()}` });
  assert.equal(r2.error, null, r2.error?.message);
  assert.equal(r2.data.quitada, true);
  const [st2] = await sql('select (select status from public.pagamentos where id = $1) g, (select status from public.atendimentos where id = $2) a', [x.pagamento, x.ats[0]]);
  assert.deepEqual([st2.g, st2.a], ['confirmado', 'confirmado'], 'quitação libera a diária');
});

t.teste('revisão do GPT: faturado sem NF não vai pra A enviar; cobrança reduzida abaixo do recebido quita e vira crédito (sem saldo negativo)', async () => {
  const fat = await pedidoFicticio({ vence: 2 });
  await sql('update public.pedidos set faturamento = true where id = $1', [fat.pedido]);
  assert.equal((await pacoteJ(fat.pedido)).financeiro.parcelas[0].grupo, null, 'aguardando NF');
  await sql(`insert into public.pacotes_gestao (pedido_id, nf) values ($1, '{"numero":"123"}') on conflict (pedido_id) do update set nf = '{"numero":"123"}'`, [fat.pedido]);
  assert.equal((await pacoteJ(fat.pedido)).financeiro.parcelas[0].grupo, 'a_enviar', 'com NF registrada');
  const x = await pedidoFicticio({ vence: 3, atendimentos: [4, 11], valor: 40000 });
  assert.equal((await ADM.rpc('registrar_recebimento_parcial', { p_pagamento: x.pagamento, p_dados: { valorCentavos: 35000 }, p_chave: `rp-${randomUUID()}` })).error, null);
  await sql('update public.pagamentos set valor_centavos = 30000 where id = $1', [x.pagamento]); // ex.: uma diária cancelada
  const [g] = await sql('select status from public.pagamentos where id = $1', [x.pagamento]);
  assert.equal(g.status, 'confirmado', 'quitada pelo recebido');
  const [cr] = await sql("select valor_centavos, sentido, tipo from public.lancamentos_financeiros where pagamento_id = $1", [x.pagamento]);
  assert.deepEqual([Number(cr.valor_centavos), cr.sentido, cr.tipo], [5000, 'a_favor_cliente', 'credito'], 'excedente vira crédito da cliente');
  assert.ok((await pacoteJ(x.pedido)).financeiro.saldoCentavos >= 0);
  assert.deepEqual((await sql('select status from public.atendimentos where pedido_id = $1', [x.pedido])).map((y) => y.status), ['confirmado', 'confirmado']);
});

await t.fim();
console.log(`# limpeza: ${await limparFicticios({ soEstaExecucao: true })} usuários fictícios removidos`);
await fecharSql();
