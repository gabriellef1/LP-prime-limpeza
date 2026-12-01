// Aba Financeiro do perfil (fase G) no mock: mesmas formas das RPCs da migration 20261204100000_financeiro_g.sql
// (perfil_financeiro, registrar_pagamento_manual, registrar_envio_cobranca, criar/acao_lancamento_financeiro,
// tratativas_financeiras, salvar/acao_tratativa_financeira). Lê as MESMAS cobranças (store pagamentos).
import { ErroNegocio } from '../domain/modelo.js';
import { codigoPacote } from '../domain/pacotes.js';
import { ehPacote } from './casos-pacotes.js';
import { saldoCobranca, validarRecebimentoParcial } from '../domain/cobrancas.js';

const TODOS = null;
const exigirPrime = (sessao) => { if (sessao?.ator !== 'prime') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a Prime'); };
const exigirAdmin = (sessao) => { exigirPrime(sessao); if (sessao.papel && sessao.papel !== 'prime_admin') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a administração'); };
const nome = (s) => s?.nome || (s?.papel === 'prime_atendimento' ? 'Atendimento' : 'Administração');
const TIPOS_LAN = ['multa', 'adicional', 'diferenca_carga', 'desconto_posterior', 'credito', 'compensacao', 'ajuste'];
const A_FAVOR = ['desconto_posterior', 'credito', 'compensacao'];
const TIPOS_TRAT = ['contato', 'negociacao', 'acordo', 'prazo', 'retorno', 'lembrete', 'providencia', 'observacao'];
const FORMAS = ['pix', 'transferencia', 'dinheiro', 'cartao'];
const CANAIS = ['whatsapp', 'email', 'telefone', 'presencial', 'outro'];

export function criarCasosFinanceiro({ repo, idem, agoraISO, hojeSP, gerarId, casos }) {
  function situacao(g, p, gest, hoje, recebido = 0) {
    if (g.status === 'confirmado') return 'pago';
    if (g.status === 'estornado') return 'estornado';
    if (g.status === 'cancelado' || ['cancelado', 'recusado'].includes(p.status)) return 'cancelado';
    if ((g.parcela === 'faturamento' || p.faturamento) && !gest?.nf?.numero) return 'a_faturar';
    if ((g.parcela === 'metade_2' && g.marcoData && g.marcoData > hoje) || (g.envioEm && g.envioEm > hoje && !g.enviadoEm)) return 'futura';
    return g.venceEm && g.venceEm < hoje ? 'atraso' : recebido > 0 ? 'parcial' : 'aberto';
  }
  function envio(g, envios, evs) {
    const e = envios.filter((x) => x.pagamentoId === g.id).sort((a, b) => String(b.em).localeCompare(String(a.em)))[0];
    if (e) return { situacao: e.situacao === 'falha' ? 'falha' : e.origem === 'automatico' ? 'automatica' : 'manual', em: e.em, canal: e.canal };
    const ev = evs.filter((x) => x.tipo === 'cobranca_enviada' && x.dados?.pagamentoId === g.id).sort((a, b) => String(b.em).localeCompare(String(a.em)))[0];
    if (ev) return { situacao: 'manual', em: ev.em, canal: ev.dados?.canal || null };
    if (g.enviadoEm) return { situacao: g.parcela === 'metade_2' ? 'automatica' : 'manual', em: g.enviadoEm };
    if (g.envioEm && g.status === 'pendente') return { situacao: 'programada', em: g.envioEm };
    return { situacao: ['pendente', 'informado_pelo_cliente'].includes(g.status) ? 'nao_enviada' : null };
  }
  async function cliente(tx, id) {
    const c = await tx.get('clientes', id);
    if (!c || c.anonimizadoEm) throw new ErroNegocio('NAO_ENCONTRADO', 'Cliente não encontrada');
    return c;
  }

  return {
    async perfilFinanceiro(clienteId, p = {}, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        await cliente(tx, clienteId);
        const hoje = hojeSP();
        const parciais = await tx.todos('recebimentosParciais');
        const REC = (id) => parciais.filter((r) => r.pagamentoId === id).reduce((s, r) => s + r.valorCentavos, 0);
        const [peds, pags, regs, envs, evs, lans, gests, trats, ats] = await Promise.all(['pedidos', 'pagamentos', 'pagamentosRegistros', 'cobrancasEnvios', 'pacotesEventos', 'lancamentosFinanceiros', 'pacotesGestao', 'tratativasFinanceiras', 'atendimentos'].map((n) => tx.todos(n)));
        const P = Object.fromEntries(peds.filter((x) => x.clienteId === clienteId).map((x) => [x.id, x]));
        const G = Object.fromEntries(gests.map((g) => [g.pedidoId, g]));
        const R = Object.fromEntries(regs.map((r) => [r.pagamentoId, r]));
        const A = Object.fromEntries(ats.map((a) => [a.id, a]));
        const tudo = [
          ...pags.filter((g) => P[g.pedidoId]).map((g) => {
            const pe = P[g.pedidoId]; const pac = ehPacote(pe);
            return { id: g.id, origem: 'cobranca', lancadoEm: g.criadoEm || null, venceEm: g.venceEm || null, valor: g.valorCentavos, recebido: ['pendente', 'informado_pelo_cliente'].includes(g.status) ? REC(g.id) : 0, parcela: g.parcela, situacao: situacao(g, pe, G[pe.id], hoje, REC(g.id)),
              envio: envio(g, envs, evs), pacote: pac, numero: pe.numeroSolicitacao, pedidoId: pe.id, atendimentoId: g.atendimentoId || null, dataDiaria: A[g.atendimentoId]?.data || null,
              formaPrevista: g.formaFaturamento || 'pix', formaEfetiva: g.status === 'confirmado' ? R[g.id]?.forma || (g.metodo === 'manual' ? null : g.metodo) : null,
              pagoEm: R[g.id]?.pagoEm || (g.confirmadoEm ? String(g.confirmadoEm).slice(0, 10) : null), brcode: ['pendente', 'informado_pelo_cliente'].includes(g.status) ? g.brcode || null : null,
              estorno: g.estorno || null, tipo: g.parcela === 'hora_extra' ? 'hora_extra' : g.parcela === 'faturamento' || pe.faturamento ? 'faturamento' : pac ? (['metade_1', 'metade_2', 'entrada'].includes(g.parcela) ? 'parcela' : 'pacote') : 'diaria' };
          }),
          ...lans.filter((l) => l.clienteId === clienteId).map((l) => ({ id: l.id, origem: 'lancamento', lancadoEm: l.criadoEm, venceEm: l.venceEm || null, valor: l.valorCentavos, parcela: l.tipo, tipo: l.tipo,
            situacao: l.situacao === 'pago' ? 'pago' : l.situacao === 'aplicado' ? 'aplicado' : l.situacao === 'cancelado' ? 'cancelado' : l.sentido === 'a_favor_cliente' ? 'credito' : l.venceEm && l.venceEm < hoje ? 'atraso' : 'aberto',
            envio: { situacao: null }, pacote: false, numero: P[l.pedidoId]?.numeroSolicitacao ?? null, pedidoId: l.pedidoId || null, atendimentoId: null, dataDiaria: null, formaPrevista: null,
            formaEfetiva: l.forma || null, pagoEm: l.pagoEm ? String(l.pagoEm).slice(0, 10) : null, brcode: null, estorno: null, descricao: l.descricao })),
        ];
        const ref = (x) => (p.referencia === 'lancamento' ? String(x.lancadoEm || '').slice(0, 10) : p.referencia === 'pagamento' ? x.pagoEm : x.venceEm) || String(x.lancadoEm || '').slice(0, 10);
        const f = tudo.filter((x) => (!p.de || ref(x) >= p.de) && (!p.ate || ref(x) <= p.ate)
          && (!p.rapido || p.rapido === 'extrato' || (p.rapido === 'pendencias' && ['aberto', 'atraso', 'parcial'].includes(x.situacao)) || (p.rapido === 'proximas' && x.situacao === 'futura') || (p.rapido === 'faturamentos' && (x.tipo === 'faturamento' || x.situacao === 'a_faturar')))
          && (!p.situacao || x.situacao === p.situacao) && (!p.tipo || x.tipo === p.tipo) && (!p.envio || x.envio.situacao === p.envio) && (!p.forma || (x.formaEfetiva || x.formaPrevista) === p.forma)
          && (!p.pacote || x.pedidoId === p.pacote) && (!p.vencidos || (p.vencidos === 'vencidos' ? x.situacao === 'atraso' : (x.venceEm || '') >= hoje))
          && (!p.busca || `${x.numero ?? ''} ${x.tipo} ${x.parcela}`.toLowerCase().includes(String(p.busca).toLowerCase())));
        f.sort((a, b) => String(b.venceEm || b.lancadoEm || '').localeCompare(String(a.venceEm || a.lancadoEm || '')));
        const tam = [15, 30, 50].includes(Number(p.tamanho)) ? Number(p.tamanho) : p.exportar ? 2000 : 15; const pag = Math.max(Number(p.pagina) || 1, 1);
        const soma = (fn) => tudo.filter(fn).reduce((s, x) => s + x.valor, 0);
        const somaSaldo = (fn) => tudo.filter(fn).reduce((s, x) => s + x.valor - (x.recebido || 0), 0);
        return {
          indicadores: { pagoCentavos: soma((x) => x.situacao === 'pago' && (!p.de || (x.pagoEm || '') >= p.de) && (!p.ate || (x.pagoEm || '') <= p.ate)), abertoCentavos: somaSaldo((x) => ['aberto', 'parcial'].includes(x.situacao)),
            atrasoCentavos: somaSaldo((x) => x.situacao === 'atraso'), proximasCentavos: soma((x) => x.situacao === 'futura'), proximas: tudo.filter((x) => x.situacao === 'futura').length,
            aFaturarCentavos: soma((x) => x.situacao === 'a_faturar'), aFaturar: tudo.filter((x) => x.situacao === 'a_faturar').length, creditoCentavos: soma((x) => x.situacao === 'credito') },
          total: f.length, pagina: pag, tamanho: tam,
          itens: f.slice((pag - 1) * tam, pag * tam).map((x) => ({ id: x.id, origem: x.origem, tipo: x.tipo, parcela: x.parcela, referencia: x.pacote ? codigoPacote(x.numero) : x.numero != null ? `Solicitação nº ${x.numero}` : null,
            dataDiaria: x.dataDiaria, lancadoEm: x.lancadoEm, venceEm: x.venceEm, valorCentavos: x.valor, situacao: x.situacao, envio: x.envio, formaPrevista: x.formaPrevista, formaEfetiva: x.formaEfetiva,
            pagoEm: x.pagoEm, brcode: ['aberto', 'atraso', 'parcial'].includes(x.situacao) ? x.brcode : null, recebidoCentavos: x.recebido || 0, pedidoId: x.pedidoId, atendimentoId: x.atendimentoId, estorno: x.estorno, pacote: x.pacote, descricao: x.descricao || null })),
          tratativasPendentes: trats.filter((t) => t.clienteId === clienteId && t.situacao === 'pendente').length,
        };
      });
    },

    async registrarPagamentoManual(pagamentoId, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      const g = await repo.leitura(TODOS, (tx) => tx.get('pagamentos', pagamentoId));
      if (!g) throw new ErroNegocio('NAO_ENCONTRADO', 'Cobrança não encontrada');
      if (g.status === 'confirmado') throw new ErroNegocio('CONFLITO', 'Esta cobrança já está paga.');
      const forma = dados.forma || 'pix';
      if (!FORMAS.includes(forma)) throw new ErroNegocio('DADOS_INVALIDOS', 'Forma de pagamento inválida');
      if (dados.pagoEm && dados.pagoEm > hojeSP()) throw new ErroNegocio('DADOS_INVALIDOS', 'A data do pagamento não pode ser futura', { pagoEm: 'Data futura' });
      if (Number(dados.valorCentavos) !== g.valorCentavos) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'O valor recebido precisa ser o valor da cobrança. Diferenças entram como ajuste ou tratativa.', { valorCentavos: 'Valor diferente da cobrança' });
      await casos.confirmarPagamento(pagamentoId, { sessao, chave: `${chave || gerarId()}:c` });
      await repo.transacao(TODOS, (tx) => tx.put('pagamentosRegistros', { pagamentoId, valorCentavos: g.valorCentavos, pagoEm: dados.pagoEm || hojeSP(), forma, observacao: String(dados.observacao || '').trim().slice(0, 500) || null, por: sessao.id || null, porNome: nome(sessao), em: agoraISO() }));
      return { ok: true };
    },

    // rodada 30/11 (item 6): recebimento menor que a cobrança, só administração; quita pela baixa de sempre ao zerar o saldo
    async registrarRecebimentoParcial(pagamentoId, dados = {}, { sessao, chave } = {}) {
      exigirAdmin(sessao);
      if (!chave) throw new ErroNegocio('DADOS_INVALIDOS', 'Chave de idempotência obrigatória');
      const r = await repo.transacao(TODOS, async (tx) => {
        const g = await tx.get('pagamentos', pagamentoId);
        if (!g) throw new ErroNegocio('NAO_ENCONTRADO', 'Cobrança não encontrada');
        const recs = (await tx.todos('recebimentosParciais')).filter((x) => x.pagamentoId === g.id);
        if (recs.some((x) => x.chave === chave)) return { repetido: true, g, saldo: g.status === 'confirmado' ? 0 : saldoCobranca(g.valorCentavos, recs) };
        if (!['pendente', 'informado_pelo_cliente'].includes(g.status)) throw new ErroNegocio('PAGAMENTO_NAO_ELEGIVEL', 'Esta cobrança não está em aberto');
        const valor = Number(dados.valorCentavos); const saldo = saldoCobranca(g.valorCentavos, recs);
        const v = validarRecebimentoParcial(valor, saldo);
        if (v.erro) throw new ErroNegocio('DADOS_INVALIDOS', v.erro);
        const data = dados.recebidoEm || hojeSP();
        if (data > hojeSP()) throw new ErroNegocio('DADOS_INVALIDOS', 'A data do recebimento não pode ser futura');
        await tx.put('recebimentosParciais', { id: gerarId(), pagamentoId: g.id, valorCentavos: valor, recebidoEm: data, observacao: String(dados.observacao || '').trim().replace(/\s+/g, ' ').slice(0, 500) || null,
          por: nome(sessao), chave, criadoEm: agoraISO() });
        return { g, saldo: saldo - valor, quita: v.quita };
      });
      if (r.quita) await casos.confirmarPagamento(pagamentoId, { sessao, chave: `rrp:${chave}` });
      const g = await repo.leitura(TODOS, (tx) => tx.get('pagamentos', pagamentoId));
      const rec = (await repo.leitura(TODOS, (tx) => tx.todos('recebimentosParciais'))).filter((x) => x.pagamentoId === pagamentoId).reduce((s, x) => s + x.valorCentavos, 0);
      return { pagamentoId, recebidoCentavos: rec, saldoCentavos: g.status === 'confirmado' ? 0 : Math.max(g.valorCentavos - rec, 0), quitada: g.status === 'confirmado' };
    },
    async recebimentosDaCobranca(pagamentoId, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const g = await tx.get('pagamentos', pagamentoId);
        if (!g) throw new ErroNegocio('NAO_ENCONTRADO', 'Cobrança não encontrada');
        const recs = (await tx.todos('recebimentosParciais')).filter((x) => x.pagamentoId === g.id).sort((a, b) => a.criadoEm.localeCompare(b.criadoEm));
        const rec = recs.reduce((s, x) => s + x.valorCentavos, 0);
        return { valorCentavos: g.valorCentavos, recebidoCentavos: rec, saldoCentavos: ['pendente', 'informado_pelo_cliente'].includes(g.status) ? Math.max(g.valorCentavos - rec, 0) : 0, status: g.status,
          recebimentos: recs.map((x) => ({ id: x.id, valorCentavos: x.valorCentavos, recebidoEm: x.recebidoEm, observacao: x.observacao, por: x.por, em: x.criadoEm })) };
      });
    },

    async registrarEnvioCobranca(pagamentoId, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'registrarEnvioCobranca', sessao, chave, { pagamentoId, dados }, async () => {
        const g = await tx.get('pagamentos', pagamentoId);
        if (!g) throw new ErroNegocio('NAO_ENCONTRADO', 'Cobrança não encontrada');
        if (g.status !== 'pendente') throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Esta cobrança não está em aberto (já paga, informada ou cancelada).');
        const canal = dados.canal || 'whatsapp';
        if (!CANAIS.includes(canal)) throw new ErroNegocio('DADOS_INVALIDOS', 'Canal inválido');
        const pe = await tx.get('pedidos', g.pedidoId);
        if (pe?.faturamento && !(await tx.get('pacotesGestao', pe.id))?.nf?.numero) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Registre a NF antes de enviar a cobrança.');
        await tx.put('pagamentos', { ...g, enviadoEm: agoraISO() });
        await tx.put('cobrancasEnvios', { id: gerarId(), pagamentoId, origem: 'equipe', canal, situacao: 'enviada', por: sessao.id || null, porNome: nome(sessao), em: agoraISO() });
        return { ok: true };
      }));
    },

    async criarLancamentoFinanceiro(clienteId, dados = {}, { sessao, chave } = {}) {
      exigirAdmin(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'criarLancamentoFinanceiro', sessao, chave, { clienteId, dados }, async () => {
        await cliente(tx, clienteId);
        if (!TIPOS_LAN.includes(dados.tipo)) throw new ErroNegocio('DADOS_INVALIDOS', 'Escolha o tipo');
        const v = Number(dados.valorCentavos);
        if (!Number.isInteger(v) || v <= 0 || v > 10000000) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe o valor', { valorCentavos: 'Informe o valor' });
        if (String(dados.motivo || '').trim().length < 3) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe o motivo', { motivo: 'Informe o motivo' });
        if (dados.pedidoId && (await tx.get('pedidos', dados.pedidoId))?.clienteId !== clienteId) throw new ErroNegocio('DADOS_INVALIDOS', 'Contratação de outra cliente');
        const l = { id: gerarId(), clienteId, pedidoId: dados.pedidoId || null, tipo: dados.tipo, valorCentavos: v, sentido: A_FAVOR.includes(dados.tipo) ? 'a_favor_cliente' : 'a_receber',
          descricao: String(dados.descricao || '').trim().slice(0, 120) || dados.tipo.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), motivo: String(dados.motivo).trim().slice(0, 500),
          venceEm: dados.venceEm || null, situacao: 'aberto', criadoPor: sessao.id || null, criadoPorNome: nome(sessao), criadoEm: agoraISO(), historico: [] };
        await tx.put('lancamentosFinanceiros', l);
        return { id: l.id };
      }));
    },

    async acaoLancamentoFinanceiro(id, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'acaoLancamentoFinanceiro', sessao, chave, { id, dados }, async () => {
        const l = await tx.get('lancamentosFinanceiros', id);
        if (!l) throw new ErroNegocio('NAO_ENCONTRADO', 'Lançamento não encontrado');
        if (l.situacao !== 'aberto') throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Lançamento já resolvido.');
        const h = (acao, extra = {}) => [...(l.historico || []), { acao, em: agoraISO(), por: nome(sessao), ...extra }];
        if (dados.acao === 'registrar_pagamento') {
          if (l.sentido !== 'a_receber') throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Crédito da cliente não recebe pagamento.');
          if (!FORMAS.includes(dados.forma || 'pix')) throw new ErroNegocio('DADOS_INVALIDOS', 'Forma de pagamento inválida');
          await tx.put('lancamentosFinanceiros', { ...l, situacao: 'pago', pagoEm: agoraISO(), forma: dados.forma || 'pix', historico: h('pago') });
        } else if (dados.acao === 'aplicar') {
          if (l.sentido !== 'a_favor_cliente') throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Só crédito ou desconto é aplicado.');
          await tx.put('lancamentosFinanceiros', { ...l, situacao: 'aplicado', historico: h('aplicado', { obs: String(dados.obs || '').slice(0, 300) }) });
        } else if (dados.acao === 'cancelar') {
          exigirAdmin(sessao);
          if (String(dados.motivo || '').trim().length < 3) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe o motivo');
          await tx.put('lancamentosFinanceiros', { ...l, situacao: 'cancelado', historico: h('cancelado', { motivo: String(dados.motivo).trim().slice(0, 300) }) });
        } else throw new ErroNegocio('DADOS_INVALIDOS', 'Ação desconhecida');
        return { ok: true };
      }));
    },

    async tratativasFinanceiras(clienteId, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => (await tx.todos('tratativasFinanceiras')).filter((t) => t.clienteId === clienteId)
        .sort((a, b) => Number(b.situacao === 'pendente') - Number(a.situacao === 'pendente') || String(b.retornoEm || b.criadoEm).localeCompare(String(a.retornoEm || a.criadoEm)))
        .map((t) => ({ id: t.id, tipo: t.tipo, descricao: t.descricao, proximaProvidencia: t.proximaProvidencia || null, retornoEm: t.retornoEm || null, situacao: t.situacao, pagamentoId: t.pagamentoId || null,
          lancamentoId: null, criadoPorNome: t.criadoPorNome, criadoEm: t.criadoEm, historico: t.historico || [] })));
    },

    async salvarTratativaFinanceira(clienteId, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'salvarTratativaFinanceira', sessao, chave, { clienteId, dados }, async () => {
        await cliente(tx, clienteId);
        if (!TIPOS_TRAT.includes(dados.tipo)) throw new ErroNegocio('DADOS_INVALIDOS', 'Escolha o tipo');
        if (String(dados.descricao || '').trim().length < 3) throw new ErroNegocio('DADOS_INVALIDOS', 'Descreva a tratativa', { descricao: 'Descreva a tratativa' });
        if (dados.tipo === 'retorno' && !dados.retornoEm) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe a data do retorno', { retornoEm: 'Informe a data do retorno' });
        const prox = String(dados.proximaProvidencia || '').trim().slice(0, 300) || null;
        const t = { id: gerarId(), clienteId, pagamentoId: dados.pagamentoId || null, tipo: dados.tipo, descricao: String(dados.descricao).trim().slice(0, 1000), proximaProvidencia: prox,
          retornoEm: dados.retornoEm ? new Date(dados.retornoEm).toISOString() : null, situacao: dados.tipo === 'observacao' || (!dados.retornoEm && !prox) ? 'concluida' : 'pendente',
          criadoPor: sessao.id || null, criadoPorNome: nome(sessao), criadoEm: agoraISO(), historico: [] };
        await tx.put('tratativasFinanceiras', t);
        return { id: t.id, situacao: t.situacao };
      }));
    },

    async acaoTratativaFinanceira(id, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'acaoTratativaFinanceira', sessao, chave, { id, dados }, async () => {
        const t = await tx.get('tratativasFinanceiras', id);
        if (!t) throw new ErroNegocio('NAO_ENCONTRADO', 'Tratativa não encontrada');
        if (t.situacao !== 'pendente') throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Tratativa já resolvida.');
        if (dados.acao === 'reagendar') {
          if (!dados.retornoEm) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe a nova data do retorno');
          const para = new Date(dados.retornoEm).toISOString();
          await tx.put('tratativasFinanceiras', { ...t, retornoEm: para, historico: [...(t.historico || []), { acao: 'reagendada', de: t.retornoEm, para, em: agoraISO(), por: nome(sessao) }] });
        } else if (['concluir', 'cancelar'].includes(dados.acao)) {
          await tx.put('tratativasFinanceiras', { ...t, situacao: dados.acao === 'concluir' ? 'concluida' : 'cancelada', historico: [...(t.historico || []), { acao: dados.acao, em: agoraISO(), por: nome(sessao), obs: String(dados.obs || '').slice(0, 300) || null }] });
        } else throw new ErroNegocio('DADOS_INVALIDOS', 'Ação desconhecida');
        return { ok: true };
      }));
    },
  };
}
