// Ícones das páginas do site e do agendamento: os mesmos do conjunto único (src/ui/ds/icones.js, Lucide).
// Markup constante, decorativo (aria-hidden): o texto ao lado dá o significado.
import { iconeHTML } from './ds/icones.js';

export const ICONE_PESSOA = iconeHTML('pessoa');
export const ICONE_CHECK = iconeHTML('check', { tamanho: 16 });
export const ICONE_CASA = iconeHTML('casa', { tamanho: 24 });
export const ICONE_PREDIO = iconeHTML('predio', { tamanho: 24 });
export const ICONE_LAMPADA = iconeHTML('lampada');
export const ICONE_MENOS = iconeHTML('menos');
export const ICONE_MAIS = iconeHTML('mais_sinal');
export const ICONE_ANTERIOR = iconeHTML('esquerda');
export const ICONE_PROXIMO = iconeHTML('direita');
export const ICONE_FECHAR = iconeHTML('fechar');
// rodada visual fiel (03/12/2026): ícone de cada serviço nos cartões da etapa 1 e o (i) da nota, como nas imagens da cliente
export const ICONE_SERVICO_AG = { residencial: iconeHTML('vassoura', { tamanho: 28 }), empresarial: iconeHTML('predio', { tamanho: 28 }), condominial: iconeHTML('predio', { tamanho: 28 }),
  pre_pos_mudanca: iconeHTML('caixa', { tamanho: 28 }), pre_pos_evento: iconeHTML('calendario_ok', { tamanho: 28 }), passadoria: iconeHTML('ferro', { tamanho: 28 }) };
export const ICONE_INFO = iconeHTML('info');
// ícone do título de cada etapa (layout-2b, 3, 4, 6): pessoa, alfinete, casa, calendário, prancheta
export const ICONE_PASSO = { identificacao: iconeHTML('pessoa', { tamanho: 26 }), cadastro: iconeHTML('pessoa', { tamanho: 26 }), endereco: iconeHTML('local', { tamanho: 26 }),
  local: iconeHTML('casa', { tamanho: 26 }), modalidade: iconeHTML('pacote', { tamanho: 26 }), datas: iconeHTML('calendario', { tamanho: 26 }),
  configuracao: iconeHTML('calendario_ok', { tamanho: 26 }), revisao: iconeHTML('prancheta', { tamanho: 26 }) };
