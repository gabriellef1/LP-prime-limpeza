// Rodada 30/11/2026, itens 3 (LGPD, resposta 1) e 4 (Não prospectar, resposta 2), contra a HOMOLOGAÇÃO (só fictícios).
// 3: paridade da situação do prazo (src/domain/prazos-valores.js x privado.lgpd_situacao_prazo) com prazo por tipo;
//    pendência no "Precisa de você" do aviso em diante (vencido urgente); a lista usa o prazo do tipo.
// 4: o atendimento aplica e retira "Não prospectar" (motivo opcional), o histórico traz quem e quando; cliente não consegue.
// Uso: bash scripts/cli.sh node22 scripts/testa-lgpd-prospectar-homolog.mjs
import { criarSuite, assert } from './lib-teste.mjs';
import { sql, fecharSql, limparFicticios, entrar, criarUsuario, emailTeste, cpfFicticio } from './lib-supabase.mjs';
import { PRAZOS_PADRAO, situacaoPrazoLgpd } from '../src/domain/prazos-valores.js';

const t = criarSuite('LGPD e Não prospectar (homologação)');
await limparFicticios();
const padroes = () => sql(`update public.config_clientes set valor = (valor - 'porTipo') || '{"diasPrazo": 15, "diasAviso": 3}' where chave = 'lgpd'`);
await padroes();
const ADM = await entrar(await criarUsuario('lp-adm', 'prime_admin'));
const ATD = await entrar(await criarUsuario('lp-atd', 'prime_atendimento'));
const ucli = await criarUsuario('lp-cli', 'cliente'); const CLI = await entrar(ucli);
const tel = () => `319${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const novaCliente = async (rot) => (await sql(`insert into public.clientes (tipo, nome, telefone, email, tipo_documento, documento, origem, ficticio)
  values ('residencial', $1, $2, $3, 'cpf', $4, 'site', true) returning id`, [`${rot} Fictícia`, tel(), emailTeste(rot), cpfFicticio()]))[0].id;
const titulares = [];
const pedido = async (cliente, tipo, diasAtras) => {
  const [r] = await sql(`insert into public.pedidos_titular (titular_tipo, titular_id, tipo, estado, criado_em) values ('cliente', $1, $2, 'aberto', now() - make_interval(hours => $3)) returning id`, [cliente, tipo, Math.round(diasAtras * 24)]);
  titulares.push(r.id); return r.id;
};

t.teste('paridade da situação do prazo (com prazo por tipo): JS e banco iguais', async () => {
  await ADM.rpc('salvar_prazo_valor', { p_chave: 'lgpd.porTipo.exclusao', p_valor: 10 });
  const cfg = (await ADM.rpc('prazos_valores')).data.valores;
  assert.equal(cfg['lgpd.porTipo.exclusao'], 10);
  const agora = new Date().toISOString();
  for (const tipo of ['acesso', 'exclusao']) {
    for (const dias of [0, 5, 6.9, 7.1, 9, 11.5, 12.1, 13, 14.9, 15.1, 20]) {
      for (const concluido of [false, true]) {
        const recebido = new Date(Date.parse(agora) - dias * 86400000).toISOString();
        const js = situacaoPrazoLgpd({ recebidoEm: recebido, tipo, concluido }, agora, cfg);
        const [{ s }] = await sql('select privado.lgpd_situacao_prazo($1::timestamptz, $2, $3, $4::timestamptz) s', [recebido, tipo, concluido, agora]);
        assert.equal(s, js, `${tipo}, ${dias} dias, concluido=${concluido}`);
      }
    }
  }
});

t.teste('pendência no Precisa de você do aviso em diante; vencido é urgente; a lista usa o prazo do tipo', async () => {
  const a = await novaCliente('lgpd-a'); const b = await novaCliente('lgpd-b'); const c = await novaCliente('lgpd-c');
  const perto = await pedido(a, 'acesso', 13);      // 15 dias: vence em 2 (dentro do aviso de 3)
  const vencido = await pedido(b, 'exclusao', 11); // exclusão em 10 dias: venceu
  const longe = await pedido(c, 'acesso', 5);
  const itens = (await ATD.rpc('painel_pendencias')).data.itens.filter((x) => x.tipo === 'lgpd_prazo');
  const por = Object.fromEntries(itens.map((x) => [x.ref.pedidoTitularId, x]));
  assert.ok(por[perto] && por[perto].urgente === false && /vence em/.test(por[perto].sub), JSON.stringify(por[perto]));
  assert.ok(por[vencido] && por[vencido].urgente === true && /Exclusão dos dados · venceu em/.test(por[vencido].sub));
  assert.equal(por[longe], undefined, 'fora do aviso não vira pendência');
  assert.equal(por[perto].categoria, 'lgpd');
  const l = (await ATD.rpc('lgpd_lista', { p: {} })).data.itens;
  assert.equal(l.find((x) => x.id === vencido).prazoDias, 10);
  assert.equal(l.find((x) => x.id === vencido).prazo, 'vencido');
  assert.equal(l.find((x) => x.id === perto).prazo, 'proximo');
});

t.teste('Não prospectar: o atendimento aplica (motivo opcional) e retira; o histórico traz quem e quando; cliente não consegue', async () => {
  const c = await novaCliente('np');
  const ap = await ATD.rpc('definir_alerta_cliente', { p_cliente: c, p_dados: { tipo: 'nao_prospectar' }, p_chave: `np-${Date.now()}` });
  assert.equal(ap.error, null, ap.error?.message);
  assert.equal(ap.data.motivo, 'Motivo não informado');
  const re = await ATD.rpc('retirar_alerta_cliente', { p_id: ap.data.id, p_dados: { motivo: 'Cliente pediu de novo' }, p_chave: `npr-${Date.now()}` });
  assert.equal(re.error, null, re.error?.message);
  const h = (await ADM.rpc('alertas_do_cliente', { p_cliente: c })).data.find((x) => x.id === ap.data.id);
  assert.ok(h.criadoPor && h.retiradoPor && h.criadoEm && h.retiradoEm, JSON.stringify(h));
  assert.equal(h.retiradoMotivo, 'Cliente pediu de novo');
  const neg = await CLI.rpc('definir_alerta_cliente', { p_cliente: c, p_dados: { tipo: 'nao_prospectar' }, p_chave: `npc-${Date.now()}` });
  assert.match(neg.error?.message || '', /ATOR_SEM_PERMISSAO/);
  const ap2 = await ADM.rpc('definir_alerta_cliente', { p_cliente: c, p_dados: { tipo: 'nao_prospectar', motivo: 'Pediu pra não receber oferta' }, p_chave: `np2-${Date.now()}` });
  assert.equal(ap2.error, null);
  assert.match((await CLI.rpc('retirar_alerta_cliente', { p_id: ap2.data.id, p_dados: {}, p_chave: `np3-${Date.now()}` })).error?.message || '', /ATOR_SEM_PERMISSAO/);
});

await t.fim();
if (titulares.length) await sql('delete from public.pedidos_titular where id = any($1::uuid[])', [titulares]);
await padroes();
await sql("delete from public.config_historico where chave like 'config_clientes.lgpd%' and em > now() - interval '15 minutes'");
console.log(`# limpeza: ${await limparFicticios({ soEstaExecucao: true })} usuários fictícios removidos; prazos da LGPD de volta ao padrão`);
await fecharSql();
