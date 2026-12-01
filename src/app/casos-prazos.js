// Configurações da Prime > Prazos e valores no mock (demonstração): mesma regra e mesmo histórico de
// supabase/migrations/20261208100000_configuracoes_prime.sql (prazos_valores, salvar_prazo_valor, gatilho de histórico).
import { ErroNegocio } from '../domain/modelo.js';
import { PRAZOS_PADRAO, validarPrazoValor } from '../domain/prazos-valores.js';

const TODOS = null;
export const CFG_PRIME_PADRAO = { pacoteValidadeDias: 31, alimentacaoValorCentavos: 2500 };
const CFG_PACOTES_PADRAO = { renovacao: { automaticaLigada: false, somenteFicticio: true, antecedenciaDias: 5 }, cobrancaJanelaDias: 7 };

/** Uma linha por chave que mudou (de/para, quem, quando): o mesmo que o gatilho do banco grava. */
export async function registrarHistorico(tx, { base, antigo = {}, novo = {}, sessao, agoraISO, gerarId }) {
  const chaves = new Set([...Object.keys(antigo || {}), ...Object.keys(novo || {})]);
  for (const k of chaves) {
    if (JSON.stringify(antigo?.[k] ?? null) === JSON.stringify(novo?.[k] ?? null)) continue;
    await tx.put('configHistorico', { id: gerarId(), chave: `${base}.${k}`, de: antigo?.[k] ?? null, para: novo?.[k] ?? null, por: sessao?.nome || 'Sistema', em: agoraISO() });
  }
}

export async function prazosAtuais(tx) {
  const l = (await tx.get('configClientes', 'lgpd'))?.valor || { diasPrazo: 15, diasAviso: 3 };
  const pc = (await tx.get('configPacotes', 'pacotes'))?.valor || CFG_PACOTES_PADRAO;
  const cp = (await tx.get('configPrime', 'prime'))?.valor || CFG_PRIME_PADRAO;
  return { ...PRAZOS_PADRAO, 'lgpd.diasPrazo': l.diasPrazo, 'lgpd.diasAviso': l.diasAviso, 'lgpd.porTipo.acesso': l.porTipo?.acesso ?? null, 'lgpd.porTipo.exclusao': l.porTipo?.exclusao ?? null,
    cobrancaJanelaDias: pc.cobrancaJanelaDias, renovacaoAutomatica: !!pc.renovacao?.automaticaLigada, pacoteValidadeDias: cp.pacoteValidadeDias, alimentacaoValorCentavos: cp.alimentacaoValorCentavos };
}

export function criarCasosPrazos({ repo, agoraISO, gerarId }) {
  const exigirPrime = (s) => { if (s?.ator !== 'prime') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a Prime pode fazer isso'); };
  return {
    async prazosValores({ sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => ({
        valores: await prazosAtuais(tx),
        historico: (await tx.todos('configHistorico')).sort((a, b) => b.em.localeCompare(a.em)).slice(0, 100).map(({ chave, de, para, por, em }) => ({ chave, de, para, por, em })),
      }));
    },
    async salvarPrazoValor(chave, valor, { sessao } = {}) {
      exigirPrime(sessao);
      if (sessao.papel !== 'prime_admin') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a administração muda os prazos e valores');
      await repo.transacao(TODOS, async (tx) => {
        const v = validarPrazoValor(chave, valor, await prazosAtuais(tx));
        const ctx = { sessao, agoraISO, gerarId };
        if (chave.startsWith('lgpd.')) {
          const antigo = (await tx.get('configClientes', 'lgpd'))?.valor || { diasPrazo: 15, diasAviso: 3 };
          const novo = structuredClone(antigo);
          if (chave.startsWith('lgpd.porTipo.')) { const t = chave.split('.')[2]; novo.porTipo = { ...(novo.porTipo || {}) }; if (v === null) delete novo.porTipo[t]; else novo.porTipo[t] = v; } else novo[chave.split('.')[1]] = v;
          await tx.put('configClientes', { chave: 'lgpd', valor: novo, atualizadoEm: agoraISO() });
          await registrarHistorico(tx, { base: 'config_clientes.lgpd', antigo, novo, ...ctx });
        } else if (chave === 'cobrancaJanelaDias' || chave === 'renovacaoAutomatica') {
          const antigo = (await tx.get('configPacotes', 'pacotes'))?.valor || CFG_PACOTES_PADRAO;
          const novo = structuredClone(antigo);
          if (chave === 'cobrancaJanelaDias') novo.cobrancaJanelaDias = v; else novo.renovacao.automaticaLigada = v;
          await tx.put('configPacotes', { chave: 'pacotes', valor: novo });
          await registrarHistorico(tx, { base: 'config_pacotes', antigo, novo, ...ctx });
        } else {
          const antigo = (await tx.get('configPrime', 'prime'))?.valor || CFG_PRIME_PADRAO;
          const novo = { ...antigo, [chave]: v };
          await tx.put('configPrime', { chave: 'prime', valor: novo });
          await registrarHistorico(tx, { base: 'config_prime', antigo, novo, ...ctx });
        }
      });
      return this.prazosValores({ sessao });
    },
  };
}
