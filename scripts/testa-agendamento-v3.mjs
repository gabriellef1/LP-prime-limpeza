// Autoagendamento v3 (domínio puro, spec-agendamento-v3 seção 2.5): faixas de metragem e ambientes nos limites, condição,
// passadoria, estouro de 8h, taxas isoladas e combinadas, desconto por quantidade, cupom, desconto especial não cumulativo,
// marco da segunda metade (par, ímpar, remarcação), horários permitidos. Totais conferidos à mão.
import { criarSuite, assert, lancaCodigo } from './lib-teste.mjs';
import {
  recomendarDuracao, validarCaracteristicas, horariosPermitidos, opcoesHoraMinuto, cotarV3, descontoQuantidade, marcoSegundaMetade,
  calcularParcelas, regiaoV3, avaliarCupom, totalAmbientes, ambientesPonderados, duracoesDoServico, calculoPassadoria, horariosSolicitaveis,
  motivoDataV3, avaliarDuracao,
} from '../src/domain/agendamento-v3.js';
import { CONFIG_PRECOS } from '../src/config/precos.js';

const CFG = structuredClone(CONFIG_PRECOS);
const t = criarSuite('agendamento v3 (domínio)');
const HOJE = '2026-10-06'; // terça
const BH = { cep: '30140071', cidade: 'Belo Horizonte', uf: 'MG' };
const AMB = (n) => ({ quartos: n, banheiros: 0, salas: 0, cozinhas: 0, areaExterna: 0 });
const SEM_ANIMAIS = { tem: false };
const RES = (metragem, ambientes = AMB(1), extra = {}) => ({ metragem, ambientes, animais: SEM_ANIMAIS, ...extra });
// definitivo 9 e 10: empresarial e condominial com os ambientes próprios e sem animais
const EMP = (metragem, salas = 1, extra = {}) => ({ metragem, ambientes: { salasEscritorios: salas }, ...extra });
const COND = (metragem, ambientes = { corredores: 2 }) => ({ metragem, ambientes });
const PECAS = (pecasPorTipo) => ({ pecasPorTipo, animais: SEM_ANIMAIS });
const rec = (servico, car, seg = 'residencial') => recomendarDuracao(servico, car, seg, CFG).horas;
// terça 13/10 (sem taxa), sábado 17/10, feriado 12/10 (segunda), sábado feriado 15/11/2026 é domingo: usar 02/11 (segunda feriado)
const AT = (extra = {}) => ({
  servico: 'residencial', caracteristicas: RES(45, AMB(2)), duracaoHoras: 4, data: '2026-10-13', horaInicio: '08:00',
  endereco: BH, localRefeicao: true, ...extra,
});
const PED = (atendimentos, extra = {}) => ({ segmento: 'residencial', modalidade: 'avulsa', atendimentos, ...extra });
const cotar = (p, ctx = {}, cfg = CFG) => cotarV3(p, { hoje: HOJE, ...ctx }, cfg);
// diária de 4h = 17500
const D4 = 17500;

t.teste('D1: 2 horas só em empresarial, condominial e passadoria; residencial, mudança e eventos têm 4, 6 e 8', () => {
  assert.deepEqual(['residencial', 'pre_pos_mudanca', 'pre_pos_evento'].map((x) => duracoesDoServico(x, CFG)), [[4, 6, 8], [4, 6, 8], [4, 6, 8]]);
  assert.deepEqual(['empresarial', 'condominial', 'passadoria'].map((x) => duracoesDoServico(x, CFG)), [[2, 4, 6, 8], [2, 4, 6, 8], [2, 4, 6, 8]]);
});

t.teste('D1: recomendação que daria 2h vira 4h no residencial, na mudança e nos eventos; empresarial e condominial seguem com 2h', () => {
  assert.equal(rec('residencial', RES(30, AMB(3))), 4);
  assert.equal(rec('residencial', RES(10)), 4);
  assert.equal(rec('pre_pos_evento', { metragem: 25, ambientesTotal: 2, momento: 'antes', animais: SEM_ANIMAIS }), 4);
  assert.equal(rec('pre_pos_mudanca', RES(25, AMB(1), { mobiliado: 'vazio', condicao: 'leve' })), 4);
  assert.equal(rec('empresarial', EMP(40, 2), 'empresa'), 2);
  assert.equal(rec('condominial', COND(40), 'empresa'), 2);
});

t.teste('D1: o servidor recusa 2h onde não existe (residencial, mudança, eventos) e aceita onde existe', async () => {
  for (const [servico, car] of [['residencial', RES(25)], ['pre_pos_mudanca', RES(25, AMB(1), { mobiliado: 'vazio', condicao: 'leve' })],
    ['pre_pos_evento', { metragem: 25, ambientesTotal: 1, momento: 'antes', animais: SEM_ANIMAIS }]]) {
    const e = await lancaCodigo(() => cotar(PED([AT({ servico, caracteristicas: car, duracaoHoras: 2 })])), 'DADOS_INVALIDOS');
    assert.match(e.message, /a diária de 2 horas não está disponível para este serviço/);
  }
  assert.equal(cotar(PED([AT({ servico: 'empresarial', caracteristicas: EMP(30), duracaoHoras: 2 })], { segmento: 'empresa' })).totalCentavos, 13800 + 1000);
  assert.equal(cotar(PED([AT({ servico: 'passadoria', caracteristicas: PECAS({ diaADia: 5 }), duracaoHoras: 2 })])).totalCentavos, 13800);
});

t.teste('metragem nos limites (tabela 2, com o piso de 4h): 30->4h, 31->4h, 50->4h, 51->6h, 70->6h, 71->8h, 110->8h, 300->8h', () => {
  assert.deepEqual([30, 31, 50, 51, 70, 71, 110, 300].map((m) => rec('residencial', RES(m))), [4, 4, 4, 6, 6, 8, 8, 8]);
});

t.teste('ambientes nos limites: 4 em 30 m² sobe uma faixa (4h), 10 em 30 m² sobe só uma (4h); no empresarial 4 ambientes em 40 m² ficam em 2h', () => {
  assert.equal(rec('empresarial', EMP(40, 4), 'empresa'), 2);
  assert.equal(rec('empresarial', EMP(40, 5), 'empresa'), 4);
  assert.equal(rec('residencial', RES(30, AMB(4))), 4);
  assert.equal(rec('residencial', RES(30, AMB(10))), 4);
  assert.equal(rec('residencial', RES(50, AMB(5))), 4);
  assert.equal(rec('residencial', RES(50, AMB(6))), 6);
  assert.equal(rec('residencial', RES(70, AMB(7))), 6);
  assert.equal(rec('residencial', RES(70, AMB(8))), 8);
  assert.equal(rec('residencial', RES(110, AMB(10))), 8);
});

t.teste('banheiros e cozinhas pesam 1,5: 2 banheiros + 1 cozinha = 4,5 ambientes em 50 m² fica em 4h; com 1 quarto (5,5) sobe pra 6h', () => {
  assert.equal(ambientesPonderados({ banheiros: 2, cozinhas: 1 }, CFG), 4.5);
  assert.equal(totalAmbientes({ banheiros: 2, cozinhas: 1 }, CFG), 3);
  assert.equal(rec('residencial', RES(50, { banheiros: 2, cozinhas: 1 })), 4);
  assert.equal(rec('residencial', RES(50, { banheiros: 2, cozinhas: 1, quartos: 1 })), 6);
});

t.teste('110 m² com ambientes muito acima: estoura 8h e orienta mais de uma profissional (sem número de horas: só "acima de 8")', () => {
  const r = recomendarDuracao('residencial', RES(110, AMB(11)), 'residencial', CFG);
  assert.deepEqual(r, { horas: null, estimadaHoras: null, excedente: true, orientacao: 'mais_profissionais' });
  // G1: o aviso isolado dos 120 m² saiu (não existe mais no retorno nem na configuração)
  assert.equal('avisoMetragem' in recomendarDuracao('residencial', RES(121), 'residencial', CFG), false);
  assert.equal('avisoMetragemAcima' in CFG.PRECOS.v3, false);
});

t.teste('seção 11, mudança: base residencial + leve 0, moderada +2h, intensa +4h, uma vez só; acima de 8 mostra a estimativa real', () => {
  const m = (condicao, metragem = 45, mobiliado = 'vazio') => recomendarDuracao('pre_pos_mudanca', RES(metragem, AMB(2), { mobiliado, condicao }), 'residencial', CFG);
  // base 4h (45 m²)
  assert.deepEqual(['leve', 'moderada', 'intensa'].map((c) => m(c).horas), [4, 6, 8]);
  assert.equal(m('leve', 45, 'mobiliado').horas, 4); // mobiliado não soma
  // exemplo literal da cliente: base 6h (60 m²) -> leve 6, moderada 8, intensa 10 horas estimadas
  assert.equal(rec('residencial', RES(60, AMB(2))), 6);
  assert.deepEqual(m('leve', 60), { horas: 6, estimadaHoras: 6, excedente: false, orientacao: null });
  assert.deepEqual(m('moderada', 60), { horas: 8, estimadaHoras: 8, excedente: false, orientacao: null });
  assert.deepEqual(m('intensa', 60), { horas: null, estimadaHoras: 10, excedente: true, orientacao: 'mais_profissionais' });
  // base 8h (100 m²): moderada 10, intensa 12
  assert.deepEqual(['moderada', 'intensa'].map((c) => m(c, 100).estimadaHoras), [10, 12]);
  // base que daria 2h (25 m²) parte de 4h: moderada 6, intensa 8 (o acréscimo entra uma vez sobre a base já ajustada)
  assert.deepEqual(['leve', 'moderada', 'intensa'].map((c) => m(c, 25).horas), [4, 6, 8]);
  // recalcula quando a intensidade muda (a mesma entrada, só a condição diferente)
  assert.notEqual(m('leve', 60).estimadaHoras, m('intensa', 60).estimadaHoras);
});

t.teste('eventos: antes = metragem + ambientes totais (sem peso); após soma a condição (leve 0, moderado +1, intenso +2)', () => {
  const ev = (momento, condicao, ambientesTotal = 4, metragem = 45) => rec('pre_pos_evento', { metragem, ambientesTotal, momento, condicao, animais: SEM_ANIMAIS });
  assert.equal(ev('antes'), 4);
  assert.equal(ev('antes', 'intenso'), 4); // condição só vale depois
  assert.deepEqual(['leve', 'moderado', 'intenso'].map((c) => ev('depois', c)), [4, 6, 8]);
  assert.equal(ev('antes', null, 6, 45), 6);
  assert.equal(recomendarDuracao('pre_pos_evento', { metragem: 200, ambientesTotal: 8, momento: 'depois', condicao: 'moderado', animais: SEM_ANIMAIS }, 'residencial', CFG).excedente, true);
});

// ---------------------------------------------------------------- passadoria nova (resposta 1 da Isa, 24/11/2026)
const pas = (pp, cfg = CFG) => recomendarDuracao('passadoria', PECAS(pp), 'residencial', cfg);
const semMargem = (() => { const c = structuredClone(CFG); c.PRECOS.v3.passadoria.margemPercentual = 0; c.PRECOS.v3.passadoria.minutosPorPeca.diaADia = 1; return c; })();

t.teste('passadoria, tabela nos limites em minutos (margem 0 e 1 min por peça pra acertar o minuto exato): 120, 121, 240, 241, 360, 361, 480, 481', () => {
  const horas = (min) => pas({ diaADia: min }, semMargem);
  assert.deepEqual([1, 120, 121, 240, 241, 360, 361, 480].map((n) => horas(n).horas), [2, 2, 4, 4, 6, 6, 8, 8]);
  assert.deepEqual(horas(481), { horas: null, estimadaHoras: 10, excedente: true, orientacao: 'dividir_diarias' });
  assert.equal(horas(600).estimadaHoras, 10);
  assert.equal(horas(601).estimadaHoras, 12);
});

t.teste('passadoria: 5, 7, 9 e 12 minutos por peça, soma + 10% de margem; nunca arredonda pra baixo', () => {
  // exemplo do visual-17: 30 + 10 + 15 + 5 = 60 peças -> 150 + 70 + 135 + 60 = 415 min, + 10% = 456,5 -> 8 horas
  assert.equal(pas({ diaADia: 30, camaMesaBanho: 10, sociais: 15, complexas: 5 }).horas, 8);
  // 21 peças do dia a dia: 105 + 10% = 115,5 -> 2h; 22: 110 + 10% = 121 -> 4h (120,1 já seria 4h)
  assert.deepEqual([21, 22].map((n) => pas({ diaADia: n }).horas), [2, 4]);
  // cada categoria sozinha, 10 peças: 55, 77, 99 e 132 minutos
  assert.deepEqual(['diaADia', 'camaMesaBanho', 'sociais', 'complexas'].map((k) => pas({ [k]: 10 }).horas), [2, 2, 2, 4]);
  // 109 min de soma: 119,9 -> 2h; 110: 121 -> 4h (fronteira com a margem)
  assert.equal(pas({ camaMesaBanho: 7, complexas: 5 }).horas, 2); // 49 + 60 = 109
  assert.equal(pas({ diaADia: 1, camaMesaBanho: 15 }).horas, 4); // 5 + 105 = 110
  // 437 min + 10% = 480,7 -> acima de 480: possível contratação complementar
  assert.equal(pas({ diaADia: 1, complexas: 36 }).excedente, true); // 5 + 432 = 437
  assert.equal(pas({ complexas: 36 }).horas, 8); // 432 + 10% = 475,2
});

t.teste('passadoria: tudo zerado não recomenda nem avança; inteiros de 0 a 300 por tipo; formato antigo (peças + tipo) não vale em pedido novo', () => {
  assert.deepEqual(pas({ diaADia: 0, camaMesaBanho: 0, sociais: 0, complexas: 0 }), { horas: null, estimadaHoras: null, excedente: false, orientacao: null });
  const v = (pp) => validarCaracteristicas('passadoria', PECAS(pp), CFG);
  assert.deepEqual(v({ diaADia: 0, camaMesaBanho: 0, sociais: 0, complexas: 0 }), ['Informe a quantidade de peças de pelo menos um tipo']);
  assert.deepEqual(v({}), ['Informe a quantidade de peças de pelo menos um tipo']);
  assert.deepEqual(v({ diaADia: 3 }), []);
  for (const ruim of [{ diaADia: -1 }, { diaADia: 1.5 }, { diaADia: '3' }, { diaADia: 301 }, { mistas: 3 }]) assert.deepEqual(v(ruim), ['Quantidade de peças: de 0 a 300 em cada tipo']);
  assert.deepEqual(validarCaracteristicas('passadoria', { pecas: 10, tipoPecas: 'basicas', animais: SEM_ANIMAIS }, CFG), ['Quantidade de peças: de 0 a 300 em cada tipo']);
});

t.teste('passadoria: parâmetros mudam a recomendação (painel) e o pedido guarda os valores com que foi calculado', () => {
  const c = structuredClone(CFG);
  const car = PECAS({ diaADia: 20 }); // 100 + 10% = 110 -> 2h
  assert.equal(recomendarDuracao('passadoria', car, 'residencial', c).horas, 2);
  const antes = calculoPassadoria(car, c);
  assert.deepEqual(antes, { minutosPorPeca: { diaADia: 5, camaMesaBanho: 7, sociais: 9, complexas: 12 }, margemPercentual: 10,
    faixasMinutos: [{ ate: 120, horas: 2 }, { ate: 240, horas: 4 }, { ate: 360, horas: 6 }, { ate: 480, horas: 8 }], pecas: 20, minutosCalculados: 110, horasRecomendadas: 2 });
  c.PRECOS.v3.passadoria.minutosPorPeca.diaADia = 6; c.PRECOS.v3.passadoria.margemPercentual = 20; // 120 + 20% = 144 -> 4h
  assert.equal(recomendarDuracao('passadoria', car, 'residencial', c).horas, 4);
  assert.equal(antes.minutosPorPeca.diaADia, 5); // o que o pedido guardou não muda com a configuração nova
  assert.equal(antes.horasRecomendadas, 2);
});

t.teste('características: residencial exige metragem, ambiente e animais; outros animais pede qual', () => {
  assert.deepEqual(validarCaracteristicas('residencial', { ambientes: AMB(0), animais: {} }, CFG), ['Metragem deve ser um inteiro entre 10 e 1000 m²', 'Informe pelo menos um ambiente', 'Responda se há animais no local']);
  assert.deepEqual(validarCaracteristicas('residencial', RES(40, AMB(1), { animais: { tem: true, caes: 0, gatos: 0, outros: 1 } }), CFG), ['Informe qual animal']);
  assert.deepEqual(validarCaracteristicas('residencial', RES(40, AMB(1), { animais: { tem: true, caes: 1, gatos: 2, outros: 1, outrosQual: 'Calopsita' } }), CFG), []);
  assert.deepEqual(validarCaracteristicas('pre_pos_mudanca', RES(40), CFG), ['Informe se o imóvel está vazio ou mobiliado', 'Informe a condição atual do imóvel']);
  assert.deepEqual(validarCaracteristicas('pre_pos_evento', { metragem: 40, ambientesTotal: 2, momento: 'depois', animais: SEM_ANIMAIS }, CFG), ['Informe como estará o espaço após o evento']);
});

t.teste('horários permitidos: 2h até 16:30, 4h até 14:30, 6h até 12:30, 8h até 10:30 (às 10 só 00, 15 e 30)', () => {
  const ult = (h) => horariosPermitidos(h, '2026-10-13', CFG).at(-1);
  assert.deepEqual([2, 4, 6, 8].map(ult), ['16:30', '14:30', '12:30', '10:30']);
  assert.equal(horariosPermitidos(8, '2026-10-13', CFG)[0], '08:00');
  const o = opcoesHoraMinuto(8, '2026-10-13', CFG);
  assert.deepEqual(o.horas, ['08', '09', '10']);
  assert.deepEqual(o.minutos['10'], ['00', '15', '30']);
  assert.deepEqual(o.minutos['09'], ['00', '15', '30', '45']);
  assert.equal(horariosPermitidos(2, '2026-10-13', CFG).length, (16 - 8) * 4 + 3);
});

t.teste('sábado com expediente próprio (configurável): fim 13:00 dá 4h até 09:00', () => {
  const c = structuredClone(CFG); c.horariosTrabalho.fimExpedienteSabado = '13:00';
  assert.equal(horariosPermitidos(4, '2026-10-17', c).at(-1), '09:00');
  assert.equal(horariosPermitidos(4, '2026-10-16', c).at(-1), '14:30');
});

t.teste('avulsa simples: diária de 4h em BH, terça, com local para refeição = R$ 175,00 e uma parcela integral', () => {
  const r = cotar(PED([AT()]));
  assert.equal(r.totalCentavos, D4);
  assert.deepEqual(r.descontos, []);
  assert.deepEqual(r.parcelas, [{ parcela: 'integral', marco: 'confirmacao', valorCentavos: D4, venceEm: '2026-10-09', venceAs: '14:00' }]);
});

t.teste('cada taxa isolada: sábado +20, feriado +20, sem refeição +25, deslocamento Betim +15, Nova Lima +20', () => {
  const tot = (a) => cotar(PED([AT(a)])).totalCentavos - D4;
  assert.equal(tot({ data: '2026-10-17' }), 2000);
  assert.equal(tot({ data: '2026-10-12' }), 2000);
  assert.equal(tot({ localRefeicao: false }), 2500);
  assert.equal(tot({ endereco: { cep: '32600000', cidade: 'Betim', uf: 'MG' } }), 1500);
  assert.equal(tot({ endereco: { cep: '34000000', cidade: 'Nova Lima', uf: 'MG' } }), 2000);
});

t.teste('taxas combinadas: feriado + sem refeição + Betim numa diária de 6h = 203 + 20 + 25 + 15 = R$ 263,00 (exemplo do item 49)', () => {
  const r = cotar(PED([AT({ duracaoHoras: 6, caracteristicas: RES(60), data: '2026-11-02', localRefeicao: false, endereco: { cep: '32600000', cidade: 'Betim', uf: 'MG' } })]));
  assert.equal(r.totalCentavos, 26300);
  assert.deepEqual(r.atendimentos[0].itens.map((i) => i.codigo), ['diaria', 'feriado', 'sem_refeicao', 'deslocamento']);
});

t.teste('sábado que é feriado cobra uma taxa só (padrão), ou as duas se configurado', () => {
  const c = structuredClone(CFG); c.feriados = [...c.feriados, '2026-10-17'];
  assert.equal(cotar(PED([AT({ data: '2026-10-17' })]), {}, c).totalCentavos, D4 + 2000);
  c.PRECOS.v3.taxas.acumulaSabadoFeriado = true;
  assert.equal(cotar(PED([AT({ data: '2026-10-17' })]), {}, c).totalCentavos, D4 + 4000);
});

t.teste('Vila da Serra: faixa de CEP vence a cidade (Nova Lima +20 vira +10); fora da faixa continua Nova Lima', () => {
  const c = structuredClone(CFG); c.faixasCep = [{ nome: 'Vila da Serra', cepInicio: '34006000', cepFim: '34006999', taxaCentavos: 1000 }];
  assert.deepEqual(regiaoV3({ cep: '34006-100', cidade: 'Nova Lima', uf: 'MG' }, c), { nome: 'Vila da Serra', taxaCentavos: 1000 });
  assert.deepEqual(regiaoV3({ cep: '34000000', cidade: 'Nova Lima', uf: 'MG' }, c), { nome: 'Nova Lima', taxaCentavos: 2000 });
  assert.equal(regiaoV3({ cep: '01000000', cidade: 'São Paulo', uf: 'SP' }, c), null);
});

t.teste('domingo bloqueado; feriado não bloqueia; região fora da área recusada', async () => {
  await lancaCodigo(() => cotar(PED([AT({ data: '2026-10-18' })])), 'DATA_INVALIDA');
  assert.equal(cotar(PED([AT({ data: '2026-10-12' })])).atendimentos[0].taxas.feriado, 2000);
  await lancaCodigo(() => cotar(PED([AT({ endereco: { cep: '01000000', cidade: 'São Paulo', uf: 'SP' } })])), 'REGIAO_NAO_ATENDIDA');
});

t.teste('desconto por quantidade: 2 sem, 3 e 4 R$ 20, 5 R$ 40 (pacote e multi); avulsa nunca', () => {
  assert.deepEqual([2, 3, 4, 5, 13].map((n) => descontoQuantidade('pacote', n, CFG)), [0, 2000, 2000, 4000, 4000]);
  assert.equal(descontoQuantidade('multi_profissional', 3, CFG), 2000);
  assert.equal(descontoQuantidade('avulsa', 5, CFG), 0);
});

const datasTer = ['2026-10-13', '2026-10-20', '2026-10-27', '2026-11-03', '2026-11-10'];
const pacote = (n, extra = {}) => PED(datasTer.slice(0, n).map((data) => AT({ data })), { modalidade: 'pacote', frequencia: 'semanal', pagamentoPacote: 'duas_etapas', ...extra });

t.teste('pacote 4 diárias (exemplo do item 49 com 4 × 175): 700 − 20 = 680; desconto uma vez sobre o total', () => {
  const r = cotar(pacote(4));
  assert.equal(r.subtotalCentavos, 4 * D4);
  assert.deepEqual(r.descontos, [{ codigo: 'quantidade', descricao: 'Desconto do pacote', centavos: 2000 }]);
  assert.equal(r.totalCentavos, 4 * D4 - 2000);
});

t.teste('pacote com 3 endereços: desconto pelo total de diárias e deslocamento por diária/endereço', () => {
  const ends = [BH, { cep: '32600000', cidade: 'Betim', uf: 'MG' }, { cep: '32000000', cidade: 'Contagem', uf: 'MG' }];
  const p = PED(datasTer.map((data, i) => AT({ data, endereco: ends[i % 3] })), { modalidade: 'pacote', frequencia: 'semanal', pagamentoPacote: 'duas_etapas' });
  const r = cotar(p);
  assert.equal(r.subtotalCentavos, 5 * D4 + 1500 * 2 + 1000);
  assert.equal(r.descontoCentavos, 4000);
});

t.teste('multi-profissional: 3 profissionais no mesmo dia, serviços e endereços diferentes, desconto R$ 20; datas diferentes recusadas', async () => {
  const p = PED([
    AT(), AT({ servico: 'passadoria', caracteristicas: undefined, horaInicio: '10:00', endereco: { cep: '32000000', cidade: 'Contagem', uf: 'MG' } }),
    AT({ duracaoHoras: 8, caracteristicas: undefined, horaInicio: '08:30' }),
  ], { modalidade: 'multi_profissional' });
  const r = cotar(p);
  assert.equal(r.subtotalCentavos, D4 + D4 + 1000 + 22000);
  assert.equal(r.descontoCentavos, 2000);
  assert.equal(r.parcelas[0].parcela, 'integral');
  p.atendimentos[2].data = '2026-10-14';
  await lancaCodigo(() => cotar(p), 'DADOS_INVALIDOS');
});

const CUPOM = (extra = {}) => ({ codigo: 'PRIME10', tipo: 'percentual', valor: 10, modalidades: [], primeiraContratacao: false, validoAte: null, ativo: true, esgotado: false, acumula: false, ...extra });

t.teste('cupom válido (10%): substitui o desconto do pacote (não cumulativo); cumulativo soma os dois', () => {
  const r = cotar({ ...pacote(4), cupom: 'prime10' }, { cupom: CUPOM() });
  assert.deepEqual(r.descontos.map((d) => [d.codigo, d.centavos]), [['cupom', 7000]]);
  assert.equal(r.cupom.aplicado, true);
  const r2 = cotar({ ...pacote(4), cupom: 'PRIME10' }, { cupom: CUPOM({ acumula: true }) });
  assert.deepEqual(r2.descontos.map((d) => [d.codigo, d.centavos]), [['quantidade', 2000], ['cupom', 7000]]);
});

t.teste('cupom inválido, vencido, esgotado, de outra modalidade ou de primeira contratação pra quem já contratou: não aplica', () => {
  const base = { ...pacote(4), cupom: 'X' };
  assert.equal(cotar(base, { cupom: null }).cupom.motivo, 'inexistente');
  assert.equal(cotar(base, { cupom: CUPOM({ validoAte: '2026-10-05' }) }).cupom.motivo, 'vencido');
  assert.equal(cotar(base, { cupom: CUPOM({ esgotado: true }) }).cupom.motivo, 'esgotado');
  assert.equal(cotar(base, { cupom: CUPOM({ modalidades: ['avulsa'] }) }).cupom.motivo, 'modalidade');
  assert.equal(cotar(base, { cupom: CUPOM({ primeiraContratacao: true }), primeiraContratacao: false }).cupom.motivo, 'primeira_contratacao');
  assert.equal(cotar(base, { cupom: null }).totalCentavos, 4 * D4 - 2000); // segue com o desconto normal
});

t.teste('cupom de primeira contratação: aplicado uma vez sobre a unidade elegível (1ª diária), não multiplicado', () => {
  const r = cotar({ ...pacote(4), cupom: 'BEMVINDA' }, { cupom: CUPOM({ codigo: 'BEMVINDA', primeiraContratacao: true, tipo: 'percentual', valor: 20 }), primeiraContratacao: true });
  assert.deepEqual(r.descontos, [{ codigo: 'cupom', descricao: 'Cupom BEMVINDA', centavos: 3500 }]);
  const r2 = cotar({ ...pacote(2), cupom: 'BEMVINDA' }, { cupom: CUPOM({ codigo: 'BEMVINDA', primeiraContratacao: true, tipo: 'valor', valor: 50000 }), primeiraContratacao: true });
  assert.equal(r2.descontoCentavos, D4);
});

t.teste('cupom de uso único não é consumido na cotação (avaliar não altera o cupom)', () => {
  const c = CUPOM({ limite: 1 });
  const antes = JSON.stringify(c);
  cotar({ ...pacote(3), cupom: 'PRIME10' }, { cupom: c });
  assert.equal(JSON.stringify(c), antes);
  assert.deepEqual(avaliarCupom(c, { modalidade: 'pacote', hoje: HOJE, primeiraContratacao: false }), { ok: true });
});

const ESP = (extra = {}) => ({ tipo: 'valor', valor: 10000, modalidades: [], quantidadeMinima: null, validade: 'recorrente', validoAte: null, acumula: false, consumida: false, ...extra });

t.teste('desconto especial não cumulativo (item 44): só ele aparece, sem o do pacote e sem o cupom', () => {
  const r = cotar({ ...pacote(5), cupom: 'PRIME10' }, { cupom: CUPOM(), condicao: ESP() });
  assert.deepEqual(r.descontos, [{ codigo: 'especial', descricao: 'Desconto especial', centavos: 10000 }]);
  assert.equal(r.totalCentavos, 5 * D4 - 10000);
  assert.deepEqual(r.cupom, { codigo: 'PRIME10', aplicado: false, motivo: 'nao_acumula' });
});

t.teste('desconto especial: cumulativo soma; quantidade mínima, modalidade, uso único consumido e período vencido não aplicam', () => {
  assert.equal(cotar(pacote(5), { condicao: ESP({ acumula: true }) }).descontoCentavos, 10000 + 4000);
  assert.equal(cotar(pacote(5), { condicao: ESP({ quantidadeMinima: 8 }) }).descontoCentavos, 4000);
  assert.equal(cotar(pacote(5), { condicao: ESP({ modalidades: ['avulsa'] }) }).descontoCentavos, 4000);
  assert.equal(cotar(pacote(5), { condicao: ESP({ validade: 'uso_unico', consumida: true }) }).descontoCentavos, 4000);
  assert.equal(cotar(pacote(5), { condicao: ESP({ validade: 'periodo', validoAte: '2026-10-01' }) }).descontoCentavos, 4000);
  assert.equal(cotar(pacote(5), { condicao: ESP({ tipo: 'percentual', valor: 10 }) }).descontoCentavos, 8750);
});

t.teste('total nunca negativo: especial maior que o subtotal zera', () => {
  assert.equal(cotar(PED([AT()]), { condicao: ESP({ valor: 999999 }) }).totalCentavos, 0);
});

t.teste('marco da segunda metade: 4 diárias -> 3ª; 5 -> 3ª; 2 -> 2ª; 3 -> 2ª; remarcação muda o marco pela agenda vigente', () => {
  assert.equal(marcoSegundaMetade(datasTer.slice(0, 4)), '2026-10-27');
  assert.equal(marcoSegundaMetade(datasTer), '2026-10-27');
  assert.equal(marcoSegundaMetade(datasTer.slice(0, 2)), '2026-10-20');
  assert.equal(marcoSegundaMetade(datasTer.slice(0, 3)), '2026-10-20');
  // a 2ª diária remarcada pra depois da 3ª: agenda vigente 13, 27, 29/10, 03/11 -> marco 29/10
  assert.equal(marcoSegundaMetade(['2026-10-13', '2026-10-29', '2026-10-27', '2026-11-03']), '2026-10-29');
});

t.teste('parcelas do pacote: 50% (arredonda pra cima no centavo) + o resto; vencimento no dia útil anterior, envio 2 dias antes', () => {
  const p = calcularParcelas({ modalidade: 'pacote', datas: datasTer.slice(0, 4), totalCentavos: 68001 }, CFG);
  assert.deepEqual(p, [
    { parcela: 'metade_1', marco: 'confirmacao', valorCentavos: 34001, venceEm: '2026-10-09', venceAs: '14:00' },
    { parcela: 'metade_2', marco: 'segunda_metade', marcoData: '2026-10-27', valorCentavos: 34000, venceEm: '2026-10-26', venceAs: '14:00', envioEm: '2026-10-24' },
  ]);
  assert.deepEqual(cotar(pacote(4)).parcelas.map((x) => x.valorCentavos), [34000, 34000]);
  // pacote que ficou com uma data só (as outras canceladas): cobrança única, sem 2ª metade
  assert.deepEqual(calcularParcelas({ modalidade: 'pacote', datas: datasTer.slice(0, 1), totalCentavos: 17500 }, CFG),
    [{ parcela: 'integral', marco: 'confirmacao', valorCentavos: 17500, venceEm: '2026-10-09', venceAs: '14:00' }]);
});

t.teste('faturamento empresarial: uma parcela "faturamento" com vencimento pelo prazo acordado', () => {
  const r = cotar(PED([AT({ servico: 'empresarial', caracteristicas: EMP(45, 2) })], { segmento: 'empresa' }), { faturamento: { prazoDias: 15 } });
  assert.deepEqual(r.parcelas, [{ parcela: 'faturamento', marco: 'confirmacao', valorCentavos: D4 + 1000, venceEm: '2026-10-28', venceAs: null }]);
});

// ---------------------------------------------------------------- 6.3, 6.4, 7.1, 17.2: dinheiro (uma vez sobre o total, discriminado)
t.teste('6.3: desconto por profissionais é um só sobre o total (3 ou 4: R$ 20; 5 ou mais: R$ 40), não por profissional, e aparece discriminado', () => {
  const multi = (n) => cotar(PED(Array.from({ length: n }, () => AT()), { modalidade: 'multi_profissional' }));
  assert.deepEqual([2, 3, 4, 5, 6].map((n) => multi(n).descontoCentavos), [0, 2000, 2000, 4000, 4000]);
  const r = multi(4);
  assert.deepEqual(r.descontos, [{ codigo: 'quantidade', descricao: 'Desconto por profissionais', centavos: 2000 }]);
  assert.equal(r.totalCentavos, 4 * D4 - 2000);
  assert.equal(r.atendimentos.every((a) => a.valorCentavos === D4), true); // o desconto não entra no valor de cada profissional
});

t.teste('6.4: desconto do pacote uma vez sobre o total, discriminado (3 ou 4: R$ 20; 5: R$ 40)', () => {
  assert.deepEqual([2, 3, 4, 5].map((n) => cotar(pacote(n)).descontos.map((d) => [d.descricao, d.centavos])), [[], [['Desconto do pacote', 2000]], [['Desconto do pacote', 2000]], [['Desconto do pacote', 4000]]]);
});

t.teste('7.1: sem local para a refeição soma R$ 25 só na diária correspondente, uma vez (não duplica)', () => {
  const p = pacote(3);
  p.atendimentos[1].localRefeicao = false;
  const r = cotar(p);
  assert.deepEqual(r.atendimentos.map((a) => a.taxas.refeicao), [0, 2500, 0]);
  assert.deepEqual(r.atendimentos.map((a) => a.itens.filter((i) => i.codigo === 'sem_refeicao').length), [0, 1, 0]);
  assert.equal(r.subtotalCentavos, 3 * D4 + 2500);
  assert.equal(cotar(PED([AT({ localRefeicao: true })])).atendimentos[0].itens.some((i) => i.codigo === 'sem_refeicao'), false);
});

t.teste('6.4: pagamento integral antecipado (100%) gera UMA parcela na confirmação com o total exato; os descontos não mudam', () => {
  const duas = cotar(pacote(5));
  const integral = cotar(pacote(5, { pagamentoPacote: 'integral' }));
  assert.equal(integral.totalCentavos, duas.totalCentavos);
  assert.deepEqual(integral.descontos, duas.descontos);
  assert.deepEqual(integral.parcelas, [{ parcela: 'integral', marco: 'confirmacao', valorCentavos: 5 * D4 - 4000, venceEm: '2026-10-09', venceAs: '14:00' }]);
  assert.equal(integral.pagamentoPacote, 'integral');
  assert.equal(duas.pagamentoPacote, 'duas_etapas');
  assert.equal(cotar(PED([AT()])).pagamentoPacote, null);
});

t.teste('6.4: duas etapas fecha nos centavos (50% + o resto = total, com total ímpar) e, no pacote de 5, a 2ª parcela vence antes da 3ª diária', () => {
  const p = calcularParcelas({ modalidade: 'pacote', datas: datasTer, totalCentavos: 83501, forma: 'duas_etapas' }, CFG);
  assert.deepEqual(p.map((x) => x.valorCentavos), [41751, 41750]);
  assert.equal(p[0].valorCentavos + p[1].valorCentavos, 83501);
  const r = cotar(pacote(5));
  assert.equal(r.parcelas[0].valorCentavos + r.parcelas[1].valorCentavos, r.totalCentavos);
  assert.equal(r.parcelas[1].marcoData, datasTer[2]); // 3ª diária (27/10)
  assert.equal(r.parcelas[1].venceEm < datasTer[2], true); // vence antes dela
  assert.equal(r.parcelas[1].venceEm > datasTer[1], true); // e depois da 2ª
  // pedido antigo (sem a forma): continua em duas etapas
  assert.deepEqual(calcularParcelas({ modalidade: 'pacote', datas: datasTer, totalCentavos: 83501 }, CFG).map((x) => x.parcela), ['metade_1', 'metade_2']);
});

t.teste('6.4: pacote novo exige a forma de pagamento (duas etapas ou integral)', async () => {
  for (const ruim of [undefined, '', 'parcelado', 'cartao']) {
    const e = await lancaCodigo(() => cotar(pacote(3, { pagamentoPacote: ruim })), 'DADOS_INVALIDOS');
    assert.match(e.message, /Escolha a forma de pagamento do pacote/);
  }
});

t.teste('6.4: validade de 31 dias corridos a partir da primeira diária (complemento 1 da Isa, 30/11: o 31º dia entra, o 32º não)', async () => {
  const com = (ultima) => pacote(2, {}).atendimentos.map((a, i) => (i === 1 ? { ...a, data: ultima } : a));
  const ped = (ultima) => PED(com(ultima), { modalidade: 'pacote', frequencia: 'datas', pagamentoPacote: 'duas_etapas' });
  assert.equal(cotar(ped('2026-11-13')).atendimentos.length, 2); // 13/10 + 31 dias = 13/11
  const e = await lancaCodigo(() => cotar(ped('2026-11-14')), 'DADOS_INVALIDOS'); // 32 dias
  assert.match(e.message, /Todas as datas do pacote devem ficar dentro de 31 dias corridos a partir da primeira diária/);
  // a ordem informada não importa: vale a mais antiga contra a mais nova
  const inv = PED([AT({ data: '2026-11-14' }), AT({ data: '2026-10-13' })], { modalidade: 'pacote', frequencia: 'datas', pagamentoPacote: 'integral' });
  await lancaCodigo(() => cotar(inv), 'DADOS_INVALIDOS');
  // semanal com 5 diárias cabe (28 dias)
  assert.equal(cotar(pacote(5)).atendimentos.length, 5);
});

t.teste('F1: frequência do pacote só semanal e datas avulsas; quinzenal e mensal recusadas em pedido novo', async () => {
  for (const f of ['semanal', 'datas']) assert.equal(cotar(pacote(2, { frequencia: f })).frequencia, f);
  for (const f of ['quinzenal', 'mensal', 'diaria', undefined]) {
    const e = await lancaCodigo(() => cotar(pacote(2, { frequencia: f })), 'DADOS_INVALIDOS');
    assert.match(e.message, /Escolha a frequência/);
  }
});

t.teste('17.2: cupom de primeira contratação incide em UMA diária; com o desconto do pacote conforme o campo "acumula"', () => {
  const BEM = (extra) => CUPOM({ codigo: 'BEMVINDA', primeiraContratacao: true, tipo: 'percentual', valor: 20, ...extra });
  // não acumula: o cupom substitui o desconto do pacote; 20% de UMA diária (R$ 35,00), não das 4
  const sem = cotar({ ...pacote(4), cupom: 'BEMVINDA' }, { cupom: BEM({ acumula: false }), primeiraContratacao: true });
  assert.deepEqual(sem.descontos.map((d) => [d.codigo, d.centavos]), [['cupom', 3500]]);
  // acumula: desconto do pacote + cupom sobre uma diária
  const com = cotar({ ...pacote(4), cupom: 'BEMVINDA' }, { cupom: BEM({ acumula: true }), primeiraContratacao: true });
  assert.deepEqual(com.descontos.map((d) => [d.codigo, d.centavos]), [['quantidade', 2000], ['cupom', 3500]]);
  assert.equal(com.totalCentavos, 4 * D4 - 2000 - 3500);
  // a diária elegível é a primeira do pacote, mesmo com uma mais cara depois
  const p = pacote(3); p.atendimentos[2].localRefeicao = false;
  assert.equal(cotar({ ...p, cupom: 'BEMVINDA' }, { cupom: BEM({ acumula: true }), primeiraContratacao: true }).descontos.at(-1).centavos, 3500);
});

// ---------------------------------------------------------------- 8 e 8.5: duração contratada x estimada
t.teste('8: duração inferior não é mais erro da cotação; a cotação informa estimada, contratada e se ficou insuficiente', () => {
  const menor = AT({ caracteristicas: RES(80, AMB(2)), duracaoHoras: 4 }); // estimativa 8h
  const r = cotar(PED([menor]));
  assert.deepEqual(r.duracao, { estimadaHoras: 8, excedente: false, contratadaHoras: 4, insuficiente: true, ciente: false });
  assert.equal(r.atendimentos[0].duracaoRecomendadaHoras, 8);
  assert.equal(cotar(PED([menor], { cienteDuracao: true })).duracao.ciente, true);
  // compatível ou maior: nada a confirmar
  assert.equal(cotar(PED([AT({ caracteristicas: RES(80, AMB(2)), duracaoHoras: 8 })])).duracao.insuficiente, false);
  assert.equal(cotar(PED([AT({ duracaoHoras: 8 })])).duracao.insuficiente, false);
});

t.teste('8.5: depois de configurar a modalidade, mais profissionais ou mais diárias cobrem a estimativa (não repete o alerta); se não cobrem, continua insuficiente', () => {
  const car = RES(80, AMB(2)); // 8h
  const multi = (durs) => cotar(PED(durs.map((d) => AT({ caracteristicas: car, duracaoHoras: d })), { modalidade: 'multi_profissional' })).duracao;
  assert.deepEqual(multi([4, 4]), { estimadaHoras: 8, excedente: false, contratadaHoras: 8, insuficiente: false, ciente: false });
  assert.equal(multi([4, 6]).insuficiente, false);
  // empresarial de 30 m² com 5 ambientes: estimativa 4h; uma diária de 2h não cobre, duas profissionais de 2h cobrem
  const emp = (durs) => cotar(PED(durs.map((d) => AT({ servico: 'empresarial', caracteristicas: EMP(30, 5), duracaoHoras: d })), { segmento: 'empresa', modalidade: durs.length > 1 ? 'multi_profissional' : 'avulsa' })).duracao;
  assert.deepEqual([emp([2]).estimadaHoras, emp([2]).contratadaHoras, emp([2]).insuficiente], [4, 2, true]);
  assert.equal(emp([2, 2]).insuficiente, false);
  const pac = PED(datasTer.slice(0, 2).map((data) => AT({ data, caracteristicas: car, duracaoHoras: 4 })), { modalidade: 'pacote', frequencia: 'semanal', pagamentoPacote: 'integral' });
  assert.equal(cotar(pac).duracao.insuficiente, false);
  // só as horas do MESMO serviço contam (a passadoria do outro card não cobre a limpeza)
  const misto = PED([AT({ caracteristicas: car, duracaoHoras: 4 }), AT({ servico: 'passadoria', caracteristicas: undefined, duracaoHoras: 8 })], { modalidade: 'multi_profissional' });
  assert.deepEqual([cotar(misto).duracao.contratadaHoras, cotar(misto).duracao.insuficiente], [4, true]);
});

t.teste('8.4 e 8.5: estimativa acima de 8h: uma diária de 8h continua insuficiente; duas profissionais ou duas diárias resolvem', () => {
  const mud = RES(60, AMB(2), { mobiliado: 'vazio', condicao: 'intensa' }); // 10 horas estimadas
  const um = cotar(PED([AT({ servico: 'pre_pos_mudanca', caracteristicas: mud, duracaoHoras: 8 })])).duracao;
  assert.deepEqual(um, { estimadaHoras: 10, excedente: true, contratadaHoras: 8, insuficiente: true, ciente: false });
  const dois = (durs) => cotar(PED(durs.map((d) => AT({ servico: 'pre_pos_mudanca', caracteristicas: mud, duracaoHoras: d })), { modalidade: 'multi_profissional' })).duracao;
  assert.equal(dois([4, 4]).insuficiente, true); // 8 < 10
  assert.equal(dois([4, 6]).insuficiente, false); // 10
  // sem número (residencial acima da tabela): insuficiente enquanto a soma não passa de 8h
  const grande = RES(110, AMB(11));
  const res = (durs) => cotar(PED(durs.map((d) => AT({ caracteristicas: grande, duracaoHoras: d })), durs.length > 1 ? { modalidade: 'multi_profissional' } : {})).duracao;
  assert.deepEqual([res([8]).insuficiente, res([4, 4]).insuficiente, res([4, 6]).insuficiente], [true, true, false]);
  assert.deepEqual(avaliarDuracao(PED([AT({ caracteristicas: undefined })]), CFG), { estimadaHoras: null, excedente: false, contratadaHoras: 4, insuficiente: false, ciente: false });
});

t.teste('12, eventos: mesma avaliação (fórmula do serviço não muda); acima da tabela orienta mais profissionais ou diárias', () => {
  const ev = { metragem: 200, ambientesTotal: 8, momento: 'depois', condicao: 'moderado', animais: SEM_ANIMAIS };
  assert.deepEqual(recomendarDuracao('pre_pos_evento', ev, 'residencial', CFG), { horas: null, estimadaHoras: null, excedente: true, orientacao: 'mais_profissionais' });
  assert.equal(cotar(PED([AT({ servico: 'pre_pos_evento', caracteristicas: ev, duracaoHoras: 8 })])).duracao.insuficiente, true);
});

// ---------------------------------------------------------------- 16.1: mesmo dia, com relógio simulado
t.teste('16.1: solicitar pro mesmo dia: só horários futuros, dentro do expediente e que caibam na duração (terça 06/10)', () => {
  const q = (agora, dur = 4) => horariosSolicitaveis(dur, HOJE, { hoje: HOJE, agora }, CFG);
  // manhã (07:10): o dia inteiro ainda cabe
  assert.deepEqual([q('07:10')[0], q('07:10').at(-1)], ['08:00', '14:30']);
  // 09:40: a partir de 09:45; 4h cabe até 14:30
  assert.deepEqual([q('09:40')[0], q('09:40').at(-1)], ['09:45', '14:30']);
  assert.equal(q('09:45')[0], '10:00'); // o horário de agora não é futuro
  // fim do expediente: 4h não cabe depois das 14:30; 2h (onde existe) ainda cabe até 16:30
  assert.deepEqual(q('14:30'), []);
  assert.deepEqual(q('16:00', 2), ['16:15', '16:30']);
  assert.deepEqual(q('16:30', 2), []);
  assert.deepEqual(q('18:45', 2), []);
  // 8h: às 10:31 já não há mais horário hoje
  assert.deepEqual([q('10:29', 8), q('10:31', 8)], [['10:30'], []]);
  // outro dia não é filtrado pela hora de agora
  assert.equal(horariosSolicitaveis(4, '2026-10-07', { hoje: HOJE, agora: '17:00' }, CFG).length, horariosPermitidos(4, '2026-10-07', CFG).length);
});

t.teste('16.1: sábado vale a regra do sábado (expediente próprio, se houver); domingo e bloqueios continuam fora, inclusive hoje', () => {
  const SAB = '2026-10-10'; const DOM = '2026-10-11';
  assert.equal(motivoDataV3(HOJE, HOJE, CFG), null); // hoje pode
  assert.equal(motivoDataV3(SAB, SAB, CFG), null);
  assert.match(motivoDataV3(DOM, DOM, CFG), /não atendemos domingo/);
  assert.equal(motivoDataV3('2026-10-05', HOJE, CFG), 'data no passado');
  const c = structuredClone(CFG); c.horariosTrabalho.fimExpedienteSabado = '13:00';
  assert.deepEqual(horariosSolicitaveis(4, SAB, { hoje: SAB, agora: '08:10' }, c), ['08:15', '08:30', '08:45', '09:00']);
  assert.deepEqual(horariosSolicitaveis(4, SAB, { hoje: SAB, agora: '09:00' }, c), []);
  c.datasBloqueadas = [HOJE];
  assert.equal(motivoDataV3(HOJE, HOJE, c), 'a Prime não atende nesta data');
  // remarcação e v2 seguem com a antecedência de 1 dia (regrasCalendario não mudou)
  assert.equal(CFG.regrasCalendario.antecedenciaMinimaDias, 1);
});

t.teste('16.1: o servidor reconfere com o relógio dele: hoje com horário futuro passa, horário que já passou é recusado, domingo é recusado', async () => {
  const hoje = (horaInicio, agora, extra = {}) => cotar(PED([AT({ data: HOJE, horaInicio, ...extra })]), { agora });
  assert.equal(hoje('10:00', '09:59').atendimentos[0].data, HOJE);
  const e = await lancaCodigo(() => hoje('10:00', '10:00'), 'DATA_INVALIDA');
  assert.match(e.message, /o horário 10:00 já passou/);
  await lancaCodigo(() => hoje('08:00', '13:00'), 'DATA_INVALIDA');
  await lancaCodigo(() => hoje('15:00', '09:00'), 'DATA_INVALIDA'); // futuro, mas 4h não cabe às 15:00
  await lancaCodigo(() => cotarV3(PED([AT({ data: '2026-10-11', horaInicio: '10:00' })]), { hoje: '2026-10-11', agora: '08:00' }, CFG), 'DATA_INVALIDA');
  // amanhã não olha a hora
  assert.equal(cotar(PED([AT({ data: '2026-10-07', horaInicio: '08:00' })]), { agora: '17:00' }).totalCentavos, D4);
});

t.teste('horário fora do permitido recusado (8h às 10:45); 2h só até 30 m² onde a 2h existe', async () => {
  await lancaCodigo(() => cotar(PED([AT({ duracaoHoras: 8, horaInicio: '10:45' })])), 'DATA_INVALIDA');
  const emp = (metragem) => PED([AT({ servico: 'empresarial', caracteristicas: EMP(metragem), duracaoHoras: 2 })], { segmento: 'empresa' });
  await lancaCodigo(() => cotar(emp(45)), 'DADOS_INVALIDOS');
  assert.equal(cotar(emp(30)).totalCentavos, 13800 + 1000);
});

t.teste('9 e 10: empresarial e condominial com ambientes próprios, pesos sugeridos (circulação e elevador 0,5, salão 2), sem animais; ambiente residencial recusado', async () => {
  const { validarCaracteristicas } = await import('../src/domain/agendamento-v3.js');
  assert.deepEqual(validarCaracteristicas('empresarial', EMP(60, 2), CFG), [], 'sem animais vale');
  assert.deepEqual(validarCaracteristicas('condominial', COND(60), CFG), []);
  assert.deepEqual(validarCaracteristicas('empresarial', { metragem: 60, ambientes: { quartos: 2 } }, CFG), ['Quantidade de ambientes inválida']);
  assert.deepEqual(validarCaracteristicas('residencial', { metragem: 60, ambientes: { quartos: 2 } }, CFG), ['Responda se há animais no local'], 'residencial continua perguntando');
  // 40 m²: faixa de 2h; 4 ambientes ponderados ficam em 2h, 5 sobem uma faixa. 8 circulações = 4 ponderados
  assert.equal(rec('empresarial', { metragem: 40, ambientes: { circulacao: 8 } }, 'empresa'), 2);
  assert.equal(rec('empresarial', { metragem: 40, ambientes: { circulacao: 10 } }, 'empresa'), 4);
  assert.equal(rec('condominial', { metragem: 40, ambientes: { salaoFestas: 2 } }, 'empresa'), 2);
  assert.equal(rec('condominial', { metragem: 40, ambientes: { salaoFestas: 3 } }, 'empresa'), 4);
  // pesos editáveis: mudar o peso muda a recomendação
  const c2 = structuredClone(CFG); c2.PRECOS.v3.ambientesPorServico.empresarial.pesos.circulacao = 1;
  assert.equal(recomendarDuracao('empresarial', { metragem: 40, ambientes: { circulacao: 5 } }, 'empresa', c2).horas, 4);
  assert.equal(cotar(PED([AT({ servico: 'condominial', caracteristicas: COND(30), duracaoHoras: 2 })], { segmento: 'empresa' })).atendimentos.length, 1);
});

await t.fim();
