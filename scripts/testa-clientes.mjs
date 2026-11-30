// Módulo Clientes (fase D): regras puras de src/domain/clientes.js (situação da recuperação com relógio simulado, faixa de
// reativação, percentual da etapa, prazo LGPD, busca sem formatação). node scripts/testa-clientes.mjs
import { criarSuite, assert } from './lib-teste.mjs';
import { situacaoRecuperacao, faixaReativacao, progressoEtapa, prazoLgpd, normalizarBusca } from '../src/domain/clientes.js';

const t = criarSuite('clientes (domínio)');
const AG = '2026-11-30T15:00:00.000Z';
const antes = (min) => new Date(Date.parse(AG) - min * 60000).toISOString();
const R = (extra = {}) => ({ situacao: 'ativo', atualizadoEm: antes(30), acao: null, acaoEm: null, retornoEm: null, ...extra });
const sit = (r, ctx = {}) => situacaoRecuperacao(R(r), { agora: AG, ...ctx });

t.teste('3.4/3.5: em preenchimento até 1 hora; depois disponível; 30 dias arquiva; restrição e telefone inválido não ficam disponíveis', () => {
  assert.equal(sit({ atualizadoEm: antes(59) }), 'em_preenchimento');
  assert.equal(sit({ atualizadoEm: antes(60) }), 'disponivel');
  assert.equal(sit({ atualizadoEm: antes(30 * 1440 - 1) }), 'disponivel');
  assert.equal(sit({ atualizadoEm: antes(30 * 1440) }), 'arquivado');
  assert.equal(sit({ atualizadoEm: antes(120) }, { restricao: true }), 'arquivado');
  assert.equal(sit({ atualizadoEm: antes(120) }, { telefoneValido: false }), 'arquivado');
  assert.equal(sit({ atualizadoEm: antes(120) }, { prazos: { horasDisponivel: 3, diasArquivar: 30 } }), 'em_preenchimento', 'prazo configurável');
});

t.teste('3.5: retorno programado vale mesmo depois de 30 dias; retomar depois da ação volta pra em preenchimento e suspende', () => {
  assert.equal(sit({ atualizadoEm: antes(40 * 1440), acao: 'retorno_programado', acaoEm: antes(35 * 1440), retornoEm: antes(-60) }), 'retorno_programado');
  assert.equal(sit({ atualizadoEm: antes(10), acao: 'retorno_programado', acaoEm: antes(60), retornoEm: antes(-60) }), 'em_preenchimento');
  // contato registrado DEPOIS da última interação: contatado
  assert.equal(sit({ atualizadoEm: antes(200), acao: 'contatado', acaoEm: antes(100) }), 'contatado');
  // a pessoa voltou a preencher depois do contato e parou de novo: disponível outra vez (o histórico fica)
  assert.equal(sit({ atualizadoEm: antes(100), acao: 'contatado', acaoEm: antes(120) }), 'disponivel', 'retomou depois do contato');
  assert.equal(sit({ atualizadoEm: antes(120), acao: 'retorno_programado', acaoEm: antes(200), retornoEm: antes(-60) }, { restricao: true }), 'arquivado', 'restrição suspende o retorno');
});

t.teste('3.4: concluído é recuperado; sem interesse, arquivado e descartado ficam como estão', () => {
  assert.equal(sit({ situacao: 'concluido' }), 'recuperado');
  assert.equal(sit({ situacao: 'descartado' }), 'arquivado');
  assert.equal(sit({ acao: 'sem_interesse', acaoEm: antes(10), atualizadoEm: antes(500) }), 'sem_interesse');
  assert.equal(sit({ acao: 'arquivado', acaoEm: antes(10), atualizadoEm: antes(500) }), 'arquivado');
});

t.teste('2.3: faixas de reativação pela última solicitação enviada; quem nunca enviou fica fora', () => {
  assert.equal(faixaReativacao(null, AG), null);
  assert.equal(faixaReativacao(antes(29 * 1440), AG), null);
  assert.equal(faixaReativacao(antes(30 * 1440), AG), '30-59');
  assert.equal(faixaReativacao(antes(59 * 1440), AG), '30-59');
  assert.equal(faixaReativacao(antes(60 * 1440), AG), '60-89');
  assert.equal(faixaReativacao(antes(89 * 1440), AG), '60-89');
  assert.equal(faixaReativacao(antes(90 * 1440), AG), '90+');
});

t.teste('3.3: percentual real considera as etapas condicionais (cliente cadastrada e configuração só em pacote)', () => {
  assert.equal(progressoEtapa('servico'), 0);
  assert.equal(progressoEtapa('endereco'), 38); // 3 de 8 (sem configuração na avulsa)
  assert.equal(progressoEtapa('endereco', { clienteJaCadastrado: true }), 17); // 1 de 6
  assert.equal(progressoEtapa('revisao', { modalidade: 'pacote' }), 89); // 8 de 9
  assert.equal(progressoEtapa('xpto'), 0);
});

t.teste('04: prazo LGPD em dias corridos, com aviso de prazo próximo e vencido; concluído não alerta', () => {
  const r = prazoLgpd('2026-11-20T12:00:00.000Z', { agora: AG });
  assert.equal(r.limite, '2026-12-05T12:00:00.000Z'); assert.equal(r.situacao, 'no_prazo');
  assert.equal(prazoLgpd('2026-11-17T12:00:00.000Z', { agora: AG }).situacao, 'proximo');
  assert.equal(prazoLgpd('2026-11-10T12:00:00.000Z', { agora: AG }).situacao, 'vencido');
  assert.equal(prazoLgpd('2026-11-10T12:00:00.000Z', { agora: AG, concluido: true }).situacao, 'concluido');
});

t.teste('2.4: busca sem acento nem caixa', () => {
  assert.equal(normalizarBusca('  Conceição  '), 'conceicao');
});

await t.fim();
