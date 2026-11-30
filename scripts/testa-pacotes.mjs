// Módulo Pacotes: regras puras de src/domain/pacotes.js. node scripts/testa-pacotes.mjs
import { criarSuite, assert } from './lib-teste.mjs';
import { datasRecorrencia, proximoCiclo, modeloRecorrencia, programacaoTexto, dadosContador, codigoPacote } from '../src/domain/pacotes.js';
import { distribuirProporcional } from '../src/domain/rateio.js';

const t = criarSuite('pacotes (domínio)');
const SEG = { diaSemana: 1, horaInicio: '08:00', duracaoMinutos: 360 };

t.teste('9.1: todas as segundas do mês, sejam 4 ou 5 (mês inteiro, do dia 1 ao último)', () => {
  assert.deepEqual(datasRecorrencia([SEG], 2026, 12).map((x) => x.data), ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
  assert.deepEqual(datasRecorrencia([SEG], 2026, 11).map((x) => x.data), ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
  assert.deepEqual(datasRecorrencia([SEG], 2027, 2).map((x) => x.data), ['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22']);
});
t.teste('9.1: dezembro vira janeiro do ano seguinte; recorrência com dias, horários e cargas diferentes', () => {
  assert.deepEqual(proximoCiclo(2026, 12), { ano: 2027, mes: 1 });
  assert.deepEqual(proximoCiclo(2026, 11), { ano: 2026, mes: 12 });
  const jan = datasRecorrencia([SEG, { diaSemana: 4, horaInicio: '13:00', duracaoMinutos: 240, enderecoId: 'e2' }], 2027, 1);
  assert.equal(jan.filter((x) => x.diaSemana === 1).length, 4); assert.equal(jan.filter((x) => x.diaSemana === 4).length, 4);
  assert.equal(jan[0].data, '2027-01-04'); assert.equal(jan.at(-1).data, '2027-01-28');
  assert.equal(jan.find((x) => x.diaSemana === 4).enderecoId, 'e2');
});
t.teste('revisão do Codex: quinzenal mantém o passo de 14 dias desde a última diária; mensal só a primeira do mês', () => {
  assert.deepEqual(datasRecorrencia([{ ...SEG, ultima: '2026-11-23' }], 2026, 12, { frequencia: 'quinzenal' }).map((x) => x.data), ['2026-12-07', '2026-12-21']);
  assert.deepEqual(datasRecorrencia([{ ...SEG, ultima: '2026-11-30' }], 2026, 12, { frequencia: 'quinzenal' }).map((x) => x.data), ['2026-12-14', '2026-12-28']);
  assert.deepEqual(datasRecorrencia([SEG], 2026, 11, { frequencia: 'quinzenal' }).map((x) => x.data), ['2026-11-02', '2026-11-16', '2026-11-30']);
  assert.deepEqual(datasRecorrencia([SEG], 2026, 12, { frequencia: 'mensal' }).map((x) => x.data), ['2026-12-07']);
});
t.teste('modelo de recorrência vem das diárias (uma por dia da semana e imóvel), ignorando canceladas', () => {
  const m = modeloRecorrencia([{ data: '2026-12-07', horaInicio: '08:00', duracaoMinutos: 360, enderecoId: 'e1' }, { data: '2026-12-14', horaInicio: '09:00', duracaoMinutos: 360, enderecoId: 'e1' },
    { data: '2026-12-10', horaInicio: '13:00', duracaoMinutos: 240, enderecoId: 'e2' }, { data: '2026-12-11', status: 'cancelado', horaInicio: '13:00', duracaoMinutos: 240 }]);
  assert.deepEqual(m.map((x) => [x.diaSemana, x.horaInicio, x.enderecoId]), [[1, '09:00', 'e1'], [4, '13:00', 'e2']]);
});
t.teste('5.2: programação só com rua, bairro, data, dia, horário e carga, agrupada por imóvel e em ordem', () => {
  const E1 = { logradouro: 'Rua dos Aimorés', numero: '1020', complemento: 'Apto 1201', bairro: 'Funcionários', cep: '30140-070' };
  const E2 = { logradouro: 'Rua Rio de Janeiro', numero: '5', bairro: 'Centro', cep: '30160-040' };
  const txt = programacaoTexto([
    { data: '2026-12-21', horaInicio: '08:00', duracaoMinutos: 360, endereco: E2, profissional: 'Juliana', valorCentavos: 19500 },
    { data: '2026-12-14', horaInicio: '08:00', duracaoMinutos: 360, endereco: E1 }, { data: '2026-12-07', horaInicio: '08:00', duracaoMinutos: 360, endereco: E1 },
    { data: '2026-12-28', horaInicio: '08:00', duracaoMinutos: 360, endereco: E2 }, { data: '2026-12-29', status: 'cancelado', horaInicio: '08:00', duracaoMinutos: 360, endereco: E2 },
  ]);
  assert.equal(txt, ['Programação de atendimentos: Dezembro/2026', '', 'Rua dos Aimorés - Funcionários', '07/12 - Segunda-feira - 08h às 14h - 6h', '14/12 - Segunda-feira - 08h às 14h - 6h',
    '', 'Rua Rio de Janeiro - Centro', '21/12 - Segunda-feira - 08h às 14h - 6h', '28/12 - Segunda-feira - 08h às 14h - 6h'].join('\n'));
  for (const x of ['1020', 'Apto', '30140', 'Juliana', 'R$', '195']) assert.ok(!txt.includes(x), x);
  assert.ok(!/[\u2013\u2014]/.test(txt), 'sem travessão');
});
t.teste('8.2: dados pro contador com datas lado a lado, previstas separadas e valor líquido (sem serviço, horário, desconto)', () => {
  const txt = dadosContador({ cliente: { nome: 'Ana', razaoSocial: 'Empresa Almeida Ltda.', documento: '12345678000190' }, enderecoFiscal: { logradouro: 'Av. Afonso Pena', numero: '100', bairro: 'Centro', cidade: 'Belo Horizonte', uf: 'MG' },
    diarias: ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'].map((data, i) => ({ data, status: i < 3 ? 'finalizado' : 'confirmado', horaInicio: '08:00' })), totalLiquidoCentavos: 102500, hoje: '2026-12-01' });
  assert.equal(txt, ['Razão social: Empresa Almeida Ltda.', 'CNPJ: 12.345.678/0001-90', 'Endereço fiscal: Av. Afonso Pena, 100 - Centro - Belo Horizonte/MG', 'Período: 16/11 a 14/12/2026',
    'Datas: 16/11, 23/11 e 30/11', 'Datas previstas: 07/12 e 14/12', 'Valor total: R$ 1.025,00'].join('\n'));
  assert.ok(!/08h|Residencial|desconto|vencimento/i.test(txt));
});
t.teste('6.1/6.4: desconto do pacote distribuído fecha no centavo; código do pacote', () => {
  const br = Array(5).fill(20300); const liq = distribuirProporcional(br, 4000);
  assert.equal(liq.reduce((s, x) => s + x, 0), 97500);
  assert.equal(codigoPacote(123), 'PCT-00123');
});
await t.fim();
