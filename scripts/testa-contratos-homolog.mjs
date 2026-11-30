// Abas Contratos e Reclamações do perfil (fase H) contra a HOMOLOGAÇÃO, só fictícios: um Termo por contratação (aceito
// pelo autoagendamento; renovação fica pendente), contrato personalizado só da administração, evidências; reclamação interna
// com recebimento separado do registro, notas internas FORA do histórico que a cliente vê, encerramento com resultado e
// resolução independentes, nada financeiro automático. Uso: bash scripts/cli.sh node22 scripts/testa-contratos-homolog.mjs
import { randomUUID } from 'node:crypto';
import { criarSuite, assert } from './lib-teste.mjs';
import { sql, fecharSql, limparFicticios, conta, emailTeste, cpfFicticio, entrar, anonimo, admin, criarUsuario } from './lib-supabase.mjs';

const t = criarSuite('contratos e reclamações (homologação)');
await limparFicticios();
const ADM = await entrar(await criarUsuario('ch-adm', 'prime_admin'));
const ATD = await entrar(await criarUsuario('ch-atd', 'prime_atendimento'));
const CLI = await entrar(await criarUsuario('ch-cli', 'cliente'));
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



t.teste('preparo: pacote pelo autoagendamento (com aceite) e a renovação (sem aceite)', async () => {
  S.p = await pacoteFicticio(3);
  S.cli = (await sql('select cliente_id from public.pedidos where id = $1', [S.p.id]))[0].cliente_id;
  await rpc(ATD, 'confirmar_disponibilidade', { p_id: S.p.id, p_dados: {}, p_chave: `cd-${randomUUID()}` });
  S.ren = (await rpc(ATD, 'gerar_renovacao', { p_id: S.p.id, p_dados: {}, p_chave: `rn-${randomUUID()}` })).id;
});

t.teste('cliente e anônimo fora', async () => {
  for (const [n, a] of [['contratos_lista', { p_cliente: S.cli, p: {} }], ['reclamacoes_lista', { p_cliente: S.cli, p: {} }], ['evidencias_aceite', { p_id: S.p.id }]]) {
    assert.ok((await CLI.rpc(n, a)).error, `cliente: ${n}`); assert.ok((await anonimo().rpc(n, a)).error, `anônimo: ${n}`);
  }
});

t.teste('12: Termo aceito no autoagendamento; renovação pede aceite novo; evidências com versão e hash', async () => {
  const r = await rpc(ATD, 'contratos_lista', { p_cliente: S.cli, p: {} });
  const a = r.itens.find((x) => x.pedido_id === S.p.id); const b = r.itens.find((x) => x.pedido_id === S.ren);
  assert.equal(a.situacao, 'aceito'); assert.equal(a.origem, 'autoagendamento'); assert.ok(a.versao); assert.match(a.vinculo, /^PCT-/);
  assert.equal(b.situacao, 'pendente'); assert.equal(b.origem, 'interno');
  assert.deepEqual([r.contagem.aceitos, r.contagem.pendentes], [1, 1]);
  assert.equal((await rpc(ATD, 'contratos_lista', { p_cliente: S.cli, p: { situacao: 'pendentes' } })).itens.length, 1);
  const e = await rpc(ATD, 'evidencias_aceite', { p_id: S.p.id });
  assert.equal(e.tipo, 'termo'); assert.match(e.hash, /^[0-9a-f]{64}$/); assert.ok(e.versaoCondicoes);
});

t.teste('12.3: contrato personalizado só da administração; envio e aceite externo com evidência; vínculo de outra cliente barrado', async () => {
  assert.equal((await ATD.rpc('salvar_contrato_personalizado', { p_cliente: S.cli, p_dados: { titulo: 'Acordo especial' }, p_chave: randomUUID() })).error?.message, 'ATOR_SEM_PERMISSAO');
  const outro = await pacoteFicticio(2);
  assert.equal((await ADM.rpc('salvar_contrato_personalizado', { p_cliente: S.cli, p_dados: { titulo: 'Acordo especial', pedidoId: outro.id }, p_chave: randomUUID() })).error?.message, 'DADOS_INVALIDOS');
  const c = await rpc(ADM, 'salvar_contrato_personalizado', { p_cliente: S.cli, p_dados: { titulo: 'Acordo especial de horário', pedidoId: S.p.id, relacao: 'complementa', vigenciaInicio: HOJE }, p_chave: `cp-${randomUUID()}` });
  await rpc(ATD, 'acao_contrato_personalizado', { p_id: c.id, p_dados: { acao: 'registrar_envio', canal: 'email' }, p_chave: `ac-${randomUUID()}` });
  assert.equal((await ADM.rpc('acao_contrato_personalizado', { p_id: c.id, p_dados: { acao: 'registrar_aceite_externo', evidencia: 'ok' }, p_chave: randomUUID() })).error?.message, 'DADOS_INVALIDOS');
  await rpc(ADM, 'acao_contrato_personalizado', { p_id: c.id, p_dados: { acao: 'registrar_aceite_externo', evidencia: 'Assinado em papel e digitalizado' }, p_chave: `ac-${randomUUID()}` });
  const r = await rpc(ATD, 'contratos_lista', { p_cliente: S.cli, p: { tipo: 'personalizado' } });
  assert.equal(r.itens[0].situacao, 'aceito'); assert.equal(r.itens[0].origem, 'interno');
  assert.equal((await rpc(ATD, 'evidencias_aceite', { p_id: c.id })).evidencias.descricao, 'Assinado em papel e digitalizado');
});

t.teste('13: reclamação interna com recebimento separado; notas internas não vão pro histórico da cliente; encerrar com resultado e resolução', async () => {
  const [a] = await sql('select id from public.atendimentos where pedido_id = $1 order by sequencia limit 1', [S.p.id]);
  assert.equal((await ATD.rpc('registrar_reclamacao', { p_cliente: S.cli, p_dados: { atendimentoId: a.id, motivo: 'qualidade', descricao: 'Ficou sujeira no box do banheiro.' }, p_chave: randomUUID() })).error?.message, 'DADOS_INVALIDOS', 'recebimento obrigatório');
  const rec = new Date(Date.now() - 3 * 3600000).toISOString();
  const o = await rpc(ATD, 'registrar_reclamacao', { p_cliente: S.cli, p_dados: { atendimentoId: a.id, motivo: 'qualidade', descricao: 'Ficou sujeira no box do banheiro.', canal: 'whatsapp', recebidoEm: rec }, p_chave: `rr-${randomUUID()}` });
  await rpc(ATD, 'acao_reclamacao', { p_id: o.id, p_dados: { acao: 'analisar' }, p_chave: `ar-${randomUUID()}` });
  await rpc(ATD, 'acao_reclamacao', { p_id: o.id, p_dados: { acao: 'apuracao', texto: 'APURACAO-SECRETA: a profissional saiu mais cedo.' }, p_chave: `ar-${randomUUID()}` });
  await rpc(ATD, 'acao_reclamacao', { p_id: o.id, p_dados: { acao: 'tratativa', texto: 'NOTA-INTERNA: oferecer retorno.' }, p_chave: `ar-${randomUUID()}` });
  await rpc(ATD, 'acao_reclamacao', { p_id: o.id, p_dados: { acao: 'encerrar', resultado: 'procedente', resolucao: 'resolvida', conclusao: 'CONCLUSAO-INTERNA', respostaOficial: 'Agendamos um retorno sem custo.' }, p_chave: `ar-${randomUUID()}` });
  const l = await rpc(ATD, 'reclamacoes_lista', { p_cliente: S.cli, p: {} });
  const x = l.itens.find((y) => y.id === o.id);
  assert.equal(x.situacao, 'encerrada'); assert.deepEqual([x.resultado, x.resolucao], ['procedente', 'resolvida']); assert.equal(x.origem, 'interno');
  assert.equal(new Date(x.recebidoEm).toISOString(), rec); assert.notEqual(x.registradoEm, x.recebidoEm);
  assert.deepEqual([l.contagem.todas, l.contagem.encerrada], [1, 1]);
  const [h] = await sql('select historico::text h from public.ocorrencias where id = $1', [o.id]);
  for (const segredo of ['APURACAO-SECRETA', 'NOTA-INTERNA', 'CONCLUSAO-INTERNA']) assert.ok(!h.h.includes(segredo), `${segredo} vazou pro histórico da cliente`);
  assert.ok(h.h.includes('Agendamos um retorno sem custo.'), 'resposta oficial vai pra cliente');
  const [{ n }] = await sql('select count(*)::int n from public.lancamentos_financeiros where cliente_id = $1', [S.cli]);
  assert.equal(n, 0, 'nada financeiro automático');
  assert.equal((await ATD.rpc('acao_reclamacao', { p_id: o.id, p_dados: { acao: 'tratativa', texto: 'depois' }, p_chave: randomUUID() })).error?.message, 'CONDICAO_NAO_ATENDIDA');
});

await t.fim();
console.log(`# limpeza: ${await limparFicticios({ soEstaExecucao: true })} usuários fictícios removidos`);
await fecharSql();
