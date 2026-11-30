// Perfil da cliente (fase E) contra a HOMOLOGAÇÃO (só fictícios): permissões (cliente e anônimo fora), observação interna
// não vaza, edição com duplicidade, rateio JS x SQL (paridade), atendimentos com valor proporcional e imóveis.
// Uso: bash scripts/cli.sh node22 scripts/testa-perfil-homolog.mjs
import { randomUUID } from 'node:crypto';
import { criarSuite, assert } from './lib-teste.mjs';
import { sql, fecharSql, limparFicticios, emailTeste, cpfFicticio, entrar, anonimo, criarUsuario, admin } from './lib-supabase.mjs';
import { distribuirProporcional } from '../src/domain/rateio.js';

const t = criarSuite('perfil da cliente (homologação)');
await limparFicticios();
const ATD = await entrar(await criarUsuario('pf-atd', 'prime_atendimento'));
const CLI = await entrar(await criarUsuario('pf-cli', 'cliente'));
const rpc = async (c, nome, args) => { const { data, error } = await c.rpc(nome, args); if (error) throw new Error(`${nome}: ${error.message} ${error.details || ''}`); return data; };
const tel = () => `319${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const S = {};

t.teste('preparo: cliente fictícia com pacote de 5 diárias (R$ 1.015,00 bruto, R$ 975,00 líquido) e imóvel salvo', async () => {
  const [c] = await sql(`insert into public.clientes (tipo, nome, telefone, email, tipo_documento, documento, origem, ficticio) values ('residencial', 'Perfil Fictícia', $1, $2, 'cpf', $3, 'importado', true) returning id`, [tel(), emailTeste('pf'), cpfFicticio()]);
  S.c = c.id;
  const [e] = await sql(`insert into public.enderecos (cliente_id, cep, logradouro, numero, bairro, cidade, uf, tipo_imovel, apelido, principal, ficticio) values ($1, '30130160', 'Rua Fictícia', '10', 'Savassi', 'Belo Horizonte', 'MG', 'apartamento', 'Minha casa', true, true) returning id`, [S.c]);
  S.e = e.id;
  const [p] = await sql(`insert into public.pedidos (cliente_id, status, modalidade, total_centavos, pacote, ficticio) values ($1, 'confirmado', 'pacote', 97500, '{"tipoServico": "residencial"}', true) returning id`, [S.c]);
  S.p = p.id;
  for (let s = 1; s <= 5; s++) {
    await sql(`insert into public.atendimentos (pedido_id, sequencia, data, turno, status, valor_dia_centavos, taxa_dia_centavos, hora_inicio, duracao_minutos, endereco_id, servico, endereco)
      values ($1, $2, current_date + $2 * 7, 'manha', 'agendado', 20300, 0, '08:00', 360, $3, 'residencial', '{"apelido": "Minha casa", "bairro": "Savassi", "cidade": "Belo Horizonte"}')`, [S.p, s, S.e]);
  }
});

t.teste('06: cliente e anônimo não leem o perfil, os atendimentos nem os imóveis', async () => {
  for (const [n, a] of [['perfil_cliente', { p_cliente: S.c }], ['perfil_atendimentos', { p_cliente: S.c, p: {} }], ['perfil_imoveis', { p_cliente: S.c }]]) {
    assert.ok((await CLI.rpc(n, a)).error, `cliente: ${n}`); assert.ok((await anonimo().rpc(n, a)).error, `anônimo: ${n}`);
  }
  assert.ok((await CLI.rpc('salvar_perfil_cliente', { p_cliente: S.c, p_dados: { internas: 'x' }, p_chave: randomUUID() })).error);
});

t.teste('6.1/7: cabeçalho com atendimentos, pacote ativo e financeiro; observação interna e histórico só pela Prime', async () => {
  await rpc(ATD, 'salvar_perfil_cliente', { p_cliente: S.c, p_dados: { orientacoes: 'Cuidado com os vasos', internas: 'Interesse em renovar' }, p_chave: `pf-${randomUUID()}` });
  await rpc(ATD, 'salvar_perfil_cliente', { p_cliente: S.c, p_dados: { orientacoes: 'Cuidado com os vasos e quadros', internas: 'Interesse em renovar', diasPreferidos: ['seg', 'xx'] }, p_chave: `pf-${randomUUID()}` });
  const r = await rpc(ATD, 'perfil_cliente', { p_cliente: S.c });
  assert.equal(r.cabecalho.pacotesAtivos, 1); assert.equal(r.cabecalho.perfilComercial, 'recorrente'); assert.equal(r.cabecalho.financeiro.situacao, 'em_dia');
  assert.equal(r.orientacoes.gerais, 'Cuidado com os vasos e quadros'); assert.equal(r.orientacoes.historico.length, 1);
  assert.deepEqual(r.preferencias.diasPreferidos, ['seg']);
  assert.equal(r.imovelPrincipal.apelido, 'Minha casa');
});

t.teste('7.1: edição de dados barra telefone de outra cliente e não troca documento', async () => {
  const [o] = await sql(`insert into public.clientes (tipo, nome, telefone, email, tipo_documento, documento, origem, ficticio) values ('residencial', 'Outra Fictícia', $1, $2, 'cpf', $3, 'importado', true) returning id, telefone`, [tel(), emailTeste('pf-o'), cpfFicticio()]);
  const neg = await ATD.rpc('editar_dados_cliente', { p_cliente: S.c, p_dados: { telefone: o.telefone }, p_chave: `ed-${randomUUID()}` });
  assert.equal(neg.error?.message, 'CONFLITO');
  await rpc(ATD, 'editar_dados_cliente', { p_cliente: S.c, p_dados: { nome: 'Perfil  Fictícia Editada', documento: '00000000000' }, p_chave: `ed-${randomUUID()}` });
  const [c] = await sql('select nome, documento from public.clientes where id = $1', [S.c]);
  assert.equal(c.nome, 'Perfil Fictícia Editada'); assert.notEqual(c.documento, '00000000000');
});

t.teste('8.2: valor proporcional R$ 195,00 por diária, pagamento via pacote, sem cobrança por diária', async () => {
  const r = await rpc(ATD, 'perfil_atendimentos', { p_cliente: S.c, p: {} });
  assert.equal(r.total, 5);
  assert.deepEqual(r.itens.map((x) => x.valorCentavos), [19500, 19500, 19500, 19500, 19500]);
  assert.ok(r.itens.every((x) => x.pagamento === 'pacote' && x.situacao === 'agendado' && x.avaliacao === 'nao_aplicavel'));
  assert.equal((await rpc(ATD, 'perfil_atendimentos', { p_cliente: S.c, p: { modalidade: 'avulsa' } })).total, 0);
  const [{ n }] = await sql('select count(*)::int n from public.pagamentos where pedido_id = $1', [S.p]);
  assert.equal(n, 0, 'ler o perfil não cria cobrança');
});

t.teste('revisão do Codex: taxa de sábado já está no valor da diária (não soma de novo); cobrança vencida conta pelo valor líquido', async () => {
  await sql("update public.atendimentos set valor_dia_centavos = 22300, taxa_dia_centavos = 2000 where pedido_id = $1 and sequencia = 1", [S.p]);
  await sql('update public.pedidos set total_centavos = 99500 where id = $1', [S.p]);
  const r = await rpc(ATD, 'perfil_atendimentos', { p_cliente: S.c, p: {} });
  const v = r.itens.sort((a, b) => a.sequencia - b.sequencia).map((x) => x.valorCentavos);
  assert.deepEqual(v, distribuirProporcional([22300, 20300, 20300, 20300, 20300], 4000));
  const [g] = await sql(`insert into public.pagamentos (pedido_id, parcela, valor_centavos, desconto_centavos, metodo, status, vence_em) values ($1, 'entrada', 18000, 2000, 'pix', 'pendente', current_date - 2) returning id`, [S.p]);
  const f = (await rpc(ATD, 'perfil_cliente', { p_cliente: S.c })).cabecalho.financeiro;
  assert.deepEqual([f.situacao, f.vencidoCentavos], ['atraso', 18000]);
  await sql('delete from public.pagamentos where id = $1', [g.id]);
  await sql("update public.atendimentos set valor_dia_centavos = 20300, taxa_dia_centavos = 0 where pedido_id = $1 and sequencia = 1", [S.p]);
  await sql('update public.pedidos set total_centavos = 97500 where id = $1', [S.p]);
});

t.teste('paridade JS x SQL do rateio (300 combinações)', async () => {
  let semente = 11; const rnd = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
  for (let i = 0; i < 300; i++) {
    const br = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => Math.floor(rnd() * 40000));
    const desc = Math.floor(rnd() * (br.reduce((s, x) => s + x, 0) + 2000));
    const { data, error } = await admin.rpc('paridade_rateio', { p_brutos: br, p_desconto: desc });
    if (error) throw new Error(error.message);
    assert.deepEqual(data.map(Number), distribuirProporcional(br, Math.min(desc, br.reduce((s, x) => s + x, 0))), `${br} ${desc}`);
  }
});

t.teste('09: imóveis com características, acesso e cobertura; números inválidos barrados; principal só imóvel salvo ativo', async () => {
  await rpc(ATD, 'salvar_imovel_detalhe', { p_endereco: S.e, p_dados: { caracteristicas: { metragem: '80', quartos: 2, elevador: true, animais: { caes: 1, gatos: 1 } }, acesso: 'Portaria 24h' }, p_chave: `im-${randomUUID()}` });
  const neg = await ATD.rpc('salvar_imovel_detalhe', { p_endereco: S.e, p_dados: { caracteristicas: { quartos: '-1' } }, p_chave: `im-${randomUUID()}` });
  assert.equal(neg.error?.message, 'DADOS_INVALIDOS');
  const r = await rpc(ATD, 'perfil_imoveis', { p_cliente: S.c });
  const e = r.imoveis.find((x) => x.id === S.e);
  assert.deepEqual(e.caracteristicas, { metragem: 80, quartos: 2, elevador: true, animais: { caes: 1, gatos: 1 } });
  assert.equal(e.acesso, 'Portaria 24h'); assert.ok(['atendida', 'adicional', 'autorizacao'].includes(e.cobertura)); assert.equal(e.atendimentos, 5);
  const [u] = await sql(`insert into public.enderecos (cliente_id, cep, logradouro, numero, bairro, cidade, uf, uso_unico, ativo, ficticio) values ($1, '30130160', 'Rua Eventual', '1', 'Centro', 'Belo Horizonte', 'MG', true, false, true) returning id`, [S.c]);
  assert.equal((await ATD.rpc('definir_imovel_principal', { p_endereco: u.id })).error?.message, 'CONDICAO_NAO_ATENDIDA');
});

t.teste('limpeza dos dados do teste', async () => {
  await sql('delete from public.atendimentos where pedido_id = $1', [S.p]); await sql('delete from public.pedidos where id = $1', [S.p]);
  const ids = (await sql("select id from public.clientes where ficticio and nome like '%Fictícia%' and (nome like 'Perfil%' or nome = 'Outra Fictícia')")).map((x) => x.id);
  await sql('delete from public.imoveis_detalhe where endereco_id in (select id from public.enderecos where cliente_id = any($1::uuid[]))', [ids]);
  await sql('delete from public.perfil_cliente where cliente_id = any($1::uuid[])', [ids]);
  await sql('delete from public.enderecos where cliente_id = any($1::uuid[])', [ids]);
  await sql('delete from public.clientes where id = any($1::uuid[])', [ids]);
});

await t.fim();
console.log(`# limpeza: ${await limparFicticios({ soEstaExecucao: true })} usuários fictícios removidos`);
await fecharSql();
