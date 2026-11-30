// Rateio do valor líquido de um pacote pelas diárias (clientes 8.2 e pacotes 6.4). PURO, em centavos inteiros.
// O valor de cada diária é só informativo e gerencial: a cobrança continua sendo do pacote (nenhuma cobrança por diária).
//
// distribuirProporcional: divide o desconto do pacote na proporção do valor bruto de cada diária; a soma dos líquidos
// fecha EXATAMENTE no total líquido (método do maior resto: os centavos que sobram vão pras maiores frações, com
// desempate pela ordem das diárias). O cupom de primeira contratação fica só na primeira diária (fora do rateio).

/**
 * @param {number[]} brutos valor bruto de cada diária, em centavos (inteiros >= 0)
 * @param {number} descontoPacote desconto do pacote a ratear (centavos, >= 0)
 * @param {{cupomPrimeira?: number}} [op] cupom de primeira contratação, aplicado só na primeira diária
 * @returns {number[]} líquido de cada diária, somando exatamente sum(brutos) - descontoPacote - cupomPrimeira
 */
export function distribuirProporcional(brutos, descontoPacote, { cupomPrimeira = 0 } = {}) {
  if (!Array.isArray(brutos) || !brutos.length) return [];
  if (!brutos.every((x) => Number.isInteger(x) && x >= 0)) throw new TypeError('brutos: centavos inteiros não negativos');
  if (!Number.isInteger(descontoPacote) || descontoPacote < 0) throw new TypeError('desconto: centavos inteiros não negativos');
  const total = brutos.reduce((s, x) => s + x, 0);
  const desc = Math.min(descontoPacote, total);
  let partes;
  if (total === 0) partes = brutos.map(() => 0);
  else {
    // parte inteira de cada diária e o resto (em frações de total) pra distribuir os centavos que faltam
    const exatas = brutos.map((b) => (b * desc) / total);
    partes = exatas.map(Math.floor);
    let falta = desc - partes.reduce((s, x) => s + x, 0);
    const ordem = exatas.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let k = 0; falta > 0; k++, falta--) partes[ordem[k % ordem.length][1]] += 1;
  }
  const liquidos = brutos.map((b, i) => b - partes[i]);
  if (cupomPrimeira > 0) liquidos[0] = Math.max(0, liquidos[0] - cupomPrimeira);
  return liquidos;
}
