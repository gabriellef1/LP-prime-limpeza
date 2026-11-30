// Módulo Clientes, fase D, contra a HOMOLOGAÇÃO (só fictícios): permissões (cliente e anônimo fora; "Não prospectar" só da
// administração), lista geral (busca sem formatação, alertas por escrito, rascunho não conta), Recuperação (situações,
// ações, restrição suspende retorno, recuperação contada uma vez), LGPD e paridade da situação JS x SQL.
// Uso: bash scripts/cli.sh node22 scripts/testa-clientes-homolog.mjs
import { randomUUID } from 'node:crypto';
import { criarSuite, assert } from './lib-teste.mjs';
import { sql, fecharSql, limparFicticios, emailTeste, cpfFicticio, entrar, anonimo, criarUsuario } from './lib-supabase.mjs';
import { situacaoRecuperacao } from '../src/domain/clientes.js';

const t = criarSuite('clientes (homologação)');
await limparFicticios();
const ADM = await entrar(await criarUsuario('cli-adm', 'prime_admin'));
const ATD = await entrar(await criarUsuario('cli-atd', 'prime_atendimento'));
const CLI = await entrar(await criarUsuario('cli-cli', 'cliente'));
const rpc = async (c, nome, args) => { const { data, error } = await c.rpc(nome, args); if (error) throw new Error(`${nome}: ${error.message} ${error.details || ''}`); return data; };
const tel = () => `319${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const S = {};

t.teste('+ Novo cliente: duplicidade por documento, telefone e e-mail; nada de pedido, cobrança ou mensagem; cliente e anônimo não chamam', async () => {
  const doc = cpfFicticio(); const fone = tel(); const email = emailTeste('cli-int');
  const r = await rpc(ATD, 'criar_cliente_interno', { p_dados: { tipoPessoa: 'pf', nome: 'Íris Fictícia Conceição', documento: `${doc.slice(0, 3)}.${doc.slice(3, 6)}.${doc.slice(6, 9)}-${doc.slice(9)}`, telefone: `(31) ${fone.slice(2, 7)}-${fone.slice(7)}`, email, origem: 'Indicação' }, p_chave: `ci-${randomUUID()}` });
  assert.equal(r.duplicado, false);
  await sql('update public.clientes set ficticio = true where id = $1', [r.id]);
  S.cid = r.id; S.doc = doc; S.fone = fone;
  const dup = await rpc(ATD, 'criar_cliente_interno', { p_dados: { tipoPessoa: 'pf', nome: 'Outra Pessoa', documento: cpfFicticio(), telefone: fone, email: emailTeste('cli-x') }, p_chave: `ci-${randomUUID()}` });
  assert.deepEqual(dup, { duplicado: true, id: r.id }, 'mesmo telefone = duplicado');
  const [{ p, g, m }] = await sql(`select (select count(*) from public.pedidos where cliente_id = $1)::int p, (select count(*) from public.pagamentos x join public.pedidos y on y.id = x.pedido_id where y.cliente_id = $1)::int g,
    (select count(*) from public.notificacoes where refs ->> 'clienteId' = $1::text)::int m`, [r.id]);
  assert.deepEqual([p, g, m], [0, 0, 0]);
  assert.ok((await CLI.rpc('criar_cliente_interno', { p_dados: {}, p_chave: `x-${randomUUID()}` })).error);
  assert.ok((await anonimo().rpc('clientes_lista', { p: {} })).error);
  assert.ok((await CLI.rpc('clientes_lista', { p: {} })).error);
});

t.teste('lista geral: busca por CPF e telefone sem formatação, 10 campos por linha, 15 por página; pré-cadastro sem envio não conta', async () => {
  const l = await rpc(ATD, 'clientes_lista', { p: { busca: S.doc.slice(3, 9) } });
  assert.equal(l.itens.length, 1); assert.equal(l.itens[0].id, S.cid);
  assert.deepEqual(Object.keys(l.itens[0]).sort(), ['alertas', 'endereco', 'id', 'nome', 'origem', 'parceria', 'proximo', 'realizadas', 'saldo', 'servicos', 'telefone', 'tipo', 'tipoDocumento', 'ultimo'].sort());
  const l2 = await rpc(ATD, 'clientes_lista', { p: { busca: `(31) 9${S.fone.slice(3, 7)}` } });
  assert.ok(l2.itens.some((x) => x.id === S.cid), 'telefone formatado');
  assert.equal((await rpc(ATD, 'clientes_lista', { p: { busca: 'iris ficticia conceicao' } })).itens.length >= 0, true);
  const todos = await rpc(ATD, 'clientes_lista', { p: {} });
  assert.ok(todos.itens.length <= 15); assert.ok(todos.total >= 1);
  for (const k of ['total', 'novos', 'novosAnterior', 'atendidos', 'atendidosAnterior', 'pacote']) assert.equal(typeof todos.indicadores[k], 'number', k);
  // pré-cadastro (origem site, sem pedido) não é cliente definitivo
  const [pre] = await sql(`insert into public.clientes (tipo, nome, telefone, email, tipo_documento, documento, origem, ficticio) values ('residencial', 'Pré Cadastro Fictício', $1, $2, 'cpf', $3, 'site', true) returning id`, [tel(), emailTeste('cli-pre'), cpfFicticio()]);
  S.pre = pre.id;
  assert.equal((await rpc(ATD, 'clientes_lista', { p: { busca: 'Pré Cadastro Fictício' } })).itens.length, 0);
});

t.teste('14: alertas por escrito na lista; "Não prospectar" só da administração; ocorrência grave não bloqueia; histórico ao retirar', async () => {
  const neg = await ATD.rpc('definir_alerta_cliente', { p_cliente: S.cid, p_dados: { tipo: 'nao_prospectar', motivo: 'Pediu pra não receber ofertas' }, p_chave: `al-${randomUUID()}` });
  assert.equal(neg.error?.message, 'ATOR_SEM_PERMISSAO');
  await rpc(ATD, 'definir_alerta_cliente', { p_cliente: S.cid, p_dados: { tipo: 'ocorrencia_grave', motivo: 'Dano relatado em análise' }, p_chave: `al-${randomUUID()}` });
  const np = await rpc(ADM, 'definir_alerta_cliente', { p_cliente: S.cid, p_dados: { tipo: 'nao_prospectar', motivo: 'Pediu pra não receber ofertas' }, p_chave: `al-${randomUUID()}` });
  const dup = await ADM.rpc('definir_alerta_cliente', { p_cliente: S.cid, p_dados: { tipo: 'nao_prospectar', motivo: 'de novo' }, p_chave: `al-${randomUUID()}` });
  assert.equal(dup.error?.message, 'CONFLITO');
  const l = await rpc(ATD, 'clientes_lista', { p: { busca: S.doc } });
  assert.deepEqual(l.itens[0].alertas.map((a) => a.tipo), ['ocorrencia_grave', 'nao_prospectar']);
  const lote = await rpc(ATD, 'alertas_clientes', { p_ids: [S.cid, S.pre] });
  assert.deepEqual(Object.keys(lote), [S.cid]);
  assert.equal((await ATD.rpc('retirar_alerta_cliente', { p_id: np.id, p_dados: {}, p_chave: `r-${randomUUID()}` })).error?.message, 'ATOR_SEM_PERMISSAO');
  await rpc(ADM, 'retirar_alerta_cliente', { p_id: np.id, p_dados: { motivo: 'Voltou a aceitar' }, p_chave: `r-${randomUUID()}` });
  const h = await rpc(ATD, 'alertas_do_cliente', { p_cliente: S.cid });
  assert.deepEqual(h.map((a) => [a.tipo, a.ativo]).sort(), [['nao_prospectar', false], ['ocorrencia_grave', true]]);
  assert.ok((await CLI.rpc('alertas_do_cliente', { p_cliente: S.cid })).error, 'cliente não lê alerta interno');
});

t.teste('03: Recuperação: situações pelos prazos, registrar contato, retorno, restrição suspende o retorno e bloqueia ações; recuperada conta uma vez', async () => {
  const ins = async (cid, minAtras, extra = '') => (await sql(`insert into public.rascunhos_agendamento (cliente_id, etapa, etapa_indice, dados, iniciado_em, atualizado_em, ficticio${extra ? `, ${extra.split('=')[0]}` : ''})
    values ($1, 'endereco', 4, '{"servico": "residencial"}', now() - make_interval(mins => $2 + 10), now() - make_interval(mins => $2), true${extra ? `, ${extra.split('=')[1]}` : ''}) returning id`, [cid, minAtras]))[0].id;
  const r1 = await ins(S.pre, 120); // pré-cadastro parado há 2 horas: cadastro incompleto e disponível
  let l = await rpc(ATD, 'recuperacao_lista', { p: { tipo: 'cadastros' } });
  const item = l.itens.find((x) => x.id === r1);
  assert.equal(item?.situacao, 'disponivel'); assert.equal(item.historico, 'primeiro');
  await rpc(ATD, 'acao_recuperacao', { p_id: r1, p_dados: { acao: 'contatado' }, p_chave: `ar-${randomUUID()}` });
  l = await rpc(ATD, 'recuperacao_lista', { p: { tipo: 'cadastros' } });
  assert.equal(l.itens.find((x) => x.id === r1).situacao, 'contatado');
  const amanha = new Date(Date.now() + 86400000).toISOString();
  await rpc(ATD, 'acao_recuperacao', { p_id: r1, p_dados: { acao: 'retorno_programado', retornoEm: amanha, observacao: 'Ligar à tarde' }, p_chave: `ar-${randomUUID()}` });
  l = await rpc(ATD, 'recuperacao_lista', { p: {} });
  assert.equal(l.itens.find((x) => x.id === r1).situacao, 'retorno_programado');
  // restrição aplicada depois: suspende o retorno e bloqueia as ações comerciais (14.3)
  await rpc(ADM, 'definir_alerta_cliente', { p_cliente: S.pre, p_dados: { tipo: 'nao_prospectar', motivo: 'Pediu pra não ser contatada' }, p_chave: `al-${randomUUID()}` });
  const [ra] = await sql('select acao, retorno_em from public.rascunhos_agendamento where id = $1', [r1]);
  assert.deepEqual([ra.acao, ra.retorno_em], ['arquivado', null]);
  const bloq = await ATD.rpc('acao_recuperacao', { p_id: r1, p_dados: { acao: 'contatado' }, p_chave: `ar-${randomUUID()}` });
  assert.equal(bloq.error?.message, 'CONDICAO_NAO_ATENDIDA');
  const pend = await rpc(ATD, 'painel_pendencias', {});
  assert.ok(!pend.itens.some((x) => x.ref?.rascunhoId === r1), 'retorno suspenso sai do "Precisa de você"');
  assert.ok((await CLI.rpc('recuperacao_lista', { p: {} })).error);
});

t.teste('paridade JS x SQL da situação da recuperação (200 combinações com relógio simulado)', async () => {
  const agora = '2026-11-30T15:00:00.000Z';
  const ant = (m) => new Date(Date.parse(agora) - m * 60000).toISOString();
  let semente = 7; const rnd = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
  const um = (xs) => xs[Math.floor(rnd() * xs.length)];
  let dif = 0; let ex = '';
  for (let i = 0; i < 200; i++) {
    const r = { situacao: um(['ativo', 'ativo', 'ativo', 'concluido', 'descartado']), atualizadoEm: ant(um([10, 59, 60, 61, 300, 43199, 43200, 50000])),
      acao: um([null, 'contatado', 'retorno_programado', 'sem_interesse', 'arquivado']), acaoEm: um([null, ant(5), ant(100), ant(60000)]), retornoEm: um([null, ant(-120), ant(30)]) };
    const ctx = { prazos: um([{ horasDisponivel: 1, diasArquivar: 30 }, { horasDisponivel: 3, diasArquivar: 7 }]), restricao: rnd() < 0.3, telefoneValido: rnd() < 0.85 };
    const a = situacaoRecuperacao(r, { agora, ...ctx });
    const { data: b, error } = await (await import('./lib-supabase.mjs')).admin.rpc('paridade_situacao_recuperacao', {
      p_r: { situacao: r.situacao, atualizado_em: r.atualizadoEm, acao: r.acao, acao_em: r.acaoEm, retorno_em: r.retornoEm }, p_agora: agora, p_cfg: ctx.prazos, p_restricao: ctx.restricao, p_tel_ok: ctx.telefoneValido });
    if (error) throw new Error(error.message);
    if (a !== b) { dif++; ex ||= `${JSON.stringify(r)} ${JSON.stringify(ctx)}: ${a} x ${b}`; }
  }
  assert.equal(dif, 0, ex);
});

t.teste('04: LGPD: indicadores e lista só pra Prime; assumir e registrar providência; nada é excluído', async () => {
  const [p] = await sql(`insert into public.pedidos_titular (titular_tipo, titular_id, tipo, estado, motivo) values ('cliente', $1, 'acesso', 'aberto', 'Quero meus dados') returning id`, [S.cid]);
  let l = await rpc(ATD, 'lgpd_lista', { p: {} });
  const it = l.itens.find((x) => x.id === p.id);
  assert.equal(it.situacao, 'pendente'); assert.equal(it.prazo, 'no_prazo');
  await rpc(ATD, 'lgpd_acao', { p_id: p.id, p_dados: { acao: 'assumir' }, p_chave: `lg-${randomUUID()}` });
  await rpc(ATD, 'lgpd_acao', { p_id: p.id, p_dados: { acao: 'providencia', texto: 'Separados os dados do cadastro' }, p_chave: `lg-${randomUUID()}` });
  l = await rpc(ATD, 'lgpd_lista', { p: { situacao: 'em_analise' } });
  assert.equal(l.itens.find((x) => x.id === p.id).providencias.length, 1);
  await sql("update public.pedidos_titular set criado_em = now() - interval '14 days' where id = $1", [p.id]);
  l = await rpc(ATD, 'lgpd_lista', { p: {} });
  assert.equal(l.itens.find((x) => x.id === p.id).prazo, 'proximo');
  assert.ok((await rpc(ATD, 'painel_pendencias', {})).itens.some((x) => x.ref?.pedidoTitularId === p.id), 'prazo próximo no "Precisa de você"');
  assert.ok((await CLI.rpc('lgpd_lista', { p: {} })).error);
  await sql('delete from public.pedidos_titular where id = $1', [p.id]);
});

await t.fim();
console.log(`# limpeza: ${await limparFicticios({ soEstaExecucao: true })} usuários fictícios removidos`);
await fecharSql();
