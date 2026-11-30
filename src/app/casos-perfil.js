// Perfil da cliente (fase E) no mock: mesmas formas de resposta das RPCs da migration 20261201100000_perfil_e.sql
// (perfil_cliente, salvar_perfil_cliente, editar_dados_cliente, perfil_atendimentos, perfil_imoveis, salvar_imovel_detalhe,
// definir_imovel_principal). Valor proporcional das diárias de pacote: src/domain/rateio.js (mesmo algoritmo do SQL).
import { ErroNegocio } from '../domain/modelo.js';
import { distribuirProporcional } from '../domain/rateio.js';

const TODOS = null;
const exigirPrime = (sessao) => { if (sessao?.ator !== 'prime') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a Prime'); };
const soDig = (t) => String(t ?? '').replace(/\D/g, '');
const limpa = (t) => String(t ?? '').trim().replace(/\s+/g, ' ');
const REALIZADA = ['finalizado', 'avaliado'];
const FUTURA = ['agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento'];
const ehPacote = (p) => p?.modalidade === 'pacote';
const ORDEM_ALERTA = ['ocorrencia_grave', 'atencao', 'nao_prospectar'];
const DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];
const NUMEROS = ['metragem', 'quartos', 'banheiros', 'salas', 'cozinhas', 'areaServico', 'areaExterna', 'andar', 'escadas'];

/** Valor proporcional de cada diária não cancelada do pedido (líquido do pedido rateado pelos brutos). */
export function valoresPedido(pedido, atsDoPedido, cupomCentavos = 0) {
  const vivas = atsDoPedido.filter((a) => a.status !== 'cancelado').sort((a, b) => (a.sequencia || 0) - (b.sequencia || 0));
  const brutos = vivas.map((a) => a.valorDiaCentavos || 0); // já inclui a taxa de sábado/feriado
  const soma = brutos.reduce((s, x) => s + x, 0);
  const total = pedido?.totalCentavos ?? pedido?.pacote?.totalCentavos ?? soma;
  const desc = Math.max(soma - total, 0); const cupom = Math.min(cupomCentavos, desc);
  const liq = distribuirProporcional(brutos, desc - cupom, { cupomPrimeira: cupom });
  return Object.fromEntries(vivas.map((a, i) => [a.id, liq[i]]));
}

export function criarCasosPerfil({ repo, idem, agoraISO, hojeSP }) {
  async function dadosCliente(tx, clienteId) {
    const c = await tx.get('clientes', clienteId);
    if (!c || c.anonimizadoEm) throw new ErroNegocio('NAO_ENCONTRADO', 'Cliente não encontrada');
    const peds = (await tx.todos('pedidos')).filter((p) => p.clienteId === c.id && p.status !== 'rascunho');
    const P = Object.fromEntries(peds.map((p) => [p.id, p]));
    const ats = (await tx.todos('atendimentos')).filter((a) => P[a.pedidoId]);
    return { c, peds, P, ats };
  }
  function financeiro(pags, P, hoje) {
    const abertos = pags.filter((g) => P[g.pedidoId] && ['pendente', 'informado_pelo_cliente'].includes(g.status) && !['cancelado', 'recusado'].includes(P[g.pedidoId].status));
    const v = (g) => g.valorCentavos || 0; // já líquido
    const venc = abertos.filter((g) => g.venceEm && g.venceEm < hoje);
    return { situacao: venc.length ? 'atraso' : abertos.length ? 'pendente' : 'em_dia', vencidoCentavos: venc.reduce((s, g) => s + v(g), 0),
      pendenteCentavos: abertos.filter((g) => !g.venceEm || g.venceEm >= hoje).reduce((s, g) => s + v(g), 0) };
  }
  const nomeImovel = (e) => e?.apelido || e?.bairro || null;

  return {
    async perfilCliente(clienteId, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const { c, peds, P, ats } = await dadosCliente(tx, clienteId);
        const hoje = hojeSP();
        const [pags, alts, dias, ends, vincs, conds] = await Promise.all(['pagamentos', 'alertasCliente', 'diaristas', 'enderecos', 'vinculosFixos', 'condicoesComerciais'].map((n) => tx.todos(n)));
        const pf = (await tx.get('perfilCliente', c.id)) || {};
        const D = Object.fromEntries(dias.map((d) => [d.id, d]));
        const pacotes = peds.filter((p) => ehPacote(p) && !['cancelado', 'recusado', 'concluido'].includes(p.status) && ats.some((a) => a.pedidoId === p.id && FUTURA.includes(a.status))).length;
        const fixas = vincs.filter((v) => P[v.pedidoId] && !v.encerradoEm).map((v) => D[v.diaristaId]?.nome).filter(Boolean);
        const tipo = c.parceria ? 'parceira' : pacotes > 0 || fixas.length ? 'recorrente' : 'avulsa';
        const ocs = (await tx.todos('ocorrencias')).filter((o) => o.clienteId === c.id);
        const recl = ocs.length ? ocs.map((o) => ({ ocorrencia: { estado: o.estado } })) : ats.filter((a) => a.ocorrencia);
        const prox = ats.filter((a) => FUTURA.includes(a.status) && a.data >= hoje).sort((a, b) => (a.data + (a.horaInicio || '')).localeCompare(b.data + (b.horaInicio || '')))[0];
        const meusEnds = ends.filter((e) => e.clienteId === c.id && e.ativo).sort((a, b) => Number(!!b.principal) - Number(!!a.principal));
        const princ = meusEnds[0] || (c.endereco ? { ...c.endereco, id: null, principal: true } : null);
        return {
          cabecalho: { id: c.id, nome: c.nome, tipo: c.tipo, situacao: c.origem === 'importado' || peds.length ? 'ativo' : 'pre_cadastro', perfilComercial: tipo,
            alertas: alts.filter((a) => a.clienteId === c.id && a.ativo).sort((a, b) => ORDEM_ALERTA.indexOf(a.tipo) - ORDEM_ALERTA.indexOf(b.tipo)).map((a) => ({ id: a.id, tipo: a.tipo, motivo: a.motivo, criadoEm: a.criadoEm })),
            atendimentos: ats.filter((a) => REALIZADA.includes(a.status)).length, pacotesAtivos: pacotes, reclamacoes: recl.length,
            reclamacoesPendentes: recl.filter((a) => ['aberto', 'em_analise'].includes(a.ocorrencia.estado)).length, financeiro: financeiro(pags, P, hoje) },
          dados: { nome: c.nome, razaoSocial: c.razaoSocial || null, tipoDocumento: c.cnpj ? 'cnpj' : 'cpf', documento: c.cnpj || c.cpf || null, telefone: c.telefone || null, email: c.email || null,
            criadoEm: c.criadoEm || null, origem: c.importacao?.origemCadastro === 'interno' ? 'interno' : c.origem || null, temAcesso: !!c.temAcesso },
          comercial: { tipo, parceria: c.parceria || null, condicao: conds.find((x) => x.clienteId === c.id && x.ativa) || null },
          preferencias: { profissionalPreferida: pf.profissionalPreferida || null, profissionalPreferidaNome: D[pf.profissionalPreferida]?.nome || null, profissionaisFixas: [...new Set(fixas)],
            diasPreferidos: pf.diasPreferidos || [], horarioPreferido: pf.horarioPreferido || null, texto: pf.preferencias || null },
          orientacoes: { gerais: pf.orientacoes || null, internas: pf.internas || null, destaqueAgenda: !!pf.destaqueAgenda, atualizadoEm: pf.atualizadoEm || null, historico: pf.historico || [] },
          proximo: prox ? { atendimentoId: prox.id, data: prox.data, horaInicio: prox.horaInicio, duracaoMinutos: prox.duracaoMinutos, servico: prox.servico || P[prox.pedidoId]?.pacote?.tipoServico,
            status: prox.status, imovel: nomeImovel(prox.endereco), profissional: D[prox.diaristaId]?.nome || null, modalidade: P[prox.pedidoId]?.modalidade || null } : null,
          imovelPrincipal: princ,
        };
      });
    },

    async salvarPerfilCliente(clienteId, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'salvarPerfilCliente', sessao, chave, { clienteId, dados }, async () => {
        const c = await tx.get('clientes', clienteId);
        if (!c || c.anonimizadoEm) throw new ErroNegocio('NAO_ENCONTRADO', 'Cliente não encontrada');
        if (String(dados.preferencias || '').length > 1000 || String(dados.orientacoes || '').length > 2000 || String(dados.internas || '').length > 2000) throw new ErroNegocio('DADOS_INVALIDOS', 'Texto longo demais');
        if (dados.profissionalPreferida && !(await tx.get('diaristas', dados.profissionalPreferida))) throw new ErroNegocio('DADOS_INVALIDOS', 'Profissional não encontrada');
        const ant = await tx.get('perfilCliente', clienteId);
        const t = (x) => String(x ?? '').trim() || null;
        await tx.put('perfilCliente', { clienteId, profissionalPreferida: dados.profissionalPreferida || null, diasPreferidos: (dados.diasPreferidos || []).filter((d) => DIAS.includes(d)),
          horarioPreferido: t(dados.horarioPreferido)?.slice(0, 60) || null, preferencias: t(dados.preferencias), orientacoes: t(dados.orientacoes), internas: t(dados.internas),
          destaqueAgenda: !!dados.destaqueAgenda, atualizadoEm: agoraISO(), atualizadoPor: sessao.id || null,
          historico: ant ? [...(ant.historico || []), { em: ant.atualizadoEm, por: ant.atualizadoPor, preferencias: ant.preferencias, orientacoes: ant.orientacoes, internas: ant.internas }] : [] });
        return { ok: true };
      }));
    },

    async editarDadosCliente(clienteId, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'editarDadosCliente', sessao, chave, { clienteId, dados }, async () => {
        const c = await tx.get('clientes', clienteId);
        if (!c || c.anonimizadoEm) throw new ErroNegocio('NAO_ENCONTRADO', 'Cliente não encontrada');
        const nome = limpa(dados.nome ?? c.nome); const tel = soDig(dados.telefone ?? c.telefone); const email = String(dados.email ?? c.email ?? '').trim().toLowerCase();
        if (nome.length < 3 || nome.length > 120) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe o nome', { nome: 'Informe o nome' });
        if (!/^[1-9]\d{9,10}$/.test(tel)) throw new ErroNegocio('DADOS_INVALIDOS', 'Telefone inválido', { telefone: 'Telefone com DDD' });
        if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ErroNegocio('DADOS_INVALIDOS', 'E-mail inválido', { email: 'E-mail inválido' });
        if ((await tx.todos('clientes')).some((x) => x.id !== c.id && !x.anonimizadoEm && (soDig(x.telefone) === tel || (email && String(x.email || '').toLowerCase() === email)))) {
          throw new ErroNegocio('CONFLITO', 'Já existe outro cadastro com esse telefone ou e-mail.');
        }
        await tx.put('clientes', { ...c, nome, telefone: tel, email: email || null, atualizadoEm: agoraISO() });
        return { ok: true };
      }));
    },

    async perfilAtendimentos(clienteId, p = {}, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const { P, ats } = await dadosCliente(tx, clienteId);
        const hoje = hojeSP();
        const [pags, avs, dias] = await Promise.all(['pagamentos', 'avaliacoes', 'diaristas'].map((n) => tx.todos(n)));
        const D = Object.fromEntries(dias.map((d) => [d.id, d]));
        const valores = {};
        const usos = await tx.todos('cuponsUso');
        for (const pid of Object.keys(P)) Object.assign(valores, valoresPedido(P[pid], ats.filter((a) => a.pedidoId === pid), usos.find((u) => u.pedidoId === pid)?.descontoCentavos || 0));
        const abertos = (g) => ['pendente', 'informado_pelo_cliente'].includes(g.status);
        const base = ats.filter((a) => (!p.de || a.data >= p.de) && (!p.ate || a.data <= p.ate)).map((a) => {
          const ped = P[a.pedidoId];
          let pagamento;
          if (ehPacote(ped)) {
            const gs = pags.filter((g) => g.pedidoId === ped.id);
            pagamento = gs.some((g) => abertos(g) && g.venceEm < hoje) ? 'pacote_atraso' : gs.some(abertos) ? 'pacote_aberto' : 'pacote';
          } else {
            const g = pags.filter((x) => x.atendimentoId === a.id).sort((x, y) => String(y.criadoEm).localeCompare(String(x.criadoEm)))[0]
              || pags.filter((x) => x.pedidoId === ped.id && !x.atendimentoId).sort((x, y) => String(y.criadoEm).localeCompare(String(x.criadoEm)))[0];
            pagamento = !g ? 'sem_cobranca' : g.status === 'confirmado' ? 'pago' : ['estornado', 'cancelado'].includes(g.status) ? g.status : g.venceEm < hoje ? 'atraso' : 'aberto';
          }
          const nota = avs.find((v) => v.atendimentoId === a.id)?.notaFinal ?? null;
          const situacao = a.status === 'cancelado' ? 'cancelado' : a.dataOriginal ? 'reagendado' : REALIZADA.includes(a.status) ? 'concluido' : 'agendado';
          const avaliacao = !REALIZADA.includes(a.status) ? 'nao_aplicavel' : nota === null ? 'nao_respondida' : 'recebida';
          return { a, ped, pagamento, nota, situacao, avaliacao, reclamacao: !!a.ocorrencia };
        });
        const f = base.filter((x) => (!p.situacao || x.situacao === p.situacao) && (!p.profissional || x.a.diaristaId === p.profissional)
          && (!p.imovel || x.a.enderecoId === p.imovel) && (!p.servico || (x.a.servico || x.ped.pacote?.tipoServico) === p.servico)
          && (!p.carga || x.a.duracaoMinutos === Number(p.carga) * 60) && (!p.modalidade || (p.modalidade === 'pacote') === ehPacote(x.ped))
          && (!p.pacote || x.ped.id === p.pacote) && (!p.avaliacao || x.avaliacao === p.avaliacao) && (!p.reclamacoes || x.reclamacao)
          && (!p.financeiro || (p.financeiro === 'atraso' && ['atraso', 'pacote_atraso'].includes(x.pagamento)) || (p.financeiro === 'aberto' && ['aberto', 'pacote_aberto'].includes(x.pagamento))
            || (p.financeiro === 'pago' && ['pago', 'pacote'].includes(x.pagamento))));
        f.sort((x, y) => (y.a.data + (y.a.horaInicio || '')).localeCompare(x.a.data + (x.a.horaInicio || '')));
        const tam = [15, 30, 50].includes(Number(p.tamanho)) ? Number(p.tamanho) : 15; const pag = Math.max(Number(p.pagina) || 1, 1);
        const conta = (s) => base.filter((x) => x.situacao === s).length;
        const unico = (xs) => [...new Map(xs.map((x) => [x.id, x])).values()];
        return {
          indicadores: { concluidos: conta('concluido'), reagendados: conta('reagendado'), cancelados: conta('cancelado'), todos: base.length },
          total: f.length, pagina: pag, tamanho: tam,
          itens: f.slice((pag - 1) * tam, pag * tam).map(({ a, ped, pagamento, nota, situacao, avaliacao, reclamacao }) => ({
            id: a.id, pedidoId: ped.id, numero: ped.numeroSolicitacao ?? null, data: a.data, horaInicio: a.horaInicio || null, servico: a.servico || ped.pacote?.tipoServico || null,
            profissional: D[a.diaristaId]?.nome || null, profissionalId: a.diaristaId || null, foto: D[a.diaristaId]?.foto || null, duracaoMinutos: a.duracaoMinutos || null,
            imovel: nomeImovel(a.endereco), bairro: a.endereco?.bairro || null, cidade: a.endereco?.cidade || null,
            valorCentavos: valores[a.id] ?? a.valorDiaCentavos ?? null, modalidade: ped.modalidade || null, sequencia: a.sequencia || null,
            diariasPacote: ehPacote(ped) ? ats.filter((z) => z.pedidoId === ped.id && z.status !== 'cancelado').length : null,
            pagamento, avaliacao, nota, reclamacao, situacao, status: a.status })),
          opcoes: {
            profissionais: unico(base.filter((x) => x.a.diaristaId).map((x) => ({ id: x.a.diaristaId, nome: D[x.a.diaristaId]?.nome || 'Profissional' }))),
            imoveis: unico(base.filter((x) => x.a.enderecoId).map((x) => ({ id: x.a.enderecoId, nome: nomeImovel(x.a.endereco) }))),
            pacotes: unico(base.filter((x) => ehPacote(x.ped)).map((x) => ({ id: x.ped.id, numero: x.ped.numeroSolicitacao ?? null }))),
          },
        };
      });
    },

    async perfilImoveis(clienteId, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const { c, ats } = await dadosCliente(tx, clienteId);
        const [ends, dets, auts] = await Promise.all(['enderecos', 'imoveisDetalhe', 'autorizacoesCep'].map((n) => tx.todos(n)));
        let meus = ends.filter((e) => e.clienteId === c.id);
        if (!meus.length && c.endereco) meus = [{ ...c.endereco, id: `principal-${c.id}`, clienteId: c.id, principal: true, ativo: true, usoUnico: false, apelido: c.endereco.apelido || 'Endereço principal' }];
        const ordem = (e) => [e.ativo ? 0 : 1, e.principal ? 0 : 1, e.usoUnico ? 1 : 0].join('');
        return {
          imoveis: meus.sort((a, b) => ordem(a).localeCompare(ordem(b)) || String(a.criadoEm || '').localeCompare(String(b.criadoEm || ''))).map((e) => {
            const d = dets.find((x) => x.enderecoId === e.id) || {};
            const ultimo = ats.filter((a) => a.enderecoId === e.id || (!a.enderecoId && e.principal)).sort((a, b) => b.data.localeCompare(a.data))[0];
            const aut = auts.filter((z) => z.clienteId === c.id && soDig(z.cep) === soDig(e.cep)).sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)))[0];
            const adicional = e.regiao?.taxaCentavos || 0;
            return { ...e, usoUnico: !!e.usoUnico, ativo: e.ativo !== false, caracteristicas: d.caracteristicas || ultimo?.caracteristicas || {},
              acesso: d.acesso || null, orientacoesLimpeza: d.orientacoesLimpeza || null, observacoes: d.observacoes || null,
              cobertura: aut ? 'autorizacao' : adicional > 0 ? 'adicional' : 'atendida', regiao: e.regiao?.nome || e.cidade || null, adicionalCentavos: adicional,
              atendimentos: ats.filter((a) => a.status !== 'cancelado' && (a.enderecoId === e.id || (!a.enderecoId && e.principal))).length,
              autorizacao: aut ? { situacao: aut.situacao, expiraEm: aut.expiraEm || null, usadoEm: aut.usadoEm || null } : null };
          }),
        };
      });
    },

    async salvarImovelDetalhe(enderecoId, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'salvarImovelDetalhe', sessao, chave, { enderecoId, dados }, async () => {
        const e = await tx.get('enderecos', enderecoId);
        if (!e) throw new ErroNegocio('NAO_ENCONTRADO', 'Imóvel não encontrado');
        const car = {};
        for (const [k, v] of Object.entries(dados.caracteristicas || {})) {
          if (NUMEROS.includes(k)) { if (!/^\d{1,4}$/.test(String(v))) throw new ErroNegocio('DADOS_INVALIDOS', 'Use números inteiros nas características'); car[k] = Number(v); }
          else if (k === 'elevador') car[k] = v === true || v === 'true';
          else if (k === 'animais' && v && typeof v === 'object') car.animais = { caes: Math.min(Math.max(Number(v.caes) || 0, 0), 20), gatos: Math.min(Math.max(Number(v.gatos) || 0, 0), 20) };
        }
        if (String(dados.acesso || '').length > 1000 || String(dados.orientacoesLimpeza || '').length > 2000 || String(dados.observacoes || '').length > 2000) throw new ErroNegocio('DADOS_INVALIDOS', 'Texto longo demais');
        const t = (x) => String(x ?? '').trim() || null;
        await tx.put('imoveisDetalhe', { enderecoId, caracteristicas: car, acesso: t(dados.acesso), orientacoesLimpeza: t(dados.orientacoesLimpeza), observacoes: t(dados.observacoes), atualizadoEm: agoraISO() });
        if (t(dados.apelido)) await tx.put('enderecos', { ...e, apelido: t(dados.apelido).slice(0, 60) });
        return { ok: true };
      }));
    },

    async definirImovelPrincipal(enderecoId, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, async (tx) => {
        const e = await tx.get('enderecos', enderecoId);
        if (!e || e.ativo === false || e.usoUnico) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Só um imóvel salvo e ativo pode ser o principal');
        for (const x of await tx.por('enderecos', 'clienteId', e.clienteId)) if (x.principal && x.id !== e.id) await tx.put('enderecos', { ...x, principal: false });
        await tx.put('enderecos', { ...e, principal: true });
        return { ok: true };
      });
    },
  };
}
