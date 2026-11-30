// Fase I contra a HOMOLOGAÇÃO, só fictícios: agendamento pela equipe com a MESMA cotação do autoagendamento (valor
// conferido), Termo pendente até a cliente aceitar pelo link (token só em hash, uso único, novo link invalida o anterior),
// página pública mostra só o necessário, pendências novas do "Precisa de você".
// Uso: bash scripts/cli.sh node22 scripts/testa-interno-homolog.mjs
import { randomUUID } from 'node:crypto';
import { criarSuite, assert } from './lib-teste.mjs';
import { sql, fecharSql, limparFicticios, conta, emailTeste, cpfFicticio, entrar, anonimo, admin, criarUsuario } from './lib-supabase.mjs';

const t = criarSuite('agendamento interno e aceite por link (homologação)');
await limparFicticios();
const ADM = await entrar(await criarUsuario('ai-adm', 'prime_admin'));
const ATD = await entrar(await criarUsuario('ai-atd', 'prime_atendimento'));
const CLI = await entrar(await criarUsuario('ai-cli', 'cliente'));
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



let ENDID;
t.teste('preparo: cliente fictícia com imóvel salvo (pelo autoagendamento)', async () => {
  const p = await pacoteFicticio(2);
  S.cli = (await sql('select cliente_id from public.pedidos where id = $1', [p.id]))[0].cliente_id;
  ENDID = (await sql('select id from public.enderecos where cliente_id = $1 and ativo limit 1', [S.cli]))[0].id;
});
const PED = () => ({ pedido: { segmento: 'residencial', modalidade: 'avulsa', atendimentos: [{ servico: 'residencial', caracteristicas: CAR, duracaoHoras: 4, data: somarDias(D1, 21), horaInicio: '09:00', endereco: { ref: `salvo:${ENDID}` }, localRefeicao: true }] } });

t.teste('cliente e anônimo não criam nem cotam pela equipe', async () => {
  assert.ok((await CLI.rpc('solicitar_interno', { p_cliente: S.cli, p_dados: PED(), p_chave: randomUUID() })).error);
  assert.ok((await anonimo().rpc('cotar_interno', { p_cliente: S.cli, p_dados: PED() })).error);
  assert.ok((await anonimo().rpc('gerar_link_aceite', { p_pedido: S.cli })).error);
});

t.teste('cotação igual à do autoagendamento; sem o valor conferido não cria; cria solicitação com Termo pendente', async () => {
  const cot = await rpc(ATD, 'cotar_interno', { p_cliente: S.cli, p_dados: PED() });
  assert.ok(cot.totalCentavos > 0);
  assert.equal((await ATD.rpc('solicitar_interno', { p_cliente: S.cli, p_dados: PED(), p_chave: randomUUID() })).error?.message, 'CONDICAO_NAO_ATENDIDA');
  const r = await rpc(ATD, 'solicitar_interno', { p_cliente: S.cli, p_dados: { ...PED(), valorEsperadoCentavos: cot.totalCentavos }, p_chave: `si-${randomUUID()}` });
  S.ped = r.pedido.id;
  const [p] = await sql("select status, total_centavos::int t, historico -> 0 ->> 'ator' ator from public.pedidos where id = $1", [S.ped]);
  assert.deepEqual([p.status, p.t, p.ator], ['solicitado', cot.totalCentavos, 'prime']);
  const c = (await rpc(ATD, 'contratos_lista', { p_cliente: S.cli, p: {} })).itens.find((x) => x.pedido_id === S.ped);
  assert.deepEqual([c.situacao, c.origem], ['pendente', 'interno']);
  assert.ok((await rpc(ATD, 'painel_pendencias', {})).itens.some((x) => x.tipo === 'termo_pendente' && x.ref?.pedidoId === S.ped), 'Termo pendente no "Precisa de você"');
});

t.teste('link de aceite: token só em hash; página pública mostra só o necessário; novo link invalida o anterior; uso único', async () => {
  const l1 = await rpc(ATD, 'gerar_link_aceite', { p_pedido: S.ped });
  assert.match(l1.token, /^[0-9a-f]{48}$/);
  assert.equal((await sql('select count(*)::int n from public.aceites_link where token_hash = $1', [l1.token]))[0].n, 0, 'token não fica em texto');
  const l2 = await rpc(ATD, 'gerar_link_aceite', { p_pedido: S.ped });
  assert.equal((await anonimo().rpc('ver_aceite', { p_token: l1.token })).error?.message, 'LINK_INVALIDO', 'o anterior deixou de valer');
  const { data: v, error } = await anonimo().rpc('ver_aceite', { p_token: l2.token });
  assert.ok(!error, error?.message);
  assert.deepEqual(Object.keys(v).sort(), ['datas', 'expiraEm', 'modalidade', 'primeiroNome', 'servico', 'totalCentavos', 'versaoCondicoes', 'versaoLegal'].sort());
  assert.ok(!JSON.stringify(v).includes('Fictícia'), 'só o primeiro nome');
  assert.equal((await anonimo().rpc('aceitar_link', { p_token: l2.token, p_dados: { leuTermos: true, condicoes: 'x', legal: v.versaoLegal } })).error?.message, 'CONDICAO_NAO_ATENDIDA');
  const ok = await anonimo().rpc('aceitar_link', { p_token: l2.token, p_dados: { leuTermos: true, condicoes: v.versaoCondicoes, legal: v.versaoLegal } });
  assert.ok(!ok.error, ok.error?.message);
  assert.equal((await anonimo().rpc('aceitar_link', { p_token: l2.token, p_dados: { leuTermos: true, condicoes: v.versaoCondicoes, legal: v.versaoLegal } })).error?.message, 'LINK_INVALIDO', 'uso único');
  const c = (await rpc(ATD, 'contratos_lista', { p_cliente: S.cli, p: {} })).itens.find((x) => x.pedido_id === S.ped);
  assert.equal(c.situacao, 'aceito');
  assert.ok(!(await rpc(ATD, 'painel_pendencias', {})).itens.some((x) => x.ref?.pedidoId === S.ped && x.tipo === 'termo_pendente'), 'pendência some sozinha');
  assert.equal((await ATD.rpc('gerar_link_aceite', { p_pedido: S.ped })).error?.message, 'CONDICAO_NAO_ATENDIDA', 'já aceito');
});

await t.fim();
console.log(`# limpeza: ${await limparFicticios({ soEstaExecucao: true })} usuários fictícios removidos`);
await fecharSql();
