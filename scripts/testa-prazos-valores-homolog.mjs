// Rodada 30/11/2026, item 11, contra a HOMOLOGAÇÃO (só fictícios): Configurações da Prime > Prazos e valores.
// Paridade da validação (src/domain/prazos-valores.js x privado.v_prazo_valor), permissão (só administração grava;
// atendimento lê; anônimo nada), histórico com quem/de/para, e a tela antiga de prazos (salvar_config_clientes) que
// agora mescla sem apagar o prazo por tipo. Restaura os padrões da Isa antes e depois (config compartilhada do homolog).
// Uso: bash scripts/cli.sh node22 scripts/testa-prazos-valores-homolog.mjs
import { criarSuite, assert } from './lib-teste.mjs';
import { sql, fecharSql, limparFicticios, entrar, criarUsuario } from './lib-supabase.mjs';
import { PRAZOS_PADRAO, validarPrazoValor } from '../src/domain/prazos-valores.js';

const t = criarSuite('prazos e valores (homologação)');
await limparFicticios();
async function padroes() {
  await sql(`update public.config_clientes set valor = (valor - 'porTipo') || '{"diasPrazo": 15, "diasAviso": 3}' where chave = 'lgpd'`);
  await sql(`update public.config_pacotes set valor = jsonb_set(jsonb_set(valor, '{cobrancaJanelaDias}', '7'), '{renovacao,automaticaLigada}', 'false') where id`);
  await sql(`update public.config_prime set valor = valor || '{"pacoteValidadeDias": 31, "alimentacaoValorCentavos": 2500}' where id`);
}
await padroes();
const ua = await criarUsuario('pv-adm', 'prime_admin'); const ut = await criarUsuario('pv-atd', 'prime_atendimento');
const ADM = await entrar(ua); const ATD = await entrar(ut);

t.teste('paridade da validação: os mesmos casos dão o mesmo resultado em JS e no banco', async () => {
  const casos = [
    ['lgpd.diasPrazo', 15], ['lgpd.diasPrazo', 0], ['lgpd.diasPrazo', 91], ['lgpd.diasPrazo', 2.5], ['lgpd.diasPrazo', null], ['lgpd.diasPrazo', '15'], ['lgpd.diasPrazo', 3],
    ['lgpd.diasAviso', 0], ['lgpd.diasAviso', 14], ['lgpd.diasAviso', 15], ['lgpd.diasAviso', 31],
    ['lgpd.porTipo.acesso', null], ['lgpd.porTipo.acesso', 10], ['lgpd.porTipo.acesso', 3], ['lgpd.porTipo.exclusao', 2],
    ['cobrancaJanelaDias', 0], ['cobrancaJanelaDias', 30], ['cobrancaJanelaDias', 31], ['cobrancaJanelaDias', -1],
    ['pacoteValidadeDias', 31], ['pacoteValidadeDias', 0], ['pacoteValidadeDias', 121],
    ['alimentacaoValorCentavos', 2500], ['alimentacaoValorCentavos', 100001], ['alimentacaoValorCentavos', 25.5],
    ['renovacaoAutomatica', true], ['renovacaoAutomatica', 'sim'], ['renovacaoAutomatica', null], ['chaveQueNaoExiste', 1],
  ];
  const atuais = { ...PRAZOS_PADRAO, 'lgpd.porTipo.exclusao': 10 };
  for (const [chave, valor] of casos) {
    let js; try { js = { ok: validarPrazoValor(chave, valor, atuais) }; } catch (e) { js = { erro: e.message }; }
    let db; try { db = { ok: (await sql('select privado.v_prazo_valor($1, $2::text::jsonb, $3::text::jsonb) r', [chave, JSON.stringify(valor), JSON.stringify(atuais)]))[0].r }; } catch (e) { db = { erro: e.detail || e.message }; }
    assert.deepEqual(db, js, `${chave} = ${JSON.stringify(valor)}`);
  }
});

t.teste('leitura: os padrões da Isa; atendimento lê; anônimo não', async () => {
  const r = await ATD.rpc('prazos_valores');
  assert.equal(r.error, null);
  assert.deepEqual(r.data.valores, { ...PRAZOS_PADRAO });
  const { createClient } = await import('@supabase/supabase-js');
  const { ENV } = await import('./lib-supabase.mjs');
  const anon = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  assert.notEqual((await anon.rpc('prazos_valores')).error, null);
});

t.teste('gravar: só administração; cada mudança vai pro histórico com quem, de e para; o valor chega onde a regra lê', async () => {
  const neg = await ATD.rpc('salvar_prazo_valor', { p_chave: 'cobrancaJanelaDias', p_valor: 10 });
  assert.match(neg.error?.message || '', /ATOR_SEM_PERMISSAO/);
  for (const [k, v] of [['cobrancaJanelaDias', 10], ['pacoteValidadeDias', 45], ['alimentacaoValorCentavos', 3000], ['lgpd.porTipo.exclusao', 10], ['lgpd.diasPrazo', 20], ['renovacaoAutomatica', true]]) {
    const r = await ADM.rpc('salvar_prazo_valor', { p_chave: k, p_valor: v });
    assert.equal(r.error, null, `${k}: ${r.error?.message}`);
    assert.deepEqual(r.data.valores[k], v);
  }
  assert.equal((await sql("select (valor ->> 'cobrancaJanelaDias')::int j, (valor #>> '{renovacao,automaticaLigada}')::boolean r, (valor #>> '{renovacao,somenteFicticio}')::boolean f from public.config_pacotes"))[0].j, 10);
  const [pc] = await sql("select (valor #>> '{renovacao,automaticaLigada}')::boolean r, (valor #>> '{renovacao,somenteFicticio}')::boolean f from public.config_pacotes");
  assert.deepEqual([pc.r, pc.f], [true, true], 'ligada continua só pra fictícias');
  const [l] = await sql("select valor from public.config_clientes where chave = 'lgpd'");
  assert.deepEqual([l.valor.diasPrazo, l.valor.porTipo], [20, { exclusao: 10 }]);
  const h = await sql('select chave, de, para from public.config_historico where por = $1 order by id', [ua.id]);
  assert.ok(h.some((x) => x.chave === 'config_pacotes.cobrancaJanelaDias' && x.de === 7 && x.para === 10), JSON.stringify(h));
  assert.ok(h.some((x) => x.chave === 'config_prime.alimentacaoValorCentavos' && x.de === 2500 && x.para === 3000));
  const lido = (await ADM.rpc('prazos_valores')).data.historico;
  assert.ok(lido.some((x) => x.chave === 'config_prime.pacoteValidadeDias' && x.para === 45 && x.por));
});

t.teste('a tela antiga de prazos mescla (não apaga o prazo por tipo) e também vai pro histórico', async () => {
  const r = await ADM.rpc('salvar_config_clientes', { p_chave: 'lgpd', p_valor: { diasPrazo: 16, diasAviso: 3 } });
  assert.equal(r.error, null, r.error?.message);
  const [l] = await sql("select valor from public.config_clientes where chave = 'lgpd'");
  assert.deepEqual([l.valor.diasPrazo, l.valor.porTipo], [16, { exclusao: 10 }]);
  assert.equal((await sql("select count(*)::int n from public.config_historico where por = $1 and chave = 'config_clientes.lgpd.diasPrazo' and para = '16'", [ua.id]))[0].n, 1);
});

await t.fim();
await padroes();
await sql('delete from public.config_historico where por = any($1::uuid[])', [[ua.id, ut.id]]);
await sql('delete from public.config_historico where por is null and em > now() - interval \'10 minutes\' and chave in (\'config_clientes.lgpd.diasPrazo\', \'config_clientes.lgpd.porTipo\', \'config_pacotes.cobrancaJanelaDias\', \'config_pacotes.renovacao\', \'config_prime.pacoteValidadeDias\', \'config_prime.alimentacaoValorCentavos\')');
console.log(`# limpeza: ${await limparFicticios({ soEstaExecucao: true })} usuários fictícios removidos; padrões da Isa restaurados`);
await fecharSql();
