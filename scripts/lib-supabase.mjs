// Helpers dos testes contra o Supabase de HOMOLOGAÇÃO. Só dados fictícios: e-mails teste-<execução>-*@example.com,
// linhas com ficticio = true. A limpeza só apaga o que tem essas duas marcas. Nunca imprime segredo nem dado real.
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import { lerPrimeEnv } from './gera-ambiente.mjs';

export const ENV = lerPrimeEnv();
/** Relê o ~/.prime-env (outro processo pode ter acrescentado chaves). */
export const lerEnvDeNovo = () => lerPrimeEnv();
export const EXECUCAO = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const DOMINIO_TESTE = 'example.com';
const OPCOES = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

/** Senha que o Auth guarda: HMAC-SHA256(pepper, senha digitada). Ver DECISOES (B2). */
export function senhaDerivada(senha) {
  return createHmac('sha256', ENV.AUTH_PEPPER).update(String(senha), 'utf8').digest('hex');
}

export const admin = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_SECRET_KEY, OPCOES);
export const anonimo = () => createClient(ENV.SUPABASE_URL, ENV.SUPABASE_PUBLISHABLE_KEY, OPCOES);

let pool;
/** SQL direto (service/postgres). Só pra montar e limpar fixture e checar privilégios. */
export async function sql(texto, params = []) {
  if (!pool && ENV.SUPABASE_DB_URL_LOCAL) {
    // banco LOCAL descartável (ensaio de produção, scripts/ensaio-producao-local.mjs): só 127.0.0.1/localhost, sem TLS
    const u = new URL(ENV.SUPABASE_DB_URL_LOCAL);
    if (!['127.0.0.1', 'localhost'].includes(u.hostname)) throw new Error('SUPABASE_DB_URL_LOCAL só aceita 127.0.0.1 ou localhost');
    if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(ENV.SUPABASE_URL || '')) throw new Error('banco local exige SUPABASE_URL local também (nada de Auth remoto com banco local)');
    pool = new pg.Pool({ connectionString: u.toString(), max: 4 });
  }
  if (!pool) {
    const url = new URL('postgresql://aws-0-sa-east-1.pooler.supabase.com:5432/postgres');
    url.username = `postgres.${ENV.SUPABASE_PROJECT_REF}`;
    url.password = encodeURIComponent(ENV.SUPABASE_DB_PASSWORD);
    // TLS validado com a CA raiz pública do Supabase (scripts/certs), nunca rejectUnauthorized: false.
    const ca = readFileSync(new URL('./certs/supabase-root-2021.crt', import.meta.url), 'utf8');
    pool = new pg.Pool({ connectionString: url.toString(), ssl: { ca, rejectUnauthorized: true, servername: url.hostname }, max: 4 });
  }
  return (await pool.query(texto, params)).rows;
}
/** Uma conexão, uma transação; `ator` vira app.ator LOCAL (não vaza pra outras consultas do pool). */
export async function transacao(fn, { ator } = {}) {
  await sql('select 1');
  const c = await pool.connect();
  try {
    await c.query('begin');
    if (ator) await c.query(`select set_config('app.ator', $1, true)`, [ator]);
    const r = await fn((texto, params = []) => c.query(texto, params).then((x) => x.rows));
    await c.query('commit');
    return r;
  } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
}
export async function fecharSql() { if (pool) await pool.end(); pool = undefined; }

export const emailTeste = (rotulo) => `teste-${EXECUCAO}-${rotulo}-${randomUUID().slice(0, 6)}@${DOMINIO_TESTE}`;

/** Gera CPF válido aleatório (fictício). Chance de colidir com a base real é desprezível, e o teste confere antes. */
export function cpfFicticio() {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  for (const n of [9, 10]) {
    const soma = d.reduce((s, x, i) => s + x * (n + 1 - i), 0);
    d.push(((soma * 10) % 11) % 10);
  }
  return d.join('');
}

/**
 * Usuário fictício confirmado, com papel. Devolve { id, email, senha }.
 * Senha já no formato do Auth (derivada), como faz a Edge Function de conta.
 */
export async function criarUsuario(rotulo, papel = 'cliente', senha = `Senha-${randomUUID().slice(0, 8)}`) {
  const email = emailTeste(rotulo);
  const { data, error } = await admin.auth.admin.createUser({
    email, password: senhaDerivada(senha), email_confirm: true, user_metadata: { ficticio: true, execucao: EXECUCAO },
  });
  if (error) throw new Error(`createUser ${rotulo}: ${error.message}`);
  if (papel !== 'cliente') await sql('update public.perfis set papel = $1 where user_id = $2', [papel, data.user.id]);
  return { id: data.user.id, email, senha };
}

/** L1: cliente de teste que "já aceitou" a versão vigente dos termos (o modal de novo aceite tem teste próprio, no Q1). */
export async function aceitarTermos(userId) {
  await sql(`insert into public.aceites_termos (user_id, titular_tipo, titular_id, versao, origem)
    select c.usuario_id, 'cliente', c.id, public.versao_legal(), 'cadastro_cliente' from public.clientes c where c.usuario_id = $1 and c.ficticio
    on conflict do nothing`, [userId]);
}

/**
 * Aborta se algum telefone fictício dos testes existir na base real: celular repetido entre clientes derruba o login
 * por celular da cliente real (a regra recusa celular de mais de um cliente) enquanto o teste roda.
 */
export async function exigirTelefonesLivres(telefones) {
  const t = telefones.map((x) => String(x).replace(/\D/g, ''));
  const [{ n }] = await sql('select count(*)::int n from public.clientes where telefone = any($1) and not ficticio', [t]);
  if (n) throw new Error('telefone fictício dos testes existe na base real: troque as fixtures antes de rodar');
}

/**
 * P7: o limite de solicitações por conta (30 em 24 h) vale pra todo mundo; a bateria de contrato passa disso com a mesma
 * cliente fictícia. Zera só o contador das contas de teste (teste-*@example.com), antes de cada solicitação dos testes.
 */
let zerarLimite = true;
/** Teste que prova o próprio limite desliga o zerador. */
export function manterLimitePedidos(v = true) { zerarLimite = !v; }
export async function zerarLimitePedidosDeTeste() {
  if (!zerarLimite) return;
  await sql(`delete from privado.limites_acao l using auth.users u where l.chave = 'pedido:' || u.id and u.email like $1`, [`teste-%@${DOMINIO_TESTE}`]);
}

/** P7: token de teste da Cloudflare (o homolog usa a chave secreta de teste, que aceita este token). */
export const TOKEN_TESTE_TURNSTILE = 'XXXX.DUMMY.TOKEN.XXXX';
const PROTEGIDAS = ['entrar', 'cadastrar_diarista', 'solicitar', 'cadastrar_v3'];

/** Chama a Edge Function "conta". Devolve { status, corpo }. Ações públicas levam o token de teste (turnstile: null tira). */
export async function conta(acao, dados = {}, token) {
  if (PROTEGIDAS.includes(acao) && !('turnstile' in dados)) dados = { ...dados, turnstile: TOKEN_TESTE_TURNSTILE };
  if (dados.turnstile === null) { dados = { ...dados }; delete dados.turnstile; }
  // limite de entradas do Supabase Auth (por IP, janela de 5 min): a function responde TENTE_DE_NOVO; o teste espera e
  // repete (até ~6 min) em vez de falhar por um limite do serviço externo
  for (let espera = 0; ; espera++) {
    const r = await fetch(`${ENV.SUPABASE_URL}/functions/v1/conta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: ENV.SUPABASE_PUBLISHABLE_KEY, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ acao, ...dados }),
    });
    const corpo = await r.json().catch(() => null);
    if (r.status === 429 && corpo?.erro?.codigo === 'TENTE_DE_NOVO' && espera < 12) { await new Promise((ok) => { setTimeout(ok, 30000); }); continue; }
    return { status: r.status, corpo };
  }
}

/** Cliente supabase-js logado PELA FUNCTION (o hook recusa login direto por senha). */
export let entrar = async ({ email, senha }) => {
  const r = await conta('entrar', { email, senha });
  if (r.status !== 200) throw new Error(`login ${email.split('@')[0]}: ${r.status} ${r.corpo?.erro?.codigo}`);
  const c = anonimo();
  const { error } = await c.auth.setSession(r.corpo.sessao);
  if (error) throw new Error(`setSession: ${error.message}`);
  c.papel = r.corpo.papel; c.token = r.corpo.sessao.access_token;
  return c;
};
export function definirEntrar(fn) { entrar = fn; }

/**
 * Apaga SÓ o que é fictício E desta execução (ou de qualquer execução de teste, sem `soEstaExecucao`):
 * usuários teste-*@example.com com metadado ficticio e as linhas ficticio = true ligadas a eles. Numa transação.
 */
export async function limparFicticios({ soEstaExecucao = false } = {}) {
  const filtroEmail = soEstaExecucao ? `teste-${EXECUCAO}-%@${DOMINIO_TESTE}` : `teste-%@${DOMINIO_TESTE}`;
  const us = (await sql(`select id from auth.users where email like $1 and raw_user_meta_data ->> 'ficticio' = 'true'`, [filtroEmail])).map((x) => x.id);
  const anexosApagar = [];
  await transacao(async (q) => {
    // + fictícias já anonimizadas por um teste de exclusão (L1): ficaram sem usuário, então não saem pelo e-mail
    // só na limpeza completa: anonimizada não tem como ser ligada a uma execução (revisão do GPT: escopo)
    const temAnon = !soEstaExecucao && (await q("select count(*)::int n from information_schema.columns where table_schema = 'public' and table_name = 'clientes' and column_name = 'anonimizado_em'"))[0].n > 0;
    // + fictícias sem acesso (v2: solicitação sem login com e-mail já usado): pelo e-mail de teste desta execução/de testes
    const cli = (await q(`select id from public.clientes where ficticio and (usuario_id = any($1::uuid[]) or (usuario_id is null and email like $2)${temAnon ? ' or (usuario_id is null and anonimizado_em is not null)' : ''})`, [us, filtroEmail])).map((x) => x.id);
    const dia = (await q('select id from public.diaristas where ficticio and usuario_id = any($1::uuid[])', [us])).map((x) => x.id);
    const ped = (await q('select id from public.pedidos where ficticio and cliente_id = any($1::uuid[])', [cli])).map((x) => x.id);
    // Agenda e Escala: Sugerida automática de uma profissional desta limpeza em pedido de fora (ex.: a demonstração), que
    // nunca foi revisada nem comunicada, é desfeita (a rotina põe e tira sem avisar ninguém); o resto continua falhando alto
    await q(`update public.atendimentos set diarista_id = null, designacao_origem = null, escala_sugestao = null, escala_versao = escala_versao + 1
      where diarista_id = any($1::uuid[]) and not (pedido_id = any($2::uuid[])) and designacao_origem = 'sugerida' and escala_estado = 'para_revisar'`, [dia, ped]);
    // diarista fictícia em pedido fora da limpeza (outra execução ou real): não desfaz nada, falha alto
    const [{ fora }] = await q('select count(*)::int fora from public.atendimentos where diarista_id = any($1::uuid[]) and not (pedido_id = any($2::uuid[]))', [dia, ped]);
    if (fora) throw new Error(`limpeza abortada: diarista fictícia em ${fora} diária(s) fora do escopo`);
    const ate = (await q('select id from public.atendimentos where pedido_id = any($1::uuid[])', [ped])).map((x) => x.id);
    await q(`delete from public.eventos where refs ->> 'pedidoId' = any($1::text[]) or refs ->> 'clienteId' = any($3::text[])
      or (refs ->> 'pedidoId' is null and refs ->> 'diaristaId' = any($2::text[]))`, [ped, dia, cli]);
    await q(`delete from public.notificacoes where refs ->> 'pedidoId' = any($1::text[]) or (refs ->> 'pedidoId' is null and refs ->> 'diaristaId' = any($2::text[]))`, [ped, dia]);
    await q('delete from public.avaliacoes where atendimento_id = any($1::uuid[])', [ate]);
    // P4: fotos de ocorrência das diárias fictícias saem do bucket (o registro sai em cascata com a diária)
    if ((await q("select to_regclass('public.ocorrencias') is not null as ok"))[0].ok) {
      const fotos = (await q('select foto_path from public.ocorrencias where atendimento_id = any($1::uuid[]) and foto_path is not null', [ate])).map((x) => x.foto_path);
      if (fotos.length) { const { error } = await admin.storage.from('ocorrencias').remove(fotos); if (error) throw new Error(`storage.remove: ${error.message}`); }
    }
    // P3: hora extra aponta pro pagamento (o recibo não: fica, com o número, e perde o vínculo)
    if ((await q("select to_regclass('public.horas_extras') is not null as ok"))[0].ok) await q('delete from public.horas_extras where atendimento_id = any($1::uuid[])', [ate]);
    // agendamento v3: evidência do aceite, uso de cupom e ticket que apontam pro pedido fictício
    const v3 = (await q("select to_regclass('public.enderecos') is not null as ok"))[0].ok;
    if (v3) {
      await q('delete from public.aceites_solicitacao where pedido_id = any($1::uuid[])', [ped]);
      await q('delete from public.cupons_uso where pedido_id = any($1::uuid[])', [ped]);
      if ((await q("select to_regclass('public.tickets_fluxo') is not null as ok"))[0].ok) await q('delete from public.tickets_fluxo where cliente_id = any($1::uuid[]) or usado_pedido = any($2::uuid[])', [cli, ped]);
    }
    // definitivo 23.3: pedidos de alteração das solicitações fictícias
    if ((await q("select to_regclass('public.pedidos_alteracoes') is not null as ok"))[0].ok) await q('delete from public.pedidos_alteracoes where pedido_id = any($1::uuid[])', [ped]);
    // anexos (fechamento): registros e arquivos das clientes fictícias (o arquivo sai do bucket depois da transação)
    if ((await q("select to_regclass('public.anexos') is not null as ok"))[0].ok) {
      anexosApagar.push(...(await q('select storage_path from public.anexos where cliente_id = any($1::uuid[]) and storage_path is not null', [cli])).map((x) => x.storage_path));
      await q('delete from public.anexos where cliente_id = any($1::uuid[])', [cli]);
    }
    // aceite por link (fase I): links dos pedidos das clientes fictícias
    if ((await q("select to_regclass('public.aceites_link') is not null as ok"))[0].ok) await q('delete from public.aceites_link where pedido_id in (select id from public.pedidos where cliente_id = any($1::uuid[]))', [cli]);
    // contratos (fase H): contratos personalizados das clientes fictícias
    if ((await q("select to_regclass('public.contratos_personalizados') is not null as ok"))[0].ok) await q('delete from public.contratos_personalizados where cliente_id = any($1::uuid[])', [cli]);
    // financeiro (fase G): lançamentos, tratativas, registros e envios das clientes fictícias (antes dos pedidos)
    if ((await q("select to_regclass('public.lancamentos_financeiros') is not null as ok"))[0].ok) {
      await q('delete from public.tratativas_financeiras where cliente_id = any($1::uuid[])', [cli]);
      await q('delete from public.lancamentos_financeiros where cliente_id = any($1::uuid[])', [cli]);
    }
    // pacotes (fase F): gestão e eventos dos pedidos das clientes fictícias (antes dos pedidos)
    if ((await q("select to_regclass('public.pacotes_gestao') is not null as ok"))[0].ok) {
      await q('delete from public.pacotes_gestao where pedido_id in (select id from public.pedidos where cliente_id = any($1::uuid[])) or proximo_pedido_id in (select id from public.pedidos where cliente_id = any($1::uuid[])) or anterior_pedido_id in (select id from public.pedidos where cliente_id = any($1::uuid[]))', [cli]);
      await q('delete from public.pacotes_eventos where pedido_id in (select id from public.pedidos where cliente_id = any($1::uuid[]))', [cli]);
    }
    // clientes (fase D): alertas e restrições das clientes fictícias
    if ((await q("select to_regclass('public.alertas_cliente') is not null as ok"))[0].ok) await q('delete from public.alertas_cliente where cliente_id = any($1::uuid[])', [cli]);
    // definitivo 22: rascunhos das clientes fictícias (antes dos pedidos: pedido_id aponta pra eles)
    if ((await q("select to_regclass('public.rascunhos_agendamento') is not null as ok"))[0].ok) await q('delete from public.rascunhos_agendamento where cliente_id = any($1::uuid[]) or pedido_id = any($2::uuid[])', [cli, ped]);
    // definitivo 3.2: autorizações de CEP das clientes fictícias (antes dos pedidos: usado_pedido aponta pra eles)
    if ((await q("select to_regclass('public.autorizacoes_cep') is not null as ok"))[0].ok) await q('delete from public.autorizacoes_cep where cliente_id = any($1::uuid[]) or usado_pedido = any($2::uuid[])', [cli, ped]);
    // rodada 30/11 (item 10): adicionais de alimentação das diárias e profissionais fictícias (antes das diárias e das profissionais)
    if ((await q("select to_regclass('public.adicionais_alimentacao') is not null as ok"))[0].ok) await q('delete from public.adicionais_alimentacao where atendimento_id in (select id from public.atendimentos where pedido_id = any($1::uuid[])) or diarista_id = any($2::uuid[])', [ped, dia]);
    // rodada 30/11 (item 6): recebimentos parciais das cobranças fictícias (antes das cobranças)
    if ((await q("select to_regclass('public.recebimentos_parciais') is not null as ok"))[0].ok) await q('delete from public.recebimentos_parciais where pagamento_id in (select id from public.pagamentos where pedido_id = any($1::uuid[]))', [ped]);
    await q('delete from public.pagamentos where pedido_id = any($1::uuid[])', [ped]);
    await q('delete from public.atendimentos where pedido_id = any($1::uuid[])', [ped]);
    await q('delete from public.pedidos where id = any($1::uuid[])', [ped]);
    // arquivos do bucket privado dos cadastros fictícios (o registro sai junto, abaixo)
    const docs = await q('select storage_path from public.documentos where diarista_id = any($1::uuid[])', [dia]);
    if (docs.length) { const { error } = await admin.storage.from('documentos-diaristas').remove(docs.map((x) => x.storage_path)); if (error) throw new Error(`storage.remove: ${error.message}`); }
    await q('delete from public.documentos where diarista_id = any($1::uuid[])', [dia]);
    // AUT: execuções (e mensagens, em cascata) e limites ligados às entidades fictícias do escopo
    if ((await q("select to_regclass('public.automacao_execucoes') is not null as ok"))[0].ok) {
      const alvos = [...cli, ...dia, ...ped].map(String);
      await q(`delete from public.automacao_execucoes where contexto ->> 'pedidoId' = any($1::text[]) or contexto ->> 'clienteId' = any($1::text[])
        or contexto ->> 'diaristaId' = any($1::text[]) or titular_id::text = any($1::text[])`, [alvos]);
      await q('delete from public.automacao_limites where titular_id::text = any($1::text[])', [alvos]);
    }
    // L1: aceite, consentimento e pedidos do titular dos cadastros fictícios (a tabela existe depois da migration 20260928110000)
    const titulares = [...cli, ...dia].map(String);
    if ((await q("select to_regclass('public.aceites_termos') is not null as ok"))[0].ok) {
      for (const t of ['aceites_termos', 'consentimentos', 'pedidos_titular']) await q(`delete from public.${t} where titular_id::text = any($1::text[])`, [titulares]);
    }
    // P5: repasse fechado de profissional fictícia (a trava deixa só a limpeza de teste apagar)
    if ((await q("select to_regclass('public.repasses') is not null as ok"))[0].ok) await q('delete from public.repasses where diarista_id = any($1::uuid[])', [dia]);
    // painel v2: stand-by e adiantamento/reembolso das profissionais fictícias
    if ((await q("select to_regclass('public.standby_decisoes') is not null as ok"))[0].ok) {
      await q('delete from public.standby_decisoes where diarista_id = any($1::uuid[])', [dia]);
      await q('delete from public.solicitacoes_profissional where diarista_id = any($1::uuid[]) or atendimento_id = any($2::uuid[])', [dia, ate]);
    }
    await q('delete from public.diaristas where id = any($1::uuid[])', [dia]);
    if (v3) {
      await q('update public.enderecos set substituido_por = null where cliente_id = any($1::uuid[])', [cli]);
      await q('delete from public.enderecos where cliente_id = any($1::uuid[])', [cli]);
      await q('delete from public.condicoes_comerciais where cliente_id = any($1::uuid[])', [cli]);
      await q('delete from public.faturamento_empresarial where cliente_id = any($1::uuid[])', [cli]);
    }
    await q('delete from public.clientes where id = any($1::uuid[])', [cli]);
    await q('delete from public.acessos where user_id = any($1::uuid[]) or email like $2', [us, filtroEmail]);
    // idempotência das chamadas fictícias: chave com o escopo do ator (cliente:<id>/diarista:<id>) ou resultado citando pedido/cliente/diarista fictício
    const ids = [...cli, ...dia, ...ped, ...us].map(String);
    if (ids.length) await q(`delete from public.idempotencia where exists (select 1 from unnest($1::text[]) i where chave like '%' || i || '%' or resultado::text like '%' || i || '%')`, [ids]);
  }, { ator: 'limpeza_teste' });
  if (anexosApagar.length) await admin.storage.from('anexos').remove(anexosApagar).catch(() => {});
  for (const id of us) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) throw new Error(`deleteUser: ${error.message}`);
  }
  return us.length;
}
