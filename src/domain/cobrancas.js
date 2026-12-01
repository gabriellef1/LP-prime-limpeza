// Rodada 30/11/2026, itens 5 e 6 (respostas 4 e 5 da Isa): grupos das cobranças e saldo com recebimento parcial.
// Igual a privado.grupo_cobranca e privado.recebido_parcial no banco (paridade em testa-cobrancas-homolog).
//
// Uma cobrança fica em UM grupo só, nesta ordem:
//  - atraso:    venceu (antes de hoje) e ainda tem saldo (pendente ou informada pela cliente e não conferida);
//  - a_enviar:  pendente, ainda não enviada e o envio já é devido (data programada pela condição comercial/pacote até
//               hoje; sem programação, assim que existe): é o que o indicador "A cobrar" conta;
//  - proximas:  pendente e vence dentro da janela (padrão 7 dias, Configurações da Prime), já enviada ou programada.
// Paga, cancelada, estornada ou sem saldo: nenhum grupo. Informada pela cliente e ainda no prazo: em conferência, fora.

export const GRUPOS_COBRANCA = { proximas: 'Próximas cobranças', a_enviar: 'Cobranças a enviar', atraso: 'Cobranças em atraso' };
const ABERTAS = ['pendente', 'informado_pelo_cliente'];

const somarDias = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Grupo da cobrança (ou null). datas em AAAA-MM-DD; enviadoEm é instante (qualquer valor = já enviada). */
export function grupoCobranca({ status, venceEm = null, envioEm = null, enviadoEm = null, saldoCentavos }, hoje, janelaDias = 7) {
  if (!ABERTAS.includes(status) || !(saldoCentavos > 0)) return null;
  if (venceEm && venceEm < hoje) return 'atraso';
  if (status !== 'pendente') return null;
  if (!enviadoEm && (!envioEm || envioEm <= hoje)) return 'a_enviar';
  if (venceEm && venceEm <= somarDias(hoje, janelaDias)) return 'proximas';
  return null;
}

/** Saldo de uma cobrança: valor menos o que já foi recebido parcialmente (nunca negativo). */
export const saldoCobranca = (valorCentavos, recebidos = []) => Math.max(valorCentavos - recebidos.reduce((s, r) => s + (r.valorCentavos || 0), 0), 0);

/**
 * Valida um recebimento parcial: inteiro positivo e no máximo o saldo. Devolve { quita } (true quando zera o saldo:
 * a cobrança vira paga pela baixa de sempre; antes disso continua aberta e NÃO libera diária).
 */
export function validarRecebimentoParcial(valorCentavos, saldo) {
  if (!Number.isInteger(valorCentavos) || valorCentavos <= 0) return { erro: 'Informe o valor recebido' };
  if (saldo <= 0) return { erro: 'Esta cobrança não tem saldo em aberto' };
  if (valorCentavos > saldo) return { erro: 'O valor recebido é maior que o saldo da cobrança' };
  return { quita: valorCentavos === saldo };
}
