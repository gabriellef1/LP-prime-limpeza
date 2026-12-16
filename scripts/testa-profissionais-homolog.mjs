// Profissionais D1 (spec da Isa 03/12/2026, seção 04): paridade JS x SQL da situação cadastral e busca da Equipe por CPF,
// telefone com máscara, cidade e bairro no RPC painel_profissionais. Só dados fictícios.
// Uso: bash scripts/cli.sh node22 scripts/testa-profissionais-homolog.mjs
import { sql, fecharSql } from './lib-supabase.mjs';
import { situacaoCadastral, casaBusca } from '../src/domain/profissionais.js';
import { criarSuite, assert } from './lib-teste.mjs';

const t = criarSuite('profissionais D1 (homologação)');
t.teste('situação cadastral: mesma resposta no JS e no SQL (em avaliação, reprovada, gravada, aprovada sem início, ativa)', async () => {
  const casos = [['pendente', null, 0], ['reprovada', null, 3], ['aprovada', 'afastada', 5], ['aprovada', 'inativa', 0], ['aprovada', 'bloqueada', 2], ['aprovada', null, 0], ['aprovada', null, 1], ['aprovada', 'ativa', 0]];
  for (const [st, g, n] of casos) {
    const [r] = await sql('select privado.situacao_cadastral($1, $2, $3) s', [st, g, n]);
    assert.equal(r.s, situacaoCadastral({ status: st, situacaoCadastral: g }, n), `${st}/${g}/${n}`);
  }
});
t.teste('busca da Equipe: CPF e telefone com ou sem máscara, cidade e bairro sem acento (regra JS)', async () => {
  const d = { nome: 'Ana Fictícia', cpf: '12345678901', telefone: '31987654321', endereco: { cidade: 'Contagem', bairro: 'Eldorado' } };
  for (const b of ['123.456', '(31) 98765', 'contagem', 'eldorado', 'ana fict']) assert.ok(casaBusca(d, b), b);
  assert.ok(!casaBusca(d, 'betim'));
});
await t.fim(); await fecharSql();
