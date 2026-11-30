// Rateio do pacote pelas diárias (clientes 8.2, pacotes 6.4): fecha no centavo, proporcional, cupom só na primeira.
// node scripts/testa-rateio.mjs
import { criarSuite, assert } from './lib-teste.mjs';
import { distribuirProporcional as d } from '../src/domain/rateio.js';
import { valoresPedido } from '../src/app/casos-perfil.js';

const t = criarSuite('rateio (domínio)');
const soma = (xs) => xs.reduce((s, x) => s + x, 0);
t.teste('exemplo da spec: 5 diárias de R$ 203,00 com R$ 40,00 de desconto = R$ 195,00 cada', () => {
  assert.deepEqual(d([20300, 20300, 20300, 20300, 20300], 4000), [19500, 19500, 19500, 19500, 19500]);
});
t.teste('fecha no centavo com sobra (maior resto, desempate pela ordem)', () => {
  assert.deepEqual(d([100, 100, 100], 100), [66, 67, 67]);
  for (let i = 0; i < 500; i++) {
    const br = Array.from({ length: 1 + (i % 9) }, (_, k) => 1000 + ((i * 7919 + k * 104729) % 30000));
    const desc = (i * 31337) % (soma(br) + 1);
    const l = d(br, desc);
    assert.equal(soma(l), soma(br) - desc);
    l.forEach((x, k) => assert.ok(x >= 0 && x <= br[k]));
  }
});
t.teste('cargas diferentes respeitam a composição; desconto maior que o total zera; cupom só na primeira diária', () => {
  assert.deepEqual(d([17500, 23000], 4050), [15750, 20700]); // 10% de cada
  assert.deepEqual(d([100, 200], 999), [0, 0]);
  assert.deepEqual(d([20300, 20300], 0, { cupomPrimeira: 1500 }), [18800, 20300]);
});
t.teste('valor proporcional do pedido ignora diária cancelada e usa o total líquido do pacote', () => {
  const ats = [1, 2, 3].map((s) => ({ id: `a${s}`, sequencia: s, valorDiaCentavos: 20300, status: s === 3 ? 'cancelado' : 'confirmado' }));
  assert.deepEqual(valoresPedido({ pacote: { totalCentavos: 39000 } }, ats), { a1: 19500, a2: 19500 });
  assert.deepEqual(valoresPedido({ pacote: { totalCentavos: 38000 } }, ats.slice(0, 2).map((a) => ({ ...a, valorDiaCentavos: 20000 })), 2000), { a1: 18000, a2: 20000 }, 'cupom só na primeira');
  assert.throws(() => d([1.5], 0), TypeError);
});
await t.fim();
