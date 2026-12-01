// Stores (tabelas) do mock e seus índices. O backend terá as mesmas tabelas (ver docs/BACKEND.md).
export const STORES = {
  clientes: { chave: 'id', indices: [] },
  pedidos: { chave: 'id', indices: ['clienteId'] },
  atendimentos: { chave: 'id', indices: ['pedidoId', 'diaristaId'] },
  pagamentos: { chave: 'id', indices: ['pedidoId', 'atendimentoId'] },
  diaristas: { chave: 'id', indices: ['status'] },
  documentos: { chave: 'id', indices: ['diaristaId'] },
  arquivos: { chave: 'id', indices: [] }, // blobs dos documentos (mock)
  avaliacoes: { chave: 'id', indices: ['atendimentoId'] },
  notificacoes: { chave: 'id', indices: ['status', 'chaveIdempotencia'] },
  eventos: { chave: 'id', indices: ['status'] },
  // AUT (motor v2): execuções das regras, mensagens por canal e reserva do limite diário
  execucoes: { chave: 'id', indices: ['estado', 'chave'] },
  mensagens: { chave: 'id', indices: ['execucaoId'] },
  limites: { chave: 'chave', indices: [] },
  idempotencia: { chave: 'chave', indices: [] },
  credenciais: { chave: 'email', indices: ['refId'] }, // SÓ MOCK: e-mail -> hash da senha (o Supabase Auth substitui)
  // agendamento v3: endereços da cliente, ticket do cadastro antecipado, cupons, condições comerciais, faturamento, aceite
  enderecos: { chave: 'id', indices: ['clienteId'] },
  tickets: { chave: 'hash', indices: [] },
  cupons: { chave: 'codigo', indices: [] },
  cuponsUso: { chave: 'pedidoId', indices: ['cupomCodigo'] },
  condicoesComerciais: { chave: 'id', indices: ['clienteId'] },
  faturamento: { chave: 'clienteId', indices: [] },
  aceitesSolicitacao: { chave: 'pedidoId', indices: [] },
  // painel v2 (etapa B): escala do dia, stand-by, adiantamento/reembolso, motivos editáveis e configurações do painel
  escalas: { chave: 'data', indices: [] },
  standbyDecisoes: { chave: 'chave', indices: [] },
  solicitacoesProfissional: { chave: 'id', indices: ['estado'] },
  motivos: { chave: 'chave', indices: [] },
  configPainel: { chave: 'chave', indices: [] },
  // Agenda e Escala: profissional fixa por dia da semana no pacote
  vinculosFixos: { chave: 'id', indices: ['pedidoId'] },
  // autoagendamento definitivo 23.3: pedidos de alteração depois do envio (revisão da Prime)
  alteracoesPedido: { chave: 'id', indices: ['pedidoId'] },
  // definitivo 3.2: autorização excepcional de CEP (código só em hash)
  autorizacoesCep: { chave: 'id', indices: ['clienteId'] },
  // definitivo 22: rascunho recuperável (um ativo por cliente)
  rascunhos: { chave: 'id', indices: ['clienteId'] },
  // módulo Clientes (fase D): alertas e restrições, prazos da Recuperação e do LGPD
  alertasCliente: { chave: 'id', indices: ['clienteId'] },
  configClientes: { chave: 'chave', indices: [] },
  // fase E: perfil da cliente (preferências e orientações) e detalhe do imóvel
  perfilCliente: { chave: 'clienteId', indices: [] },
  imoveisDetalhe: { chave: 'enderecoId', indices: [] },
  // fase F: módulo Pacotes (gestão: renovação, NF, conferência; eventos = histórico; configuração da renovação)
  pacotesGestao: { chave: 'pedidoId', indices: [] },
  pacotesEventos: { chave: 'id', indices: ['pedidoId'] },
  configPacotes: { chave: 'chave', indices: [] },
  // fase G: financeiro da cliente (lançamentos autorizados, registro da baixa pela equipe, envios de cobrança, tratativas)
  lancamentosFinanceiros: { chave: 'id', indices: ['clienteId'] },
  pagamentosRegistros: { chave: 'pagamentoId', indices: [] },
  cobrancasEnvios: { chave: 'id', indices: ['pagamentoId'] },
  tratativasFinanceiras: { chave: 'id', indices: ['clienteId'] },
  // fase H: contratos personalizados e reclamações (no mock, antes só havia a marca dentro da diária)
  contratosPersonalizados: { chave: 'id', indices: ['clienteId'] },
  ocorrencias: { chave: 'id', indices: ['clienteId'] },
  // fase I: links de aceite do Termo (token só em hash)
  aceitesLink: { chave: 'id', indices: ['pedidoId'] },
  // fechamento: anexos (fotos da reclamação, contrato, NF, comprovante); o arquivo fica em arquivos ('anexo:<id>')
  anexos: { chave: 'id', indices: [] },
  // rodada 30/11: Configurações da Prime (validade do pacote, adicional de alimentação) e o histórico de toda configuração
  configPrime: { chave: 'chave', indices: [] },
  configHistorico: { chave: 'id', indices: [] },
  // pedidos de dados (LGPD) também no mock (demonstração com um perto do vencimento)
  pedidosTitular: { chave: 'id', indices: [] },
  // rodada 30/11 (item 6): recebimentos parciais (valor menor que a cobrança), idempotentes pela chave
  recebimentosParciais: { chave: 'id', indices: ['pagamentoId'] },
  // rodada 30/11 (item 10): adicionais de alimentação (um por profissional por diária)
  adicionaisAlimentacao: { chave: 'id', indices: [] },
};
export const NOMES_STORES = Object.keys(STORES);
