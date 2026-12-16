// Camada da demonstração que reproduz o CONTEÚDO das imagens da cliente (rodada visual fiel, 03/12/2026): as cinco clientes da
// lista geral (clientes-1), o perfil da Ana Silva (perfil-1 a perfil-7) e os pacotes da página de Pacotes (pacotes-1 a 3).
// Tudo inventado (nomes e números das imagens, e-mails em exemplo.com). Entra só com SEED_DEMO=visual, por cima do seed da
// Agenda e Escala, e NUNCA põe diária hoje ou amanhã: a Agenda do dia e as diárias de hoje e amanhã do Início ficam como estão.
import { somarDias, diaDaSemana } from '../../src/domain/calendario.js';

/** Próximo dia que não é domingo nem hoje/amanhã. */
const util = (d) => (diaDaSemana(d) === 0 ? somarDias(d, 1) : d);

export function camadaVisual({ r, pedido, id, iso, hoje, agoraISO, dias }) {
  const longe = (n) => { let d = util(somarDias(hoje, n)); if (d <= somarDias(hoje, 1)) d = util(somarDias(hoje, 2)); return d; };
  const antes = (n) => util(somarDias(hoje, -n));
  // profissionais das imagens que o seed da agenda não tem (avatares ilustrados fictícios)
  const novaProf = (nome, i, habilidades = ['residencial', 'empresarial', 'pre_pos_evento']) => { // eslint-disable-line
    const d = { id: id('d'), nome, cpf: `200000000${i}`.slice(-11), telefone: `3198${String(7200000 + i * 1171).slice(0, 7)}`, email: `visual.prof${i}@exemplo.com`, dataNascimento: '1988-05-02',
      status: 'aprovada', identidade: 'rg', documentos: [], habilidades, disponibilidade: { dias: [1, 2, 3, 4, 5, 6], turnos: ['integral'], regioes: ['BH - Centro-Sul', 'Nova Lima'] },
      criadoEm: iso(somarDias(hoje, -400)), notaDemo: 5, foto: `assets/painel/avatar-${(i % 6) + 1}.svg` };
    r.diaristas.push(d); dias.push(d); return dias.length - 1;
  };
  const JUL = novaProf('Juliana Martins', 1); const PAT = novaProf('Patrícia Santos', 2); const CAR = novaProf('Carla Ribeiro', 3); const MAR = novaProf('Maria Souza', 4);
  // Profissionais (prof-01): região, data de início, perfil de execução, restrições e situação cadastral das imagens
  const prof = (i, extra) => Object.assign(dias[i], extra);
  prof(JUL, { endereco: { bairro: 'Vera Cruz', cidade: 'Belo Horizonte' }, dataInicio: '2025-03-10', perfilExecucao: 'agil', restricoes: { alergiaGatos: true }, habilidades: ['residencial', 'empresarial', 'passadoria'] });
  prof(PAT, { endereco: { bairro: 'Baronesa', cidade: 'Santa Luzia' }, dataInicio: '2024-10-01', perfilExecucao: 'equilibrada', restricoes: { medoCaes: true }, habilidades: ['residencial', 'empresarial'] });
  prof(CAR, { endereco: { bairro: 'Industrial', cidade: 'Contagem' }, dataInicio: '2024-08-05', perfilExecucao: 'muito_agil', restricoes: { alergiaGatos: true }, habilidades: ['residencial', 'passadoria'] });
  prof(MAR, { endereco: { bairro: 'Eldorado', cidade: 'Contagem' }, dataInicio: '2025-01-15', perfilExecucao: 'detalhista', restricoes: { alergiaGatos: true, alergiaCaes: true }, habilidades: ['residencial', 'empresarial', 'passadoria'] });
  const RS = novaProf('Renata Santos', 5, ['residencial']); prof(RS, { endereco: { bairro: 'Venda Nova', cidade: 'Belo Horizonte' }, disponibilidade: { dias: [], turnos: [], regioes: [] }, restricoes: { produtos: 'Cloro' } });
  const AFA = novaProf('Sônia Afastada Fictícia', 6, ['residencial']); prof(AFA, { endereco: { bairro: 'Centro', cidade: 'Betim' }, situacaoCadastral: 'afastada', dataInicio: '2024-02-01' });
  const INA = novaProf('Vera Inativa Fictícia', 7, ['residencial']); prof(INA, { endereco: { bairro: 'Glória', cidade: 'Contagem' }, situacaoCadastral: 'inativa', dataInicio: '2023-05-01' });
  r.diaristas.push({ id: id('d'), nome: 'Bruna Candidata Fictícia', cpf: '20000000099', telefone: '31987009999', email: 'visual.candidata@exemplo.com', dataNascimento: '1995-01-01', status: 'pendente', identidade: 'rg', documentos: [], habilidades: ['residencial'],
    disponibilidade: { dias: [1, 3, 5], turnos: ['integral'], regioes: ['Contagem'] }, endereco: { bairro: 'Riacho', cidade: 'Contagem' }, criadoEm: agoraISO(-2880) });

  const cliente = (nome, { tipo = 'residencial', telefone, end, metragem, comodos = 5, parceria = false, criadoDias = 300, email, cpf, cnpj, razaoSocial }) => {
    const c = { id: id('c'), tipo, nome, parceria, telefone, email: email || `visual.${nome.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}@exemplo.com`,
      endereco: { cep: end.cep || '30130010', logradouro: end.rua, numero: end.num, complemento: end.comp || '', bairro: end.bairro, cidade: end.cidade, uf: 'MG' }, origem: 'site',
      criadoEm: agoraISO(-criadoDias * 1440), imovelDemo: { metragem, comodos, caes: 0, gatos: 0 }, ...(cpf ? { cpf } : {}), ...(cnpj ? { cnpj, razaoSocial } : {}) };
    r.clientes.push(c); return c;
  };
  const endereco = (c, e, extra = {}) => {
    const x = { id: id('e'), clienteId: c.id, cep: e.cep || '30130010', logradouro: e.rua, numero: e.num, complemento: e.comp || '', bairro: e.bairro, cidade: e.cidade, uf: 'MG', pontoReferencia: '',
      tipoImovel: e.tipo || 'Apartamento', tipoImovelOutro: '', apelido: e.apelido || null, principal: !!e.principal, ativo: true, usoUnico: !!e.usoUnico, criadoEm: agoraISO(-(e.dias || 300) * 1440), ...extra };
    r.enderecos.push(x); return x;
  };
  const noEndereco = (ats, e) => ats.forEach((a) => { a.enderecoId = e.id; a.endereco = { cep: e.cep, logradouro: e.logradouro, numero: e.numero, complemento: e.complemento, bairro: e.bairro, cidade: e.cidade, uf: 'MG', apelido: e.apelido }; });
  /** histórico de n diárias realizadas, a última há `ultima` dias, uma por semana */
  const historico = (c, n, ultima, { servico = 'residencial', horas = 6, prof = JUL, avulsa = true } = {}) => {
    const out = [];
    for (let k = 0; k < n; k++) out.push(...pedido(c, servico, [{ data: antes(ultima + k * 7), hora: '08:00', horas, prof, pago: true }], { pacote: !avulsa }).ats);
    return out;
  };

  // ---------------------------------------------------------------- lista geral (clientes-1)
  const am = cliente('Ana Martins', { telefone: '31998765432', end: { rua: 'Rua do Serro', num: '320', comp: 'Apto. 302', bairro: 'Vila da Serra', cidade: 'Nova Lima', cep: '34006056' }, metragem: 92 });
  endereco(am, { rua: 'Rua do Serro', num: '320', comp: 'Apto. 302', bairro: 'Vila da Serra', cidade: 'Nova Lima', cep: '34006056', principal: true, apelido: 'Minha casa' });
  endereco(am, { rua: 'Rua Contagem', num: '18', bairro: 'Eldorado', cidade: 'Contagem', cep: '32310000', apelido: 'Casa da praia', tipo: 'Casa' });
  historico(am, 11, 7); historico(am, 1, 60, { servico: 'pre_pos_mudanca', horas: 8 });
  pedido(am, 'residencial', [longe(2), longe(9), longe(16)].map((data) => ({ data, hora: '08:00', horas: 6, prof: JUL, pago: true, escala: 'confirmada' })), { pacote: true });

  const cs = cliente('Carlos Souza', { tipo: 'empresa', telefone: '31991234567', end: { rua: 'Av. Brasil', num: '1450', comp: 'Sala 501', bairro: 'Centro', cidade: 'Belo Horizonte' }, metragem: 68 });
  historico(cs, 4, 10, { servico: 'empresarial', horas: 4, prof: PAT });
  const rf = cliente('Renata Ferreira', { telefone: '31997654321', end: { rua: 'Rua das Acácias', num: '85', bairro: 'Centro', cidade: 'Betim', cep: '32600000' }, metragem: 120 });
  historico(rf, 8, 12, { prof: CAR });
  pedido(rf, 'residencial', [{ data: antes(19), hora: '08:00', horas: 6, prof: CAR, pago: true }, { data: longe(5), hora: '08:00', horas: 6, prof: CAR, pago: true, escala: 'confirmada' }], { pacote: true });
  const lp = cliente('Luiza Pereira', { telefone: '31999876655', end: { rua: 'Rua Contagem', num: '265', comp: 'Apto. 101', bairro: 'Eldorado', cidade: 'Contagem', cep: '32310000' }, metragem: 76 });
  historico(lp, 4, 16); historico(lp, 2, 30, { servico: 'empresarial', horas: 4 });
  const rs = cliente('Roberto Silva', { telefone: '3134567890', end: { rua: 'Rua Santa Luzia', num: '540', bairro: 'Centro', cidade: 'Santa Luzia', cep: '33010000' }, metragem: 110 });
  historico(rs, 2, 47, { prof: PAT });
  const alerta = (c, tipo, motivo) => r.alertasCliente.push({ id: id('a'), clienteId: c.id, tipo, motivo, ativo: true, criadoPorNome: 'Isa', criadoEm: agoraISO(-5000) });
  alerta(cs, 'atencao', 'Confirmar o acesso ao prédio antes da diária.');
  alerta(rf, 'ocorrencia_grave', 'Reclamação grave em análise.'); alerta(rf, 'nao_prospectar', 'Pediu para não receber ofertas.');
  alerta(lp, 'nao_prospectar', 'Pediu pausa nas ofertas.');

  // ---------------------------------------------------------------- perfil da Ana Silva (perfil-1 a perfil-7)
  const as = cliente('Ana Silva', { telefone: '31999990000', email: 'ana.silva@exemplo.com', cpf: '00000000000', parceria: true, criadoDias: Math.round((Date.parse(`${hoje}T12:00:00Z`) - Date.parse('2024-11-20T12:00:00Z')) / 86400000),
    end: { rua: 'Rua Alagoas', num: '1020', comp: 'Apto 1201', bairro: 'Savassi', cidade: 'Belo Horizonte', cep: '30130160' }, metragem: 80 });
  as.criadoEm = iso('2024-11-20', '10:00');
  const casa = endereco(as, { rua: 'Rua Alagoas', num: '1020', comp: 'Apto 1201', bairro: 'Savassi', cidade: 'Belo Horizonte', cep: '30130160', principal: true, apelido: 'Minha Casa', dias: 700 });
  const escr = endereco(as, { rua: 'Rua Sergipe', num: '400', comp: 'Sala 3', bairro: 'Funcionários', cidade: 'Belo Horizonte', cep: '30130170', apelido: 'Meu Escritório', tipo: 'Escritório', dias: 500 });
  const mae = endereco(as, { rua: 'Rua do Serro', num: '120', bairro: 'Vila da Serra', cidade: 'Nova Lima', cep: '34006056', apelido: 'Casa da Mãe', tipo: 'Casa', dias: 400 });
  endereco(as, { rua: 'Rua Pernambuco', num: '90', bairro: 'Savassi', cidade: 'Belo Horizonte', cep: '30130150', apelido: 'Salão de festas', tipo: 'Outro', usoUnico: true, dias: 60 });
  r.imoveisDetalhe = [{ enderecoId: casa.id, caracteristicas: { metragem: 80, quartos: 2, banheiros: 2, salas: 1, cozinhas: 1, areaServico: 1, areaExterna: 1, andar: 12, elevador: true, animais: { caes: 1, gatos: 1 } },
    acesso: 'Portaria 24h. Identificar-se na recepção.', orientacoesLimpeza: 'Atenção especial com objetos decorativos.\nNão realizar tarefas acima de 2,00 m.\nPriorizar cozinha e banheiros.',
    observacoes: 'Cliente prefere a profissional Juliana. Costuma deixar os produtos de limpeza no local.', atualizadoEm: agoraISO(-20000) }];
  r.perfilCliente = [{ clienteId: as.id, profissionalPreferida: dias[JUL].id, preferencias: 'Prefere a profissional Juliana e atendimentos pela manhã.', orientacoes: 'Atenção especial com objetos decorativos.',
    internas: 'Possível interesse em renovar o pacote em janeiro.', diasPreferidos: ['ter', 'qui'], horarioPreferido: 'Manhã', destaqueAgenda: true, atualizadoEm: agoraISO(-9000), atualizadoPor: 'Isa', historico: [] }];
  alerta(as, 'atencao', 'Atenção no atendimento: objetos decorativos frágeis.');
  // 24 atendimentos realizados: residencial na casa, empresarial no escritório, pré-evento e condominial
  const h1 = historico(as, 7, 6, { prof: JUL }); noEndereco(h1, casa);
  const h2 = historico(as, 3, 9, { servico: 'empresarial', prof: PAT }); noEndereco(h2, escr);
  const h3 = historico(as, 1, 50, { servico: 'pre_pos_evento', horas: 4, prof: CAR }); noEndereco(h3, mae);
  // pacote ativo parcelado (5 diárias, 2 realizadas) e pacote com faturamento por NF (5 diárias, 2 realizadas)
  const pac1 = pedido(as, 'residencial', [antes(13), antes(3), longe(4), longe(11), longe(18)].map((data) => ({ data, hora: '08:00', horas: 6, prof: JUL, pago: data < hoje, escala: 'confirmada' })), { pacote: true });
  noEndereco(pac1.ats, casa); pac1.p.pagamentoPacote = 'duas_etapas';
  const pac2 = pedido(as, 'empresarial', [antes(20), antes(17), longe(6), longe(13), longe(20)].map((data, k) => ({ data, hora: '13:00', horas: 6, prof: k % 2 ? PAT : MAR, pago: data < hoje, escala: 'confirmada' })), { pacote: true });
  noEndereco(pac2.ats, escr); pac2.p.faturamento = true;
  r.pacotesGestao.push({ pedidoId: pac1.p.id, renovacaoModo: 'manual', nf: {}, conferencia: { versao: '00000000', enviadaEm: agoraISO(-1440 * 3), canal: 'whatsapp', por: 'Isa' } });
  r.pacotesGestao.push({ pedidoId: pac2.p.id, renovacaoModo: 'manual', nf: {}, conferencia: {} });
  // pacotes encerrados (3): dois concluídos e um cancelado
  for (const [ini, n, horas] of [[110, 3, 6], [150, 3, 6], [200, 2, 4]]) {
    const pe = pedido(as, 'residencial', Array.from({ length: n }, (_, k) => ({ data: antes(ini - k * 6), hora: '08:00', horas, prof: JUL, pago: true })), { pacote: true });
    noEndereco(pe.ats, casa); pe.p.status = 'concluido';
  }
  // diária avulsa vencida (R$ 203,00 em atraso) e uma agendada com pagamento em aberto
  const atr = pedido(as, 'residencial', [{ data: antes(2), hora: '08:00', horas: 6, prof: JUL, pago: false, status: 'finalizado' }]);
  noEndereco(atr.ats, casa);
  for (const g of r.pagamentos.filter((x) => x.pedidoId === atr.p.id)) { g.status = 'pendente'; g.confirmadoEm = null; g.venceEm = antes(3); }
  const ag = pedido(as, 'residencial', [{ data: longe(8), hora: '08:00', horas: 6, prof: JUL, pago: false, escala: 'revisada' }]);
  noEndereco(ag.ats, casa);
  // reclamações (4): em aberto, em análise e duas encerradas
  const realizados = [...h1, ...h2, ...h3].sort((a, b) => b.data.localeCompare(a.data));
  const rec = (a, motivo, estado, extra = {}) => r.ocorrencias.push({ id: id('o'), atendimentoId: a.id, clienteId: as.id, motivo, descricao: 'Registro fictício da demonstração.', estado,
    origem: extra.origem || 'portal', canal: 'whatsapp', recebidoEm: iso(a.data, '11:32'), criadoEm: iso(a.data, '11:40'), profissionais: a.diaristaId ? [a.diaristaId] : [], fotos: extra.fotos || 0,
    historico: [{ para: 'aberto', em: iso(a.data, '14:40') }], notasInternas: [], registradoPorNome: 'Isa', ...extra });
  rec(realizados[0], 'qualidade', 'aberto', { fotos: 3 });
  rec(realizados[3], 'atraso', 'em_analise', { origem: 'interno' });
  rec(realizados[6], 'dano', 'resolvido', { fotos: 2, resultado: 'procedente', resolucao: 'resolvida', encerradoEm: iso(realizados[6].data, '18:00') });
  rec(realizados[10], 'conduta', 'resolvido', { origem: 'retorno', resultado: 'nao_procedente', resolucao: 'encerrada', encerradoEm: iso(realizados[10].data, '18:00') });
  // contratos: aceites dos termos (autoagendamento) e dois contratos personalizados
  r.aceitesSolicitacao = r.aceitesSolicitacao || [];
  // perfil-6: quase todos os termos aceitos (um pendente: o pacote empresarial)
  for (const pe of r.pedidos.filter((x) => x.clienteId === as.id && x.id !== pac2.p.id)) r.aceitesSolicitacao.push({ pedidoId: pe.id, aceitoEm: pe.criadoEm, nome: as.nome, documento: as.cpf, versaoCondicoes: '2026-11-30', versaoTermosUso: '2026-10-01', versaoPrivacidade: '2026-10-01', hashAceite: 'demo' });
  r.contratosPersonalizados = [
    { id: id('k'), clienteId: as.id, pedidoId: pac2.p.id, titulo: 'Contrato Personalizado', relacao: 'complementa', vigenciaInicio: somarDias(hoje, -30), vigenciaFim: somarDias(hoje, 150), observacoes: 'Contrato empresarial', situacao: 'pendente', enviadoEm: agoraISO(-1440 * 29), criadoPorNome: 'Isa', criadoEm: agoraISO(-1440 * 30), historico: [] },
    { id: id('k'), clienteId: as.id, pedidoId: null, titulo: 'Contrato Personalizado', relacao: 'complementa', vigenciaInicio: somarDias(hoje, -36), vigenciaFim: somarDias(hoje, -36), observacoes: 'Serviço corporativo', situacao: 'aceito', enviadoEm: agoraISO(-1440 * 36), aceitoEm: agoraISO(-1440 * 36 + 7), criadoPorNome: 'Isa', criadoEm: agoraISO(-1440 * 37), historico: [] },
  ];
  // ---------------------------------------------------------------- página de Pacotes (pacotes-1 a 3)
  const pacCli = (nome, tipo, end, metragem, imoveis) => {
    const c = cliente(nome, { tipo, telefone: `3199${String(6100000 + nome.length * 977).slice(0, 7)}`, end, metragem, criadoDias: 200 });
    for (let k = 0; k < imoveis; k++) endereco(c, { ...end, num: String(Number(end.num) + k * 10), principal: k === 0, apelido: k === 0 ? 'Sede' : `Unidade ${k + 1}`, tipo: tipo === 'empresa' ? 'Escritório' : 'Casa' });
    return c;
  };
  const novaEra = pacCli('Escritório Nova Era', 'empresa', { rua: 'Av. do Contorno', num: '2100', bairro: 'Funcionários', cidade: 'Belo Horizonte' }, 120, 2);
  const carvalho = pacCli('Família Carvalho', 'residencial', { rua: 'Rua Pium-í', num: '300', bairro: 'Anchieta', cidade: 'Belo Horizonte' }, 90, 1);
  const almeida = pacCli('Empresa Almeida', 'empresa', { rua: 'Rua dos Aimorés', num: '500', bairro: 'Centro', cidade: 'Belo Horizonte' }, 200, 4);
  const martins = pacCli('Residência Martins', 'residencial', { rua: 'Rua Pernambuco', num: '700', bairro: 'Savassi', cidade: 'Belo Horizonte' }, 80, 1);
  const vivere = pacCli('Condomínio Vívere', 'empresa', { rua: 'Rua Ouro Preto', num: '1000', bairro: 'Santo Agostinho', cidade: 'Belo Horizonte' }, 300, 1);
  const serie = (n, feitas, passo = 3) => Array.from({ length: n }, (_, k) => (k < feitas ? antes(3 + (feitas - 1 - k) * passo) : longe(2 + (k - feitas) * passo)));
  const pac = (c, servico, n, feitas, horas, prof, extra = {}) => {
    const pe = pedido(c, servico, serie(n, feitas).map((data) => ({ data, hora: '08:00', horas, prof, pago: data < hoje || extra.quitado, escala: 'confirmada' })), { pacote: true });
    Object.assign(pe.p, extra.pedido || {});
    return pe;
  };
  const pNova = pac(novaEra, 'empresarial', 8, 8, 8, PAT);
  for (const g of r.pagamentos.filter((x) => x.pedidoId === pNova.p.id).slice(-2)) { g.status = 'pendente'; g.confirmadoEm = null; g.venceEm = antes(4); }
  const pCarv = pac(carvalho, 'residencial', 4, 2, 6, MAR, { pedido: { pagamentoPacote: 'duas_etapas' } });
  r.vinculosFixos.push({ id: id('f'), pedidoId: pCarv.p.id, diaSemana: diaDaSemana(pCarv.ats[0].data), diaristaId: dias[MAR].id, vigenteDesde: agoraISO(-30 * 1440), encerradoEm: null, criadoEm: agoraISO(-30 * 1440) });
  const pAlm = pac(almeida, 'empresarial', 15, 8, 6, CAR, { quitado: true, pedido: { faturamento: true } });
  r.pacotesGestao.push({ pedidoId: pAlm.p.id, renovacaoModo: 'automatica', nf: { numero: '001276', emitidaEm: antes(10), valorCentavos: pAlm.p.pacote.totalCentavos, registradaEm: agoraISO(-14000) }, conferencia: {} });
  const pMart = pac(martins, 'residencial', 6, 2, 6, JUL);
  r.pacotesGestao.push({ pedidoId: pMart.p.id, renovacaoModo: 'automatica', nf: {}, conferencia: {} });
  pac(vivere, 'condominial', 5, 3, 8, PAT);
  r.pacotesGestao.push({ pedidoId: pNova.p.id, renovacaoModo: 'manual', nf: { numero: '001245', emitidaEm: antes(20), valorCentavos: pNova.p.pacote.totalCentavos, registradaEm: agoraISO(-30000) }, conferencia: {} });
  r.pacotesGestao.push({ pedidoId: pCarv.p.id, renovacaoModo: 'manual', renovacaoSituacao: 'aguardando', nf: {}, conferencia: {} });
  for (const c of [am, cs, rf, lp, rs, as, novaEra, carvalho, almeida, martins, vivere]) delete c.imovelDemo;
}
