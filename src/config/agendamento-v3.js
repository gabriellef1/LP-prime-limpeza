// Autoagendamento v3: textos LITERAIS da cliente (autoagendamento-v3-isa.txt, 56 itens, 06/10/2026; os do documento definitivo
// de 24/11/2026 SUBSTITUEM os antigos, que saíram daqui: spec-autoagendamento-definitivo.md + respostas-isa-24-11.md) e o conteúdo padrão
// editável no painel (tipos de imóvel e "Ver mais" de cada serviço). Não reescrever os textos: a cliente pediu fidelidade.
// O "Ver mais" foi montado com as restrições do item 52 separadas por serviço (item 4): PENDÊNCIA, a cliente revisar.
// Sem emoji na interface (item 56): os do documento viram ícones (src/ui/icones.js).

/** Item 8: tipos do imóvel por segmento. "Outro" abre o campo curto. */
export const TIPOS_IMOVEL = {
  residencial: ['Apartamento', 'Casa', 'Cobertura', 'Flat', 'Kitnet', 'Loft', 'Condomínio residencial', 'Outro'],
  empresa: ['Escritório', 'Sala comercial', 'Loja', 'Consultório', 'Clínica', 'Academia', 'Escola', 'Restaurante', 'Salão de beleza',
    'Condomínio comercial', 'Prédio comercial', 'Galpão', 'Indústria', 'Instituição financeira', 'Hotel', 'Pousada', 'Espaço de eventos',
    'Quiosque', 'Coworking', 'Outro'],
};

const ALTURA = 'Por segurança, as profissionais não realizam atividades em alturas superiores a 2 metros.';
const MANGUEIRA = 'A lavagem de áreas externas somente poderá ser realizada quando houver mangueira disponível no local.';
const PRODUTOS = 'Os produtos, materiais, equipamentos e EPIs necessários ao atendimento deverão ser fornecidos pelo cliente.';

/**
 * Item 4: "Ver mais" de cada serviço, cadastrado separadamente (a Prime muda um sem mexer nos outros). naoInclui só com as
 * restrições pertinentes àquele serviço; a lista completa fica nos Termos e Condições do atendimento (item 52).
 */
export const VER_MAIS = {
  residencial: {
    naoInclui: ['lavagem de roupas, tapetes e sapatos', 'limpeza de piscina', 'jardinagem', 'limpeza de estofados', 'ventiladores de teto',
      'cortinas/persianas', 'cristaleiras', 'adegas', 'lustres', 'grelha de churrasqueira', 'remoção de fezes de animais',
      'tratamento/remoção de mofo', 'organização de guarda-roupas/closets', 'cozinhar e preparo de alimentos', 'remoção de cera'],
    observacoes: [ALTURA, MANGUEIRA, PRODUTOS],
  },
  empresarial: {
    naoInclui: ['limpeza de cozinha industrial', 'limpeza de estofados', 'cortinas/persianas', 'lustres', 'portões', 'remoção de cera',
      'transporte de objetos pesados', 'serviços que demandem equipamentos especiais', 'tratamento/remoção de mofo'],
    observacoes: [ALTURA, MANGUEIRA, PRODUTOS],
  },
  condominial: {
    naoInclui: ['limpeza de piscina', 'jardinagem', 'portões', 'lustres', 'remoção de cera', 'transporte de objetos pesados',
      'serviços que demandem equipamentos especiais'],
    observacoes: [ALTURA, MANGUEIRA, PRODUTOS],
  },
  pre_pos_mudanca: {
    naoInclui: ['limpeza pós-obra', 'transporte de objetos pesados', 'remoção de cera', 'tratamento/remoção de mofo', 'limpeza de estofados',
      'lustres', 'cortinas/persianas'],
    observacoes: [ALTURA, MANGUEIRA, PRODUTOS],
  },
  pre_pos_evento: {
    naoInclui: ['grelha de churrasqueira', 'limpeza de cozinha industrial', 'remoção de cera', 'transporte de objetos pesados',
      'limpeza de estofados', 'serviços que demandem equipamentos especiais'],
    observacoes: [ALTURA, MANGUEIRA, PRODUTOS],
  },
  passadoria: {
    naoInclui: ['lavagem de roupas'],
    observacoes: [
      'O ferro de passar, a tábua e demais equipamentos são fornecidos pelo cliente.',
      'A duração é uma estimativa e pode variar conforme a quantidade, o tipo e o estado das peças, além do equipamento disponível para a realização da passadoria.',
    ],
  },
};

/**
 * Definitivo 4.1 (24/11/2026): tipos de imóvel com unidade individualizada. Neles a identificação da unidade (o campo
 * Complemento) é obrigatória; casa e os demais seguem opcionais. Mesma lista em privado.tipos_com_unidade() no banco.
 */
export const TIPOS_COM_UNIDADE = ['Apartamento', 'Cobertura', 'Flat', 'Kitnet', 'Loft', 'Sala comercial', 'Consultório'];

/** Conteúdo padrão (o banco guarda a versão editada em configuracao 'agendamento'). */
export const CONTEUDO_AGENDAMENTO_PADRAO = { tiposImovel: TIPOS_IMOVEL, verMais: VER_MAIS, tiposComUnidade: TIPOS_COM_UNIDADE };

/** Textos literais da cliente, na ordem do fluxo. */
// Rodada 30/11 (complemento 1 da Isa): validade de 31 dias, configurável em Configurações da Prime; a tela recebe o valor
// do servidor (conteudo_agendamento) e o aviso mostra o número vigente.
let VALIDADE_PACOTE_DIAS = 31;
export const definirValidadePacote = (n) => { if (Number.isInteger(n) && n > 0) VALIDADE_PACOTE_DIAS = n; };
export const validadePacoteDias = () => VALIDADE_PACOTE_DIAS;

export const T3 = {
  // itens 2 e 3
  // definitivo 1: cabeçalho; "Falta pouco" só na etapa final
  titulo: 'Seu |atendimento| começa aqui.',
  lead: 'Informe os detalhes do serviço, confira seu orçamento e avance para a contratação.',
  leadFinal: 'Falta pouco para concluir sua solicitação.',
  etapas: ['Serviço', 'Identificação', 'Endereço', 'Características do local', 'Data e horário', 'Revisão'],
  // rodada 30/11 (layout fiel à layout-1-etapa1-servico.png): os textos da imagem da cliente, literais
  tituloServico: 'Onde será o atendimento?',
  perguntaOnde: 'Onde será o atendimento?',
  apoioOnde: 'Selecione o tipo de espaço.',
  perguntaServico: 'Qual serviço?',
  apoioServico: 'Selecione o serviço que deseja contratar.',
  verMais: 'Ver mais',
  naoInclui: 'Não está incluído neste serviço',
  incluido: 'O que está incluído',
  termosCompletos: 'A relação completa de atividades que não fazem parte dos atendimentos está nos Termos de Contratação.',
  posObra: 'No momento não realizamos limpeza pós-obra.',
  // item 5
  tituloIdentificacao: 'Identificação',
  jaSouCliente: 'JÁ SOU CLIENTE',
  jaTenhoCadastro: 'Já tenho cadastro',
  naoSouCliente: 'AINDA NÃO SOU CLIENTE',
  quero: 'Quero me cadastrar',
  // item 6
  tituloCep: 'Informe o CEP do local do atendimento',
  subCep: 'Vamos verificar se atendemos sua região.',
  // definitivo 3.1: CEP atendido, CEP válido fora da cobertura automática e CEP não localizado
  cepAtendido: 'Atendimento disponível para o CEP informado.',
  foraArea: 'Ainda não realizamos agendamentos automáticos nessa região.',
  cepNaoLocalizado: 'Não foi possível localizar esse CEP. Confira os números informados.',
  // definitivo 22.2: retomada do rascunho (textos literais)
  retomadaTitulo: 'Encontramos uma solicitação não concluída.',
  retomadaContinuar: 'Continuar de onde parei',
  retomadaNova: 'Iniciar nova solicitação',
  retomadaApoio: 'Você pode continuar de onde parou ou iniciar uma nova solicitação.',
  // definitivo 3.2: autorização excepcional de CEP (botão literal da cliente)
  entreiEmContato: 'Entrei em contato com a Prime',
  codigoAutorizacao: 'Código de autorização',
  codigoInstrucao: 'Informe o código de autorização que a Prime enviou pelo WhatsApp.',
  usarCodigo: 'Usar código',
  codigoInvalido: 'Código inválido ou vencido. Confira com a Prime.',
  cepAutorizado: 'Atendimento liberado pela Prime para este CEP, com o adicional regional informado.',
  foraAreaContato: 'Se quiser confirmar a possibilidade de atendimento para este endereço, entre em contato diretamente com a Prime.',
  falarComPrime: 'Falar com a Prime',
  adicionarEndereco: 'Adicionar novo endereço',
  // item 7
  tituloEndereco: 'Informe o endereço do atendimento',
  ajudaComplemento: 'Informe bloco, torre, andar, apartamento ou sala, se houver.',
  pontoReferencia: 'Ponto de referência',
  ajudaReferencia: 'O objetivo é facilitar a localização pela profissional.',
  tipoImovel: 'Tipo do imóvel',
  tipoImovelOutro: 'Informe o tipo do imóvel',
  unidadeErro: 'Informe a identificação da unidade (bloco, torre, andar, apartamento ou sala).', // definitivo 4.1
  // item 9
  usoEndereco: 'Como deseja utilizar este endereço?',
  // definitivo 4.2, 4.3 e 5.2
  salvar: 'Salvar em Meus endereços',
  salvarSub: 'Imóvel vinculado a você. Ficará salvo para futuras contratações.',
  unico: 'Usar somente nesta contratação',
  unicoSub: 'Para endereços eventuais ou de terceiros. Será utilizado apenas nesta solicitação e não ficará salvo em Meus endereços.',
  outrosImoveis: 'Vai contratar mais de uma diária? Você poderá escolher ou cadastrar outros endereços na etapa de agendamento.',
  enderecoEventualPacote: 'Este endereço será utilizado somente nesta contratação. Para incluí-lo em um pacote, entre em contato com a Prime para verificar a possibilidade.',
  apelido: 'Identificação do endereço (opcional)',
  apelidoAjuda: 'Dê um nome para identificar este endereço com facilidade.',
  apelidoEx: 'Ex.: Minha casa, Escritório, Galpão (bairro).',
  substituir: 'Substituir endereço',
  solicitarRemocao: 'Solicitar remoção',
  remocaoMensagem: (end) => `Olá! Gostaria de solicitar a remoção deste endereço do meu cadastro na Prime: ${end}.`,
  // item 10 a 17
  tituloLocal: 'Conte um pouco sobre o local',
  // definitivo 13 (resposta 1 da Isa, visual-17): quatro categorias com quantidade; a cliente não vê minutos nem margem
  passadoriaTitulo: 'Passadoria',
  passadoriaSub: 'Informe as peças para planejarmos seu atendimento.',
  passadoriaPergunta: 'Quantas peças deseja passar?',
  passadoriaApoio: 'Informe a quantidade aproximada por tipo de peça.',
  categoriasPecas: {
    diaADia: ['Roupas do dia a dia', 'Camisetas, bermudas, pijamas e peças simples.'],
    camaMesaBanho: ['Roupas de cama, mesa e banho', 'Lençóis, fronhas e toalhas de mesa e banho.'],
    sociais: ['Roupas sociais', 'Camisas, calças sociais e peças com vincos.'],
    complexas: ['Peças de maior complexidade', 'Lençóis de elástico, vestidos elaborados, linho, jeans grosso e tecidos delicados.'],
  },
  totalPecas: 'Total estimado de peças:',
  passadoriaRodape: 'O rendimento da passadoria varia conforme o tipo, a complexidade das peças e a duração contratada.',
  imovelEsta: 'O imóvel está:',
  mobiliado: { vazio: 'Vazio', parcial: 'Parcialmente mobiliado', mobiliado: 'Mobiliado' },
  condicaoMudanca: 'Como está a condição atual do imóvel?',
  opcoesCondicaoMudanca: {
    leve: ['Leve', 'Pouca sujeira e necessidade de limpeza geral.'],
    moderada: ['Moderada', 'Sujeira acumulada em diferentes ambientes e necessidade de maior detalhamento.'],
    intensa: ['Intensa', 'Maior acúmulo de sujeira e necessidade de atenção mais detalhada em diversos ambientes.'],
  },
  momentoEvento: 'O atendimento será realizado:',
  momentos: { antes: 'Antes do evento', depois: 'Após o evento' },
  metragemEspaco: 'Metragem aproximada do espaço',
  ambientesEvento: 'Quantidade aproximada de ambientes utilizados',
  condicaoEvento: 'Como você estima que estará o espaço após o evento?',
  opcoesCondicaoEvento: {
    leve: ['Leve', 'Organização e limpeza geral do espaço.'],
    moderado: ['Moderado', 'Resíduos e sujeira distribuídos em diferentes áreas.'],
    intenso: ['Intenso', 'Maior volume de resíduos e necessidade de limpeza mais detalhada.'],
  },
  metragem: 'Metragem aproximada (m²)',
  // definitivo 9 e 10: formulários do empresarial e do condominial (sem perguntas residenciais nem animais)
  // definitivo 2.4 (visual-12): cadastro PF ou PJ independentes; PF com imóvel empresarial informa a empresa no imóvel
  tipoCadastro: 'Tipo de cadastro',
  tiposCadastro: { pj: ['Pessoa jurídica', 'CNPJ'], pf: ['Pessoa física', 'CPF'] },
  imovelEmpresarialTitulo: 'Informações do imóvel empresarial',
  imovelEmpresarialNota: 'Os dados empresariais ficam vinculados ao imóvel, sem criar outro cadastro de cliente.',
  cadastroPrincipalPF: 'Cadastro principal: pessoa física (CPF)',
  // definitivo 14 e 15 (visual-07 e visual-13)
  configureDiarias: 'Configure suas diárias',
  configureDiariasSub: 'Confira o endereço de cada diária e altere quando necessário.',
  mesmoEndereco: 'Confira os endereços: as diárias estão configuradas para o mesmo local. Caso necessário, altere o endereço de cada uma.',
  meusImoveis: 'Meus imóveis',
  meusImoveisTexto: 'Utilize imóveis já cadastrados ou adicione um novo para este pacote.',
  meusImoveisOrientacao: 'Ao salvar um imóvel em Meus endereços, seus dados ficam disponíveis para futuras diárias, sem precisar preencher novamente.',
  cadastrarNovoImovel: '+ Cadastrar novo imóvel',
  novoImovel: 'Novo imóvel',
  parteEndereco: 'Parte 1: Endereço',
  parteCaracteristicas: 'Parte 2: Características do imóvel',
  continuarCaracteristicas: 'Continuar para características',
  concluirImovel: 'Concluir e usar nesta diária',
  empresarialTitulo: 'Informações do ambiente empresarial',
  condominialTitulo: 'Informações das áreas condominiais',
  espacosDescricao: 'Informe os espaços que deverão ser considerados na estimativa.',
  metragemCondominial: 'Qual é a área aproximada a ser limpa?',
  metragemCondominialAjuda: 'Informe a metragem aproximada das áreas comuns que receberão a limpeza, e não a área total do condomínio.',
  ambientesServico: {
    empresarial: { salasEscritorios: 'Salas e escritórios', banheiros: 'Banheiros', copasCozinhas: 'Copas e cozinhas', recepcao: 'Recepção', circulacao: 'Áreas de circulação', outros: 'Outros ambientes' },
    condominial: { hallRecepcao: 'Hall e recepção', corredores: 'Corredores', escadarias: 'Escadarias', elevadores: 'Elevadores', banheirosComuns: 'Banheiros comuns', salaoFestas: 'Salão de festas', outras: 'Outras áreas comuns' },
  },
  metragemAjuda: 'Não precisa ser exata. Uma estimativa aproximada já é suficiente.',
  ambientes: { quartos: 'Quartos', banheiros: 'Banheiros', salas: 'Salas', cozinhas: 'Cozinhas', areaExterna: 'Área externa' },
  animais: 'Há animais no local?',
  animaisTipos: { caes: 'Cães', gatos: 'Gatos', outros: 'Outros animais' },
  animalQual: 'Qual?',
  refeicao: 'Há um local disponível para guardar e aquecer a refeição da profissional?',
  refeicaoNaoSub: 'Será aplicada uma taxa adicional de R$25,00 para que a prestadora possa pedir sua refeição.', // definitivo 7.1
  // definitivo 8 (quadro único de recomendação, abaixo dos cards de duração)
  duracao: 'Duração da diária',
  recomendado: 'RECOMENDADO',
  tempoRecomendado: (h) => `Tempo recomendado: ${h} horas`,
  estimativaBase: 'Estimativa baseada nas informações do imóvel.',
  alertaMenor: 'Você selecionou um tempo inferior ao recomendado. Algumas prioridades poderão precisar de ajuste.',
  alertaPergunta: 'Existe alguma particularidade que explique sua escolha?',
  alertaEx: 'Ex.: desejo limpar apenas alguns cômodos.',
  ciente: 'Estou ciente e desejo continuar com a duração escolhida.',
  recPrimeTitulo: 'Recomendação da Prime',
  recPrime1: 'Pelas características informadas, uma única diária de até 8 horas poderá não ser suficiente para realizar todo o serviço.',
  recPrime2: 'Recomendamos avaliar mais de uma profissional ou mais de uma diária.',
  recPrime3: 'Você poderá escolher essas opções na próxima etapa, em Modalidade de contratação.',
  horasEstimadas: (h) => `${h} horas estimadas`, // definitivo 11: a estimativa real da mudança, mesmo acima de 8
  // itens 21 e 22
  tituloModalidade: 'Como deseja contratar?',
  // definitivo 6: título, descrição e condição de pagamento de cada card; descontos do 6.3 e do 6.4
  modalidades: {
    avulsa: { titulo: 'Diária avulsa', sub: 'Um atendimento em uma data.', pagamento: 'Integral após confirmação.', desconto: [] },
    multi_profissional: { titulo: 'Mais profissionais no mesmo dia', sub: 'Duas ou mais profissionais para o mesmo atendimento.', pagamento: 'Integral após confirmação.',
      desconto: ['3 ou 4 profissionais: R$20 de desconto sobre o total.', '5 ou mais profissionais: R$40 de desconto sobre o total.'] },
    pacote: { titulo: 'Pacote de diárias', sub: 'Contrate várias diárias e escolha as datas de atendimento.', pagamento: '50% + 50% ou 100% antecipado.',
      desconto: ['3 ou 4 diárias: desconto de R$20 sobre o total.', '5 ou mais diárias: desconto de R$40 sobre o total.'] },
  },
  // definitivo 6.4: a cliente escolhe a forma de pagamento do pacote (o travessão da spec vira dois-pontos: regra da Gabs)
  formaPagamentoPacote: 'Forma de pagamento do pacote',
  formasPagamentoPacote: { duas_etapas: 'Pagamento em duas etapas: 50% + 50%', integral: 'Pagamento integral antecipado: 100%' },
  // itens 23 a 26
  tituloDatas: 'Escolha as datas do atendimento',
  suasDatas: 'Suas datas',
  quantidadeDiarias: 'Quantidade de diárias',
  frequencia: 'Frequência',
  // resposta 3 da Isa (visual-18): só Semanal e Datas avulsas; quinzenal e mensal estão suspensas
  frequencias: { semanal: 'Semanal', datas: 'Datas avulsas' },
  frequenciasSub: { semanal: 'Datas sugeridas semanalmente, com opção de ajuste.', datas: 'Escolha cada data individualmente.' },
  get validadePacote() { return `Os pacotes possuem validade de ${VALIDADE_PACOTE_DIAS} dias corridos, a partir da primeira diária.`; },
  foraValidade: 'Fora da validade do pacote',
  // definitivo 16.1: mesmo dia é solicitação, não confirmação
  sujeitaAnalise: 'A seleção representa uma solicitação sujeita à análise da Prime, não uma confirmação automática de disponibilidade.',
  alterarFrequencia: 'Alterar frequência?',
  alterarFrequenciaTexto: 'Ao alterar a frequência, as datas selecionadas serão removidas para que você faça uma nova configuração.',
  cancelar: 'Cancelar',
  alterar: 'Alterar',
  domingo: 'A Prime não realiza atendimentos aos domingos.',
  feriadoTaxa: 'Feriado: taxa adicional de R$20,00.',
  sabadoTaxa: 'Sábado: taxa adicional de R$20,00.',
  // itens 27 e 28
  horarioInicio: 'HORÁRIO DE INÍCIO',
  horarioComercial: 'Os atendimentos são realizados exclusivamente dentro do horário comercial.',
  hora: 'Hora',
  minutos: 'Minutos',
  manterHorario: 'Deseja manter este horário nas próximas diárias?',
  manterSim: 'Sim, manter o mesmo horário',
  manterNao: 'Não, escolher os horários individualmente',
  mesmoHorarioProf: 'Deseja utilizar este mesmo horário para as demais profissionais?',
  manterNaoProf: 'Não, definir individualmente',
  adicionarProfissional: '+ Adicionar profissional',
  novoEnderecoPacote: 'Novo endereço no pacote',
  novoEnderecoPacoteTexto: 'A utilização deste endereço ficará sujeita à validação da Prime antes da confirmação da solicitação.',
  // itens 29 a 33
  tituloCadastro: 'Seus dados',
  nomeCompleto: 'Nome completo',
  nomeErro: 'Informe seu nome completo.',
  cpfValido: 'CPF válido',
  cpfInvalido: 'CPF inválido. Confira o número informado.',
  menorIdade: 'É necessário ter 18 anos ou mais para realizar uma solicitação.',
  whatsappInvalido: 'Confira o número informado e tente novamente.',
  confirmeWhatsapp: 'Confirme seu WhatsApp',
  confirmeWhatsappTexto: 'A Prime utilizará esse WhatsApp para confirmar seu atendimento e enviar as orientações de pagamento.', // definitivo 2.2
  corrigir: 'Corrigir',
  // itens 35, 36, 47 a 51
  // definitivo 17.1, 18.1 e 19
  tituloRevisao: 'Revise sua solicitação',
  revisaoSub: 'Confira os dados antes de enviar.',
  blocoResumo: 'Resumo do atendimento',
  blocoValores: 'Resumo financeiro',
  blocoFinalizacao: 'Finalização',
  valorServicos: 'Valor dos serviços',
  adicionalRefeicao: 'Adicional de refeição',
  totalEstimado: 'Total estimado',
  condicaoPagamento: 'Condição de pagamento',
  segundaParcela: (ordinal, data) => `A segunda parcela deverá ser paga antes da ${ordinal} diária (${data}).`,
  cupomAdicionar: '+ Adicionar cupom',
  cupomCampo: 'Digite seu cupom',
  cupomAplicar: 'Aplicar',
  cupomOk: 'Cupom aplicado!',
  cupomErro: 'Cupom inválido ou indisponível.',
  origemPergunta: 'Como você conheceu a Prime?',
  origens: { indicacao: 'Indicação', instagram: 'Instagram', google: 'Google', whatsapp: 'WhatsApp', outro: 'Outro' },
  quemIndicou: 'Quem indicou a Prime?',
  pagamento: 'Pagamento',
  pagamentoTexto: 'Após a análise da disponibilidade, a Prime enviará pelo WhatsApp as orientações de pagamento.', // definitivo 19.3
  pagamentoFaturamento: 'Esta contratação seguirá as condições de faturamento previamente acordadas com a Prime.',
  // itens 52 a 55
  // definitivo 20: Termos de Contratação (o documento abre na própria página; o checkbox só habilita depois)
  nomeTermos: 'Termos de Contratação',
  aceiteTitulo: 'Antes de contratar, conheça as regras da Prime',
  aceiteTexto: 'Cancelamentos, remarcações, prazos e responsabilidades possuem condições específicas. Consulte os Termos de Contratação antes de continuar.',
  lerTermos: 'Ler Termos de Contratação',
  aceiteCheck: 'Li e concordo com os Termos de Contratação.',
  botaoFinal: 'ENVIAR SOLICITAÇÃO',
  recebida: 'Solicitação recebida!',
  numero: (n) => `Nº da solicitação: ${String(n).padStart(6, '0')}`,
  // definitivo 21
  recebidaStatus: 'Aguardando confirmação da Prime',
  recebidaTexto: 'Nossa equipe verificará a disponibilidade e enviará pelo WhatsApp as orientações para pagamento.',
  recebidaAviso: 'O atendimento será confirmado após a validação da Prime e a identificação do pagamento.',
};
