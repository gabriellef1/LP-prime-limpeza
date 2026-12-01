// Configurações da Prime > Prazos e valores (rodada 30/11/2026, item 11): os prazos e valores configuráveis num lugar só.
// Cada valor mora onde a regra que o usa já lê (config_clientes.lgpd, config_pacotes, config_prime); a validação é esta,
// igual à de privado.v_prazo_valor no banco (paridade em testa-prazos-valores-homolog). Valores padrão conforme a Isa.
import { ErroNegocio } from './modelo.js';

export const TIPOS_LGPD = { acesso: 'Acesso aos dados', exclusao: 'Exclusão dos dados' };

export const PRAZOS_PADRAO = Object.freeze({
  'lgpd.diasPrazo': 15, 'lgpd.diasAviso': 3, 'lgpd.porTipo.acesso': null, 'lgpd.porTipo.exclusao': null,
  cobrancaJanelaDias: 7, pacoteValidadeDias: 31, alimentacaoValorCentavos: 2500, renovacaoAutomatica: false,
});

/** Itens na ordem da tela: [chave, rótulo, tipo, mínimo, máximo]. tipo: dias | dias_opcional | centavos | chave. */
export const ITENS_PRAZOS = [
  ['lgpd.diasPrazo', 'Pedidos de dados (LGPD): prazo de atendimento (dias corridos)', 'dias', 1, 90],
  ['lgpd.diasAviso', 'Pedidos de dados (LGPD): aviso antes do vencimento (dias)', 'dias', 0, 30],
  ['lgpd.porTipo.acesso', `Prazo para "${TIPOS_LGPD.acesso}" (vazio: usa o prazo geral)`, 'dias_opcional', 1, 90],
  ['lgpd.porTipo.exclusao', `Prazo para "${TIPOS_LGPD.exclusao}" (vazio: usa o prazo geral)`, 'dias_opcional', 1, 90],
  ['cobrancaJanelaDias', 'Pacotes: janela das próximas cobranças (dias)', 'dias', 0, 30],
  ['pacoteValidadeDias', 'Pacotes: validade a partir da primeira diária (dias corridos)', 'dias', 1, 120],
  ['alimentacaoValorCentavos', 'Adicional de alimentação por profissional (diárias de 6h e 8h)', 'centavos', 0, 100000],
  ['renovacaoAutomatica', 'Renovação automática dos pacotes', 'chave', null, null],
];
const POR_CHAVE = Object.fromEntries(ITENS_PRAZOS.map((i) => [i[0], i]));

const inteiro = (v) => typeof v === 'number' && Number.isInteger(v);

/** Valida um valor contra os atuais (o aviso tem que ser menor que todo prazo). Devolve o valor normalizado ou lança. */
export function validarPrazoValor(chave, valor, atuais = PRAZOS_PADRAO) {
  const item = POR_CHAVE[chave];
  if (!item) throw new ErroNegocio('DADOS_INVALIDOS', 'Configuração inválida');
  const [, , tipo, min, max] = item;
  if (tipo === 'chave') {
    if (typeof valor !== 'boolean') throw new ErroNegocio('DADOS_INVALIDOS', 'Ligada ou desligada');
    return valor;
  }
  if (tipo === 'dias_opcional' && valor === null) return null;
  if (!inteiro(valor) || valor < min || valor > max) throw new ErroNegocio('DADOS_INVALIDOS', `Use um número inteiro de ${min} a ${max}`);
  const v = { ...PRAZOS_PADRAO, ...atuais, [chave]: valor };
  const prazos = [v['lgpd.diasPrazo'], v['lgpd.porTipo.acesso'], v['lgpd.porTipo.exclusao']].filter((x) => x !== null && x !== undefined);
  if (chave.startsWith('lgpd.') && prazos.some((p) => v['lgpd.diasAviso'] >= p)) throw new ErroNegocio('DADOS_INVALIDOS', 'O aviso tem que vir antes do vencimento: menor que todos os prazos');
  return valor;
}

/** Prazo (dias) de um pedido de dados, pelo tipo: o específico, se houver; senão o geral. */
export function prazoLgpd(tipo, cfg = PRAZOS_PADRAO) {
  const especifico = cfg[`lgpd.porTipo.${tipo}`];
  return especifico ?? cfg['lgpd.diasPrazo'];
}
