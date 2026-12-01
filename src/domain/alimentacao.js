// Rodada 30/11/2026, item 10 (complemento 3 da Isa): adicional de alimentação. Só em diárias de 6h e 8h e quando
// aplicável: a marcação na diária vale primeiro; sem ela, a regra do pacote; sem ela, a regra da cliente; sem nada, não.
// Igual a privado.alimentacao_aplicavel (paridade em testa-alimentacao-homolog). Valor por profissional configurável
// (Configurações da Prime, padrão R$ 25,00); repasse integral no próprio dia, antes do almoço, separado do repasse.
export const DURACOES_ALIMENTACAO = [360, 480];
export function alimentacaoAplicavel({ duracaoMinutos, marcacao = null, regraPacote = null, regraCliente = null }) {
  if (!DURACOES_ALIMENTACAO.includes(duracaoMinutos)) return false;
  return (marcacao ?? regraPacote ?? regraCliente) === true;
}
