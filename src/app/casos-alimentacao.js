// Adicional de alimentação no mock (demonstração): mesmas regras de supabase/migrations/20261212100000_adicional_alimentacao.sql
// (rodar_adicionais_alimentacao, confirmar_adicional_alimentacao, adicionais_alimentacao_lista, marcar_adicional_alimentacao,
// salvar_chave_pix_profissional). Diária cancelada depois de gerado: o pendente aparece como cancelado (o pago fica).
import { ErroNegocio } from '../domain/modelo.js';
import { alimentacaoAplicavel } from '../domain/alimentacao.js';

const TODOS = null;
const VIVAS = ['agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento', 'finalizado', 'avaliado'];
const exigirPrime = (s) => { if (s?.ator !== 'prime') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a Prime pode fazer isso'); };
const exigirAdmin = (s) => { exigirPrime(s); if (s.papel && s.papel !== 'prime_admin') throw new ErroNegocio('ATOR_SEM_PERMISSAO', 'Só a administração'); };

export function situacaoAdicional(x, atendimento) {
  // pendente de diária cancelada ou de profissional que saiu da diária: não é mais devido (igual aos gatilhos do banco)
  return x.situacao === 'pendente' && (atendimento?.status === 'cancelado' || atendimento?.diaristaId !== x.diaristaId) ? 'cancelado' : x.situacao;
}

export function criarCasosAlimentacao({ repo, agoraISO, gerarId }) {
  return {
    /** Rotina do início do dia (no homolog fica sem agendamento; aqui serve à demonstração e aos testes). */
    async gerarAdicionaisAlimentacao(data, { sessao } = {}) {
      exigirAdmin(sessao);
      return repo.transacao(TODOS, async (tx) => {
        const valor = (await tx.get('configPrime', 'prime'))?.valor?.alimentacaoValorCentavos ?? 2500;
        const existentes = await tx.todos('adicionaisAlimentacao');
        let n = 0;
        for (const a of (await tx.todos('atendimentos')).filter((y) => y.data === data && y.diaristaId && VIVAS.includes(y.status))) {
          const pe = await tx.get('pedidos', a.pedidoId); const c = pe && (await tx.get('clientes', pe.clienteId));
          if (!alimentacaoAplicavel({ duracaoMinutos: a.duracaoMinutos, marcacao: a.adicionalAlimentacao ?? null, regraPacote: pe?.pacote?.adicionalAlimentacao ?? null, regraCliente: c?.adicionalAlimentacao ?? null })) continue;
          if (existentes.some((x) => x.atendimentoId === a.id && (x.diaristaId === a.diaristaId || x.situacao === 'pago'))) continue; // um pagamento por diária
          await tx.put('adicionaisAlimentacao', { id: gerarId(), atendimentoId: a.id, diaristaId: a.diaristaId, data, valorCentavos: valor, situacao: 'pendente', geradoEm: agoraISO() }); n += 1;
        }
        return n;
      });
    },
    async confirmarAdicionalAlimentacao(id, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.transacao(TODOS, async (tx) => {
        const x = await tx.get('adicionaisAlimentacao', id);
        if (!x) throw new ErroNegocio('NAO_ENCONTRADO', 'Adicional não encontrado');
        const sit = situacaoAdicional(x, await tx.get('atendimentos', x.atendimentoId));
        if (sit === 'cancelado') throw new ErroNegocio('CONDICAO_NAO_ATENDIDA', 'A diária foi cancelada: este adicional não é devido.');
        if (sit === 'pendente') { x.situacao = 'pago'; x.pagoEm = agoraISO(); x.pagoPorNome = sessao.nome || 'Equipe'; await tx.put('adicionaisAlimentacao', x); }
        return { id: x.id, situacao: x.situacao, pagoEm: x.pagoEm || null };
      });
    },
    async adicionaisAlimentacaoLista(p = {}, { sessao } = {}) {
      exigirPrime(sessao);
      return repo.leitura(TODOS, async (tx) => {
        const [xs, dias, ats] = await Promise.all(['adicionaisAlimentacao', 'diaristas', 'atendimentos'].map((n) => tx.todos(n)));
        const D = Object.fromEntries(dias.map((d) => [d.id, d])); const A = Object.fromEntries(ats.map((a) => [a.id, a]));
        return xs.map((x) => ({ ...x, situacao: situacaoAdicional(x, A[x.atendimentoId]) }))
          .filter((x) => (!p.diarista || x.diaristaId === p.diarista) && (!p.de || x.data >= p.de) && (!p.ate || x.data <= p.ate) && (!p.situacao || x.situacao === p.situacao))
          .sort((a, b) => b.data.localeCompare(a.data) || String(D[a.diaristaId]?.nome).localeCompare(String(D[b.diaristaId]?.nome)))
          .map((x) => ({ id: x.id, tipo: 'Adicional de alimentação', diaristaId: x.diaristaId, profissional: D[x.diaristaId]?.nome || null, chavePix: D[x.diaristaId]?.chavePix || null,
            atendimentoId: x.atendimentoId, data: x.data, valorCentavos: x.valorCentavos, situacao: x.situacao, pagoEm: x.pagoEm || null, pagoPor: x.pagoPorNome || null, canceladoEm: x.canceladoEm || null }));
      });
    },
    async marcarAdicionalAlimentacao(alvo, id, valor, { sessao } = {}) {
      exigirPrime(sessao);
      const store = { diaria: 'atendimentos', cliente: 'clientes', pacote: 'pedidos' }[alvo];
      if (!store) throw new ErroNegocio('DADOS_INVALIDOS', 'Alvo inválido');
      return repo.transacao(TODOS, async (tx) => {
        const r = await tx.get(store, id);
        if (!r) throw new ErroNegocio('NAO_ENCONTRADO', 'Registro não encontrado');
        if (alvo === 'pacote') { const pac = { ...(r.pacote || {}) }; if (valor === null) delete pac.adicionalAlimentacao; else pac.adicionalAlimentacao = valor; await tx.put(store, { ...r, pacote: pac }); }
        else await tx.put(store, { ...r, adicionalAlimentacao: valor });
        return { ok: true };
      });
    },
    async salvarChavePixProfissional(id, chave, { sessao } = {}) {
      exigirAdmin(sessao);
      const v = String(chave ?? '').trim() || null;
      if (v && v.length > 77) throw new ErroNegocio('DADOS_INVALIDOS', 'Chave Pix muito longa');
      return repo.transacao(TODOS, async (tx) => {
        const d = await tx.get('diaristas', id);
        if (!d) throw new ErroNegocio('NAO_ENCONTRADO', 'Profissional não encontrada');
        await tx.put('diaristas', { ...d, chavePix: v });
        return { ok: true, chavePix: v };
      });
    },
  };
}
