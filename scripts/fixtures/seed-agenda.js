// Seed de DEMONSTRAÇÃO da Agenda e Escala (SEED_DEMO=agenda). Tudo inventado; os nomes seguem as imagens de referência
// da cliente (Prime_Limpeza/agenda-escala), com os avatares ilustrados fictícios de assets/painel no lugar da foto (nenhuma
// foto de pessoa real; o Carlos fica sem, pra mostrar as iniciais). Datas SEMPRE relativas a hoje, em qualquer dia
// (sábado, domingo e feriado também: é demonstração, não a regra de agenda da Prime):
// - hoje: as 11 diárias da imagem principal (Contagem, Betim e Belo Horizonte), em situações variadas (para revisar,
//   revisada, aguardando aceite, confirmada, em andamento, finalizada, com ocorrência, sem profissional) e o stand-by;
// - amanhã: 9 diárias; os 8 dias seguintes: enviada sem resposta, aguardando aceite, confirmada, recusada;
// - histórico desde o dia 1º do mês passado (finalizadas, canceladas com motivo, ocorrência): semana, período, meta,
//   motivos de cancelamento e regiões têm o que mostrar; e cadastros novos sem solicitação.
// O mock renova tudo quando o dia muda (src/services/adapters/mock.js). Prazo de "sem resposta" de 2 horas só na demonstração.
import { somarDias, diaDaSemana } from '../../src/domain/calendario.js';
import { camadaVisual } from './seed-visual.js';

const PROF = [
  // nome, nota, habilidades, regiões
  ['Ana Paula Silva', 4.8, ['residencial', 'empresarial'], ['BH - Centro-Sul', 'BH - Oeste', 'Contagem']],
  ['Letícia Fernandes', 4.5, ['residencial', 'empresarial'], ['BH - Centro-Sul', 'Contagem', 'Betim']],
  ['Talita Souza', 4.2, ['residencial'], ['Contagem', 'Betim', 'BH - Oeste']],
  ['Roberta Almeida', 4.9, ['residencial', 'empresarial'], ['Contagem', 'BH - Oeste']],
  ['Maria Ferreira', 4.6, ['residencial', 'passadoria'], ['Betim', 'Contagem']],
  ['Fernanda Silva', 4.3, ['empresarial', 'residencial'], ['Betim', 'BH - Centro-Sul']],
  ['Carla Mendes', 4.7, ['residencial', 'pre_pos_evento'], ['BH - Oeste', 'BH - Centro-Sul']],
  ['Ana Beatriz Rocha', 4.4, ['residencial'], ['BH - Centro-Sul']],
  ['Mariana Alves', 4.6, ['residencial', 'pos_obra'], ['BH - Centro-Sul', 'BH - Leste']],
  ['Carlos Eduardo', 4.7, ['residencial', 'empresarial'], ['Betim', 'BH - Centro-Sul']],
];
// cliente, tipo, parceria, logradouro, número, complemento, bairro, cidade, m², cômodos, cães, gatos
const CLI = [
  ['Patrícia Souza', 'residencial', true, 'Rua das Acácias', '120', 'Apto. 301', 'Eldorado', 'Contagem', 90, 4, 0, 1],
  ['Empresa ABC Ltda', 'empresa', false, 'Av. João César', '321', '', 'Centro', 'Contagem', 120, 5, 0, 0],
  ['Fernanda Lima', 'residencial', false, 'Rua Uirapuru', '55', '', 'Inconfidentes', 'Contagem', 70, 3, 0, 0],
  ['Marcos Vieira', 'residencial', false, 'Rua das Orquídeas', '890', '', 'Ressaca', 'Contagem', 100, 4, 1, 0],
  ['Juliana Costa', 'residencial', false, 'Rua do Sol', '210', '', 'Ingá', 'Betim', 65, 3, 0, 0],
  ['Camila Duarte', 'empresa', true, 'Av. Amazonas', '450', '', 'Centro', 'Betim', 80, 4, 0, 0],
  ['Juliana Mendes', 'residencial', true, 'Rua da Paz', '123', 'ap. 201', 'Buritis', 'Belo Horizonte', 110, 4, 0, 0],
  ['Ricardo Almeida', 'residencial', false, 'Rua Professor Moraes', '350', '', 'Savassi', 'Belo Horizonte', 50, 2, 0, 0],
  ['Larissa Nogueira', 'residencial', false, 'Rua do Ouro', '900', '', 'Serra', 'Belo Horizonte', 160, 4, 0, 0],
  ['Empresa XYZ', 'empresa', false, 'Rua Contorno', '1000', '', 'Funcionários', 'Belo Horizonte', 200, 5, 0, 0],
  ['Cláudia Ramos', 'residencial', false, 'Rua das Palmeiras', '75', '', 'Santo Agostinho', 'Belo Horizonte', 95, 3, 0, 0],
  ['Ricardo Mendes', 'residencial', false, 'Rua das Flores', '75', '', 'Centro', 'Betim', 120, 5, 0, 0],
  ['Beatriz Andrade', 'residencial', false, 'Rua Alagoas', '1200', 'apto 802', 'Funcionários', 'Belo Horizonte', 85, 3, 0, 1],
  ['Paulo Henrique', 'residencial', false, 'Rua Rio Comprido', '40', '', 'Riacho', 'Contagem', 75, 3, 1, 0],
];
const VALOR = { 4: 17500, 6: 20300, 8: 23000 };
// hoje (imagem 1): [cliente, hora, horas, serviço, profissional|null, origem, pago, escala, pacote]
const HOJE = [
  [0, '08:00', 6, 'residencial', 0, 'fixa', true, 'revisada', true],
  [1, '10:00', 4, 'empresarial', 1, 'sugerida', false, 'para_revisar', false],
  [2, '13:00', 4, 'residencial', 2, 'sugerida', true, 'revisada', true],
  [3, '16:00', 6, 'residencial', 3, 'manual', false, 'para_revisar', false, 'confirmada'],
  [4, '09:00', 6, 'residencial', 4, 'fixa', true, 'revisada', true],
  [5, '14:00', 4, 'empresarial', 5, 'sugerida', false, 'para_revisar', false, 'aguardando_aceite'],
  [6, '08:00', 6, 'residencial', 6, 'fixa', true, 'revisada', true, 'finalizada'],
  [7, '09:30', 4, 'residencial', 7, 'sugerida', false, 'para_revisar', true],
  [8, '11:00', 8, 'residencial', 8, 'sugerida', true, 'revisada', false, 'em_andamento'],
  [9, '14:00', 6, 'pre_pos_evento', null, null, false, 'para_revisar', false],
  [10, '16:00', 6, 'residencial', 1, 'sugerida', true, 'revisada', true, 'ocorrencia'],
];
// 10º campo de HOJE: situação que já andou no dia (o resto segue em "para revisar" ou "revisada", como na imagem)
const SITUACAO_HOJE = {
  finalizada: (agoraISO) => ({ status: 'finalizado', escala: 'confirmada', envio: { enviadaEm: agoraISO(-1500), canal: 'whatsapp', versao: 1, resposta: 'aceite', respondidaEm: agoraISO(-1450) } }),
  em_andamento: (agoraISO) => ({ status: 'em_andamento', escala: 'confirmada', envio: { enviadaEm: agoraISO(-1400), canal: 'whatsapp', versao: 1, resposta: 'aceite', respondidaEm: agoraISO(-1380) } }),
  ocorrencia: (agoraISO) => ({ ocorrencia: true, escala: 'confirmada', envio: { enviadaEm: agoraISO(-1300), canal: 'whatsapp', versao: 1, resposta: 'aceite', respondidaEm: agoraISO(-1250) } }),
  confirmada: (agoraISO) => ({ escala: 'confirmada', envio: { enviadaEm: agoraISO(-600), canal: 'whatsapp', versao: 1, resposta: 'aceite', respondidaEm: agoraISO(-560) } }),
  aguardando_aceite: (agoraISO) => ({ escala: 'aguardando_aceite', envio: { enviadaEm: agoraISO(-40), canal: 'whatsapp', versao: 1, entregueEm: agoraISO(-39) } }),
};
// cancelamentos do histórico: motivos da lista padrão do painel (código e rótulo), pra o indicador ter o que agrupar
const MOTIVOS_CANCELAMENTO = [['pedido_cliente', 'Pedido da cliente'], ['sem_profissional', 'Sem profissional disponível'], ['pedido_cliente', 'Pedido da cliente'],
  ['pagamento_nao_identificado', 'Pagamento não identificado no prazo'], ['imprevisto_local', 'Imprevisto no local (sem água, sem energia)'], ['pedido_cliente', 'Pedido da cliente'], ['outro', 'Outro']];
// cadastros feitos pelo site que ainda não viraram solicitação (bloco "Novos cadastros" do Início)
const NOVOS_CADASTROS = [['Ana Clara Moura', 'Savassi', 'Belo Horizonte'], ['Bruno Lopes', 'Eldorado', 'Contagem'], ['Rafaela Martins', 'Centro', 'Betim'], ['Sílvia Prado', 'Buritis', 'Belo Horizonte']];
const DIARIAS_AMANHA = 9;
const DIAS_A_FRENTE = 8;
const CONTAGEM_SEMANA = { 1: 8, 2: 10, 3: 11, 4: 9, 5: 7, 6: 5, 0: 0 }; // Seg..Dom, como na imagem
const HORAS = ['08:00', '09:00', '10:00', '12:00', '13:00', '14:00', '16:00', '08:30', '11:00', '15:00'];

/** Registros prontos por store (mock). */
export function montarSeedAgenda(hoje, { agoraISO, visual = false }) {
  let n = 0;
  const id = (p) => `00000000-0000-4000-9100-${p}${String(++n).padStart(12 - p.length, '0')}`;
  const iso = (d, h = '09:00') => new Date(`${d}T${h}:00-03:00`).toISOString();
  const r = { clientes: [], enderecos: [], diaristas: [], pedidos: [], atendimentos: [], pagamentos: [], avaliacoes: [], standbyDecisoes: [], vinculosFixos: [], configPainel: [] };
  let numero = 10300;
  const dias = PROF.map(([nome, nota, habilidades, regioes], i) => {
    const d = { id: id('d'), nome, cpf: `100000000${i}`.slice(-11), telefone: `3198${String(8100000 + i * 1373).slice(0, 7)}`, email: `agenda.prof${i}@exemplo.com`, dataNascimento: '1986-03-12',
      status: 'aprovada', identidade: 'rg', documentos: [], habilidades, disponibilidade: { dias: [0, 1, 2, 3, 4, 5, 6], turnos: ['integral'], regioes }, criadoEm: iso(somarDias(hoje, -300)), notaDemo: nota,
      foto: nome.startsWith('Carlos') ? null : `assets/painel/avatar-${(i % 6) + 1}.svg` };
    r.diaristas.push(d); return d;
  });
  const clientes = CLI.map(([nome, tipo, parceria, logradouro, numeroEnd, complemento, bairro, cidade, metragem, comodos, caes, gatos], i) => {
    const endereco = { cep: cidade === 'Belo Horizonte' ? '30130010' : cidade === 'Contagem' ? '32310000' : '32600000', logradouro, numero: numeroEnd, complemento, bairro, cidade, uf: 'MG' };
    const c = { id: id('c'), tipo, nome, parceria, telefone: `3199${String(3100000 + i * 4111).slice(0, 7)}`, email: `agenda.cli${i}@exemplo.com`, endereco, origem: 'site', criadoEm: iso(somarDias(hoje, -120)),
      imovelDemo: { metragem, comodos, caes, gatos } };
    r.clientes.push(c);
    r.enderecos.push({ id: id('e'), clienteId: c.id, ...endereco, pontoReferencia: '', tipoImovel: tipo === 'empresa' ? 'Sala comercial' : 'Apartamento', tipoImovelOutro: '', apelido: null, principal: true, usoUnico: false, ativo: true, criadoEm: c.criadoEm });
    return c;
  });
  const car = (c, servico) => {
    const im = c.imovelDemo;
    const base = { metragem: im.metragem, ambientesTotal: im.comodos, animais: { tem: im.caes + im.gatos > 0, caes: im.caes, gatos: im.gatos, outros: 0 } };
    return servico === 'pre_pos_evento' ? { ...base, momento: 'depois', condicao: 'normal' } : base;
  };

  /** Pedido (avulso ou pacote) com as diárias dadas: [{data, hora, horas, prof, origem, escala, status, pago, envio, ocorrencia}] */
  function pedido(cliente, servico, diarias, { pacote = false, cancelamento = null } = {}) {
    const p = { id: id('p'), clienteId: cliente.id, numeroSolicitacao: ++numero, modalidade: pacote ? 'pacote' : 'avulsa', origemCliente: null, pacoteEnderecoNovo: false,
      status: cancelamento ? 'cancelado' : diarias.every((x) => x.pago) ? 'confirmado' : 'aguardando_pagamento',
      ...(cancelamento ? { cancelamento: { em: iso(somarDias(diarias[0].data, -1), '16:00'), ator: 'prime', motivo: cancelamento[1], codigo: cancelamento[0], atendimentosCancelados: [] } } : {}),
      pacote: { tipoServico: servico, duracaoHoras: diarias[0].horas, quantidadeDiarias: diarias.length, frequencia: pacote ? 'semanal' : 'avulso', totalCentavos: VALOR[diarias[0].horas] * diarias.length, metragem: cliente.imovelDemo.metragem },
      endereco: cliente.endereco, historico: [{ de: 'rascunho', para: 'solicitado', evento: 'solicitar', em: iso(somarDias(diarias[0].data, -8), '10:00'), ator: 'cliente' }], criadoEm: iso(somarDias(diarias[0].data, -8), '10:00') };
    r.pedidos.push(p);
    const ats = diarias.map((x, s) => {
      const passado = x.data < hoje;
      const status = x.status || (passado ? 'avaliado' : x.pago ? 'confirmado' : 'agendado');
      const d = x.prof === null || x.prof === undefined ? null : dias[x.prof];
      const a = { id: id('a'), pedidoId: p.id, sequencia: s + 1, data: x.data, horaInicio: x.hora, duracaoMinutos: x.horas * 60, servico, caracteristicas: car(cliente, servico), localRefeicao: true,
        endereco: cliente.endereco, status, diaristaId: d?.id || null, valorDiaCentavos: VALOR[x.horas], versao: 1, atualizadoEm: iso(somarDias(x.data, -2)),
        escalaEstado: passado ? 'confirmada' : x.escala || 'para_revisar', escalaVersao: 1, designacaoOrigem: d ? (x.origem || 'manual') : null, escalaEnvio: x.envio || (passado ? { enviadaEm: iso(somarDias(x.data, -1), '15:00'), canal: 'whatsapp', resposta: 'aceite' } : null),
        escalaRecusa: x.recusa || null, escalaSemAuto: !!x.recusa || x.prof === null, escalaSugestao: x.origem === 'sugerida' ? { pontos: 70, motivos: ['disponível e sem conflito', `atende ${cliente.endereco.cidade}`, 'tem a habilidade do serviço'], criteriosSemDado: ['deslocamento', 'imovel', 'perfil', 'preferencia'] } : null,
        ocorrencia: x.ocorrencia ? { estado: 'aberto' } : null, historico: [] };
      r.atendimentos.push(a);
      const g = { id: id('g'), pedidoId: p.id, atendimentoId: a.id, parcela: 'diaria', valorCentavos: VALOR[x.horas], descontoCentavos: 0, metodo: 'pix', status: x.pago || passado ? 'confirmado' : 'pendente',
        venceEm: somarDias(x.data, -1), venceAs: '14:00', informadoEm: null, confirmadoEm: x.pago || passado ? iso(somarDias(x.data, -2), '15:00') : null, criadoEm: iso(somarDias(x.data, -6)), pixTxid: `AGENDADEMO${numero}${s}` };
      r.pagamentos.push(g);
      if (status === 'avaliado' && d) r.avaliacoes.push({ id: id('v'), atendimentoId: a.id, notaFinal: d.notaDemo, notas: { pontualidade: Math.round(d.notaDemo), qualidade: Math.round(d.notaDemo), cuidado: Math.round(d.notaDemo), comunicacao: Math.round(d.notaDemo) }, comentario: '', criadoEm: iso(x.data, '18:00') });
      return a;
    });
    return { p, ats };
  }

  // ---------- hoje: as 11 diárias da imagem 1, em qualquer dia da semana (os pacotes têm a mesma diária na semana seguinte)
  const diaD = hoje;
  const amanha = somarDias(hoje, 1);
  HOJE.forEach(([ci, hora, horas, servico, prof, origem, pago, escala, pacote, situacao]) => {
    const linha = { data: diaD, hora, horas, prof, origem, pago, escala, ...(situacao ? SITUACAO_HOJE[situacao](agoraISO) : {}) };
    const { p } = pedido(clientes[ci], servico, pacote ? [linha, { data: somarDias(diaD, 7), hora, horas, prof, origem, pago, escala: 'para_revisar' }] : [linha], { pacote });
    if (origem === 'fixa') r.vinculosFixos.push({ id: id('f'), pedidoId: p.id, diaSemana: diaDaSemana(diaD), diaristaId: dias[prof].id, vigenteDesde: iso(somarDias(hoje, -30)), encerradoEm: null, criadoPor: 'seed' });
  });
  // ---------- o resto: do dia 1º do mês passado até 8 dias à frente. Passadas finalizadas (com cancelada e ocorrência),
  // futuras em várias situações. Volume por dia da semana como na imagem; amanhã tem sempre 9, seja o dia que for.
  const inicio = new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10);
  let cancelados = 0;
  for (let data = inicio, i = 0; data <= somarDias(hoje, DIAS_A_FRENTE); data = somarDias(data, 1), i++) {
    if (data === diaD) continue;
    const total = data === amanha ? DIARIAS_AMANHA : CONTAGEM_SEMANA[diaDaSemana(data)];
    for (let k = 0; k < total; k++) {
      const ci = (k + i * 3) % CLI.length; const c = clientes[ci];
      const passado = data < hoje;
      const x = { data, hora: HORAS[k % HORAS.length], horas: [4, 6, 4, 8][k % 4], prof: k % dias.length, origem: k % 3 === 0 ? 'fixa' : 'sugerida', pago: true };
      let cancelamento = null;
      if (passado) {
        if (k === 3 && i % 3 === 0) { x.status = 'cancelado'; cancelamento = MOTIVOS_CANCELAMENTO[cancelados++ % MOTIVOS_CANCELAMENTO.length]; }
        if (k === 2 && i % 4 === 0) { x.status = 'finalizado'; x.ocorrencia = true; }
      } else {
        const sit = (k + i) % 6;
        x.pago = sit !== 3;
        if (sit === 0) { x.escala = 'enviada'; x.envio = { enviadaEm: agoraISO(-180), canal: 'whatsapp', versao: 1 }; } // sem resposta há 3 h
        else if (sit === 1) { x.escala = 'aguardando_aceite'; x.envio = { enviadaEm: agoraISO(-40), canal: 'whatsapp', versao: 1, entregueEm: agoraISO(-39) }; }
        else if (sit === 2) { x.escala = 'confirmada'; x.envio = { enviadaEm: agoraISO(-600), canal: 'whatsapp', versao: 1, resposta: 'aceite', respondidaEm: agoraISO(-560) }; }
        else if (sit === 3) x.escala = 'revisada';
        else if (sit === 4 && k === 4) { x.prof = null; x.origem = null; x.escala = 'para_revisar'; x.recusa = { diaristaId: dias[(k + 1) % dias.length].id, nome: dias[(k + 1) % dias.length].nome, em: agoraISO(-90), canal: 'whatsapp', motivo: null }; }
        else x.escala = 'para_revisar';
      }
      pedido(c, ['residencial', 'empresarial', 'residencial', 'residencial'][k % 4], [x], { cancelamento });
    }
  }
  // ---------- começo do mês: o histórico deste mês ainda é curto; garante pelo menos 5 cancelamentos com motivo no mês
  // (diárias dos próximos dias, canceladas com antecedência), pra o indicador de motivos nunca abrir vazio
  const noMes = (d) => d.slice(0, 7) === hoje.slice(0, 7);
  for (let j = 0; r.atendimentos.filter((a) => a.status === 'cancelado' && noMes(a.data)).length < 5 && j < 12; j++) {
    const data = [somarDias(hoje, 2 + (j % 6)), somarDias(hoje, -1 - (j % 6))].find(noMes);
    if (!data) break;
    pedido(clientes[(j * 5 + 2) % CLI.length], 'residencial', [{ data, hora: HORAS[(j + 5) % HORAS.length], horas: 4, prof: (j + 4) % dias.length, origem: 'sugerida', pago: true, status: 'cancelado' }],
      { cancelamento: MOTIVOS_CANCELAMENTO[(cancelados++) % MOTIVOS_CANCELAMENTO.length] });
  }
  // ---------- cadastros novos pelo site, ainda sem solicitação (hoje e ontem)
  NOVOS_CADASTROS.forEach(([nome, bairro, cidade], i) => {
    r.clientes.push({ id: id('c'), tipo: 'residencial', nome, parceria: false, telefone: `3199${String(4200000 + i * 3701).slice(0, 7)}`, email: `agenda.novo${i}@exemplo.com`,
      endereco: { cep: cidade === 'Belo Horizonte' ? '30130010' : cidade === 'Contagem' ? '32310000' : '32600000', logradouro: 'Rua das Acácias', numero: String(100 + i * 37), complemento: '', bairro, cidade, uf: 'MG' },
      origem: 'site', statusProspeccao: 'novo', criadoEm: agoraISO(-(90 + i * 420)) });
  });
  // ---------- avaliações antigas (a nota de cada profissional nos selos)
  dias.forEach((d, i) => {
    const data = somarDias(hoje, -40 - i);
    pedido(clientes[i % CLI.length], 'residencial', [{ data: diaDaSemana(data) === 0 ? somarDias(data, -1) : data, hora: '08:00', horas: 4, prof: i, pago: true }]);
  });
  // ---------- módulo Clientes (fase D): reativação, alertas e recuperação, relativos a hoje (qualquer dia)
  r.rascunhos = []; r.alertasCliente = [];
  const antigos = [['Helena Prado', 40, 'Lourdes'], ['Otávio Rezende', 75, 'Cidade Nova'], ['Sônia Batista', 110, 'Padre Eustáquio'], ['Vera Lúcia Campos', 200, 'Sion']];
  antigos.forEach(([nome, dias, bairro], i) => {
    const c = { id: id('c'), tipo: 'residencial', nome, parceria: false, telefone: `3199${String(5300000 + i * 2903).slice(0, 7)}`, email: `agenda.antiga${i}@exemplo.com`,
      endereco: { cep: '30130010', logradouro: 'Rua Grão Mogol', numero: String(50 + i * 11), complemento: '', bairro, cidade: 'Belo Horizonte', uf: 'MG' }, origem: 'site', criadoEm: agoraISO(-(dias + 30) * 1440),
      imovelDemo: { metragem: 70 + i * 10, comodos: 5, caes: 0, gatos: 0 } };
    r.clientes.push(c);
    const dataAnt = somarDias(hoje, -dias + 8); // o pedido nasce 8 dias antes da diária: a última solicitação fica há `dias`
    pedido(c, 'residencial', [{ data: diaDaSemana(dataAnt) === 0 ? somarDias(dataAnt, 1) : dataAnt, hora: '08:00', horas: 6, prof: i, pago: true }]);
  });
  const porNome = (n) => r.clientes.find((c) => c.nome === n);
  const alerta = (n, tipo, motivo, min) => { const c = porNome(n); if (c) r.alertasCliente.push({ id: id('a'), clienteId: c.id, tipo, motivo, ativo: true, criadoPorNome: 'Isa', criadoEm: agoraISO(-min) }); };
  alerta('Camila Duarte', 'atencao', 'Prefere que a profissional ligue antes de chegar.', 9000);
  alerta('Larissa Nogueira', 'ocorrencia_grave', 'Reclamação grave em análise (dano relatado).', 4000);
  alerta('Larissa Nogueira', 'nao_prospectar', 'Pediu para não receber ofertas.', 3900);
  alerta('Vera Lúcia Campos', 'nao_prospectar', 'Mudou de cidade.', 20000);
  // rodada 30/11 (resposta 2): "Não prospectar" com histórico (aplicada e depois retirada pelo atendimento)
  { const c = porNome('Helena Prado'); if (c) r.alertasCliente.push({ id: id('a'), clienteId: c.id, tipo: 'nao_prospectar', motivo: 'Pediu pausa nas ofertas durante a reforma.', ativo: false,
    criadoPorNome: 'Isa', criadoEm: agoraISO(-60 * 1440), retiradoEm: agoraISO(-12 * 1440), retiradoPorNome: 'Atendimento Prime', retiradoMotivo: 'Reforma terminou; aceita receber novidades.' }); }
  // rodada 30/11 (resposta 1): pedidos de dados (LGPD): um perto do vencimento (pendência no Precisa de você) e um no prazo
  r.pedidosTitular = [];
  { const c = porNome('Otávio Rezende'); if (c) r.pedidosTitular.push({ id: id('l'), titularTipo: 'cliente', titularId: c.id, tipo: 'acesso', estado: 'aberto', criadoEm: agoraISO(-13 * 1440), providencias: [] }); }
  { const c = porNome('Sônia Batista'); if (c) r.pedidosTitular.push({ id: id('l'), titularTipo: 'cliente', titularId: c.id, tipo: 'exclusao', estado: 'aberto', criadoEm: agoraISO(-2 * 1440), providencias: [] }); }
  const rasc = (n, etapa, minAtras, extra = {}) => {
    const c = typeof n === 'string' ? porNome(n) : n; if (!c) return;
    r.rascunhos.push({ id: id('r'), clienteId: c.id, etapa, etapaIndice: 1, situacao: 'ativo', dados: { chave: `demo-${c.id}`, servico: 'residencial', modalidade: etapa === 'configuracao' ? 'pacote' : 'avulsa', duracaoHoras: 4, endereco: { novo: { bairro: c.endereco?.bairro, cidade: c.endereco?.cidade } } },
      iniciadoEm: agoraISO(-minAtras - 25), atualizadoEm: agoraISO(-minAtras), contatos: 0, historico: [], ...extra });
  };
  const novos = r.clientes.filter((c) => NOVOS_CADASTROS.some(([n]) => n === c.nome));
  rasc(novos[0], 'endereco', 20); // em preenchimento
  rasc(novos[1], 'local', 300); // disponível para contato
  rasc(novos[2], 'datas', 3 * 1440, { acao: 'contatado', acaoEm: agoraISO(-2 * 1440), contatos: 1, ultimoContatoEm: agoraISO(-2 * 1440) });
  rasc(novos[3], 'modalidade', 5 * 1440, { acao: 'retorno_programado', acaoEm: agoraISO(-4 * 1440), retornoEm: agoraISO(-60), retornoObs: 'Ligar depois das 17h.' });
  rasc('Helena Prado', 'configuracao', 2 * 1440); // cliente já atendida, solicitação incompleta
  rasc('Otávio Rezende', 'revisao', 9 * 1440, { acao: 'sem_interesse', acaoEm: agoraISO(-8 * 1440) });
  rasc('Sônia Batista', 'servico', 40 * 1440); // arquivada pelo prazo
  rasc('Larissa Nogueira', 'endereco', 600); // com restrição: não entra em "Disponíveis para contato"
  rasc('Paulo Henrique', 'datas', 3 * 1440, { situacao: 'concluido', concluidoEm: agoraISO(-120), recuperadoTipo: 'pos_contato', contatos: 1, acao: 'contatado', acaoEm: agoraISO(-2 * 1440) });
  rasc('Ricardo Almeida', 'revisao', 2 * 1440, { situacao: 'concluido', concluidoEm: agoraISO(-300), recuperadoTipo: 'espontanea', interrompido: true });
  // ---------- módulo Pacotes (fase F): renovação automática e manual, NF a emitir e a enviar, conferência enviada
  r.pacotesGestao = []; r.pacotesEventos = [];
  const pacs = r.pedidos.filter((x) => x.modalidade === 'pacote' && x.status !== 'cancelado');
  const gest = (pp, extra) => { if (pp) r.pacotesGestao.push({ pedidoId: pp.id, renovacaoModo: 'manual', nf: {}, conferencia: {}, ...extra }); };
  const ev = (pp, tipo, dados, min) => { if (pp) r.pacotesEventos.push({ id: id('e'), pedidoId: pp.id, tipo, dados, porNome: 'Isa', origem: 'equipe', em: agoraISO(-min) }); };
  gest(pacs[0], { renovacaoModo: 'automatica' });
  if (pacs[1]) { pacs[1].faturamento = true; gest(pacs[1], { renovacaoModo: 'automatica' }); }
  if (pacs[2]) { pacs[2].faturamento = true; gest(pacs[2], { nf: { numero: '001276', emitidaEm: somarDias(diaD, -1), valorCentavos: pacs[2].pacote.totalCentavos, registradaEm: agoraISO(-1440) } }); ev(pacs[2], 'nf_registrada', { numero: '001276' }, 1440); }
  gest(pacs[3], { renovacaoSituacao: 'aguardando', conferencia: { versao: '00000000', enviadaEm: agoraISO(-2880), canal: 'whatsapp', por: 'Isa' } });
  ev(pacs[3], 'conferencia_enviada', { canal: 'whatsapp' }, 2880); ev(pacs[3], 'renovacao', { situacao: 'aguardando', canal: 'whatsapp' }, 2000);
  gest(pacs[4], { renovacaoSituacao: 'atendimento_solicitado', renovacaoObs: 'Cliente pediu para trocar o horário para a tarde.' });
  // ---------- reclamações (fase H): cada marca de ocorrência do seed vira uma reclamação registrada
  r.ocorrencias = [];
  for (const a of r.atendimentos.filter((x) => x.ocorrencia)) {
    const pp = r.pedidos.find((x) => x.id === a.pedidoId);
    const fim = new Date(Date.parse(`${a.data}T${a.horaInicio || '08:00'}:00-03:00`) + (a.duracaoMinutos || 240) * 60000 + 2 * 3600000).toISOString();
    r.ocorrencias.push({ id: id('o'), atendimentoId: a.id, clienteId: pp.clienteId, motivo: 'qualidade', descricao: 'Banheiro ficou com marcas no box e o chão da cozinha sem passar pano.', estado: a.ocorrencia.estado || 'aberto',
      origem: 'portal', recebidoEm: fim, criadoEm: fim, profissionais: a.diaristaId ? [a.diaristaId] : [], fotos: 1, historico: [{ para: 'aberto', em: fim }], notasInternas: [] });
  }
  {
    const camR = porNome('Camila Duarte');
    const atsCam = camR ? r.atendimentos.filter((x) => x.data < hoje && r.pedidos.find((pp) => pp.id === x.pedidoId)?.clienteId === camR.id).sort((x, y) => y.data.localeCompare(x.data)) : [];
    const rec = (a, extra) => r.ocorrencias.push({ id: id('o'), atendimentoId: a.id, clienteId: camR.id, origem: 'interno', canal: 'whatsapp', profissionais: a.diaristaId ? [a.diaristaId] : [], fotos: 0,
      registradoPorNome: 'Isa', historico: [], notasInternas: [], ...extra });
    if (atsCam[0]) rec(atsCam[0], { motivo: 'orientacao', descricao: 'Não seguiu a orientação de não usar produto abrasivo na bancada.', estado: 'em_analise', recebidoEm: iso(atsCam[0].data, '19:30'), criadoEm: iso(atsCam[0].data, '20:10') });
    if (atsCam[3]) rec(atsCam[3], { motivo: 'atraso', descricao: 'A profissional chegou 40 minutos depois do horário combinado.', estado: 'resolvido', resultado: 'procedente', resolucao: 'resolvida',
      recebidoEm: iso(atsCam[3].data, '09:00'), criadoEm: iso(atsCam[3].data, '09:20'), encerradoEm: iso(atsCam[3].data, '17:00'), respostaOficial: 'Pedimos desculpas e ajustamos a rota da profissional.' });
  }
  // ---------- financeiro da cliente (fase G): multa em aberto, crédito e retorno financeiro pendente
  r.lancamentosFinanceiros = []; r.tratativasFinanceiras = [];
  const cam = porNome('Camila Duarte');
  if (cam) {
    r.lancamentosFinanceiros.push({ id: id('l'), clienteId: cam.id, pedidoId: null, tipo: 'multa', valorCentavos: 3500, sentido: 'a_receber', descricao: 'Multa por cancelamento fora do prazo', motivo: 'Cancelou com menos de 24 horas.', venceEm: somarDias(diaD, 3), situacao: 'aberto', criadoPorNome: 'Isa', criadoEm: agoraISO(-3000), historico: [] });
    r.lancamentosFinanceiros.push({ id: id('l'), clienteId: cam.id, pedidoId: null, tipo: 'credito', valorCentavos: 2000, sentido: 'a_favor_cliente', descricao: 'Crédito por atraso da profissional', motivo: 'Atraso de 40 minutos.', venceEm: null, situacao: 'aberto', criadoPorNome: 'Isa', criadoEm: agoraISO(-2000), historico: [] });
    r.tratativasFinanceiras.push({ id: id('t'), clienteId: cam.id, pagamentoId: null, tipo: 'retorno', descricao: 'Ligar para combinar o pagamento em atraso.', proximaProvidencia: 'Confirmar a data do Pix', retornoEm: agoraISO(-30), situacao: 'pendente', criadoPorNome: 'Isa', criadoEm: agoraISO(-1500), historico: [] });
  }
  // ---------- stand-by: Roberta reservada pra hoje, 10:00, 6 horas (decisão 1 h antes)
  r.standbyDecisoes.push({ chave: `${dias[3].id}:${diaD}`, diaristaId: dias[3].id, data: diaD, estado: 'confirmada', horaInicio: '10:00', duracaoMinutos: 360, regiao: 'Contagem/BH',
    decidirAte: iso(diaD, '09:00'), atendimentoId: null, motivo: null, decididoPor: 'seed', em: agoraISO(-600), historico: [{ estado: 'reservada', em: agoraISO(-700), por: 'Isa' }, { estado: 'confirmada', em: agoraISO(-600), por: 'Isa' }] });
  r.configPainel.push({ chave: 'agenda_escala', valor: { prazoSemRespostaMin: 120, verificacaoPagamento: { ligada: false, hora: null }, standbyAlertaMin: 60, canalAtivo: 'whatsapp', historicoCanal: [] } });
  // rodada visual fiel (03/12): SEED_DEMO=visual acrescenta as pessoas e os pacotes das imagens da cliente (nada hoje nem amanhã)
  if (visual) camadaVisual({ r, pedido, id, iso, hoje, agoraISO, dias });
  for (const d of r.diaristas) delete d.notaDemo;
  for (const c of r.clientes) delete c.imovelDemo;
  // rodada 30/11 (itens 5 e 6): os três grupos de cobrança e um recebimento parcial na demonstração
  { const daqui = (n) => somarDias(hoje, n);
    const ehPac = new Set(r.pedidos.filter((x) => x.modalidade === 'pacote').map((x) => x.id));
    const pend = r.pagamentos.filter((g) => ehPac.has(g.pedidoId) && g.status === 'pendente' && g.venceEm >= hoje && g.venceEm <= daqui(7)).sort((x, y) => x.venceEm.localeCompare(y.venceEm));
    pend.slice(0, 2).forEach((g) => { g.enviadoEm = agoraISO(-1440); }); // já enviadas e vencendo na janela: Próximas cobranças
    const alvo = pend[2] || r.pagamentos.find((g) => g.status === 'pendente' && g.venceEm >= hoje);
    r.recebimentosParciais = alvo ? [{ id: id('k'), pagamentoId: alvo.id, valorCentavos: Math.round(alvo.valorCentavos * 0.4), recebidoEm: hoje, observacao: 'Pagou parte no Pix (demonstração).',
      por: 'Isa', chave: 'demo-parcial', criadoEm: agoraISO(-120) }] : []; }
  // rodada 30/11 (item 10): adicional de alimentação: chave Pix fictícia nas profissionais, um adicional pendente hoje e um pago ontem
  dias.forEach((d, i) => { d.chavePix = `pix.profissional${i + 1}@exemplo.com`; });
  r.adicionaisAlimentacao = [];
  const ultimoDiaPassado = r.atendimentos.filter((x) => x.data < hoje && x.diaristaId && x.status !== 'cancelado').map((x) => x.data).sort().at(-1);
  for (const [quando, sit] of [[hoje, 'pendente'], [ultimoDiaPassado, 'pago']].filter(([q]) => q)) {
    const a = r.atendimentos.find((x) => x.data === quando && x.diaristaId && [360, 480].includes(x.duracaoMinutos) && x.status !== 'cancelado')
      || r.atendimentos.find((x) => x.data === quando && x.diaristaId && x.status !== 'cancelado');
    if (!a) continue;
    if (![360, 480].includes(a.duracaoMinutos)) a.duracaoMinutos = 360;
    a.adicionalAlimentacao = true;
    r.adicionaisAlimentacao.push({ id: id('m'), atendimentoId: a.id, diaristaId: a.diaristaId, data: quando, valorCentavos: 2500, situacao: sit, geradoEm: agoraISO(-60 * 8),
      ...(sit === 'pago' ? { pagoEm: agoraISO(-60 * 24 + 30), pagoPorNome: 'Isa' } : {}) });
  }
  // rodada 30/11 (item 7, resposta 6): na demonstração a renovação automática fica ligada (só dados fictícios) pra Isa testar
  r.configPacotes = [{ chave: 'pacotes', valor: { renovacao: { automaticaLigada: true, somenteFicticio: true, antecedenciaDias: 5 }, cobrancaJanelaDias: 7 } }];
  return { registros: r, dia: diaD };
}
