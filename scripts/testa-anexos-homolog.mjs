// Fechamento item 1, contra a HOMOLOGAÇÃO (só fictícios): anexos (fotos da reclamação, PDF do contrato, arquivo da NF,
// comprovante) pela function documentos. Segurança: anônimo e outra cliente não enviam nem baixam; arquivo com extensão
// ou tipo trocado é recusado pelos BYTES; PDF na reclamação e foto no contrato recusados; acima de 5 MB recusado; cota de
// 5 fotos; a cliente só vê o que ela mesma enviou; caminho no bucket nunca usa o nome original; bucket
// privado (sem URL assinada, nada). Uso: bash scripts/cli.sh node22 scripts/testa-anexos-homolog.mjs
import { randomUUID } from 'node:crypto';
import { criarSuite, assert } from './lib-teste.mjs';
import { sql, fecharSql, limparFicticios, emailTeste, cpfFicticio, entrar, criarUsuario, admin, ENV } from './lib-supabase.mjs';

const t = criarSuite('anexos (homologação)');
await limparFicticios();
const ADM = await entrar(await criarUsuario('ax-adm', 'prime_admin'));
const ATD = await entrar(await criarUsuario('ax-atd', 'prime_atendimento'));
const ua = await criarUsuario('ax-cli-a', 'cliente'); const ub = await criarUsuario('ax-cli-b', 'cliente');
const A = await entrar(ua); const B = await entrar(ub);
const tel = () => `319${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const cliente = async (u) => (await sql(`insert into public.clientes (usuario_id, tipo, nome, telefone, email, tipo_documento, documento, origem, ficticio)
  values ($1, 'residencial', 'Anexo Fictícia', $2, $3, 'cpf', $4, 'site', true) on conflict (usuario_id) do update set ficticio = true returning id`, [u.id, tel(), u.email, cpfFicticio()]))[0].id;
const S = {};
const JPG = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 2000 }, (_, i) => i % 251), 0xff, 0xd9]);
const PNG = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 500 }, (_, i) => i % 7)]);
const PDF = () => new TextEncoder().encode('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
async function enviar(quem, contexto, refId, bytes, tipo, nome = 'minha foto/../../etc.jpg') {
  const form = new FormData();
  form.append('contexto', contexto); form.append('refId', refId); form.append('arquivo', new Blob([bytes], { type: tipo }), nome);
  const r = await fetch(`${ENV.SUPABASE_URL}/functions/v1/documentos?acao=anexo`, { method: 'POST', body: form,
    headers: { apikey: ENV.SUPABASE_PUBLISHABLE_KEY, ...(quem ? { Authorization: `Bearer ${quem.token}` } : {}) } });
  return { status: r.status, corpo: await r.json().catch(() => null) };
}
async function abrir(quem, anexoId) {
  const r = await fetch(`${ENV.SUPABASE_URL}/functions/v1/documentos`, { method: 'POST', body: JSON.stringify({ acao: 'abrir_anexo', anexoId }),
    headers: { 'Content-Type': 'application/json', apikey: ENV.SUPABASE_PUBLISHABLE_KEY, ...(quem ? { Authorization: `Bearer ${quem.token}` } : {}) } });
  return { status: r.status, corpo: await r.json().catch(() => null) };
}

t.teste('preparo: cliente A com diária, reclamação, contrato personalizado e cobrança; cliente B à parte', async () => {
  S.a = await cliente(ua); S.b = await cliente(ub);
  const [p] = await sql(`insert into public.pedidos (cliente_id, status, pacote, total_centavos, ficticio) values ($1, 'confirmado', '{"tipoServico":"residencial"}', 17500, true) returning id`, [S.a]);
  S.ped = p.id;
  const [at] = await sql(`insert into public.atendimentos (pedido_id, sequencia, data, hora_inicio, duracao_minutos, valor_dia_centavos, status) values ($1, 1, current_date - 1, '08:00', 240, 17500, 'finalizado') returning id`, [p.id]);
  S.oc = (await sql(`insert into public.ocorrencias (atendimento_id, cliente_id, tipo, descricao) values ($1, $2, 'outro', 'Relato fictício para teste de anexo') returning id`, [at.id, S.a]))[0].id;
  S.pag = (await sql(`insert into public.pagamentos (pedido_id, parcela, valor_centavos, metodo, status, vence_em, pix_txid) values ($1, 'integral', 17500, 'pix', 'pendente', current_date + 1, $2) returning id`, [p.id, `AX${randomUUID().replace(/-/g, '').slice(0, 20)}`]))[0].id;
  S.ct = (await sql(`insert into public.contratos_personalizados (cliente_id, titulo) values ($1, 'Contrato fictício') returning id`, [S.a]))[0].id;
});

t.teste('reclamação: a cliente dona envia foto; outra cliente e anônimo não; o caminho não usa o nome original', async () => {
  const r = await enviar(A, 'reclamacao', S.oc, JPG(), 'image/jpeg');
  assert.equal(r.status, 200, JSON.stringify(r.corpo)); S.fotoA = r.corpo.id;
  const [x] = await sql('select storage_path, visivel_cliente, enviado_por_tipo, situacao from public.anexos where id = $1', [S.fotoA]);
  assert.match(x.storage_path, new RegExp(`^reclamacao/${S.a}/[0-9a-f-]{36}\\.jpg$`)); assert.ok(!x.storage_path.includes('minha'));
  assert.deepEqual([x.visivel_cliente, x.enviado_por_tipo, x.situacao], [true, 'cliente', 'ativo']);
  assert.notEqual((await enviar(B, 'reclamacao', S.oc, JPG(), 'image/jpeg')).status, 200, 'outra cliente');
  assert.equal((await enviar(null, 'reclamacao', S.oc, JPG(), 'image/jpeg')).status, 401, 'anônimo');
});

t.teste('tipo pelos bytes: PDF com nome e tipo de foto, PNG declarado como JPEG, PDF na reclamação, foto no contrato e acima de 5 MB: recusados', async () => {
  const pdfComoJpg = await enviar(A, 'reclamacao', S.oc, PDF(), 'image/jpeg', 'foto.jpg');
  assert.equal(pdfComoJpg.status, 400); assert.match(pdfComoJpg.corpo.erro.mensagem, /não confere com o formato/);
  assert.equal((await enviar(A, 'reclamacao', S.oc, PNG(), 'image/jpeg')).status, 400);
  assert.equal((await enviar(A, 'reclamacao', S.oc, PDF(), 'application/pdf')).status, 400, 'PDF na reclamação');
  assert.equal((await enviar(ADM, 'contrato', S.ct, JPG(), 'image/jpeg')).status, 400, 'foto no contrato');
  const grande = new Uint8Array(5 * 1024 * 1024 + 200 * 1024); grande.set([0xff, 0xd8, 0xff, 0xe0]);
  const [{ n0 }] = await sql('select count(*)::int n0 from public.anexos where ref_id = $1', [S.oc]);
  assert.notEqual((await enviar(A, 'reclamacao', S.oc, grande, 'image/jpeg')).status, 200, 'acima de 5 MB');
  const [{ n1 }] = await sql('select count(*)::int n1 from public.anexos where ref_id = $1', [S.oc]);
  assert.equal(n1, n0, 'nada gravado');
});

t.teste('baixar: a dona abre a foto dela por URL assinada curta; outra cliente e anônimo não; o bucket é privado', async () => {
  const r = await abrir(A, S.fotoA);
  assert.equal(r.status, 200); assert.ok(r.corpo.validadeSegundos <= 120);
  // no Supabase local a URL assinada vem com o host interno do Docker: troca pelo endereço público do ambiente
  const assinada = new URL(r.corpo.url); const base = new URL(ENV.SUPABASE_URL);
  if (assinada.host !== base.host) { assinada.protocol = base.protocol; assinada.host = base.host; }
  assert.equal((await fetch(assinada)).status, 200);
  assert.equal((await abrir(B, S.fotoA)).status, 404, 'outra cliente');
  assert.equal((await abrir(null, S.fotoA)).status, 401, 'anônimo');
  const [{ storage_path: path }] = await sql('select storage_path from public.anexos where id = $1', [S.fotoA]);
  const pub = await fetch(`${ENV.SUPABASE_URL}/storage/v1/object/public/anexos/${path}`);
  assert.notEqual(pub.status, 200, 'sem URL pública');
  const comAnon = await fetch(`${ENV.SUPABASE_URL}/storage/v1/object/anexos/${path}`, { headers: { apikey: ENV.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${A.token}` } });
  assert.notEqual(comAnon.status, 200, 'nem a dona lê direto do bucket (só pela URL assinada)');
});

t.teste('cliente só vê o que ela mesma enviou: evidência da equipe, comprovante, NF e contrato não aparecem nem abrem; contrato só administração envia', async () => {
  const ev = await enviar(ATD, 'reclamacao', S.oc, JPG(), 'image/jpeg'); assert.equal(ev.status, 200, JSON.stringify(ev.corpo));
  const comp = await enviar(ATD, 'comprovante', S.pag, PDF(), 'application/pdf'); assert.equal(comp.status, 200);
  const nf = await enviar(ATD, 'nf', S.ped, PDF(), 'application/pdf'); assert.equal(nf.status, 200);
  const negado = await enviar(ATD, 'contrato', S.ct, PDF(), 'application/pdf');
  assert.equal(negado.corpo?.erro?.codigo, 'ATOR_SEM_PERMISSAO', 'atendimento não envia contrato');
  const ct = await enviar(ADM, 'contrato', S.ct, PDF(), 'application/pdf'); assert.equal(ct.status, 200);
  const doA = async (contexto, ref) => (await A.rpc('anexos_de', { p_contexto: contexto, p_ref: ref })).data.map((x) => x.id);
  assert.deepEqual(await doA('reclamacao', S.oc), [S.fotoA], 'só a foto que ela mandou');
  assert.deepEqual(await doA('comprovante', S.pag), []);
  assert.deepEqual(await doA('nf', S.ped), []); assert.deepEqual(await doA('contrato', S.ct), []);
  assert.equal((await abrir(A, ev.corpo.id)).status, 404, 'evidência interna');
  assert.equal((await abrir(A, comp.corpo.id)).status, 404, 'comprovante');
  assert.equal((await abrir(A, ct.corpo.id)).status, 404, 'contrato: só a equipe abre');
  assert.equal((await abrir(A, nf.corpo.id)).status, 404, 'NF: só a equipe abre');
  assert.equal((await abrir(B, ct.corpo.id)).status, 404, 'outra cliente');
  assert.deepEqual((await B.rpc('anexos_de', { p_contexto: 'nf', p_ref: S.ped })).data, [], 'outra cliente não lista');
  assert.equal((await ATD.rpc('anexos_de', { p_contexto: 'reclamacao', p_ref: S.oc })).data.length, 2, 'equipe vê as duas');
});

t.teste('revisão do Codex: duas reservas ao mesmo tempo não passam da cota; reserva parada não prende a cota', async () => {
  const [at] = await sql('select atendimento_id id from public.ocorrencias where id = $1', [S.oc]);
  const oc2 = (await sql(`insert into public.ocorrencias (atendimento_id, cliente_id, tipo, descricao) values ($1, $2, 'outro', 'Segundo relato fictício para a cota') returning id`, [at.id, S.a]))[0].id;
  for (let i = 0; i < 4; i++) assert.equal((await enviar(A, 'reclamacao', oc2, JPG(), 'image/jpeg')).status, 200);
  const rs = await Promise.all([enviar(A, 'reclamacao', oc2, JPG(), 'image/jpeg'), enviar(A, 'reclamacao', oc2, JPG(), 'image/jpeg')]);
  assert.equal(rs.filter((r) => r.status === 200).length, 1, 'só uma das duas entra');
  await sql("update public.anexos set situacao = 'reservado', criado_em = now() - interval '11 minutes' where id = (select id from public.anexos where ref_id = $1 and situacao = 'ativo' order by criado_em desc limit 1)", [oc2]);
  assert.equal((await enviar(A, 'reclamacao', oc2, JPG(), 'image/jpeg')).status, 200, 'reserva parada há 11 min não conta');
});

t.teste('revisão do Codex: reserva vencida não confirma depois que a vaga foi ocupada; remover só a administração', async () => {
  const [v] = await sql(`insert into public.anexos (contexto, ref_id, cliente_id, mime, tamanho, enviado_por_tipo, visivel_cliente, situacao, criado_em)
    values ('reclamacao', $1, $2, 'image/jpeg', 10, 'cliente', true, 'reservado', now() - interval '11 minutes') returning id`, [S.oc, S.a]);
  await assert.rejects(sql('select public.confirmar_anexo($1)', [v.id]), /CONDICAO_NAO_ATENDIDA/);
  assert.equal((await sql('select situacao from public.anexos where id = $1', [v.id]))[0].situacao, 'reservado');
  const vencida = (await sql("select id from public.anexos_reservas_vencidas(100) where id = $1", [v.id])).length;
  assert.equal(vencida, 0, 'com 11 min ainda não é limpa (só depois de 1 hora)');
  await sql("update public.anexos set criado_em = now() - interval '2 hours' where id = $1", [v.id]);
  assert.equal((await sql('select id from public.anexos_reservas_vencidas(100) where id = $1', [v.id])).length, 1, 'com 2 horas entra na limpeza da retenção');
  await sql('select public.cancelar_reserva_anexo($1)', [v.id]);
  const remover = async (quem) => (await fetch(`${ENV.SUPABASE_URL}/functions/v1/documentos`, { method: 'POST', body: JSON.stringify({ acao: 'remover_anexo', anexoId: S.fotoA }),
    headers: { 'Content-Type': 'application/json', apikey: ENV.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${quem.token}` } })).status;
  assert.notEqual(await remover(A), 200, 'a cliente não remove'); assert.notEqual(await remover(ATD), 200, 'o atendimento não remove');
  assert.equal((await sql('select situacao from public.anexos where id = $1', [S.fotoA]))[0].situacao, 'ativo');
});

t.teste('cota: até 5 fotos da cliente por reclamação; a 6ª é recusada', async () => {
  for (let i = 0; i < 4; i++) assert.equal((await enviar(A, 'reclamacao', S.oc, JPG(), 'image/jpeg')).status, 200);
  const sexta = await enviar(A, 'reclamacao', S.oc, JPG(), 'image/jpeg');
  assert.notEqual(sexta.status, 200); assert.match(JSON.stringify(sexta.corpo), /5 fotos/);
  const [{ n }] = await sql("select count(*)::int n from public.anexos where ref_id = $1 and enviado_por_tipo = 'cliente' and situacao = 'ativo'", [S.oc]);
  assert.equal(n, 5);
});

await t.fim();
console.log(`# limpeza: ${await limparFicticios({ soEstaExecucao: true })} usuários fictícios removidos`);
await fecharSql();
