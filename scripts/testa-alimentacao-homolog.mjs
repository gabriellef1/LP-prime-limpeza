// Rodada 30/11/2026, item 10 (complemento 3 da Isa), contra a HOMOLOGAÇÃO (só fictícios): adicional de alimentação.
// Paridade da regra (src/domain/alimentacao.js x privado.alimentacao_aplicavel); geração só em 6h/8h aplicáveis, uma por
// profissional e idempotente; diária cancelada antes não gera, cancelada depois cancela o pendente e mantém o pago;
// pendência com nome, valor e Pix; OK confirma (sem comprovante); lançamento separado; o repasse (fechamento) é igual com e
// sem adicional. Uso: bash scripts/cli.sh node22 scripts/testa-alimentacao-homolog.mjs
import { randomUUID } from 'node:crypto';
import { criarSuite, assert } from './lib-teste.mjs';
import { sql, fecharSql, limparFicticios, entrar, criarUsuario, emailTeste, cpfFicticio } from './lib-supabase.mjs';
import { alimentacaoAplicavel } from '../src/domain/alimentacao.js';

const t = criarSuite('adicional de alimentação (homologação)');
await limparFicticios();
await sql(`update public.config_prime set valor = valor || '{"alimentacaoValorCentavos": 2500}' where id`);
const ADM = await entrar(await criarUsuario('al-adm', 'prime_admin'));
const ATD = await entrar(await criarUsuario('al-atd', 'prime_atendimento'));
const [{ hoje }] = await sql("select to_char((now() at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD') hoje");
const tel = () => `319${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
async function diarista(rot, pix = null) {
  const u = await criarUsuario(`al-${rot}`, 'diarista');
  return (await sql(`insert into public.diaristas (usuario_id, nome, cpf, telefone, email, data_nascimento, identidade, status, aceite_termos_em, disponibilidade, ficticio, chave_pix)
    values ($1, $2, $3, $4, $5, '1985-04-12', 'cnh', 'aprovada', now(), '{"dias":[1,2,3,4,5,6],"turnos":["integral"],"regioes":["BH - Centro-Sul"]}', true, $6) returning id`, [u.id, `${rot} Alimentação Fictícia`, cpfFicticio(), tel(), u.email, pix]))[0].id;
}
async function diaria({ diaristaId, horas, marcacao = null, regraCliente = null, regraPacote = null, data = hoje, status = 'confirmado' }) {
  const [c] = await sql(`insert into public.clientes (tipo, nome, telefone, email, tipo_documento, documento, origem, ficticio, adicional_alimentacao) values ('residencial', 'Alimentação Cliente Fictícia', $1, $2, 'cpf', $3, 'site', true, $4) returning id`, [tel(), emailTeste('al-cli'), cpfFicticio(), regraCliente]);
  const [p] = await sql(`insert into public.pedidos (cliente_id, status, modalidade, pacote, total_centavos, ficticio) values ($1, 'confirmado', 'pacote', $2::text::jsonb, 20000, true) returning id`,
    [c.id, JSON.stringify({ tipoServico: 'residencial', frequencia: 'semanal', ...(regraPacote === null ? {} : { adicionalAlimentacao: regraPacote }) })]);
  return (await sql(`insert into public.atendimentos (pedido_id, sequencia, data, hora_inicio, duracao_minutos, valor_dia_centavos, status, diarista_id, adicional_alimentacao) values ($1, 1, $2, '08:00', $3, 20000, $4, $5, $6) returning id`,
    [p.id, data, horas * 60, status, diaristaId, marcacao]))[0].id;
}
const gerar = async () => (await sql('select public.rodar_adicionais_alimentacao($1::date) n', [hoje]))[0].n;
const adicionais = async (atendimento) => sql('select id, situacao, valor_centavos from public.adicionais_alimentacao where atendimento_id = $1', [atendimento]);

t.teste('paridade da regra: diária marcada > pacote > cliente; só 6h e 8h (81 casos iguais em JS e no banco)', async () => {
  for (const dur of [240, 360, 480]) for (const m of [null, true, false]) for (const pc of [null, true, false]) for (const cl of [null, true, false]) {
    const [{ v }] = await sql('select privado.alimentacao_aplicavel($1, $2, $3, $4) v', [dur, m, pc, cl]);
    assert.equal(v, alimentacaoAplicavel({ duracaoMinutos: dur, marcacao: m, regraPacote: pc, regraCliente: cl }), JSON.stringify({ dur, m, pc, cl }));
  }
});

t.teste('geração do início do dia: só 6h/8h aplicáveis, uma por profissional, idempotente; cancelada antes não gera; valor configurado', async () => {
  const d1 = await diarista('ana', 'ana.pix@exemplo.com'); const d2 = await diarista('bia');
  const seis = await diaria({ diaristaId: d1, horas: 6, marcacao: true });
  const oito = await diaria({ diaristaId: d2, horas: 8, regraCliente: true });
  const quatro = await diaria({ diaristaId: d1, horas: 4, marcacao: true });
  const semRegra = await diaria({ diaristaId: d2, horas: 8 });
  const cancelada = await diaria({ diaristaId: d1, horas: 6, marcacao: true, status: 'cancelado' });
  const pacoteNao = await diaria({ diaristaId: d1, horas: 8, regraPacote: false, regraCliente: true });
  await gerar(); assert.equal(await gerar(), 0, 'rodar de novo não duplica');
  assert.equal((await adicionais(seis)).length, 1); assert.equal(Number((await adicionais(seis))[0].valor_centavos), 2500);
  assert.equal((await adicionais(oito)).length, 1);
  for (const x of [quatro, semRegra, cancelada, pacoteNao]) assert.equal((await adicionais(x)).length, 0);
  const pend = (await ATD.rpc('painel_pendencias')).data.itens.filter((x) => x.tipo === 'adicional_alimentacao');
  const p1 = pend.find((x) => x.ref.atendimentoId === seis);
  assert.ok(p1, JSON.stringify(pend.map((x) => x.titulo)));
  assert.match(p1.titulo, /^Adicional de alimentação: ana Alimentação Fictícia$/);
  assert.match(p1.sub, /^R\$ 25,00 · Pix: ana\.pix@exemplo\.com · repasse integral no próprio dia, antes do almoço$/);
  assert.match(pend.find((x) => x.ref.atendimentoId === oito).sub, /Pix: não cadastrado/);
});

t.teste('OK confirma (sem comprovante, idempotente); lançamento separado na carteira; repasse igual com e sem adicional', async () => {
  const d = await diarista('cora', 'cora@exemplo.com');
  const a = await diaria({ diaristaId: d, horas: 8, marcacao: true, status: 'finalizado' });
  const mes = `${hoje.slice(0, 7)}-01`;
  const repasse = async () => (await sql(`select privado.calcular_repasse($1::date, '{"tipo":"percentual","percentual":60}'::jsonb) r`, [mes]))[0].r.find((x) => x.diaristaId === d);
  const antes = await repasse();
  await gerar();
  const [x] = await adicionais(a);
  const k = randomUUID();
  const ok = await ATD.rpc('confirmar_adicional_alimentacao', { p_id: x.id, p_chave: k });
  assert.equal(ok.error, null, ok.error?.message); assert.equal(ok.data.situacao, 'pago');
  assert.equal((await ATD.rpc('confirmar_adicional_alimentacao', { p_id: x.id, p_chave: randomUUID() })).data.situacao, 'pago', 'confirmar de novo não muda');
  const cart = (await ADM.rpc('adicionais_alimentacao_lista', { p: { diarista: d } })).data;
  assert.deepEqual(cart.map((y) => [y.tipo, y.situacao, y.valorCentavos]), [['Adicional de alimentação', 'pago', 2500]]);
  assert.ok(cart[0].pagoPor);
  assert.deepEqual(await repasse(), antes, 'o adicional não entra no repasse (fechamento): não desconta nem duplica');
  assert.equal((await ATD.rpc('painel_pendencias')).data.itens.filter((y) => y.ref?.adicionalId === x.id).length, 0, 'pago sai do Precisa de você');
});

t.teste('cancelada depois de gerado: o pendente é cancelado (não pode confirmar); o pago fica no histórico', async () => {
  const d = await diarista('edi');
  const a = await diaria({ diaristaId: d, horas: 6, marcacao: true });
  const b = await diaria({ diaristaId: d, horas: 8, marcacao: true });
  await gerar();
  const [xb] = await adicionais(b);
  await ATD.rpc('confirmar_adicional_alimentacao', { p_id: xb.id, p_chave: randomUUID() });
  await sql("update public.atendimentos set status = 'cancelado' where id = any($1::uuid[])", [[a, b]]);
  assert.equal((await adicionais(a))[0].situacao, 'cancelado');
  assert.equal((await adicionais(b))[0].situacao, 'pago', 'pago mantém o histórico');
  const neg = await ATD.rpc('confirmar_adicional_alimentacao', { p_id: (await adicionais(a))[0].id, p_chave: randomUUID() });
  assert.equal(neg.error?.message, 'CONDICAO_NAO_ATENDIDA');
});

t.teste('revisão do GPT: trocar a profissional cancela o pendente da anterior; não paga duas vezes a mesma diária', async () => {
  const a1 = await diarista('fia'); const a2 = await diarista('gil');
  const at = await diaria({ diaristaId: a1, horas: 8, marcacao: true });
  await gerar();
  const [x1] = await adicionais(at);
  await sql('update public.atendimentos set diarista_id = $1 where id = $2', [a2, at]);
  await gerar();
  const todos = await sql('select diarista_id, situacao from public.adicionais_alimentacao where atendimento_id = $1 order by gerado_em', [at]);
  assert.deepEqual(todos.map((y) => [y.diarista_id === a1 ? 'A' : 'B', y.situacao]), [['A', 'cancelado'], ['B', 'pendente']]);
  assert.equal((await ATD.rpc('confirmar_adicional_alimentacao', { p_id: x1.id, p_chave: randomUUID() })).error?.message, 'CONDICAO_NAO_ATENDIDA', 'o da anterior não é pagável');
  const xb = (await sql("select id from public.adicionais_alimentacao where atendimento_id = $1 and situacao = 'pendente'", [at]))[0].id;
  assert.equal((await ATD.rpc('confirmar_adicional_alimentacao', { p_id: xb, p_chave: randomUUID() })).data.situacao, 'pago');
  await sql('update public.atendimentos set diarista_id = $1 where id = $2', [a1, at]); // volta a primeira: já houve pagamento nesta diária
  await gerar();
  assert.equal((await sql("select count(*)::int n from public.adicionais_alimentacao where atendimento_id = $1 and situacao in ('pendente', 'pago')", [at]))[0].n, 1, 'um pagamento por diária');
});

await t.fim();
console.log(`# limpeza: ${await limparFicticios({ soEstaExecucao: true })} usuários fictícios removidos`);
await fecharSql();
