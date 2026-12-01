// Módulo Pacotes (fase F) no mock: mesmas formas de resposta das RPCs da migration 20261203100000_pacotes_f.sql
// (pacotes_lista, pacote_detalhe, pacote_acao, gerar_renovacao, rodar_renovacoes_automaticas, salvar_config_pacotes).
// O pacote é o pedido de modalidade pacote; as cobranças são as de sempre (store pagamentos). Regras puras em
// src/domain/pacotes.js; rateio em src/domain/rateio.js.
import { ErroNegocio } from '../domain/modelo.js';
import { codigoPacote, datasRecorrencia, modeloRecorrencia, proximoCiclo, validadePacote } from '../domain/pacotes.js';
import { descontoQuantidade } from '../domain/agendamento-v3.js';
import { valoresPedido } from './casos-perfil.js';
import { normalizarBusca } from '../domain/clientes.js';
import { registrarHistorico } from './casos-prazos.js';
import { grupoCobranca } from '../domain/cobrancas.js';

const TODOS = null;
const exigirPrime = (sessao) => { if (sessao?.ator !== 'prime') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a Prime'); };
const exigirAdmin = (sessao) => { exigirPrime(sessao); if (sessao.papel && sessao.papel !== 'prime_admin') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a administração'); };
export const ehPacote = (p) => p?.modalidade === 'pacote' || (!p?.modalidade && ['semanal', 'quinzenal', 'mensal'].includes(p?.pacote?.frequencia));
const ABERTO = ['pendente', 'informado_pelo_cliente'];
const FUTURA = ['agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento'];
const CFG_PADRAO = { renovacao: { automaticaLigada: false, somenteFicticio: true, antecedenciaDias: 5 }, cobrancaJanelaDias: 7 };
const somar = (iso, d) => { const x = new Date(`${iso}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };

export function criarCasosPacotes({ repo, idem, agoraISO, hojeSP, gerarId, cfg }) {
  async function base(tx) {
    const [peds, ats, pags, cls, dias, gest, vincs, evs, usos] = await Promise.all(['pedidos', 'atendimentos', 'pagamentos', 'clientes', 'diaristas', 'pacotesGestao', 'vinculosFixos', 'pacotesEventos', 'cuponsUso'].map((n) => tx.todos(n)));
    const por = (xs, k) => { const m = new Map(); for (const x of xs) (m.get(x[k]) || m.set(x[k], []).get(x[k])).push(x); return m; };
    return { peds, A: por(ats, 'pedidoId'), G: por(pags, 'pedidoId'), C: Object.fromEntries(cls.map((c) => [c.id, c])), D: Object.fromEntries(dias.map((d) => [d.id, d])),
      GE: Object.fromEntries(gest.map((g) => [g.pedidoId, g])), V: por(vincs, 'pedidoId'), E: por(evs, 'pedidoId'), U: Object.fromEntries(usos.map((u) => [u.pedidoId, u])),
      alts: await tx.todos('alertasCliente'), cfgP: (await tx.get('configPacotes', 'pacotes'))?.valor || CFG_PADRAO,
      // rodada 30/11 (item 6): recebido parcialmente por cobrança
      cfgPrime: (await tx.get('configPrime', 'prime'))?.valor || { pacoteValidadeDias: 31 },
      REC: (await tx.todos('recebimentosParciais')).reduce((m, r) => { m[r.pagamentoId] = (m[r.pagamentoId] || 0) + r.valorCentavos; return m; }, {}) };
  }
  function pacoteJ(p, b, hoje) {
    const c = b.C[p.clienteId] || {}; const g = b.GE[p.id] || {};
    const ats = b.A.get(p.id) || []; const vivas = ats.filter((a) => a.status !== 'cancelado');
    const feitas = vivas.filter((a) => ['finalizado', 'avaliado'].includes(a.status)).length;
    const rest = vivas.filter((a) => FUTURA.includes(a.status)).length;
    const datas = vivas.map((a) => a.data).sort();
    const prox = vivas.filter((a) => FUTURA.includes(a.status) && a.data >= hoje).sort((x, y) => (x.data + (x.horaInicio || '')).localeCompare(y.data + (y.horaInicio || '')))[0];
    const cargas = new Set(vivas.map((a) => a.duracaoMinutos)); const profs = new Set(vivas.map((a) => a.diaristaId).filter(Boolean));
    const fixa = (b.V.get(p.id) || []).find((v) => !v.encerradoEm);
    const pags = (b.G.get(p.id) || []).filter((x) => x.parcela !== 'hora_extra');
    const soma = (f) => pags.filter(f).reduce((s, x) => s + (x.valorCentavos || 0), 0);
    // rodada 30/11: saldo = valor menos o recebido parcialmente (item 6); cada cobrança num grupo só (item 5, grupoCobranca)
    const janela = b.cfgP.cobrancaJanelaDias ?? 7;
    const rec = (x) => (ABERTO.includes(x.status) ? b.REC?.[x.id] || 0 : 0);
    const saldo = (x) => (ABERTO.includes(x.status) ? Math.max((x.valorCentavos || 0) - rec(x), 0) : 0);
    // revisão do GPT: pacote faturado sem NF não vai pra "A enviar" (o envio só depois da NF), igual a privado.grupo_cobranca_nf
    const aguardaNf = !!p.faturamento && !g.nf?.numero;
    const grupo = (x) => { const r = grupoCobranca({ status: x.status, venceEm: x.venceEm || null, envioEm: x.envioEm || null, enviadoEm: x.enviadoEm || null, saldoCentavos: saldo(x) }, hoje, janela); return r === 'a_enviar' && aguardaNf ? null : r; };
    const pago = soma((x) => x.status === 'confirmado') + pags.reduce((s, x) => s + rec(x), 0); const pend = pags.reduce((s, x) => s + saldo(x), 0);
    const venc = pags.filter((x) => grupo(x) === 'atraso').reduce((s, x) => s + saldo(x), 0);
    const bruto = vivas.reduce((s, a) => s + (a.valorDiaCentavos || 0), 0);
    const total = p.totalCentavos ?? p.pacote?.totalCentavos ?? bruto;
    const situacao = ['cancelado', 'recusado'].includes(p.status) ? 'cancelado' : ['rascunho', 'solicitado', 'disponibilidade_confirmada'].includes(p.status) ? 'a_confirmar' : rest === 0 && vivas.length ? 'concluido' : feitas ? 'em_andamento' : 'contratado';
    const fatura = !!p.faturamento || pags.some((x) => x.nfEmitir);
    const nfD = g.nf || {};
    const nf = !fatura ? null : nfD.enviadaEm ? 'nf_enviada' : nfD.numero ? 'nf_pendente_envio' : 'nf_a_emitir';
    const pend1 = pags.filter((x) => x.status === 'pendente');
    const cob = venc > 0 ? 'atraso' : pend1.some((x) => x.enviadoEm) ? 'enviada' : pend1.some((x) => x.envioEm && x.envioEm > hoje) ? 'programada' : pend1.length ? 'a_enviar' : null;
    const fim = datas.at(-1) || null;
    const ren = g.proximoPedidoId ? 'renovado' : g.renovacaoSituacao || (['em_andamento', 'contratado', 'concluido'].includes(situacao) && fim && fim <= somar(hoje, 10) ? 'a_confirmar' : null);
    const aCobrar = pags.some((x) => grupo(x) === 'a_enviar'); const proximas = pags.some((x) => grupo(x) === 'proximas');
    const prox2 = g.proximoPedidoId ? b.peds.find((x) => x.id === g.proximoPedidoId) : null;
    const ant = g.anteriorPedidoId ? b.peds.find((x) => x.id === g.anteriorPedidoId) : null;
    return {
      id: p.id, codigo: codigoPacote(p.numeroSolicitacao), numero: p.numeroSolicitacao ?? null, status: p.status, situacao,
      emGestao: p.status !== 'recusado' && (rest > 0 || pend > 0 || ['nf_a_emitir', 'nf_pendente_envio'].includes(nf) || ['solicitado', 'disponibilidade_confirmada', 'aguardando_pagamento'].includes(p.status)),
      cliente: { id: c.id, nome: c.nome, razaoSocial: c.razaoSocial || null, tipo: c.tipo, alertas: b.alts.filter((a) => a.clienteId === c.id && a.ativo).map((a) => ({ id: a.id, tipo: a.tipo, motivo: a.motivo })) },
      servico: p.pacote?.tipoServico || ats[0]?.servico || null, imoveis: new Set(vivas.map((a) => a.enderecoId || a.endereco?.logradouro)).size, frequencia: p.pacote?.frequencia || null,
      periodo: { inicio: datas[0] || null, fim, contratadas: vivas.length, realizadas: feitas, restantes: rest, cargaMinutos: cargas.size === 1 ? [...cargas][0] : null, cargaMista: cargas.size > 1,
        proxima: prox ? { data: prox.data, horaInicio: prox.horaInicio || null, profissional: b.D[prox.diaristaId]?.nome || null, atendimentoId: prox.id } : null,
        semProfissional: vivas.filter((a) => ['agendado', 'confirmado'].includes(a.status) && !a.diaristaId && a.data >= hoje).length },
      profissional: { modo: fixa ? 'fixa' : profs.size > 1 ? 'multiplas' : profs.size === 1 ? 'variavel' : 'a_definir', nome: fixa ? b.D[fixa.diaristaId]?.nome || null : profs.size === 1 ? b.D[[...profs][0]]?.nome || null : null },
      financeiro: { totalCentavos: total, brutoCentavos: bruto, descontoCentavos: Math.max(bruto - total, 0), descontoEspecial: !!p.condicaoComercialId, pagoCentavos: pago, saldoCentavos: pend, vencidoCentavos: venc,
        condicao: p.faturamento ? 'faturamento' : p.pacote?.pagamentoPacote || 'integral', quitadoEm: pend === 0 && pago > 0 ? pags.map((x) => x.confirmadoEm).filter(Boolean).sort().at(-1) || null : null, aCobrar, proximas,
        parcelas: [...pags].sort((x, y) => String(x.venceEm || '9').localeCompare(String(y.venceEm || '9'))).map((x) => ({ id: x.id, parcela: x.parcela, valorCentavos: x.valorCentavos, status: x.status, venceEm: x.venceEm || null,
          envioEm: x.envioEm || null, enviadoEm: x.enviadoEm || null, recebidoCentavos: rec(x), saldoCentavos: saldo(x), grupo: grupo(x), metodo: x.metodo, formaFaturamento: x.formaFaturamento || null, confirmadoEm: x.confirmadoEm || null, informadoEm: x.informadoEm || null, brcode: x.status === 'pendente' ? x.brcode || null : null })) },
      cobrancaNf: cob === 'atraso' ? 'atraso' : ['nf_a_emitir', 'nf_pendente_envio'].includes(nf) ? nf : cob || nf || 'sem_pendencias', cobranca: cob, nf, nfDados: nfD,
      renovacao: { modo: g.renovacaoModo || 'manual', situacao: ren, obs: g.renovacaoObs || null,
        proximo: prox2 ? { id: prox2.id, codigo: codigoPacote(prox2.numeroSolicitacao), status: prox2.status, diarias: (b.A.get(prox2.id) || []).filter((a) => a.status !== 'cancelado').length,
          inicio: (b.A.get(prox2.id) || []).map((a) => a.data).sort()[0] || null, fim: (b.A.get(prox2.id) || []).map((a) => a.data).sort().at(-1) || null } : null,
        anterior: ant ? { id: ant.id, codigo: codigoPacote(ant.numeroSolicitacao) } : null },
      conferencia: g.conferencia || {}, criadoEm: p.criadoEm || null,
      validade: validadePacote({ inicio: g.validadeInicio || null, dias: b.cfgPrime.pacoteValidadeDias ?? 31, prorrogadaAte: g.validadeProrrogadaAte || null, datas }),
    };
  }
  async function evento(tx, pedidoId, tipo, dados, sessao, origem = 'equipe') {
    await tx.put('pacotesEventos', { id: gerarId(), pedidoId, tipo, dados: dados || {}, por: sessao?.id || null, porNome: sessao?.nome || (sessao?.papel === 'prime_atendimento' ? 'Atendimento' : 'Administração'), origem, em: agoraISO() });
  }
  async function gestao(tx, pedidoId) { return (await tx.get('pacotesGestao', pedidoId)) || { pedidoId, renovacaoModo: 'manual', nf: {}, conferencia: {} }; }

  async function gerar(tx, pedidoId, datas, sessao, origem) {
    const pe = await tx.get('pedidos', pedidoId);
    if (!pe || !ehPacote(pe)) throw new ErroNegocio('NAO_ENCONTRADO', 'Pacote não encontrado');
    const g = await gestao(tx, pe.id);
    if (g.proximoPedidoId) throw new ErroNegocio('CONFLITO', 'Este pacote já foi renovado.');
    if (['cancelado', 'recusado'].includes(pe.status)) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Pacote cancelado não renova.');
    const ats = (await tx.por('atendimentos', 'pedidoId', pe.id)).filter((a) => a.status !== 'cancelado').sort((a, b) => a.data.localeCompare(b.data));
    const ult = ats.at(-1);
    const [ano, mes] = (ult?.data || hojeSP()).split('-').map(Number);
    const ciclo = proximoCiclo(ano, mes);
    const lista = datas?.length ? datas : datasRecorrencia(modeloRecorrencia(ats), ciclo.ano, ciclo.mes, { frequencia: pe.pacote?.frequencia || 'semanal' });
    if (!lista.length) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Sem datas para o próximo ciclo. Programe as diárias.');
    const valorDia = ult?.valorDiaCentavos || 0;
    const bruto = valorDia * lista.length;
    const total = bruto - descontoQuantidade('pacote', lista.length, cfg);
    const todos = await tx.todos('pedidos');
    const novo = { ...pe, id: gerarId(), numeroSolicitacao: Math.max(0, ...todos.map((x) => x.numeroSolicitacao || 0)) + 1, status: 'solicitado', criadoEm: agoraISO(), cancelamento: undefined,
      totalCentavos: total, pacote: { ...pe.pacote, quantidadeDiarias: lista.length, totalCentavos: total, renovacaoDe: pe.id },
      historico: [{ de: 'rascunho', para: 'solicitado', evento: 'renovar', em: agoraISO(), ator: sessao?.ator || 'sistema' }] };
    await tx.put('pedidos', novo);
    let seq = 0;
    for (const d of [...lista].sort((a, b) => a.data.localeCompare(b.data))) {
      seq += 1;
      const doImovel = ats.filter((x) => (x.enderecoId || null) === (d.enderecoId || ult.enderecoId || null)).at(-1) || ult;
      await tx.put('atendimentos', { ...doImovel, id: gerarId(), pedidoId: novo.id, sequencia: seq, data: d.data, horaInicio: d.horaInicio || doImovel.horaInicio, duracaoMinutos: d.duracaoMinutos || doImovel.duracaoMinutos,
        status: 'agendado', diaristaId: null, escalaEstado: 'para_revisar', escalaEnvio: null, escalaRecusa: null, escalaSugestao: null, designacaoOrigem: null, ocorrencia: null, historico: [], versao: 1, dataOriginal: null });
    }
    for (const v of (await tx.por('vinculosFixos', 'pedidoId', pe.id)).filter((x) => !x.encerradoEm)) await tx.put('vinculosFixos', { ...v, id: gerarId(), pedidoId: novo.id, vigenteDesde: agoraISO() });
    await tx.put('pacotesGestao', { pedidoId: novo.id, renovacaoModo: g.renovacaoModo || 'manual', anteriorPedidoId: pe.id, nf: {}, conferencia: {} });
    await tx.put('pacotesGestao', { ...g, proximoPedidoId: novo.id, renovacaoSituacao: 'renovado' });
    await evento(tx, pe.id, 'renovado', { novo: novo.id, codigo: codigoPacote(novo.numeroSolicitacao), diarias: lista.length, origem }, sessao, origem);
    await evento(tx, novo.id, 'criado_por_renovacao', { anterior: pe.id, codigo: codigoPacote(pe.numeroSolicitacao) }, sessao, origem);
    return novo;
  }

  return {
    async pacotesLista(p = {}, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const b = await base(tx); const hoje = hojeSP();
        const todos = b.peds.filter((x) => ehPacote(x) && x.status !== 'rascunho' && (!p.cliente || x.clienteId === p.cliente)).map((x) => pacoteJ(x, b, hoje));
        const aba = p.aba || 'gestao';
        const naAba = todos.filter((j) => aba === 'todas' || j.emGestao === (aba === 'gestao'));
        const busca = normalizarBusca(p.busca); const dig = String(p.busca || '').replace(/\D/g, '');
        const RENOV = ['a_confirmar', 'aguardando', 'atendimento_solicitado', 'confirmada'];
        const ind = (j, k) => (k === 'gestao' ? j.emGestao : k === 'cobrar' ? j.financeiro.aCobrar : k === 'proximas' ? j.financeiro.proximas : k === 'atraso' ? j.financeiro.vencidoCentavos > 0 : k === 'nf' ? ['nf_a_emitir', 'nf_pendente_envio'].includes(j.nf)
          : k === 'renovacoes' ? RENOV.includes(j.renovacao.situacao) : k === 'operacional' ? j.periodo.semProfissional > 0 || j.situacao === 'a_confirmar' : true);
        const ref = (j) => (p.referencia === 'fim' ? j.periodo.fim : j.periodo.inicio) || hoje;
        const f = naAba.filter((j) => (!busca || normalizarBusca(j.cliente.nome).includes(busca) || normalizarBusca(j.cliente.razaoSocial).includes(busca) || j.codigo.toLowerCase().includes(busca)
            || (dig.length >= 4 && String(b.C[j.cliente.id]?.cpf || b.C[j.cliente.id]?.cnpj || '').replace(/\D/g, '').includes(dig))
            || (b.A.get(j.id) || []).some((a) => normalizarBusca([a.endereco?.logradouro, a.endereco?.bairro, a.endereco?.cidade, a.endereco?.apelido].join(' ')).includes(busca)))
          && (!p.indicador || ind(j, p.indicador)) && (!p.situacao || j.situacao === p.situacao) && (!p.servico || j.servico === p.servico)
          && (!p.renovacao || j.renovacao.modo === p.renovacao || j.renovacao.situacao === p.renovacao) && (!p.cobranca || j.cobrancaNf === p.cobranca)
          && (!p.profissionalModo || j.profissional.modo === p.profissionalModo) && (!p.carga || (p.carga === 'mista' ? j.periodo.cargaMista : j.periodo.cargaMinutos === Number(p.carga) * 60))
          && (!p.diarias || j.periodo.contratadas === Number(p.diarias)) && (!p.desconto || j.financeiro.descontoEspecial) && (!p.de || ref(j) >= p.de) && (!p.ate || ref(j) <= p.ate));
        const prio = (j) => `${j.financeiro.vencidoCentavos > 0 ? 0 : j.situacao === 'a_confirmar' ? 1 : j.financeiro.aCobrar ? 2 : ['nf_a_emitir', 'nf_pendente_envio'].includes(j.nf) ? 3 : j.periodo.semProfissional > 0 ? 4 : 5}${j.periodo.proxima?.data || j.periodo.fim || '9999'}`;
        const venc = (j) => j.financeiro.parcelas.filter((x) => x.status === 'pendente').map((x) => x.venceEm).filter(Boolean).sort()[0] || '9999';
        const chave = { cliente: (j) => normalizarBusca(j.cliente.nome), periodo: (j) => j.periodo.inicio || '9999', vencimento: venc }[p.ordem] || prio;
        f.sort((x, y) => chave(x).localeCompare(chave(y)) || x.codigo.localeCompare(y.codigo));
        const tam = [15, 30, 50].includes(Number(p.tamanho)) ? Number(p.tamanho) : 15; const pag = Math.max(Number(p.pagina) || 1, 1);
        const janela = b.cfgP.cobrancaJanelaDias ?? 7;
        return {
          indicadores: {
            gestao: todos.filter((j) => ind(j, 'gestao')).length, cobrar: todos.filter((j) => ind(j, 'cobrar')).length,
            cobrarCentavos: todos.flatMap((j) => j.financeiro.parcelas).filter((x) => x.grupo === 'a_enviar').reduce((s, x) => s + x.saldoCentavos, 0),
            proximas: todos.filter((j) => ind(j, 'proximas')).length, proximasCentavos: todos.flatMap((j) => j.financeiro.parcelas).filter((x) => x.grupo === 'proximas').reduce((s, x) => s + x.saldoCentavos, 0), janelaDias: janela,
            atraso: todos.filter((j) => ind(j, 'atraso')).length, atrasoCentavos: todos.reduce((s, j) => s + j.financeiro.vencidoCentavos, 0),
            nf: todos.filter((j) => ind(j, 'nf')).length, renovacoes: todos.filter((j) => ind(j, 'renovacoes')).length,
            renovacoesAutomaticas: todos.filter((j) => ind(j, 'renovacoes') && j.renovacao.modo === 'automatica').length, operacional: todos.filter((j) => ind(j, 'operacional')).length },
          contagem: { gestao: todos.filter((j) => j.emGestao).length, historico: todos.filter((j) => !j.emGestao).length },
          total: f.length, itens: f.slice((pag - 1) * tam, pag * tam), pagina: pag, tamanho: tam,
        };
      });
    },

    async pacoteDetalhe(id, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const b = await base(tx); const pe = b.peds.find((x) => x.id === id);
        if (!pe || !ehPacote(pe)) throw new ErroNegocio('NAO_ENCONTRADO', 'Pacote não encontrado');
        const c = b.C[pe.clienteId] || {};
        const ats = b.A.get(pe.id) || [];
        const valores = valoresPedido(pe, ats, b.U[pe.id]?.descontoCentavos || 0);
        const ends = (await tx.todos('enderecos')).filter((e) => e.clienteId === c.id && e.ativo !== false && !e.usoUnico).sort((x, y) => Number(!!y.principal) - Number(!!x.principal));
        return {
          ...pacoteJ(pe, b, hojeSP()),
          diarias: [...ats].sort((x, y) => (x.data + (x.horaInicio || '')).localeCompare(y.data + (y.horaInicio || ''))).map((a) => ({ id: a.id, sequencia: a.sequencia, data: a.data, horaInicio: a.horaInicio || null,
            duracaoMinutos: a.duracaoMinutos || null, status: a.status, servico: a.servico || null, enderecoId: a.enderecoId || null, endereco: a.endereco || null, profissional: b.D[a.diaristaId]?.nome || null,
            profissionalId: a.diaristaId || null, dataOriginal: a.dataOriginal || null, valorCentavos: valores[a.id] ?? null, adicionalAlimentacao: a.adicionalAlimentacao ?? null })),
          clienteDados: { id: c.id, nome: c.nome, razaoSocial: c.razaoSocial || null, documento: c.cnpj || c.cpf || null, tipoDocumento: c.cnpj ? 'cnpj' : 'cpf', telefone: c.telefone || null },
          enderecoFiscal: ends[0] || c.endereco || null,
          eventos: [...(b.E.get(pe.id) || [])].sort((x, y) => String(y.em).localeCompare(String(x.em))).map((e) => ({ tipo: e.tipo, dados: e.dados, porNome: e.porNome, origem: e.origem, em: e.em })),
          historicoPedido: pe.historico || [], condicaoComercial: null,
        };
      });
    },

    async pacoteAcao(id, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'pacoteAcao', sessao, chave, { id, dados }, async () => {
        const pe = await tx.get('pedidos', id);
        if (!pe || !ehPacote(pe)) throw new ErroNegocio('NAO_ENCONTRADO', 'Pacote não encontrado');
        const g = await gestao(tx, pe.id);
        const canal = dados.canal || 'whatsapp';
        if (!['whatsapp', 'email', 'telefone', 'presencial', 'outro'].includes(canal)) throw new ErroNegocio('DADOS_INVALIDOS', 'Canal inválido');
        const hoje = hojeSP();
        let x = null;
        if (['registrar_envio_cobranca', 'programar_cobranca', 'alterar_vencimento'].includes(dados.acao)) {
          x = await tx.get('pagamentos', dados.pagamentoId);
          if (!x || x.pedidoId !== pe.id) throw new ErroNegocio('NAO_ENCONTRADO', 'Cobrança não encontrada neste pacote');
          if (x.status !== 'pendente') throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Esta cobrança não está em aberto (já paga, informada ou cancelada).');
        }
        switch (dados.acao) {
          case 'registrar_envio_cobranca':
            if (pe.faturamento && !g.nf?.numero) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Registre a NF antes de enviar a cobrança.');
            await tx.put('pagamentos', { ...x, enviadoEm: agoraISO() });
            await evento(tx, pe.id, 'cobranca_enviada', { pagamentoId: x.id, parcela: x.parcela, canal, valorCentavos: x.valorCentavos }, sessao); break;
          case 'programar_cobranca':
            if (!dados.data || dados.data < hoje) throw new ErroNegocio('DADOS_INVALIDOS', 'Escolha uma data a partir de hoje');
            await tx.put('pagamentos', { ...x, envioEm: dados.data });
            await evento(tx, pe.id, 'cobranca_programada', { pagamentoId: x.id, data: dados.data }, sessao); break;
          case 'alterar_vencimento':
            exigirAdmin(sessao);
            if (!dados.data) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe o novo vencimento');
            if (!String(dados.motivo || '').trim()) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe o motivo', { motivo: 'Informe o motivo' });
            await tx.put('pagamentos', { ...x, venceEm: dados.data });
            await evento(tx, pe.id, 'vencimento_alterado', { pagamentoId: x.id, de: x.venceEm, para: dados.data, motivo: String(dados.motivo).trim().slice(0, 300) }, sessao); break;
          case 'registrar_envio_conferencia':
            if (!/^[0-9a-f]{6,64}$/.test(String(dados.versao || ''))) throw new ErroNegocio('DADOS_INVALIDOS', 'Versão da programação inválida');
            await tx.put('pacotesGestao', { ...g, conferencia: { versao: dados.versao, enviadaEm: agoraISO(), canal, por: sessao.nome || null } });
            await evento(tx, pe.id, 'conferencia_enviada', { versao: dados.versao, canal }, sessao); break;
          case 'encaminhar_contador': await evento(tx, pe.id, 'contador_encaminhado', { canal }, sessao); break;
          case 'registrar_nf': {
            if (!/^[0-9A-Za-z./-]{1,30}$/.test(String(dados.numero || '').trim())) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe o número da NF', { numero: 'Informe o número da NF' });
            if (!dados.emitidaEm) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe a data de emissão', { emitidaEm: 'Informe a data de emissão' });
            const nf = { numero: String(dados.numero).trim(), emitidaEm: dados.emitidaEm, competencia: dados.competencia || null, valorCentavos: Number(dados.valorCentavos) || pe.totalCentavos || pe.pacote?.totalCentavos || 0,
              obs: String(dados.obs || '').trim().slice(0, 500) || null, registradaEm: agoraISO() };
            await tx.put('pacotesGestao', { ...g, nf });
            await evento(tx, pe.id, 'nf_registrada', nf, sessao); break;
          }
          case 'registrar_envio_nf':
            if (!g.nf?.numero) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Registre a NF antes de enviar.');
            await tx.put('pacotesGestao', { ...g, nf: { ...g.nf, enviadaEm: agoraISO(), canal } });
            await evento(tx, pe.id, 'nf_enviada', { numero: g.nf.numero, canal }, sessao); break;
          case 'renovacao':
            if (g.proximoPedidoId) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Este pacote já foi renovado. Consulte o próximo pacote.');
            if (dados.modo && !['manual', 'automatica'].includes(dados.modo)) throw new ErroNegocio('DADOS_INVALIDOS', 'Modo inválido');
            if (dados.situacao && !['a_confirmar', 'aguardando', 'atendimento_solicitado', 'confirmada', 'pausada', 'nao_renovado'].includes(dados.situacao)) throw new ErroNegocio('DADOS_INVALIDOS', 'Situação inválida');
            await tx.put('pacotesGestao', { ...g, renovacaoModo: dados.modo || g.renovacaoModo || 'manual', renovacaoSituacao: dados.situacao || g.renovacaoSituacao || null, renovacaoObs: String(dados.obs || '').trim().slice(0, 500) || g.renovacaoObs || null });
            await evento(tx, pe.id, 'renovacao', { modo: dados.modo || null, situacao: dados.situacao || null, canal: dados.canal || null }, sessao); break;
          case 'prorrogar_validade': {
            // item 8 (complemento 1): prorrogação autorizada, só administração, com nova data, motivo e histórico
            exigirAdmin(sessao);
            if (!dados.ate) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe a nova data de validade');
            if (String(dados.motivo || '').trim().length < 3) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe o motivo da prorrogação');
            const datasV = (await tx.por('atendimentos', 'pedidoId', pe.id)).filter((a) => a.status !== 'cancelado').map((a) => a.data);
            const cfgPr = (await tx.get('configPrime', 'prime'))?.valor || { pacoteValidadeDias: 31 };
            const v = validadePacote({ inicio: g.validadeInicio || null, dias: cfgPr.pacoteValidadeDias ?? 31, prorrogadaAte: g.validadeProrrogadaAte || null, datas: datasV });
            if (!v.ate) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'A validade começa na primeira diária: este pacote ainda não tem diária agendada.');
            if (dados.ate <= v.ate) throw new ErroNegocio('DADOS_INVALIDOS', 'A nova data precisa ser depois da validade atual');
            await tx.put('pacotesGestao', { ...g, validadeProrrogadaAte: dados.ate });
            await evento(tx, pe.id, 'validade_prorrogada', { de: v.ate, para: dados.ate, motivo: String(dados.motivo).trim().slice(0, 300) }, sessao); break;
          }
          default: throw new ErroNegocio('DADOS_INVALIDOS', 'Ação desconhecida');
        }
        return { ok: true };
      }));
    },

    async gerarRenovacao(id, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'gerarRenovacao', sessao, chave, { id, dados }, async () => {
        const n = await gerar(tx, id, dados.datas || [], sessao, 'equipe');
        return { id: n.id, codigo: codigoPacote(n.numeroSolicitacao) };
      }));
    },

    async rodarRenovacoesAutomaticas(hojeParam, { sessao } = {}) {
      exigirAdmin(sessao);
      return repo.transacao(TODOS, async (tx) => {
        const cfgP = (await tx.get('configPacotes', 'pacotes'))?.valor || CFG_PADRAO;
        if (!cfgP.renovacao?.automaticaLigada) return { ligada: false, geradas: 0, pendencias: 0 };
        const hoje = hojeParam || hojeSP();
        const [a, m] = hoje.split('-').map(Number); const ci = proximoCiclo(a, m); const inicio = `${ci.ano}-${String(ci.mes).padStart(2, '0')}-01`;
        if (hoje < somar(inicio, -(cfgP.renovacao.antecedenciaDias ?? 5))) return { ligada: true, geradas: 0, pendencias: 0, cedo: true };
        let ok = 0; let pend = 0;
        for (const g of (await tx.todos('pacotesGestao')).filter((x) => x.renovacaoModo === 'automatica' && !x.proximoPedidoId && !['pausada', 'nao_renovado'].includes(x.renovacaoSituacao))) {
          const pe = await tx.get('pedidos', g.pedidoId); const c = pe && (await tx.get('clientes', pe.clienteId));
          if (!pe || !c || ['cancelado', 'recusado', 'rascunho'].includes(pe.status)) continue; // no mock (demonstração) tudo é fictício
          const ult = (await tx.por('atendimentos', 'pedidoId', pe.id)).filter((x) => x.status !== 'cancelado').map((x) => x.data).sort().at(-1);
          if (!ult || ult >= inicio) continue;
          try { await gerar(tx, pe.id, [], { ator: 'sistema', nome: 'Renovação automática' }, 'rotina'); ok += 1; } catch (e) {
            await tx.put('pacotesGestao', { ...g, renovacaoSituacao: 'a_confirmar', renovacaoObs: `Renovação automática não gerada: ${e.message}`.slice(0, 500) });
            await evento(tx, pe.id, 'renovacao_falhou', { erro: String(e.message).slice(0, 300) }, { nome: 'Renovação automática' }, 'rotina'); pend += 1;
          }
        }
        return { ligada: true, geradas: ok, pendencias: pend };
      });
    },

    async salvarConfigPacotes(dados = {}, { sessao } = {}) {
      exigirAdmin(sessao);
      return repo.transacao(TODOS, async (tx) => {
        const v = structuredClone((await tx.get('configPacotes', 'pacotes'))?.valor || CFG_PADRAO);
        const d = dados.antecedenciaDias ?? v.renovacao.antecedenciaDias; const j = dados.cobrancaJanelaDias ?? v.cobrancaJanelaDias;
        if (!(d >= 1 && d <= 20) || !(j >= 0 && j <= 30)) throw new ErroNegocio('DADOS_INVALIDOS', 'Antecedência de 1 a 20 dias; janela de cobrança de 0 a 30 dias');
        v.renovacao.antecedenciaDias = Number(d); v.cobrancaJanelaDias = Number(j);
        if ('automaticaLigada' in dados) v.renovacao.automaticaLigada = !!dados.automaticaLigada;
        await registrarHistorico(tx, { base: 'config_pacotes', antigo: (await tx.get('configPacotes', 'pacotes'))?.valor || CFG_PADRAO, novo: v, sessao, agoraISO, gerarId });
        await tx.put('configPacotes', { chave: 'pacotes', valor: v });
        return v;
      });
    },
  };
}
