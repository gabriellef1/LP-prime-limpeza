// Casos de uso do autoagendamento v3 no mock e no fake-api (o Supabase faz o mesmo em RPC: migrations 20261006*).
// Mesmo contrato dos três adapters (scripts/cenarios-v3.mjs).
// - cadastrarClienteV3: cadastro ANTES do endereço, salvo ao concluir a etapa (item 34). Resposta SEMPRE {ok, ticket}: não
//   revela se o CPF/CNPJ existe. Documento novo: cliente + acesso pela regra padrão. Documento existente: o ticket só deixa
//   enviar uma solicitação vinculada (dados digitados guardados à parte), sem ler nem alterar a conta.
// - meusEnderecos / substituirEndereco: endereços da cliente logada (item 9).
// - conteudoAgendamento: tipos de imóvel e "Ver mais" (editáveis no painel; aqui o padrão do arquivo).
import { ErroNegocio } from '../domain/modelo.js';
import { validarCadastroV3, validarEnderecoV3, soDigitos, normalizarCNPJ } from '../domain/validacao.js';
import { regiaoV3, cotarV3, calculoPassadoria, validarParametrosPassadoria } from '../domain/agendamento-v3.js';
import { horaNoFuso } from '../domain/calendario.js';
import { VERSAO_CONDICOES, VERSAO_LEGAL } from '../config/legal.js';
import { CONTEUDO_AGENDAMENTO_PADRAO, TIPOS_COM_UNIDADE, T3 } from '../config/agendamento-v3.js';

const TODOS = null;
const HORAS_TICKET = 24;

export async function sha256Hex(texto) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Definitivo 3.2: a autorização conferida é de quem conferiu (sessão da cliente ou o mesmo ticket). */
const autorizacaoMinha = (a, q) => q?.modo === 'logada' || (!!a.validadoTicket && a.validadoTicket === q?.ticketHash);
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const limpa = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');

function erroCampos(erros, prefixo = '') {
  const ks = Object.keys(erros);
  if (!ks.length) return;
  const det = Object.fromEntries(ks.map((k) => [`${prefixo}${k}`, erros[k]]));
  throw new ErroNegocio('DADOS_INVALIDOS', erros[ks[0]], det);
}

/** Endereço normalizado do v3 (mesmo formato de privado.v3_endereco). */
export function normalizarEnderecoV3(e = {}) {
  const t = limpa(e.tipoImovel);
  return {
    cep: soDigitos(e.cep), logradouro: limpa(e.logradouro), numero: limpa(e.numero), complemento: limpa(e.complemento), bairro: limpa(e.bairro),
    cidade: limpa(e.cidade), uf: String(e.uf ?? '').toUpperCase(), pontoReferencia: limpa(e.pontoReferencia), tipoImovel: t,
    tipoImovelOutro: t === 'Outro' ? limpa(e.tipoImovelOutro) : '',
    // definitivo 2.4: razão social e CNPJ da empresa do imóvel (cliente PF com imóvel empresarial)
    empresaRazaoSocial: limpa(e.empresaRazaoSocial), empresaCnpj: normalizarCNPJ(e.empresaCnpj ?? ''),
  };
}

export function criarCasosV3({ repo, idem, agoraISO, hojeSP, gerarId, bytesAleatorios, cfg, registrarEvento, conteudo = () => CONTEUDO_AGENDAMENTO_PADRAO }) {
  const exigirCliente = (sessao) => {
    if (sessao?.ator !== 'cliente' || !sessao.id) throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Entre na sua conta');
    return sessao.id;
  };
  const tiposDe = (segmento) => conteudo().tiposImovel[segmento === 'empresa' ? 'empresa' : 'residencial'] || [];

  /** Endereço novo do fluxo: valida (erros com "endereco.") e normaliza. */
  function enderecoValido(e, segmento) {
    const n = normalizarEnderecoV3(e);
    erroCampos(validarEnderecoV3(n, tiposDe(segmento), conteudo().tiposComUnidade || TIPOS_COM_UNIDADE), 'endereco.');
    return n;
  }

  /** Ticket válido (não vencido nem usado) ou null. Chamar FORA da transação (sha256 é assíncrono). */
  async function hashTicket(ticket) {
    return /^[0-9a-f]{64}$/.test(String(ticket || '')) ? sha256Hex(ticket) : null;
  }

  const casos = {
    async cadastrarClienteV3(dados = {}, { sessao, chave } = {}) {
      const { erros, cliente: c } = validarCadastroV3(dados, hojeSP());
      erroCampos(erros);
      // o ticket nasce fora da transação (o IndexedDB fecha a transação se ela esperar outra coisa)
      const bruto = hex(bytesAleatorios(32));
      const hash = await sha256Hex(bruto);
      const r = await repo.transacao(TODOS, (tx) => idem(tx, 'cadastrarV3', { ator: 'publico' }, chave, c, async () => {
        const doc = c.cnpj || c.cpf;
        const existente = (await tx.todos('clientes')).find((x) => !x.anonimizadoEm && (x.cnpj || x.cpf) === doc);
        let cliente = existente;
        if (!existente) {
          const emailEmUso = !!(await tx.get('credenciais', c.email)) || (await tx.todos('clientes')).some((x) => x.email === c.email);
          cliente = { id: gerarId(), ...c, endereco: {}, origem: 'site', baseLegal: 'execucao_contrato', statusProspeccao: 'novo', ...(emailEmUso ? { pendencias: ['email_em_uso'] } : {}), criadoEm: agoraISO() };
          await tx.put('clientes', cliente);
          if (!emailEmUso) await tx.put('credenciais', { email: c.email, tipo: 'cliente', refId: cliente.id, hash: null, criadoEm: agoraISO() });
        }
        const expira = new Date(Date.parse(agoraISO()) + HORAS_TICKET * 3600000).toISOString();
        await tx.put('tickets', { hash, clienteId: cliente.id, novo: !existente, dadosInformados: existente ? c : null, criadoEm: agoraISO(), expiraEm: expira, usadoEm: null });
        return { ok: true, ticket: bruto };
      }));
      return { ok: true, ticket: r.ticket };
    },

    async meusEnderecos({ sessao } = {}) {
      const id = exigirCliente(sessao);
      return repo.leitura(TODOS, async (tx) => (await tx.por('enderecos', 'clienteId', id))
        .filter((e) => e.ativo).sort((a, b) => Number(b.principal) - Number(a.principal) || a.criadoEm.localeCompare(b.criadoEm)));
    },

    async substituirEndereco(id, dados = {}, { sessao, chave } = {}) {
      const dona = exigirCliente(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'substituirEndereco', sessao, chave, { id, dados }, async () => {
        const ant = await tx.get('enderecos', id);
        if (!ant || ant.clienteId !== dona || !ant.ativo) throw new ErroNegocio('NAO_ENCONTRADO', 'Endereço não encontrado');
        const cli = await tx.get('clientes', dona);
        const e = enderecoValido(dados.endereco, cli.tipo);
        const reg = regiaoV3(e, cfg);
        if (!reg || reg.sobConsulta) throw new ErroNegocio('REGIAO_NAO_ATENDIDA', T3.foraArea, { 'endereco.cep': T3.foraArea });
        const apelido = limpa(dados.apelido).slice(0, 40) || null;
        const novo = { id: gerarId(), clienteId: dona, ...e, apelido, principal: ant.principal, usoUnico: false, ativo: true, origem: 'site', criadoEm: agoraISO() };
        await tx.put('enderecos', { ...ant, ativo: false, principal: false, inativadoEm: agoraISO(), inativadoMotivo: 'substituido', substituidoPor: novo.id });
        await tx.put('enderecos', novo);
        return novo;
      }));
    },

    // rodada 30/11 (item 8): a validade do pacote configurada vai junto (como conteudo_agendamento no banco)
    async conteudoAgendamento() { const v = await repo.leitura(null, async (tx) => (await tx.get('configPrime', 'prime'))?.valor?.pacoteValidadeDias ?? 31).catch(() => 31); return { ...structuredClone(conteudo()), pacoteValidadeDias: v }; },

    /** Cotação da revisão (itens 35 e 49): mesma regra de public.cotar_v3. */
    async cotarV3(dados = {}, { sessao } = {}) {
      const q = await quem(sessao, dados.ticket);
      return repo.leitura(TODOS, async (tx) => {
        const m = await montar(tx, dados, q);
        const ctx = await contexto(tx, q, m.pedido.cupom);
        const cot = cotarV3(m.pedido, ctxPublico(ctx), cfg);
        return { ...cot, pacoteEnderecoNovo: await pacoteEnderecoNovo(tx, m, q), faturamento: ctx.faturamento || null };
      });
    },

    /** Envio (itens 37 e 53 a 55): mesma regra de public.solicitar_v3. Nunca cobra. */
    async solicitarV3(dados = {}, { sessao, chave } = {}) {
      const q = await quem(sessao, dados.ticket);
      if (!q) {
        // repetição de um envio que já usou o ticket (resposta perdida): a mesma chave devolve o mesmo pedido
        const h = await hashTicket(dados.ticket);
        const t = h ? await repo.leitura(TODOS, (tx) => tx.get('tickets', h)) : null;
        const negar = () => { throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Entre na sua conta ou conclua o cadastro para enviar.'); };
        if (!t?.usadoEm) negar();
        const { ticket: _t, ...resto } = dados;
        return repo.transacao(TODOS, (tx) => idem(tx, 'solicitarV3', { ator: 'publico' }, chave, { ...resto, cliente: t.clienteId }, negar));
      }
      const ag = dados.aceite;
      if (!ag || ag.leuTermos !== true) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Leia e aceite os Termos de Contratação para enviar.', { aceite: 'Leia e aceite os Termos de Contratação' });
      if (ag.condicoes !== VERSAO_CONDICOES || ag.legal !== VERSAO_LEGAL) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Os Termos de Contratação mudaram. Leia a versão nova e aceite de novo.', { aceite: 'Versão nova dos termos' });
      const { ticket, ...semTicket } = dados;
      const conteudo = { ...semTicket, cliente: q.clienteId };
      const escopo = q.modo === 'logada' ? sessao : { ator: 'publico' };
      const em = agoraISO();
      const hashAceite = await sha256Hex(JSON.stringify({ cliente: q.clienteId, chave, condicoes: VERSAO_CONDICOES, legal: VERSAO_LEGAL, em }));
      return repo.transacao(TODOS, (tx) => idem(tx, 'solicitarV3', escopo, chave, conteudo, async () => {
        if (q.ticketHash) { const t = await tx.get('tickets', q.ticketHash); if (!t || t.usadoEm) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Esta solicitação já foi enviada.'); }
        const cli = await tx.get('clientes', q.clienteId);
        let origem = null;
        const o = dados.origem;
        if (o && o.origem) {
          if (!['indicacao', 'instagram', 'google', 'whatsapp', 'outro'].includes(o.origem)) throw new ErroNegocio('DADOS_INVALIDOS', 'Origem inválida');
          origem = { origem: o.origem, ...(o.origem === 'indicacao' && limpa(o.quemIndicou) ? { quemIndicou: limpa(o.quemIndicou).slice(0, 80) } : {}), ...(o.origem === 'outro' && limpa(o.outroQual) ? { outroQual: limpa(o.outroQual).slice(0, 80) } : {}) };
        }
        const m = await montar(tx, dados, q);
        // definitivo 2.4: PF pode contratar atendimento empresarial; os dados da empresa ficam no imóvel (sem segundo cadastro)
        if (cli.tipo === 'empresa' && m.pedido.segmento !== 'empresa') throw new ErroNegocio('DADOS_INVALIDOS', 'Seu cadastro é de empresa. Escolha o tipo de atendimento do seu cadastro ou fale com a Prime.');
        if (cli.tipo !== 'empresa' && m.pedido.segmento === 'empresa' && m.pedido.atendimentos.some((a, i) => a.servico === 'empresarial' && !m.refs[i]?.endereco?.empresaCnpj)) {
          throw new ErroNegocio('DADOS_INVALIDOS', 'Informe a razão social e o CNPJ da empresa do imóvel.', { 'endereco.empresaCnpj': 'Informe a razão social e o CNPJ da empresa do imóvel.' });
        }
        const ctx = await contexto(tx, q, m.pedido.cupom);
        const cot = cotarV3(m.pedido, ctxPublico(ctx), cfg);
        if (typeof dados.valorEsperadoCentavos !== 'number') throw new ErroNegocio('DADOS_INVALIDOS', 'Confira o valor na revisão antes de enviar.', { valor: 'Confira o valor na revisão' });
        if (dados.valorEsperadoCentavos !== cot.totalCentavos) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'O valor foi atualizado. Confira a revisão antes de enviar.', { valor: cot.totalCentavos, precoMudou: true });
        // definitivo 8.5 e 18.4: contratação abaixo da estimativa só segue com a ciência declarada
        if (cot.duracao.insuficiente && !cot.duracao.ciente) throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'Confirme que está ciente da duração escolhida para enviar.', { cienteDuracao: 'Confirme que está ciente da duração escolhida' });
        const vinc = q.modo === 'vinculado';
        const ids = {};
        for (const [ref, n] of Object.entries(m.novos)) {
          const temPrincipal = (await tx.por('enderecos', 'clienteId', cli.id)).some((e) => e.principal && e.ativo);
          const salvo = !vinc && n.uso === 'salvar';
          const { uso, apelido, ...campos } = n;
          const e = { id: gerarId(), clienteId: cli.id, ...campos, apelido: salvo ? apelido || null : null, usoUnico: !salvo, ativo: salvo, principal: salvo && !temPrincipal, origem: 'site', criadoEm: agoraISO() };
          await tx.put('enderecos', e); ids[ref] = e.id;
        }
        const numero = (await tx.todos('pedidos')).reduce((mx, p) => Math.max(mx, p.numeroSolicitacao || 0), 0) + 1;
        const pedidoId = gerarId();
        const ats = cot.atendimentos.map((a) => {
          const orig = m.pedido.atendimentos[a.posicao]; const rf = m.refs[a.posicao];
          const { uso, apelido, id: _id, ...snap } = rf.endereco;
          return {
            id: gerarId(), pedidoId, sequencia: a.sequencia, data: a.data, horaInicio: a.horaInicio, duracaoMinutos: a.duracaoMinutos, status: 'agendado', historico: [],
            valorDiaCentavos: a.valorCentavos, taxaDiaCentavos: a.taxas.sabado + a.taxas.feriado, deslocada: false, versao: 0, criadoEm: agoraISO(),
            enderecoId: rf.ref.startsWith('salvo:') ? rf.ref.slice(6) : ids[rf.ref], endereco: snap, servico: a.servico,
            caracteristicas: comCalculo(a.servico, orig.caracteristicas), localRefeicao: orig.localRefeicao === true, duracaoRecomendadaHoras: a.duracaoRecomendadaHoras,
            justificativa: limpa(orig.justificativa).slice(0, 500) || null, taxas: a.taxas, itens: a.itens,
          };
        });
        const { uso: _u, id: _i, ...enderecoPedido } = m.refs[0].endereco;
        const pedido = {
          id: pedidoId, clienteId: cli.id, numeroSolicitacao: numero, status: 'solicitado', modalidade: cot.modalidade,
          pacote: { ...cot, tipoCliente: cot.segmento, tipoServico: cot.atendimentos[0].servico, duracaoHoras: cot.atendimentos[0].duracaoMinutos / 60, quantidadeDiarias: cot.atendimentos.length, modoPagamento: 'v3', horasExtras: 0 },
          endereco: enderecoPedido, atendimentoIds: ats.map((a) => a.id), aceiteCondicoes: { versao: VERSAO_CONDICOES, em: agoraISO() },
          ...(vinc ? { dadosInformados: q.dadosInformados } : {}), origemCliente: origem, cupomCodigo: cot.cupom?.aplicado ? cot.cupom.codigo : null,
          condicaoComercialId: cot.condicaoAplicada ? ctx.condicao._id : null, pacoteEnderecoNovo: await pacoteEnderecoNovo(tx, m, q), faturamento: !!ctx.faturamento,
          historico: [{ de: 'rascunho', para: 'solicitado', evento: 'solicitar', em: agoraISO(), ator: 'cliente' }], criadoEm: agoraISO(),
        };
        await tx.put('pedidos', pedido);
        for (const a of ats) await tx.put('atendimentos', a);
        const info = vinc ? q.dadosInformados : { nome: cli.nome, documento: cli.cpf || cli.cnpj, telefone: cli.telefone };
        await tx.put('aceitesSolicitacao', { pedidoId, clienteId: cli.id, nome: info.nome, documento: info.documento || info.cpf || info.cnpj, whatsapp: info.telefone,
          aceitoEm: em, versaoCondicoes: VERSAO_CONDICOES, versaoTermosUso: VERSAO_LEGAL, versaoPrivacidade: VERSAO_LEGAL, hashAceite });
        if (q.ticketHash) { const t = await tx.get('tickets', q.ticketHash); await tx.put('tickets', { ...t, usadoEm: agoraISO(), usadoPedido: pedidoId }); }
        // definitivo 22.3: o envio conclui o rascunho
        if (['logada', 'novo'].includes(q.modo)) for (const ra of await tx.por('rascunhos', 'clienteId', q.clienteId)) if (ra.situacao === 'ativo') await tx.put('rascunhos', { ...ra, situacao: 'concluido', concluidoEm: agoraISO(), pedidoId, atualizadoEm: agoraISO(), recuperadoTipo: (ra.contatos || 0) > 0 ? 'pos_contato' : ra.interrompido || ra.acao || Date.parse(agoraISO()) - Date.parse(ra.atualizadoEm) > 3600000 ? 'espontanea' : null });
        // definitivo 3.2: autorização de CEP é de uso único
        const cepsDoPedido = new Set(m.pedido.atendimentos.map((x) => String(x.endereco?.cep || '').replace(/\D/g, '')));
        for (const au of await tx.por('autorizacoesCep', 'clienteId', q.clienteId)) {
          if (au.situacao === 'validada' && Date.parse(au.expiraEm) > Date.parse(agoraISO()) && autorizacaoMinha(au, q) && cepsDoPedido.has(au.cep)) await tx.put('autorizacoesCep', { ...au, situacao: 'usada', usadoEm: agoraISO(), usadoPedido: pedidoId });
        }
        if (cli.statusProspeccao !== 'convertido') await tx.put('clientes', { ...cli, statusProspeccao: 'convertido' });
        await registrarEvento(tx, 'pedido_criado', { pedidoId, clienteId: cli.id });
        return { pedido: { id: pedidoId, numero } };
      }));
    },
  };

  // ---------------------------------------------------------------- painel (V6): mesmas regras das RPCs da migration 20261017110000
  const exigirPrimeV3 = (sessao) => { if (sessao?.ator !== 'prime') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a Prime'); };
  const MOTIVOS = {
    recusa: [['sem_disponibilidade', 'Sem disponibilidade na data ou no horário'], ['fora_da_area', 'Endereço fora da área atendida'], ['servico_nao_realizado', 'Serviço que a Prime não realiza'],
      ['endereco_pacote', 'Endereço novo no pacote não aprovado'], ['dados_incompletos', 'Dados incompletos ou sem retorno da cliente'], ['outro', 'Outro']].map(([codigo, rotulo]) => ({ codigo, rotulo })),
    cancelamento: [['pedido_cliente', 'Pedido da cliente'], ['pagamento_nao_identificado', 'Pagamento não identificado no prazo'], ['sem_profissional', 'Sem profissional disponível'],
      ['imprevisto_local', 'Imprevisto no local (sem água, sem energia)'], ['outro', 'Outro']].map(([codigo, rotulo]) => ({ codigo, rotulo })),
  };
  Object.assign(casos, {
    async motivosPadrao({ sessao } = {}) { exigirPrimeV3(sessao); return structuredClone(MOTIVOS); },
    motivosBaseV3: () => structuredClone(MOTIVOS), // lista inicial; o painel v2 guarda as mudanças por cima (casos-painel)
    async listarCadastrosSemSolicitacao(filtro = {}, { sessao } = {}) {
      exigirPrimeV3(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const peds = await tx.todos('pedidos');
        const itens = (await tx.todos('clientes')).filter((c) => c.origem === 'site' && !c.anonimizadoEm && !peds.some((p) => p.clienteId === c.id) && (!filtro.status || (c.statusProspeccao || 'novo') === filtro.status))
          .sort((a, b) => b.criadoEm.localeCompare(a.criadoEm))
          .map((c) => ({ id: c.id, nome: c.nome, telefone: c.telefone, email: c.email, tipo: c.tipo, status: c.statusProspeccao || 'novo', baseLegal: c.baseLegal || null, criadoEm: c.criadoEm }));
        return { total: itens.length, itens: itens.slice(0, 50) };
      });
    },
    async definirStatusProspeccao(clienteId, status, { sessao } = {}) {
      exigirPrimeV3(sessao);
      if (!['novo', 'contatado', 'sem_interesse', 'convertido'].includes(status)) throw new ErroNegocio('DADOS_INVALIDOS', 'Situação inválida');
      return repo.transacao(TODOS, async (tx) => { const c = await tx.get('clientes', clienteId); if (!c) throw new ErroNegocio('NAO_ENCONTRADO', 'Cliente não encontrado'); await tx.put('clientes', { ...c, statusProspeccao: status }); });
    },
    async fichaClienteV3(clienteId, { sessao } = {}) {
      exigirPrimeV3(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const c = await tx.get('clientes', clienteId);
        if (!c) throw new ErroNegocio('NAO_ENCONTRADO', 'Cliente não encontrado');
        const conds = await tx.por('condicoesComerciais', 'clienteId', clienteId);
        return { id: c.id, nome: c.nome, tipo: c.tipo, enderecos: (await tx.por('enderecos', 'clienteId', clienteId)).sort((a, b) => Number(b.ativo) - Number(a.ativo)),
          condicao: conds.find((x) => x.ativa) || null, condicoesAnteriores: conds.filter((x) => !x.ativa), faturamento: (await tx.get('faturamento', clienteId)) || null };
      });
    },
    async salvarCondicaoComercial(clienteId, dados, { sessao } = {}) {
      exigirPrimeV3(sessao);
      return repo.transacao(TODOS, async (tx) => {
        for (const x of await tx.por('condicoesComerciais', 'clienteId', clienteId)) if (x.ativa) await tx.put('condicoesComerciais', { ...x, ativa: false });
        if (!dados || !dados.tipo) return null;
        const valor = Number(dados.valor);
        if (!['valor', 'percentual'].includes(dados.tipo) || !(valor > 0) || (dados.tipo === 'percentual' && valor > 100) || !['uso_unico', 'recorrente', 'periodo'].includes(dados.validade) || (dados.validade === 'periodo' && !dados.validoAte)) {
          throw new ErroNegocio('DADOS_INVALIDOS', 'Confira o tipo, o valor (percentual de 1 a 100), as modalidades e a validade (período pede a data).');
        }
        const n = { id: gerarId(), clienteId, tipo: dados.tipo, valor, modalidades: dados.modalidades || [], quantidadeMinima: dados.quantidadeMinima ? Number(dados.quantidadeMinima) : null,
          validade: dados.validade, validoAte: dados.validoAte || null, acumula: !!dados.acumula, observacaoInterna: limpa(dados.observacao).slice(0, 500), ativa: true, consumidaEm: null, criadoEm: agoraISO() };
        await tx.put('condicoesComerciais', n);
        return n;
      });
    },
    async salvarFaturamento(clienteId, dados, { sessao } = {}) {
      exigirPrimeV3(sessao);
      return repo.transacao(TODOS, async (tx) => {
        const c = await tx.get('clientes', clienteId);
        if (c?.tipo !== 'empresa') throw new ErroNegocio('DADOS_INVALIDOS', 'Faturamento empresarial é só para cliente empresa');
        const f = { clienteId, autorizado: !!dados.autorizado, forma: dados.forma === 'transferencia' ? 'transferencia' : 'pix', prazoDias: Math.max(0, Math.min(120, Number(dados.prazoDias) || 0)), nf: dados.nf !== false, observacao: limpa(dados.observacao).slice(0, 500), atualizadoEm: agoraISO() };
        await tx.put('faturamento', f);
        return f;
      });
    },
    // ---------------------------------------------------------------- definitivo 22: rascunho recuperável no servidor
    /** Mesma regra de privado.rascunho_quem: sessão de cliente ou ticket NOVO (o vinculado, sem login, nem lê nem grava). */
    async salvarRascunho(dados = {}, { sessao } = {}) {
      const q = await quem(sessao, dados.ticket);
      if (!q || !['logada', 'novo'].includes(q.modo)) throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Identifique-se para salvar o rascunho');
      const ETAPAS = ['servico', 'identificacao', 'cadastro', 'endereco', 'local', 'modalidade', 'datas', 'configuracao', 'revisao'];
      if (!ETAPAS.includes(dados.etapa)) throw new ErroNegocio('DADOS_INVALIDOS', 'Etapa inválida');
      const d = dados.rascunho;
      if (!d || typeof d !== 'object' || Array.isArray(d) || JSON.stringify(d).length > 60000) throw new ErroNegocio('DADOS_INVALIDOS', 'Rascunho inválido');
      const { cpf: _c, dataNascimento: _n, ticket: _t, ticketEm: _te, chaveCadastro: _k, ...limpo } = d;
      return repo.transacao(TODOS, async (tx) => {
        const ativo = (await tx.por('rascunhos', 'clienteId', q.clienteId)).find((x) => x.situacao === 'ativo');
        // clientes 3.1/3.7: voltar depois do prazo de "disponível" (1 hora) marca a interrupção
        const interrompido = !!ativo && (ativo.interrompido || Date.parse(agoraISO()) - Date.parse(ativo.atualizadoEm) > 3600000);
        const ra = ativo ? { ...ativo, etapa: dados.etapa, etapaIndice: ETAPAS.indexOf(dados.etapa) + 1, dados: limpo, atualizadoEm: agoraISO(), interrompido }
          : { id: gerarId(), clienteId: q.clienteId, etapa: dados.etapa, etapaIndice: ETAPAS.indexOf(dados.etapa) + 1, dados: limpo, situacao: 'ativo', iniciadoEm: agoraISO(), atualizadoEm: agoraISO() };
        await tx.put('rascunhos', ra);
        return { id: ra.id, etapa: ra.etapa, atualizadoEm: ra.atualizadoEm };
      });
    },
    async meuRascunho(dados = {}, { sessao } = {}) {
      const q = await quem(sessao, dados?.ticket);
      if (!q || !['logada', 'novo'].includes(q.modo)) return null;
      const ra = (await repo.leitura(TODOS, (tx) => tx.por('rascunhos', 'clienteId', q.clienteId))).find((x) => x.situacao === 'ativo');
      return ra ? { id: ra.id, etapa: ra.etapa, dados: ra.dados, iniciadoEm: ra.iniciadoEm, atualizadoEm: ra.atualizadoEm } : null;
    },
    async descartarRascunho(dados = {}, { sessao } = {}) {
      const q = await quem(sessao, dados?.ticket);
      if (!q || !['logada', 'novo'].includes(q.modo)) throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Identifique-se');
      return repo.transacao(TODOS, async (tx) => {
        for (const ra of await tx.por('rascunhos', 'clienteId', q.clienteId)) if (ra.situacao === 'ativo') await tx.put('rascunhos', { ...ra, situacao: 'descartado', atualizadoEm: agoraISO() });
        return { ok: true };
      });
    },
    // ---------------------------------------------------------------- definitivo 3.2: autorização excepcional de CEP
    async solicitarAutorizacaoCep(dados = {}, { sessao } = {}) {
      const q = await quem(sessao, dados.ticket);
      if (!q) throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Identifique-se para continuar');
      const cep = soDigitos(dados.cep);
      if (!/^\d{8}$/.test(cep)) throw new ErroNegocio('DADOS_INVALIDOS', 'Informe o CEP com 8 números');
      return repo.transacao(TODOS, async (tx) => {
        for (const v of await tx.por('autorizacoesCep', 'clienteId', q.clienteId)) {
          if (v.cep === cep && ['codigo_gerado', 'validada'].includes(v.situacao) && Date.parse(v.expiraEm) <= Date.parse(agoraISO())) await tx.put('autorizacoesCep', { ...v, situacao: 'expirada' });
        }
        let a = (await tx.por('autorizacoesCep', 'clienteId', q.clienteId)).find((x) => x.cep === cep && ['solicitada', 'codigo_gerado', 'validada'].includes(x.situacao));
        if (!a) {
          a = { id: gerarId(), clienteId: q.clienteId, cep, cidade: limpa(dados.cidade).slice(0, 80) || null, uf: limpa(dados.uf).toUpperCase().slice(0, 2) || null, bairro: limpa(dados.bairro).slice(0, 80) || null,
            situacao: 'solicitada', taxaCentavos: null, codigoHash: null, tentativas: 0, expiraEm: null, criadoEm: agoraISO() };
          await tx.put('autorizacoesCep', a);
        }
        const minha = a.situacao === 'validada' && autorizacaoMinha(a, q);
        return { id: a.id, situacao: minha ? 'validada' : 'solicitada', taxaCentavos: minha ? a.taxaCentavos : null };
      });
    },
    async validarCodigoCep(dados = {}, { sessao } = {}) {
      const q = await quem(sessao, dados.ticket);
      if (!q) throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Identifique-se para continuar');
      const cep = soDigitos(dados.cep);
      const cod = String(dados.codigo || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      const lista = await repo.leitura(TODOS, (tx) => tx.por('autorizacoesCep', 'clienteId', q.clienteId));
      const a = lista.find((x) => x.cep === cep && ['codigo_gerado', 'validada'].includes(x.situacao));
      const agora = Date.parse(agoraISO());
      if (a?.situacao === 'validada' && Date.parse(a.expiraEm) > agora && autorizacaoMinha(a, q)) return { ok: true, taxaCentavos: a.taxaCentavos };
      if (a?.situacao === 'validada') return { ok: false, erro: 'CODIGO_INVALIDO' };
      const h = a ? await sha256Hex(`${cod}:${a.id}`) : null;
      return repo.transacao(TODOS, async (tx) => {
        if (!a || Date.parse(a.expiraEm) <= agora || a.tentativas >= 5 || a.codigoHash !== h) {
          if (a) await tx.put('autorizacoesCep', { ...a, tentativas: a.tentativas + 1 });
          return { ok: false, erro: 'CODIGO_INVALIDO' };
        }
        await tx.put('autorizacoesCep', { ...a, situacao: 'validada', validadoEm: agoraISO(), tentativas: a.tentativas + 1, validadoTicket: q.ticketHash || null });
        return { ok: true, taxaCentavos: a.taxaCentavos };
      });
    },
    async autorizacoesCepPendentes({ sessao } = {}) {
      exigirPrimeV3(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const lista = (await tx.todos('autorizacoesCep')).filter((a) => ['solicitada', 'codigo_gerado'].includes(a.situacao)).sort((a, b) => a.criadoEm.localeCompare(b.criadoEm));
        return Promise.all(lista.map(async (a) => {
          const c = await tx.get('clientes', a.clienteId);
          const vencida = a.situacao === 'codigo_gerado' && Date.parse(a.expiraEm) <= Date.parse(agoraISO());
          return { id: a.id, cliente: c?.nome || '', telefone: c?.telefone || '', cep: a.cep, cidade: a.cidade, uf: a.uf, bairro: a.bairro, situacao: vencida ? 'expirada' : a.situacao, taxaCentavos: a.taxaCentavos, expiraEm: a.expiraEm, criadoEm: a.criadoEm };
        }));
      });
    },
    async gerarCodigoCep(id, dados = {}, { sessao } = {}) {
      exigirPrimeV3(sessao);
      const t = dados.taxaCentavos;
      if (!Number.isInteger(t) || t < 0 || t > 100000) throw new ErroNegocio('DADOS_INVALIDOS', 'Adicional regional: de R$ 0,00 a R$ 1.000,00');
      const alf = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const codigo = [...bytesAleatorios(8)].map((x) => alf[x % 32]).join('');
      const h = await sha256Hex(`${codigo}:${id}`);
      return repo.transacao(TODOS, async (tx) => {
        const a = await tx.get('autorizacoesCep', id);
        if (!a || !['solicitada', 'codigo_gerado'].includes(a.situacao)) throw new ErroNegocio('NAO_ENCONTRADO', 'Autorização não encontrada ou já resolvida');
        const expiraEm = new Date(Date.parse(agoraISO()) + 24 * 3600000).toISOString();
        await tx.put('autorizacoesCep', { ...a, situacao: 'codigo_gerado', taxaCentavos: t, tentativas: 0, codigoHash: h, expiraEm, geradoEm: agoraISO(), geradoPor: sessao.id || null });
        return { id, codigo, expiraEm, taxaCentavos: t };
      });
    },
    async cancelarAutorizacaoCep(id, { sessao } = {}) {
      exigirPrimeV3(sessao);
      return repo.transacao(TODOS, async (tx) => {
        const a = await tx.get('autorizacoesCep', id);
        if (!a || !['solicitada', 'codigo_gerado', 'validada'].includes(a.situacao)) throw new ErroNegocio('NAO_ENCONTRADO', 'Autorização não encontrada ou já resolvida');
        await tx.put('autorizacoesCep', { ...a, situacao: 'cancelada' });
        return { id, situacao: 'cancelada' };
      });
    },
    /** Definitivo 23.3: a cliente pede alteração; o original fica guardado; a Prime responde (mesma regra de public.pedir_alteracao). */
    async pedirAlteracao(pedidoId, dados = {}, { sessao, chave } = {}) {
      const cid = exigirCliente(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'pedirAlteracao', sessao, chave, { pedidoId, dados }, async () => {
        const p = await tx.get('pedidos', pedidoId);
        if (!p || p.clienteId !== cid) throw new ErroNegocio('NAO_ENCONTRADO', 'Solicitação não encontrada');
        if (['cancelado', 'concluido', 'recusado'].includes(p.status)) throw new ErroNegocio('TRANSICAO_PROIBIDA', 'Esta solicitação não pode mais ser alterada');
        const CAMPOS = ['endereco', 'data', 'horario', 'servico', 'duracao', 'quantidade'];
        const campos = [...new Set(Array.isArray(dados.campos) ? dados.campos : [])].sort();
        if (!campos.length || !campos.every((c) => CAMPOS.includes(c))) throw new ErroNegocio('DADOS_INVALIDOS', 'Escolha o que deseja alterar', { campos: 'Escolha o que deseja alterar' });
        const descricao = limpa(dados.descricao);
        if (descricao.length < 3 || descricao.length > 500) throw new ErroNegocio('DADOS_INVALIDOS', 'Descreva a alteração (até 500 caracteres)', { descricao: 'Descreva a alteração (até 500 caracteres)' });
        const ats = await tx.por('atendimentos', 'pedidoId', p.id);
        const original = { status: p.status, pacote: p.pacote, endereco: p.endereco, atendimentos: ats.sort((a, b) => a.sequencia - b.sequencia).map((a) => ({ sequencia: a.sequencia, data: a.data, status: a.status })) };
        const a = { id: gerarId(), pedidoId: p.id, clienteId: cid, campos, descricao, original, situacao: 'pendente', resposta: null, criadoEm: agoraISO(), respondidoEm: null };
        await tx.put('alteracoesPedido', a);
        return a;
      }));
    },
    async listarAlteracoes(pedidoId, { sessao } = {}) {
      return repo.leitura(TODOS, async (tx) => {
        const p = await tx.get('pedidos', pedidoId);
        if (!p || !(sessao?.ator === 'prime' || (sessao?.ator === 'cliente' && p.clienteId === sessao.id))) throw new ErroNegocio('NAO_ENCONTRADO', 'Solicitação não encontrada');
        return (await tx.por('alteracoesPedido', 'pedidoId', pedidoId)).sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
      });
    },
    async alteracoesPendentes({ sessao } = {}) {
      exigirPrimeV3(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const lista = (await tx.todos('alteracoesPedido')).filter((a) => a.situacao === 'pendente').sort((a, b) => a.criadoEm.localeCompare(b.criadoEm));
        return Promise.all(lista.map(async (a) => { const p = await tx.get('pedidos', a.pedidoId); const c = p ? await tx.get('clientes', p.clienteId) : null; return { ...a, numero: p?.numeroSolicitacao ?? null, cliente: c?.nome || '' }; }));
      });
    },
    async responderAlteracao(id, dados = {}, { sessao, chave } = {}) {
      exigirPrimeV3(sessao);
      return repo.transacao(TODOS, (tx) => idem(tx, 'responderAlteracao', sessao, chave, { id, dados }, async () => {
        if (!['atendida', 'recusada'].includes(dados.situacao)) throw new ErroNegocio('DADOS_INVALIDOS', 'Escolha atendida ou recusada');
        if (String(dados.resposta || '').length > 500) throw new ErroNegocio('DADOS_INVALIDOS', 'Resposta: até 500 caracteres');
        const a = await tx.get('alteracoesPedido', id);
        if (!a) throw new ErroNegocio('NAO_ENCONTRADO', 'Alteração não encontrada');
        if (a.situacao !== 'pendente') throw new ErroNegocio('TRANSICAO_PROIBIDA', 'Esta alteração já foi respondida');
        const novo = { ...a, situacao: dados.situacao, resposta: limpa(dados.resposta) || null, respondidoEm: agoraISO(), respondidoPor: sessao.id || null };
        await tx.put('alteracoesPedido', novo);
        return novo;
      }));
    },
    async inativarEndereco(id, { sessao } = {}) {
      exigirPrimeV3(sessao);
      return repo.transacao(TODOS, async (tx) => {
        const e = await tx.get('enderecos', id);
        if (!e || !e.ativo) throw new ErroNegocio('NAO_ENCONTRADO', 'Endereço não encontrado ou já inativo');
        await tx.put('enderecos', { ...e, ativo: false, principal: false, inativadoEm: agoraISO(), inativadoMotivo: 'remocao_solicitada' });
      });
    },
    /**
     * Definitivo 13: tempos por peça e margem da passadoria (só a administração). Vale pros pedidos feitos depois; os já
     * feitos guardam os valores com que foram calculados. Na demonstração a mudança vive na memória da página.
     */
    async editarPassadoria(dados, { sessao } = {}) {
      exigirPrimeV3(sessao);
      if (sessao.papel !== 'prime_admin') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a administração da Prime muda os parâmetros da passadoria');
      const v = validarParametrosPassadoria(dados, cfg);
      if (v.erro) throw new ErroNegocio('DADOS_INVALIDOS', v.erro);
      Object.assign(cfg.PRECOS.v3.passadoria, v);
      return { passadoria: structuredClone(cfg.PRECOS.v3.passadoria) };
    },
    /** Resposta 4 da Isa: pesos dos ambientes do empresarial e do condominial (só a administração; vale pros pedidos novos). */
    async editarPesosAmbientes(dados, { sessao } = {}) {
      exigirPrimeV3(sessao);
      if (sessao.papel !== 'prime_admin') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a administração da Prime muda os pesos dos ambientes');
      const x = cfg.PRECOS.v3.ambientesPorServico?.[dados?.servico];
      if (!x) throw new ErroNegocio('DADOS_INVALIDOS', 'Serviço sem ambientes próprios');
      const ps = dados.pesos || {};
      const ok = Object.keys(ps).length === x.tipos.length && x.tipos.every((k) => typeof ps[k] === 'number' && ps[k] >= 0.5 && ps[k] <= 5 && Number.isInteger(ps[k] * 2));
      if (!ok) throw new ErroNegocio('DADOS_INVALIDOS', 'Peso: de 0,5 a 5, de meio em meio, em cada ambiente');
      x.pesos = Object.fromEntries(x.tipos.map((k) => [k, ps[k]]));
      return { servico: dados.servico, pesos: structuredClone(x.pesos) };
    },
    async listarCupons({ sessao } = {}) {
      exigirPrimeV3(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const usos = await tx.todos('cuponsUso');
        return (await tx.todos('cupons')).map((c) => ({ ...c, usos: usos.filter((u) => u.cupomCodigo === c.codigo).length }));
      });
    },
    async salvarCupom(dados, { sessao } = {}) {
      exigirPrimeV3(sessao);
      const codigo = limpa(dados.codigo).toUpperCase();
      const valor = Number(dados.valor);
      if (!/^[A-Z0-9_-]{3,30}$/.test(codigo) || !['valor', 'percentual'].includes(dados.tipo) || !(valor > 0) || (dados.tipo === 'percentual' && valor > 100)) {
        throw new ErroNegocio('DADOS_INVALIDOS', 'Confira o código (3 a 30 letras e números), o tipo e o valor (percentual de 1 a 100).');
      }
      return repo.transacao(TODOS, async (tx) => {
        const c = { codigo, tipo: dados.tipo, valor, modalidades: dados.modalidades || [], primeiraContratacao: !!dados.primeiraContratacao, validoAte: dados.validoAte || null,
          limiteDeUso: dados.limiteDeUso ? Number(dados.limiteDeUso) : null, acumula: !!dados.acumula, ativo: dados.ativo !== false, criadoEm: agoraISO() };
        await tx.put('cupons', c);
        return c;
      });
    },
  });

  // ---------------------------------------------------------------- apoio do cotar/enviar
  /** Quem chama: cliente logada ou ticket válido do cadastro. Fora da transação (sha256 é assíncrono). */
  async function quem(sessao, ticket) {
    if (sessao?.ator === 'cliente' && sessao.id) return { modo: 'logada', clienteId: sessao.id };
    const h = await hashTicket(ticket);
    if (!h) return null;
    const t = await repo.leitura(TODOS, (tx) => tx.get('tickets', h));
    if (!t || t.usadoEm || Date.parse(t.expiraEm) <= Date.parse(agoraISO())) return null;
    return { modo: t.novo ? 'novo' : 'vinculado', clienteId: t.clienteId, ticketHash: h, dadosInformados: t.dadosInformados };
  }

  /** Passadoria: o pedido guarda os parâmetros com que foi calculado (mudar tempos e margem no painel não mexe nele). */
  function comCalculo(servico, car) {
    if (!car) return null;
    const calculo = servico === 'passadoria' ? calculoPassadoria(car, cfg) : null;
    return calculo ? { ...car, calculo } : car;
  }

  async function montar(tx, dados, q) {
    const ped = dados.pedido;
    if (!ped || typeof ped !== 'object' || !Array.isArray(ped.atendimentos)) throw new ErroNegocio('DADOS_INVALIDOS', 'Solicitação não informada');
    const novos = {}; const refs = [];
    const atendimentos = [];
    for (let i = 0; i < ped.atendimentos.length; i++) {
      const a = ped.atendimentos[i];
      const ref = a?.endereco?.ref || '';
      let end;
      if (/^salvo:[0-9a-f-]{36}$/.test(ref)) {
        if (q?.modo !== 'logada') throw new ErroNegocio('DADOS_INVALIDOS', `Diária ${i + 1}: escolha o endereço`);
        const e = await tx.get('enderecos', ref.slice(6));
        if (!e || e.clienteId !== q.clienteId || !e.ativo) throw new ErroNegocio('DADOS_INVALIDOS', `Diária ${i + 1}: endereço não encontrado. Escolha outro.`, { endereco: 'Endereço não encontrado' });
        end = e;
      } else if (/^novo:\d{1,2}$/.test(ref)) {
        if (!novos[ref]) {
          const n = dados.enderecosNovos?.[ref] || {};
          const e = enderecoValido(n, ped.segmento);
          if (!['salvar', 'unico'].includes(n.uso)) throw new ErroNegocio('DADOS_INVALIDOS', 'Escolha como deseja utilizar este endereço', { 'endereco.uso': 'Escolha como deseja utilizar este endereço' });
          // definitivo 5.2: endereço eventual (só nesta contratação) não entra em pacote sem avaliação da Prime
          if (ped.modalidade === 'pacote' && n.uso === 'unico') throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', T3.enderecoEventualPacote, { 'endereco.uso': T3.enderecoEventualPacote, enderecoEventualPacote: true });
          novos[ref] = { ...e, uso: n.uso, apelido: n.uso === 'salvar' ? (limpa(n.apelido).slice(0, 40) || null) : null };
        }
        end = novos[ref];
      } else throw new ErroNegocio('DADOS_INVALIDOS', `Diária ${i + 1}: escolha o endereço`);
      atendimentos.push({ ...a, endereco: { cep: end.cep || '', cidade: end.cidade, uf: end.uf } });
      refs.push({ ref, endereco: end });
    }
    return { pedido: { ...ped, atendimentos }, refs, novos };
  }

  async function contexto(tx, q, codigoCupom) {
    const ctx = { hoje: hojeSP(), agora: horaNoFuso(agoraISO(), cfg.regrasNotificacao?.fuso), primeiraContratacao: false };
    const cli = q?.clienteId ? await tx.get('clientes', q.clienteId) : null;
    // definitivo 3.2: autorizações de CEP já conferidas, no prazo e não usadas
    if (q?.clienteId) {
      ctx.autorizacoesCep = Object.fromEntries((await tx.por('autorizacoesCep', 'clienteId', q.clienteId))
        .filter((a) => a.situacao === 'validada' && Date.parse(a.expiraEm) > Date.parse(agoraISO()) && autorizacaoMinha(a, q)).map((a) => [a.cep, a.taxaCentavos]));
    }
    if (cli) {
      const peds = await tx.por('pedidos', 'clienteId', cli.id);
      ctx.primeiraContratacao = !peds.some((p) => ['disponibilidade_confirmada', 'aguardando_pagamento', 'confirmado', 'concluido'].includes(p.status)) && cli.origem !== 'importado';
    }
    if (limpa(codigoCupom)) {
      const c = await tx.get('cupons', limpa(codigoCupom).toUpperCase());
      if (c) {
        const usos = (await tx.por('cuponsUso', 'cupomCodigo', c.codigo)).length;
        ctx.cupom = { codigo: c.codigo, tipo: c.tipo, valor: c.valor, modalidades: c.modalidades || [], primeiraContratacao: !!c.primeiraContratacao, validoAte: c.validoAte || null,
          ativo: c.ativo !== false, esgotado: !!c.limiteDeUso && usos >= c.limiteDeUso, acumula: !!c.acumula };
      }
    }
    if (q?.modo === 'logada' && cli) {
      const cond = (await tx.por('condicoesComerciais', 'clienteId', cli.id)).find((x) => x.ativa);
      if (cond) ctx.condicao = { tipo: cond.tipo, valor: cond.valor, modalidades: cond.modalidades || [], quantidadeMinima: cond.quantidadeMinima ?? null, validade: cond.validade, validoAte: cond.validoAte || null, acumula: !!cond.acumula, consumida: !!cond.consumidaEm, ativa: true, _id: cond.id };
      const fat = await tx.get('faturamento', cli.id);
      if (fat?.autorizado && cli.tipo === 'empresa') ctx.faturamento = { prazoDias: fat.prazoDias || 0, forma: fat.forma, nf: fat.nf !== false };
    }
    return ctx;
  }
  const ctxPublico = (c) => { const { condicao, ...r } = c; return condicao ? { ...r, condicao: (({ _id, ...x }) => x)(condicao) } : r; };

  async function pacoteEnderecoNovo(tx, m, q) {
    if (m.pedido.modalidade !== 'pacote') return false;
    const temSalvo = q?.modo === 'logada' && (await tx.por('enderecos', 'clienteId', q.clienteId)).some((e) => e.ativo);
    return m.refs.some((r) => r.ref.startsWith('novo:') && (r.ref !== 'novo:0' || r.endereco.uso === 'unico' || q?.modo === 'vinculado' || temSalvo));
  }
  return casos;
}
