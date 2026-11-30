// Reclamações 13.3: circunstância do recebimento (pura). node scripts/testa-reclamacoes.mjs
import { criarSuite, assert } from './lib-teste.mjs';
import { prazoReclamacao as p } from '../src/domain/reclamacoes.js';

const t = criarSuite('reclamações (domínio)');
const AT = { data: '2026-12-07', horaInicio: '08:00', duracaoMinutos: 360 }; // 08h às 14h (São Paulo)
t.teste('durante, depois do término (em horas), no dia seguinte e dias depois', () => {
  assert.equal(p('2026-12-07T13:30:00-03:00', AT).codigo, 'durante');
  assert.equal(p('2026-12-07T16:00:00-03:00', AT).texto, 'Fora do prazo estipulado: 2h após o término');
  assert.equal(p('2026-12-07T14:45:00-03:00', AT).texto, 'Fora do prazo estipulado: 45min após o término');
  assert.equal(p('2026-12-08T09:00:00-03:00', AT).texto, 'Fora do prazo estipulado: no dia seguinte');
  assert.equal(p('2026-12-10T09:00:00-03:00', AT).texto, 'Fora do prazo estipulado: 3 dias depois');
  assert.equal(p('2026-12-08T01:30:00Z', AT).codigo, 'apos_termino', 'UTC do dia seguinte ainda é 22h30 em São Paulo');
});
t.teste('liberada antes do horário: depois da liberação; sem horário: a verificar', () => {
  assert.equal(p('2026-12-07T13:00:00-03:00', { ...AT, liberadaEm: '2026-12-07T12:30:00-03:00' }).texto, 'Após a liberação da profissional');
  assert.equal(p('2026-12-07T13:00:00-03:00', { data: '2026-12-07' }).texto, 'A verificar: horário de término não confirmado');
  assert.ok(!/[\u2013\u2014]/.test(p('2026-12-07T16:00:00-03:00', AT).texto));
});
await t.fim();
