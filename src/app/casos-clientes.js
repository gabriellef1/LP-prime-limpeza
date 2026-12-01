// Módulo Clientes (fase D) no mock: mesmas formas de resposta das RPCs da migration 20261130100000_clientes_d.sql
// (clientes_lista, recuperacao_lista, acao_recuperacao, definir/retirar_alerta_cliente, alertas_do_cliente,
// criar_cliente_interno, lgpd_lista, lgpd_acao, salvar_config_clientes). As regras puras vêm de src/domain/clientes.js.
import { ErroNegocio } from '../domain/modelo.js';
import { situacaoRecuperacao, PRAZOS_RECUPERACAO_PADRAO, normalizarBusca } from '../domain/clientes.js';
import { registrarHistorico, prazosAtuais } from './casos-prazos.js';
import { situacaoPrazoLgpd, limiteLgpd, prazoLgpd } from '../domain/prazos-valores.js';

const TODOS = null;
const exigirPrime = (sessao) => { if (sessao?.ator !== 'prime') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a Prime'); };
const soDig = (t) => String(t ?? '').replace(/\D/g, '');
const limpa = (t) => String(t ?? '').trim().replace(/\s+/g, ' ');
const REALIZADA = ['finalizado', 'avaliado'];
const FUTURA = ['agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento'];
const ehPacote = (p) => p?.modalidade === 'pacote' || p?.pacote?.modalidade === 'pacote' || (p?.pacote?.frequencia && p.pacote.frequencia !== 'avulso');
const ORDEM_ALERTA = ['ocorrencia_grave', 'atencao', 'nao_prospectar'];

export function criarCasosClientes({ repo, idem, agoraISO, hojeSP, gerarId }) {
  async function config(tx, chave) {
    const c = (await tx.todos('configClientes')).find((x) => x.chave === chave);
    return c?.valor || (chave === 'recuperacao' ? { ...PRAZOS_RECUPERACAO_PADRAO } : { diasPrazo: 15, diasAviso: 3 });
  }
  const alertasAtivos = (todos, clienteId) => todos.filter((a) => a.clienteId === clienteId && a.ativo)
    .sort((a, b) => ORDEM_ALERTA.indexOf(a.tipo) - ORDEM_ALERTA.indexOf(b.tipo)).map((a) => ({ id: a.id, tipo: a.tipo, motivo: a.motivo, criadoEm: a.criadoEm }));

  return {
    // ---------------------------------------------------------------- 14: alertas e restrições
    async definirAlertaCliente(clienteId, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'definirAlertaCliente', sessao, chave, { clienteId, dados }, async () => {
        const tipo = dados.tipo; const motivo = limpa(dados.motivo);
        if (!['atencao', 'ocorrencia_grave', 'nao_prospectar'].includes(tipo)) throw new ErroNegocio('DADOS_INVALIDOS', 'Escolha o tipo do alerta');
        // resposta 2 da Isa (30/11): o atendimento também aplica e retira; motivo opcional na restrição
        const motivoFinal = tipo === 'nao_prospectar' && !motivo ? 'Motivo não informado' : motivo;
        if (motivoFinal.length < 3 || motivoFinal.length > 500) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe o motivo (3 a 500 caracteres)', { motivo: 'Informe o motivo' });
        const c = await tx.get('clientes', clienteId);
        if (!c || c.anonimizadoEm) throw new ErroNegocio('NAO_ENCONTRADO', 'Cliente não encontrada');
        if ((await tx.todos('alertasCliente')).some((a) => a.clienteId === clienteId && a.tipo === tipo && a.ativo)) throw new ErroNegocio('CONFLITO', 'Este alerta já está ativo');
        const a = { id: gerarId(), clienteId, tipo, motivo: motivoFinal, ativo: true, criadoPor: sessao.id || null, criadoPorNome: sessao.nome || null, criadoEm: agoraISO() };
        await tx.put('alertasCliente', a);
        if (tipo === 'nao_prospectar') {
          for (const ra of await tx.por('rascunhos', 'clienteId', clienteId)) {
            if (ra.situacao === 'ativo' && ra.acao === 'retorno_programado') await tx.put('rascunhos', { ...ra, acao: 'arquivado', acaoEm: agoraISO(), retornoEm: null });
          }
        }
        return { id: a.id, tipo, motivo: motivoFinal, criadoEm: a.criadoEm };
      }));
    },
    async retirarAlertaCliente(id, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'retirarAlertaCliente', sessao, chave, { id, dados }, async () => {
        const a = await tx.get('alertasCliente', id);
        if (!a || !a.ativo) throw new ErroNegocio('NAO_ENCONTRADO', 'Alerta não encontrado ou já retirado');
        await tx.put('alertasCliente', { ...a, ativo: false, retiradoEm: agoraISO(), retiradoPor: sessao.id || null, retiradoPorNome: sessao.nome || null, retiradoMotivo: limpa(dados.motivo).slice(0, 500) || null });
        return { id, ativo: false };
      }));
    },
    async alertasClientes(ids = [], { sessao } = {}) {
      exigirPrime(sessao);
      const l = await repo.leitura(TODOS, (tx) => tx.todos('alertasCliente'));
      const m = {};
      for (const id of new Set(ids)) { const a = alertasAtivos(l, id); if (a.length) m[id] = a; }
      return m;
    },
    async alertasDoCliente(clienteId, { sessao } = {}) {
      exigirPrime(sessao);
      const l = await repo.leitura(TODOS, (tx) => tx.todos('alertasCliente'));
      return l.filter((a) => a.clienteId === clienteId).sort((a, b) => b.criadoEm.localeCompare(a.criadoEm))
        .map((a) => ({ id: a.id, tipo: a.tipo, motivo: a.motivo, ativo: a.ativo, criadoEm: a.criadoEm, criadoPor: a.criadoPorNome, retiradoEm: a.retiradoEm || null, retiradoMotivo: a.retiradoMotivo || null, retiradoPor: a.retiradoPorNome || null }));
    },

    // ---------------------------------------------------------------- 02: página geral
    async clientesLista(p = {}, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const [cls, peds, ats, ends, alts] = await Promise.all(['clientes', 'pedidos', 'atendimentos', 'enderecos', 'alertasCliente'].map((n) => tx.todos(n)));
        const hoje = hojeSP(); const agora = agoraISO(); const ini = `${hoje.slice(0, 7)}-01`;
        const iniAnt = (() => { const [y, m] = hoje.split('-').map(Number); return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`; })();
        const pedsPor = new Map(); for (const x of peds) (pedsPor.get(x.clienteId) || pedsPor.set(x.clienteId, []).get(x.clienteId)).push(x);
        const P = Object.fromEntries(peds.map((x) => [x.id, x]));
        const atsPor = new Map(); for (const a of ats) { const cid = P[a.pedidoId]?.clienteId; if (cid) (atsPor.get(cid) || atsPor.set(cid, []).get(cid)).push(a); }
        const definitivo = (c) => !c.anonimizadoEm && (c.origem === 'importado' || (pedsPor.get(c.id) || []).some((x) => x.status !== 'rascunho'));
        const linhas = cls.filter(definitivo).map((c) => {
          const meus = atsPor.get(c.id) || [];
          const real = meus.filter((a) => REALIZADA.includes(a.status));
          const fut = meus.filter((a) => a.data >= hoje && FUTURA.includes(a.status) && !['cancelado', 'recusado'].includes(P[a.pedidoId]?.status));
          const saldo = meus.filter((a) => ehPacote(P[a.pedidoId]) && !['cancelado', 'recusado', 'concluido'].includes(P[a.pedidoId]?.status) && FUTURA.includes(a.status)).length;
          const meusEnds = ends.filter((e) => e.clienteId === c.id && e.ativo).sort((a, b) => Number(!!b.principal) - Number(!!a.principal));
          const e0 = meusEnds[0] || c.endereco || {};
          const met = [...meus].filter((a) => a.caracteristicas?.metragem).sort((a, b) => b.data.localeCompare(a.data))[0]?.caracteristicas?.metragem ?? null;
          return {
            c, id: c.id, nome: c.nome, tipo: c.tipo, tipoDocumento: c.cnpj ? 'cnpj' : 'cpf', parceria: !!c.parceria, origem: c.origem, alertas: alertasAtivos(alts, c.id), telefone: c.telefone,
            endereco: { rua: [e0.logradouro, e0.numero, e0.complemento].filter(Boolean).join(', ') || null, bairro: e0.bairro || null, cidade: e0.cidade || null, metragem: met, adicionais: Math.max(meusEnds.length - 1, 0) },
            servicos: [...new Set(meus.map((a) => a.servico || P[a.pedidoId]?.pacote?.tipoServico).filter(Boolean))], saldo, realizadas: real.length,
            ultimo: real.map((a) => a.data).sort().at(-1) || null, proximo: fut.map((a) => a.data).sort()[0] || null,
            ultimaSolicitacao: (pedsPor.get(c.id) || []).filter((x) => x.status !== 'rascunho').map((x) => x.criadoEm).sort().at(-1) || null, ends: meusEnds,
          };
        });
        const busca = normalizarBusca(p.busca); const dig = soDig(p.busca);
        const contem = (t) => normalizarBusca(t).includes(busca);
        const naoProsp = (l) => l.alertas.some((a) => a.tipo === 'nao_prospectar');
        const diasDesde = (iso) => Math.floor((Date.parse(agora) - Date.parse(iso)) / 86400000);
        const faixa = (l) => { if (!l.ultimaSolicitacao) return null; const d = diasDesde(l.ultimaSolicitacao); return d >= 90 ? '90+' : d >= 60 ? '60-89' : d >= 30 ? '30-59' : null; };
        const f = linhas.filter((l) => (!busca || contem(l.nome) || contem(l.c.email) || contem(l.c.razaoSocial) || (dig.length >= 4 && (soDig(l.c.cpf || l.c.cnpj).includes(dig) || soDig(l.telefone).includes(dig)))
            || l.ends.some((e) => contem([e.logradouro, e.bairro, e.cidade, e.apelido, e.numero].join(' '))) || contem([l.c.endereco?.logradouro, l.c.endereco?.bairro, l.c.endereco?.cidade].join(' ')))
          && (!p.cidade || normalizarBusca(l.endereco.cidade).includes(normalizarBusca(p.cidade)) || l.ends.some((e) => normalizarBusca(e.cidade).includes(normalizarBusca(p.cidade))))
          && (!p.servico || l.servicos.includes(p.servico))
          && (!p.saldo || (p.saldo === 'com' ? l.saldo > 0 : l.saldo === 0))
          && (!p.restricao || (p.restricao === 'qualquer' ? l.alertas.length > 0 : l.alertas.some((a) => a.tipo === p.restricao)))
          && (!p.tipoPessoa || (p.tipoPessoa === 'pj' ? l.tipoDocumento === 'cnpj' : l.tipoDocumento !== 'cnpj'))
          && (!p.origem || l.origem === p.origem)
          && (!p.cadastroDe || String(l.c.criadoEm).slice(0, 10) >= p.cadastroDe) && (!p.cadastroAte || String(l.c.criadoEm).slice(0, 10) <= p.cadastroAte)
          && (!p.nuncaAtendidos || l.realizadas === 0) && (!p.parceria || l.parceria)
          && (!p.indicador || (p.indicador === 'novos' && String(l.c.criadoEm).slice(0, 10) >= ini) || (p.indicador === 'pacote' && l.saldo > 0) || (p.indicador === 'atendidos' && (l.ultimo || '') >= ini))
          && (!p.reativacao || (!naoProsp(l) && faixa(l) === p.reativacao)));
        const ord = p.ordem;
        f.sort((a, b) => (ord === 'ultimo' ? String(b.ultimo || '').localeCompare(String(a.ultimo || '')) : ord === 'proximo' ? String(a.proximo || '9').localeCompare(String(b.proximo || '9')) : ord === 'realizadas' ? b.realizadas - a.realizadas : 0)
          || normalizarBusca(a.nome).localeCompare(normalizarBusca(b.nome)));
        const lim = Math.min(Math.max(Number(p.limite) || 15, 1), 100); const pag = Math.max(Number(p.pagina) || 1, 1);
        const itens = f.slice((pag - 1) * lim, pag * lim).map(({ c, ends: _e, ultimaSolicitacao: _u, ...x }) => x);
        const atendidosEm = (de, ate) => new Set(ats.filter((a) => REALIZADA.includes(a.status) && a.data >= de && a.data < ate).map((a) => P[a.pedidoId]?.clienteId).filter(Boolean)).size;
        const indicadores = {
          total: linhas.length, novos: linhas.filter((l) => String(l.c.criadoEm).slice(0, 10) >= ini).length,
          novosAnterior: linhas.filter((l) => String(l.c.criadoEm).slice(0, 10) >= iniAnt && String(l.c.criadoEm).slice(0, 10) < ini).length,
          atendidos: atendidosEm(ini, `${hoje}~`), atendidosAnterior: atendidosEm(iniAnt, ini), pacote: linhas.filter((l) => l.saldo > 0).length,
        };
        const reativacao = { '30-59': 0, '60-89': 0, '90+': 0 };
        for (const l of linhas) { const k = faixa(l); if (k && !naoProsp(l)) reativacao[k]++; }
        return { total: f.length, pagina: pag, limite: lim, itens, indicadores, reativacao };
      });
    },
    async criarClienteInterno(dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'criarClienteInterno', sessao, chave, dados, async () => {
        const pj = dados.tipoPessoa === 'pj';
        const doc = soDig(dados.documento); const nome = limpa(dados.nome); const tel = soDig(dados.telefone); const email = limpa(dados.email).toLowerCase();
        if (pj ? doc.length !== 14 : doc.length !== 11) throw new ErroNegocio('DADOS_INVALIDOS', pj ? 'CNPJ deve ter 14 números' : 'CPF deve ter 11 números', { documento: 'Documento inválido' });
        if (nome.length < 2 || nome.length > 120) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe o nome', { nome: 'Informe o nome' });
        if (!/^\d{10,11}$/.test(tel)) throw new ErroNegocio('DADOS_INVALIDOS', 'Telefone com DDD (10 ou 11 números)', { telefone: 'Telefone com DDD' });
        if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ErroNegocio('DADOS_INVALIDOS', 'E-mail inválido', { email: 'E-mail inválido' });
        const dup = (await tx.todos('clientes')).find((c) => !c.anonimizadoEm && ((c.cpf || c.cnpj) === doc || soDig(c.telefone) === tel || (email && c.email === email)));
        if (dup) return { duplicado: true, id: dup.id };
        const c = { id: gerarId(), tipo: pj ? 'empresa' : 'residencial', nome, telefone: tel, email: email || null, ...(pj ? { cnpj: doc, razaoSocial: nome } : { cpf: doc }), endereco: {},
          origem: 'importado', importacao: { origemCadastro: 'interno', origemCliente: limpa(dados.origem) || null, por: sessao.id || null, em: agoraISO() }, criadoEm: agoraISO() };
        await tx.put('clientes', c);
        return { duplicado: false, id: c.id };
      }));
    },

    // ---------------------------------------------------------------- 03: Recuperação
    async recuperacaoLista(p = {}, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const [ras, cls, peds, ats, alts] = await Promise.all(['rascunhos', 'clientes', 'pedidos', 'atendimentos', 'alertasCliente'].map((n) => tx.todos(n)));
        const prazos = await config(tx, 'recuperacao'); const agora = agoraISO(); const ini = `${hojeSP().slice(0, 7)}-01`;
        const C = Object.fromEntries(cls.map((c) => [c.id, c])); const P = Object.fromEntries(peds.map((x) => [x.id, x]));
        const linhas = ras.filter((r) => C[r.clienteId] && !C[r.clienteId].anonimizadoEm).map((r) => {
          const c = C[r.clienteId];
          const alertas = alertasAtivos(alts, c.id);
          const restricao = alertas.some((a) => a.tipo === 'nao_prospectar');
          const jaEnviou = peds.some((x) => x.clienteId === c.id && x.id !== r.pedidoId && x.criadoEm < (r.concluidoEm || agora));
          const realizadas = ats.filter((a) => P[a.pedidoId]?.clienteId === c.id && REALIZADA.includes(a.status)).length;
          const ultimaContratacao = peds.filter((x) => x.clienteId === c.id && x.id !== r.pedidoId && x.status !== 'recusado').map((x) => x.criadoEm).sort().at(-1) || null;
          const sit = situacaoRecuperacao(r, { agora, prazos, restricao, telefoneValido: /^\d{10,11}$/.test(soDig(c.telefone)) });
          return { r, c, sit, jaEnviou, realizadas, ultimaContratacao, alertas, restricao };
        });
        const f = linhas.filter((l) => (p.situacao ? l.sit === p.situacao : !['recuperado', 'arquivado', 'sem_interesse'].includes(l.sit))
          && (!p.tipo || (p.tipo === 'cadastros' ? !l.jaEnviou : l.jaEnviou)) && (!p.etapa || l.r.etapa === p.etapa)
          && (!p.cidade || normalizarBusca(l.r.dados?.endereco?.novo?.cidade || l.c.endereco?.cidade).includes(normalizarBusca(p.cidade)))
          && (!p.restricoes || (p.restricoes === 'com' ? l.alertas.length > 0 : l.alertas.length === 0))
          && (!p.de || l.r.iniciadoEm.slice(0, 10) >= p.de) && (!p.ate || l.r.iniciadoEm.slice(0, 10) <= p.ate)
          && (!p.recuperadoMes || (l.sit === 'recuperado' && l.r.recuperadoTipo && (l.r.concluidoEm || '') >= ini)));
        const hojeFim = `${hojeSP()}T23:59:59.999Z`;
        const prio = (l) => (l.sit === 'retorno_programado' && l.r.retornoEm <= hojeFim ? 0 : l.sit === 'disponivel' ? 1 : l.sit === 'retorno_programado' ? 2 : 3);
        f.sort((a, b) => prio(a) - prio(b) || (a.sit === 'retorno_programado' ? String(a.r.retornoEm).localeCompare(String(b.r.retornoEm)) : 0) || b.r.atualizadoEm.localeCompare(a.r.atualizadoEm));
        const lim = Math.min(Math.max(Number(p.limite) || 15, 1), 100); const pag = Math.max(Number(p.pagina) || 1, 1);
        const itens = f.slice((pag - 1) * lim, pag * lim).map((l) => ({
          id: l.r.id, clienteId: l.c.id, nome: l.c.nome, telefone: l.c.telefone, alertas: l.alertas,
          historico: l.realizadas > 0 ? 'atendido' : l.jaEnviou ? 'cadastrado' : 'primeiro', realizadas: l.realizadas, ultimaContratacao: l.ultimaContratacao,
          bairro: l.r.dados?.endereco?.novo?.bairro || l.c.endereco?.bairro || null, cidade: l.r.dados?.endereco?.novo?.cidade || l.c.endereco?.cidade || null,
          etapa: l.r.etapa, modalidade: l.r.dados?.modalidade || '', iniciadoEm: l.r.iniciadoEm, atualizadoEm: l.r.atualizadoEm, ultimoContatoEm: l.r.ultimoContatoEm || null,
          situacao: l.sit, retornoEm: l.r.retornoEm || null, retornoObs: l.r.retornoObs || null, recuperadoTipo: l.r.recuperadoTipo || null, restricao: l.restricao, contatos: l.r.contatos || 0,
          servico: l.r.dados?.servico || '', duracaoHoras: l.r.dados?.duracaoHoras || null,
        }));
        const ativos = (l) => l.r.situacao === 'ativo' && !['arquivado', 'sem_interesse'].includes(l.sit);
        const recMes = (l, t) => l.sit === 'recuperado' && (t ? l.r.recuperadoTipo === t : !!l.r.recuperadoTipo) && (l.r.concluidoEm || '') >= ini;
        const indicadores = { cadastros: linhas.filter((l) => ativos(l) && !l.jaEnviou).length, solicitacoes: linhas.filter((l) => ativos(l) && l.jaEnviou).length,
          disponiveis: linhas.filter((l) => l.sit === 'disponivel').length, recuperadosMes: linhas.filter((l) => recMes(l)).length,
          recuperadosEspontanea: linhas.filter((l) => recMes(l, 'espontanea')).length, recuperadosPosContato: linhas.filter((l) => recMes(l, 'pos_contato')).length };
        return { total: f.length, pagina: pag, limite: lim, itens, indicadores, prazos };
      });
    },
    async acaoRecuperacao(id, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'acaoRecuperacao', sessao, chave, { id, dados }, async () => {
        const ra = await tx.get('rascunhos', id);
        if (!ra || ra.situacao !== 'ativo') throw new ErroNegocio('NAO_ENCONTRADO', 'Oportunidade não encontrada ou já encerrada');
        const acao = dados.acao;
        if (!['contatado', 'retorno_programado', 'sem_interesse', 'arquivado'].includes(acao)) throw new ErroNegocio('DADOS_INVALIDOS', 'Ação inválida');
        if (['contatado', 'retorno_programado'].includes(acao) && (await tx.todos('alertasCliente')).some((a) => a.clienteId === ra.clienteId && a.ativo && a.tipo === 'nao_prospectar')) {
          throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Cliente com restrição "Não prospectar": ações comerciais desabilitadas');
        }
        let retornoEm = null; let obs = null;
        if (acao === 'retorno_programado') {
          retornoEm = dados.retornoEm && !Number.isNaN(Date.parse(dados.retornoEm)) ? new Date(dados.retornoEm).toISOString() : null;
          if (!retornoEm) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe a data e o horário do retorno', { retornoEm: 'Informe a data e o horário do retorno' });
          obs = limpa(dados.observacao).slice(0, 300) || null;
        }
        const agora = agoraISO();
        const novo = { ...ra, acao, acaoEm: agora, acaoPor: sessao.id || null, retornoEm, retornoObs: obs, contatos: (ra.contatos || 0) + (acao === 'contatado' ? 1 : 0),
          ultimoContatoEm: acao === 'contatado' ? agora : ra.ultimoContatoEm || null, historico: [...(ra.historico || []), { acao, em: agora, por: sessao.id || null, retornoEm, obs }] };
        await tx.put('rascunhos', novo);
        return { id, acao, acaoEm: agora, contatos: novo.contatos };
      }));
    },
    async salvarConfigClientes(chaveCfg, valor, { sessao } = {}) {
      exigirPrime(sessao);
      if (sessao.papel !== 'prime_admin') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a administração muda os prazos');
      const ok = chaveCfg === 'recuperacao' ? Number.isInteger(valor?.horasDisponivel) && valor.horasDisponivel >= 1 && valor.horasDisponivel <= 72 && Number.isInteger(valor?.diasArquivar) && valor.diasArquivar >= 1 && valor.diasArquivar <= 365
        : chaveCfg === 'lgpd' ? Number.isInteger(valor?.diasPrazo) && valor.diasPrazo >= 1 && valor.diasPrazo <= 90 && Number.isInteger(valor?.diasAviso) && valor.diasAviso >= 0 && valor.diasAviso <= 30 : false;
      if (!ok) throw new ErroNegocio('DADOS_INVALIDOS', 'Prazos inválidos');
      // mescla (como o banco): gravar os prazos gerais não apaga o prazo por tipo de pedido de dados
      return repo.transacao(TODOS, async (tx) => {
        const antigo = await config(tx, chaveCfg); const novo = { ...antigo, ...valor };
        await registrarHistorico(tx, { base: `config_clientes.${chaveCfg}`, antigo, novo, sessao, agoraISO, gerarId });
        await tx.put('configClientes', { chave: chaveCfg, valor: novo, atualizadoEm: agoraISO() });
        return novo;
      });
    },

    // ---------------------------------------------------------------- 04: LGPD (mesma regra de lgpd_lista/lgpd_acao; prazo por tipo desde 30/11)
    async lgpdLista(p = {}, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const cfg = await prazosAtuais(tx); const agora = agoraISO(); const ini = `${hojeSP().slice(0, 7)}-01`;
        const [ts, cls, dias] = await Promise.all(['pedidosTitular', 'clientes', 'diaristas'].map((n) => tx.todos(n)));
        const l = ts.map((t) => {
          const q = t.titularTipo === 'cliente' ? cls.find((c) => c.id === t.titularId) : dias.find((d) => d.id === t.titularId);
          const concluido = t.estado !== 'aberto';
          return { id: t.id, nome: q?.nome || null, telefone: q?.telefone || null, email: q?.email || null, titularTipo: t.titularTipo, tipo: t.tipo, estado: t.estado,
            situacao: concluido ? 'concluido' : t.emAnaliseEm ? 'em_analise' : 'pendente', recebidoEm: t.criadoEm, limite: limiteLgpd(t.criadoEm, t.tipo, cfg),
            prazo: situacaoPrazoLgpd({ recebidoEm: t.criadoEm, tipo: t.tipo, concluido }, agora, cfg), prazoDias: prazoLgpd(t.tipo, cfg), responsavel: t.responsavelNome || null,
            providencias: t.providencias || [], motivo: t.motivo || null, resposta: t.resposta || null, _conc: concluido, _em: t.executadoEm || t.atualizadoEm || t.criadoEm };
        });
        const ind = { pendentes: l.filter((x) => x.situacao === 'pendente').length, emAnalise: l.filter((x) => x.situacao === 'em_analise').length,
          prazoProximo: l.filter((x) => ['proximo', 'vencido'].includes(x.prazo)).length, concluidosMes: l.filter((x) => x._conc && x._em >= ini).length };
        const f = p.situacao || '';
        const itens = l.filter((x) => !f || x.situacao === f || (f === 'prazo' && ['proximo', 'vencido'].includes(x.prazo)))
          .sort((a, b) => (a._conc - b._conc) || a.limite.localeCompare(b.limite)).map(({ _conc, _em, ...x }) => x);
        return { indicadores: ind, itens, prazos: await config(tx, 'lgpd') };
      });
    },
    async lgpdAcao(id, dados = {}, { sessao, chave } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'lgpdAcao', sessao, chave, { id, dados }, async () => {
        const t = await tx.get('pedidosTitular', id);
        if (!t) throw new ErroNegocio('NAO_ENCONTRADO', 'Pedido não encontrado');
        if (t.estado !== 'aberto') throw new ErroNegocio('TRANSICAO_PROIBIDA', 'Pedido já concluído');
        const agora = agoraISO(); const txt = limpa(dados.texto).slice(0, 500);
        const n = { ...t, atualizadoEm: agora, emAnaliseEm: t.emAnaliseEm || agora, providencias: [...(t.providencias || [])] };
        if (dados.acao === 'assumir') n.responsavelNome = sessao.nome || 'Equipe';
        else if (dados.acao === 'identidade') { n.identidadeVerificadaEm = agora; n.providencias.push({ texto: 'Identidade verificada', em: agora }); }
        else if (dados.acao === 'providencia') { if (txt.length < 3) throw new ErroNegocio('DADOS_INVALIDOS', 'Descreva a providência'); n.providencias.push({ texto: txt, em: agora }); }
        else throw new ErroNegocio('DADOS_INVALIDOS', 'Ação inválida');
        await tx.put('pedidosTitular', n);
        return { id, ok: true };
      }));
    },
  };
}
