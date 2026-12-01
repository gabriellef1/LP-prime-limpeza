// TABELA OFICIAL DA PRIME (fonte: cliente, 23/09/2026, arquivo precos-prime.txt). Valores em centavos.
// O backend futuro recalcula o preço a partir desta mesma especificação. Itens marcados PENDÊNCIA estão em docs/PENDENCIAS.md.

export const PRECOS = {
  // A diária é vendida por DURAÇÃO. 2 horas só pra locais até 30 m².
  duracoes: {
    2: { centavos: 13800, metragemMaxima: 30 },
    4: { centavos: 17500 },
    6: { centavos: 20300 },
    8: { centavos: 22000 },
  },
  horaExtraCentavos: 3000,
  horasExtrasMaximo: 4,

  // Metragem só RECOMENDA a duração (a cliente pode escolher outra).
  metragem: { minimo: 10, maximo: 1000 },
  recomendacaoPorMetragem: [
    { ate: 50, horas: 4 },
    { ate: 80, horas: 6 },
    { ate: 120, horas: 8 },
  ], // acima de 120 m²: aviso "considere mais de uma profissional" + contato no WhatsApp
  avisoTempo: 'Vidros, geladeira, armários internos e revestimentos exigem mais tempo.',

  // Tipos de serviço (acréscimo por diária). Passadoria exclusiva usa a mesma tabela de horas.
  tiposServico: {
    residencial: { nome: 'Limpeza residencial', centavos: 0 },
    empresarial: { nome: 'Limpeza empresarial ou comercial', centavos: 1000 },
    condominial: { nome: 'Limpeza condominial', centavos: 1000 },
    pre_pos_mudanca: { nome: 'Pré ou pós-mudança', centavos: 2000 },
    pre_pos_evento: { nome: 'Pré ou pós-evento', centavos: 2000 },
    passadoria: { nome: 'Passadoria de roupas (serviço exclusivo)', centavos: 0, exclusivo: true },
  },
  naoOferecidos: { pos_obra: 'No momento não realizamos limpeza pós-obra.' },

  // Passadoria combinada com a limpeza: adicional dentro da mesma carga horária, só pra pouca demanda.
  passadoriaCombinada: { centavos: 5500, aviso: 'A passadoria combinada é para pouca demanda, dentro das mesmas horas da limpeza.' },
  // Passadoria exclusiva: recomendação de horas por volume de peças.
  recomendacaoPassadoria: [
    { ate: 15, horas: 2, descricao: 'até 15 peças básicas' },
    { ate: 25, horas: 4, descricao: 'até 25 peças básicas e sociais leves' },
    { ate: 40, horas: 6, descricao: 'até 40 peças mistas' },
    { ate: 60, horas: 8, descricao: 'até 60 peças ou peças sociais elaboradas' },
  ], // acima de 60: 8 horas ou mais
  avisoPassadoria: 'Peças delicadas ou muito amarrotadas exigem mais tempo.',

  // Taxas por diária.
  taxaSabadoFeriadoCentavos: 2000,
  taxaSemLocalAlmocoCentavos: 2500,

  // Desconto mensal por pedido, por mês de calendário.
  descontoMensal: [
    { minimoDiarias: 5, centavos: 4000 },
    { minimoDiarias: 3, centavos: 2000 },
  ],

  quantidadeDiarias: { minimo: 1, maximo: 12 },

  // Agendamento v2 (decisão da Gabs, 28/09/2026): limite de cada carga horária, igual ao sistema antigo da Prime
  // (o autoagendamento do site atual da Prime, lido em 28/09). A sugestão é a menor carga que comporta o total de
  // cômodos E a metragem informados; acima da última: sem sugestão, aviso e "Falar com a Prime". A 2h só é oferecida
  // dentro do limite dela (residencial 30 m², o mesmo da tabela oficial; empresarial 40 m², PENDÊNCIA).
  limitesDuracao: {
    residencial: [{ horas: 2, comodos: 3, metragem: 30 }, { horas: 4, comodos: 5, metragem: 50 }, { horas: 6, comodos: 8, metragem: 80 }, { horas: 8, comodos: 10, metragem: 120 }],
    empresa: [{ horas: 2, comodos: 4, metragem: 40 }, { horas: 4, comodos: 6, metragem: 60 }, { horas: 6, comodos: 9, metragem: 90 }, { horas: 8, comodos: 11, metragem: 130 }],
  },
  // Contadores do "Não sei a metragem" (mesmos tipos do sistema antigo), de 0 a maximoPorTipo cada.
  comodos: { tipos: ['quartos', 'banheiros', 'salas', 'cozinhas', 'areaExterna'], maximoPorTipo: 20 },
  pecas: { maximo: 200 },
  // Serviços de cada "Onde será realizada a limpeza?" (etapa 1). Pós-obra continua fora (naoOferecidos).
  servicosPorTipoCliente: {
    residencial: ['residencial', 'pre_pos_mudanca', 'pre_pos_evento', 'passadoria'],
    empresa: ['empresarial', 'condominial', 'pre_pos_mudanca', 'pre_pos_evento'],
  },

  // Autoagendamento v3 (spec-agendamento-v3.txt + autoagendamento-v3-isa.txt, 06/10/2026). Editável no painel (nova linha
  // da tabela vigente); o banco recalcula tudo com a mesma configuração (privado.cotar_v3, paridade em testa-paridade).
  v3: {
    // Item 14 + tabela 2 (decisão 0.1): duração-base pela metragem, cruzada com os ambientes. Não são limites rígidos:
    // ambientes acima do esperado sobem no máximo `subidaMaximaPorAmbientes` faixa; banheiros e cozinhas pesam mais
    // (pesos invisíveis ao cliente). Empresarial: a tabela própria do v2 (PENDÊNCIA: a cliente não citou).
    faixas: {
      residencial: [{ horas: 2, metragem: 30, ambientes: 3 }, { horas: 4, metragem: 50, ambientes: 5 }, { horas: 6, metragem: 70, ambientes: 7 }, { horas: 8, metragem: 110, ambientes: 10 }],
      empresa: [{ horas: 2, metragem: 40, ambientes: 4 }, { horas: 4, metragem: 60, ambientes: 6 }, { horas: 6, metragem: 90, ambientes: 9 }, { horas: 8, metragem: 130, ambientes: 11 }],
    },
    pesosAmbientes: { quartos: 1, banheiros: 1.5, salas: 1, cozinhas: 1.5, areaExterna: 1 },
    // Definitivo 9 e 10 (28/11/2026): ambientes do empresarial e do condominial, com pesos SUGERIDOS pela equipe técnica
    // (resposta 4 da Isa: "pode sugerir dps ajusto"). Mesma tabela de faixas da empresa. Editáveis no painel.
    ambientesPorServico: {
      empresarial: { tipos: ['salasEscritorios', 'banheiros', 'copasCozinhas', 'recepcao', 'circulacao', 'outros'],
        pesos: { salasEscritorios: 1, banheiros: 1.5, copasCozinhas: 1.5, recepcao: 1, circulacao: 0.5, outros: 1 } },
      condominial: { tipos: ['hallRecepcao', 'corredores', 'escadarias', 'elevadores', 'banheirosComuns', 'salaoFestas', 'outras'],
        pesos: { hallRecepcao: 1, corredores: 0.5, escadarias: 1, elevadores: 0.5, banheirosComuns: 1.5, salaoFestas: 2, outras: 1 } },
    },
    subidaMaximaPorAmbientes: 1,
    ambientes: { tipos: ['quartos', 'banheiros', 'salas', 'cozinhas', 'areaExterna'], maximoPorTipo: 20, maximoTotalEventos: 50 },
    // condição do evento "após": faixas a somar (fórmula própria do serviço, seção 12 do definitivo)
    condicao: { leve: 0, moderada: 1, moderado: 1, intensa: 2, intenso: 2 },
    // Definitivo, seção 11 (24/11/2026): pré e pós-mudança = duração residencial calculada + horas pela sujeira, uma vez só
    mudancaHorasPorCondicao: { leve: 0, moderada: 2, intensa: 4 },
    // Definitivo, resposta 2 da Isa (24/11/2026): 2 horas só em empresarial, condominial e passadoria
    duracoesPorServico: {
      residencial: [4, 6, 8], pre_pos_mudanca: [4, 6, 8], pre_pos_evento: [4, 6, 8],
      empresarial: [2, 4, 6, 8], condominial: [2, 4, 6, 8], passadoria: [2, 4, 6, 8],
    },
    // Definitivo, resposta 1 da Isa (24/11/2026): quantidade por categoria x minutos por peça, + margem, na faixa de minutos
    // (nunca arredonda pra baixo). Tempos e margem editáveis no painel; o pedido guarda os valores com que foi calculado.
    passadoria: {
      categorias: ['diaADia', 'camaMesaBanho', 'sociais', 'complexas'],
      minutosPorPeca: { diaADia: 5, camaMesaBanho: 7, sociais: 9, complexas: 12 },
      margemPercentual: 10,
      faixasMinutos: [{ ate: 120, horas: 2 }, { ate: 240, horas: 4 }, { ate: 360, horas: 6 }, { ate: 480, horas: 8 }],
      maximoPorCategoria: 300,
    },
    // Definitivo, 6.4 e resposta 3: validade do pacote em dias corridos a partir da 1ª diária, frequências oferecidas e formas de pagamento
    pacote: { validadeDias: 31, // complemento 1 da Isa (30/11): 31 dias da primeira diária; o servidor manda o valor configurado
      frequencias: ['semanal', 'datas'], formasPagamento: ['duas_etapas', 'integral'] },
    // Definitivo, 16.1: o autoagendamento aceita solicitação pro mesmo dia (remarcação e v2 seguem regrasCalendario)
    antecedenciaMinimaDias: 0,
    servicosComMetragem: ['residencial', 'empresarial', 'condominial', 'pre_pos_mudanca', 'pre_pos_evento'],
    minutos: [0, 15, 30, 45], // item 27
    // itens 21/22 (0.5): desconto único sobre o total, por quantidade de diárias (pacote) ou de profissionais (multi)
    descontoQuantidade: [{ minimo: 5, centavos: 4000 }, { minimo: 3, centavos: 2000 }],
    modalidadesComDescontoQuantidade: ['multi_profissional', 'pacote'],
    // taxas por atendimento (0.3, 0.4, item 49). Sábado que é feriado: uma taxa só (PENDÊNCIA: a cliente confirmar).
    taxas: { sabadoCentavos: 2000, feriadoCentavos: 2000, acumulaSabadoFeriado: false, semRefeicaoCentavos: 2500 },
    limites: { maximoDiarias: 30, maximoProfissionais: 10 },
    // 0.6: avulsa e multi 100% após a confirmação; pacote 50% + 50% antes da 1ª diária da segunda metade.
    // Vencimento: até horaPrazo do dia útil anterior à diária de referência (regra oficial do prazo).
    // A parcela 2 é gerada e enviada `parcela2DiasAntesEnvio` dias antes do vencimento, pela rotina da manhã (0.7).
    pagamento: { percentualPrimeiraParcela: 50, horaPrazo: '14:00', parcela2DiasAntesEnvio: 2, horaRotina: '08:00', cartaoCredito: false },
  },
};

// Horários de trabalho (agendamento v2; decisão da Gabs com a cliente, 28/09/2026): segunda a sábado, primeiro início às
// 08:00 e fim do atendimento até 18:30, então o último início é 18:30 menos a duração (2h 16:30, 4h 14:30, 6h 12:30,
// 8h 10:30). Igual para residencial e empresarial. O sistema antigo aceitava qualquer minuto; aqui as opções vão de
// intervaloMinutos em intervaloMinutos (PENDÊNCIA: a cliente confirmar os 30 min). Editável no painel (Configurações).
export const horariosTrabalho = {
  dias: [1, 2, 3, 4, 5, 6],
  primeiroInicio: '08:00',
  fimExpediente: '18:30',
  fimExpedienteSabado: null, // v3 (2.3): expediente próprio de sábado; null = o mesmo (PENDÊNCIA: a cliente informar)
  intervaloMinutos: 30,
};

// Pagamento antecipado e INTEGRAL de cada diária (ajustes da cliente, 24/09/2026; substitui o 50/50). A cobrança só nasce
// depois que a Prime confirma a disponibilidade. Prazo: comprovante até 14h do dia útil anterior à diária (precos-prime.txt).
// pacoteDeUmaVez: pacote cobrado numa cobrança só, implementado e DESLIGADO (PENDÊNCIA: a cliente confirmar).
export const pagamento = {
  formas: ['pix', 'transferencia', 'deposito'],
  prazo: 'dia_util_anterior_14h',
  horaPrazo: '14:00',
  pacoteDeUmaVez: false,
};

// Domingo bloqueado.
export const diasBloqueados = [0];

// Feriados nacionais e de BH (sábado ou feriado tem taxa; domingo continua bloqueado). PENDÊNCIA: conferir a lista anual.
export const feriados = [
  // 2026
  '2026-01-01', '2026-02-16', '2026-02-17', '2026-04-03', '2026-04-21', '2026-05-01', '2026-06-04', '2026-08-15', '2026-09-07',
  '2026-10-12', '2026-11-02', '2026-11-15', '2026-11-20', '2026-12-08', '2026-12-25',
  // 2027
  '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-26', '2027-04-21', '2027-05-01', '2027-05-27', '2027-08-15', '2027-09-07',
  '2027-10-12', '2027-11-02', '2027-11-15', '2027-11-20', '2027-12-08', '2027-12-25',
];
// Datas em que a Prime não atende de jeito nenhum (além de domingo). Feriado NÃO bloqueia: cobra taxa.
export const datasBloqueadas = [];

export const regrasCalendario = {
  antecedenciaMinimaDias: 1,
  horizonteMaximoDias: 120,
  buscaDeslocamentoMaxDias: 7,
};

// Regiões e taxa de deslocamento por diária. 'sobConsulta' não calcula preço: leva pro WhatsApp.
export const regioesAtendidas = [
  { cidade: 'Belo Horizonte', uf: 'MG', taxaCentavos: 0 },
  { cidade: 'Contagem', uf: 'MG', taxaCentavos: 1000 },
  { cidade: 'Santa Luzia', uf: 'MG', taxaCentavos: 1000 },
  { cidade: 'Ribeirão das Neves', uf: 'MG', taxaCentavos: 1000 },
  { cidade: 'Sabará', uf: 'MG', taxaCentavos: 1000 },
  { cidade: 'Betim', uf: 'MG', taxaCentavos: 1500 },
  { cidade: 'Ibirité', uf: 'MG', taxaCentavos: 1500 },
  { cidade: 'Vespasiano', uf: 'MG', taxaCentavos: 1500 },
  { cidade: 'Nova Lima', uf: 'MG', taxaCentavos: 2000 }, // v3 (0.2): deixa de ser sob consulta
];

// Regiões que a diarista pode marcar no cadastro (BH por regional + RMBH atendida).
export const regioesDiarista = [
  'BH - Centro-Sul', 'BH - Pampulha', 'BH - Oeste', 'BH - Barreiro', 'BH - Noroeste', 'BH - Norte',
  'BH - Nordeste', 'BH - Leste', 'BH - Venda Nova', 'Contagem', 'Santa Luzia', 'Ribeirão das Neves', 'Sabará',
  'Betim', 'Ibirité', 'Vespasiano', 'Nova Lima',
];

export const regrasNotificacao = {
  fuso: 'America/Sao_Paulo',
  horaLembreteVespera: 18,
  horaLembretePagamento: 9, // lembrete do prazo de pagamento: no dia do vencimento, às 9h (PENDÊNCIA)
  minutosAposFinalizado: 120,
};

// Faixas de CEP com taxa própria, que vencem a cidade (0.2: Vila da Serra, dentro de Nova Lima, R$ 10). PENDÊNCIA: a
// cliente informar a faixa; até lá a lista fica vazia e o Vila da Serra cai em Nova Lima. Editável no painel.
export const faixasCep = [];

export const CONFIG_PRECOS = {
  PRECOS, pagamento, diasBloqueados, feriados, datasBloqueadas, regrasCalendario,
  regioesAtendidas, regioesDiarista, regrasNotificacao, horariosTrabalho, faixasCep,
};

// F2: com dados no Supabase (preview/produção), a tabela VIGENTE vem do banco (a Prime edita no painel) e substitui os
// valores acima, que ficam como padrão (mock, testes e queda do servidor). O banco recalcula o preço de todo jeito.
const AMBIENTE = (await import('./ambiente.js').catch(() => ({}))).AMBIENTE || {};
if (AMBIENTE.dados === 'supabase' && AMBIENTE.supabaseUrl) {
  try {
    const q = `select=tabela&vigente_desde=lte.${encodeURIComponent(new Date().toISOString())}&order=vigente_desde.desc&limit=1`;
    const r = await fetch(`${AMBIENTE.supabaseUrl}/rest/v1/precos?${q}`, {
      headers: { apikey: AMBIENTE.supabaseChavePublica }, signal: AbortSignal.timeout(5000),
    });
    const [linha] = r.ok ? await r.json() : [];
    if (linha?.tabela?.PRECOS) {
      // v3: as chaves que a tabela do banco ainda não tem (migration nova a caminho) ficam com o padrão do arquivo
      for (const k of Object.keys(PRECOS)) if (k in linha.tabela.PRECOS) PRECOS[k] = k === 'v3' ? { ...PRECOS.v3, ...linha.tabela.PRECOS.v3 } : linha.tabela.PRECOS[k];
    }
    if (linha?.tabela?.horariosTrabalho) Object.assign(horariosTrabalho, linha.tabela.horariosTrabalho);
  } catch { /* fica a tabela do arquivo; o banco confere o valor no envio */ }
}
