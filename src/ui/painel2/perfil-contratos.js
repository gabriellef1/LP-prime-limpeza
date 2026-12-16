// Abas Contratos (seção 12) e Reclamações (seção 13) do perfil da cliente. Contratos e Aceites: um Termo por
// contratação, contratos personalizados (sem editor), evidências do aceite. Reclamações: registro interno com recebimento
// separado do registro, prazo da reclamação, situação, resultado e resolução independentes, detalhamento em seções.
import { el, trocar } from '../dom.js';
import { url } from '../../config/app.js';
import { api } from '../../services/api.js';
import { mensagemErro } from '../acoes.js';
import { formatarData, formatarInstante } from '../../domain/calendario.js';
import { SERVICOS_AGENDAMENTO as SERVICOS } from '../../config/agendamento.js';
import { prazoReclamacao, MOTIVOS_RECLAMACAO, RESULTADOS, RESOLUCOES } from '../../domain/reclamacoes.js';
import { icone } from './icones.js';
import { botao, esqueleto, modal, erroBloco, fotoUrl } from './componentes.js';
import { paginacao, seletor, tabela, menuAcoes } from './clientes.js';
import { linkDeAceite } from './agendar-interno.js';
import { blocoAnexos } from './anexos.js';

const nomeServ = (s) => SERVICOS[s]?.titulo || (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : '—');
const horas = (min) => (min ? `${Math.round(min / 6) / 10}h`.replace('.', ',') : '');
const iniciais = (n) => String(n || '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
const SIT_C = { aceito: ['Aceito', 'selo-sucesso'], pendente: ['Pendente', 'selo-atencao'], enviado: ['Enviado, aguardando aceite', 'selo-info'], cancelado: ['Cancelado', ''], substituido: ['Substituído', ''] };
const SIT_R = { aberto: ['Em aberto', 'selo-atencao'], em_analise: ['Em análise', 'selo-info'], encerrada: ['Encerrada', ''] };
const ORIGEM_R = { portal: 'Portal', interno: 'Interno', retorno: 'Retorno' };
const campo = (r, i) => el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: r }), i]);
const erroP = () => el('p', { class: 'p-erro', role: 'alert', hidden: true });

// ======================================================================= Contratos e Aceites (12)
export async function contratosDaCliente(alvo, clienteId, ctx) {
  const admin = ctx.sessao?.papel === 'prime_admin';
  const est = { situacao: '', tipo: '', pagina: 1 };
  async function carregar() {
    trocar(alvo, esqueleto(5));
    let r;
    try { r = await api.contratosLista(clienteId, { situacao: est.situacao, tipo: est.tipo, pagina: est.pagina }); } catch (e) { trocar(alvo, erroBloco(e, carregar)); return; }
    const c = r.contagem;
    const chip = (grupo, k, t, n) => { const b = el('button', { type: 'button', class: 'pf-chip', 'aria-pressed': String(est[grupo] === k) }, [`${t} (${n})`]); b.addEventListener('click', () => { est[grupo] = k; est.pagina = 1; carregar(); }); return b; };
    const linhas = r.itens.map((x) => {
      const [st, sc] = SIT_C[x.situacao] || ['—', ''];
      return el('tr', { class: 'p-lin', dataset: { contrato: x.id, situacao: x.situacao } }, [
        el('td', {}, [el('b', { text: x.titulo }), el('small', { class: 'cl-ident p-sec', text: x.tipo === 'termo' ? `Versão ${x.versao || '—'}` : `Contrato personalizado${x.relacao === 'substitui' ? ', substitui o termo padrão' : ', complementa o termo'}${x.vigencia_inicio ? ` · vigência ${formatarData(x.vigencia_inicio)}${x.vigencia_fim ? ` a ${formatarData(x.vigencia_fim)}` : ''}` : ''}` })]),
        el('td', {}, [x.pedido_id ? el('a', { class: 'p-link', href: x.vinculo?.startsWith('PCT') ? url('painel/', { tela: 'pacotes', pacote: x.pedido_id }) : url('painel/', { tela: 'solicitacoes', estado: 'todas', pedido: x.pedido_id }), text: x.vinculo }) : el('span', { class: 'p-sec', text: 'Cliente' })]),
        el('td', { text: x.origem === 'autoagendamento' ? 'Autoagendamento' : 'Interno (Prime)' }),
        el('td', { text: x.enviado_em ? formatarInstante(x.enviado_em) : '—' }),
        el('td', { text: x.aceito_em ? formatarInstante(x.aceito_em) : '—' }),
        el('td', {}, [el('span', { class: `selo ${sc}`, text: st })]),
        el('td', {}, [menuAcoes(x.titulo, [
          x.aceito_em ? ['Consultar evidências', () => evidencias(x)] : null,
          x.tipo === 'termo' ? ['Visualizar termo', () => { window.open(url('condicoes/'), '_blank', 'noopener'); }] : null,
          x.tipo === 'personalizado' ? ['PDF do contrato', () => modal({ titulo: `PDF: ${x.titulo}`, corpo: blocoAnexos({ contexto: 'contrato', refId: x.id, aceita: 'pdf', podeEnviar: admin, rotulo: 'Anexar PDF', max: 3 }) })] : null,
          x.tipo === 'personalizado' && ['pendente', 'enviado'].includes(x.situacao) ? ['Registrar envio', () => acaoContrato(x, 'registrar_envio')] : null,
          x.tipo === 'personalizado' && ['pendente', 'enviado'].includes(x.situacao) && admin ? ['Registrar aceite formalizado fora do sistema', () => aceiteExterno(x)] : null,
          x.tipo === 'personalizado' && ['pendente', 'enviado'].includes(x.situacao) && admin ? ['Cancelar', () => acaoContrato(x, 'cancelar')] : null,
          x.tipo === 'termo' && x.situacao === 'pendente' ? [x.enviado_em ? 'Reenviar link de aceite' : 'Gerar link de aceite', () => linkDeAceite(x.pedido_id, ctx.telefone, carregar)] : null,
        ])]),
      ]);
    });
    trocar(alvo, el('section', { class: 'p-bloco p-bloco-solto u-col' }, [
      el('div', { class: 'u-entre pf-tit-sub' }, [el('h2', {}, [icone('documento'), el('span', {}, ['Contratos e Aceites', el('small', { class: 'p-sec', text: 'Gestão do termo de contratação e de contratos personalizados da cliente.' })])]), admin ? botao('+ Contrato personalizado', { tom: 'primario', aoClicar: () => novoContrato() }) : null]),
      el('div', { class: 'pc-barra-linha' }, [
        el('div', { class: 'u-fila', role: 'group', 'aria-label': 'Situação' }, [chip('situacao', '', 'Todos', c.todos), chip('situacao', 'aceitos', 'Aceitos', c.aceitos), chip('situacao', 'pendentes', 'Pendentes', c.pendentes)]),
        el('div', { class: 'u-fila', role: 'group', 'aria-label': 'Tipo' }, [chip('tipo', '', 'Todos', c.todos), chip('tipo', 'termo', 'Termos de Contratação', c.termos), chip('tipo', 'personalizado', 'Contratos personalizados', c.personalizados)])]),
      tabela(['Documento', 'Vínculo/Contratação', 'Origem', 'Envio', 'Aceite', 'Situação', 'Ações'], linhas, { rotulo: 'Contratos e aceites', vazioTexto: 'Nenhum documento com esses filtros.' }),
      r.total ? paginacao({ total: r.total, pagina: est.pagina, limite: 15, rotulo: 'documentos', aoMudar: (m) => { est.pagina = m.pagina || 1; carregar(); } }) : null,
    ]));
  }
  async function evidencias(x) {
    let e;
    try { e = await api.evidenciasAceite(x.id); } catch (er) { modal({ titulo: 'Evidências', corpo: el('p', { text: mensagemErro(er) }) }); return; }
    const pares = e.tipo === 'termo' ? [['Aceito em', formatarInstante(e.aceitoEm)], ['Nome', e.nome], ['Documento', e.documento], ['Termo de Contratação', `versão ${e.versaoCondicoes}`], ['Termos de uso e privacidade', `versão ${e.versaoTermosUso}`],
      ['Código do aceite (hash)', e.hash], ['Navegador', e.navegador || '—'], ['IP aproximado', e.ipAproximado || '—']]
      : [['Aceito em', e.aceitoEm ? formatarInstante(e.aceitoEm) : '—'], ['Forma', e.evidencias?.forma === 'externa' ? 'Formalizado fora do sistema' : '—'], ['Evidência', e.evidencias?.descricao || '—'], ['Registrado por', e.evidencias?.registradoPor || '—']];
    modal({ titulo: `Evidências: ${x.titulo}`, corpo: el('dl', { class: 'p-numeros' }, pares.map(([k, v]) => el('div', {}, [el('dt', { text: k }), el('dd', { class: 'ct-quebra', text: String(v ?? '—') })]))) });
  }
  function acaoContrato(x, acao) {
    const canal = el('select', {}, [['whatsapp', 'WhatsApp'], ['email', 'E-mail'], ['outro', 'Outro']].map(([v, t]) => el('option', { value: v, text: t })));
    const mot = el('input', { maxlength: '300' }); const erro = erroP();
    modal({ titulo: acao === 'cancelar' ? 'Cancelar contrato' : 'Registrar envio', corpo: el('div', { class: 'u-col' }, [acao === 'cancelar' ? campo('Motivo', mot) : campo('Canal', canal), erro]),
      botoes: (fechar) => [botao('Voltar', { aoClicar: () => fechar() }), botao(acao === 'cancelar' ? 'Cancelar contrato' : 'Registrar envio', { tom: acao === 'cancelar' ? 'perigo' : 'primario', aoClicar: async () => {
        try { await api.acaoContratoPersonalizado(x.id, { acao, canal: canal.value, motivo: mot.value }, { chave: crypto.randomUUID() }); fechar(); carregar(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
      } })] });
  }
  function aceiteExterno(x) {
    const ev = el('textarea', { rows: '3', maxlength: '500', placeholder: 'Ex.: contrato assinado em papel e digitalizado, recebido por e-mail em 02/12.' }); const quando = el('input', { type: 'datetime-local' }); const erro = erroP();
    modal({ titulo: 'Registrar aceite formalizado fora do sistema', corpo: el('div', { class: 'u-col' }, [campo('Como foi formalizado', ev), campo('Data e hora do aceite', quando), erro]),
      botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Registrar aceite', { tom: 'primario', aoClicar: async () => {
        try { await api.acaoContratoPersonalizado(x.id, { acao: 'registrar_aceite_externo', evidencia: ev.value, aceitoEm: quando.value ? new Date(quando.value).toISOString() : '' }, { chave: crypto.randomUUID() }); fechar(); carregar(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
      } })] });
  }
  async function novoContrato() {
    let peds = [];
    try { peds = (await api.contratosLista(clienteId, { tipo: 'termo', tamanho: 50 })).itens; } catch { peds = []; }
    const titulo = el('input', { maxlength: '120' }); const vinc = el('select', {}, [el('option', { value: '', text: 'Sem vínculo (cliente)' }), ...peds.map((x) => el('option', { value: x.pedido_id, text: x.vinculo }))]);
    const rel = el('select', {}, [['complementa', 'Complementa o termo padrão'], ['substitui', 'Substitui o termo padrão']].map(([v, t]) => el('option', { value: v, text: t })));
    const vi = el('input', { type: 'date' }); const vf = el('input', { type: 'date' }); const obs = el('textarea', { rows: '2', maxlength: '1000' }); const erro = erroP();
    modal({ titulo: '+ Contrato personalizado', corpo: el('div', { class: 'u-col' }, [campo('Título', titulo), campo('Vínculo', vinc), campo('Relação com o termo padrão', rel), campo('Vigência: início', vi), campo('Vigência: fim', vf), campo('Observações', obs),
      el('p', { class: 'p-sec', text: 'Para situações excepcionais. O PDF do contrato fica com a equipe até o envio de arquivos ficar disponível.' }), erro]),
    botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Criar contrato', { tom: 'primario', aoClicar: async () => {
      try { await api.salvarContratoPersonalizado(clienteId, { titulo: titulo.value, pedidoId: vinc.value, relacao: rel.value, vigenciaInicio: vi.value, vigenciaFim: vf.value, observacoes: obs.value }, { chave: crypto.randomUUID() }); fechar(); carregar(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
    } })] });
  }
  await carregar();
}

// ======================================================================= Reclamações (13)
export async function reclamacoesDaCliente(alvo, clienteId, ctx) {
  const est = { situacao: '', pagina: 1, f: {} };
  let atendimentos = [];
  async function carregar() {
    trocar(alvo, esqueleto(5));
    let r;
    try { r = await api.reclamacoesLista(clienteId, { ...est.f, situacao: est.situacao, pagina: est.pagina }); } catch (e) { trocar(alvo, erroBloco(e, carregar)); return; }
    atendimentos = r.atendimentos;
    const c = r.contagem;
    const chip = (k, t, n) => { const b = el('button', { type: 'button', class: 'pf-chip', 'aria-pressed': String(est.situacao === k) }, [`${t} (${n})`]); b.addEventListener('click', () => { est.situacao = k; est.pagina = 1; carregar(); }); return b; };
    const linhas = r.itens.map((x) => {
      const [st, sc] = SIT_R[x.situacao] || ['—', ''];
      const a = x.atendimento;
      const prazo = prazoReclamacao(x.recebidoEm, a ? { data: a.data, horaInicio: a.horaInicio, duracaoMinutos: a.duracaoMinutos, liberadaEm: a.liberadaEm } : null);
      return el('tr', { class: 'p-lin', dataset: { reclamacao: x.id, situacao: x.situacao } }, [
        el('td', {}, [el('b', { text: formatarInstante(x.recebidoEm) })]),
        el('td', {}, a ? [el('span', { text: `${formatarData(a.data)} · ${nomeServ(a.servico)}${a.duracaoMinutos ? ` (${horas(a.duracaoMinutos)})` : ''}` }), a.pacote ? el('small', { class: 'cl-ident p-sec', text: a.pacote }) : null] : [el('span', { class: 'p-sec', text: '—' })]),
        el('td', {}, [el('span', { text: MOTIVOS_RECLAMACAO[x.motivo] || x.motivo }), x.fotos ? el('small', { class: 'cl-ident p-sec' }, [icone('foto', { pequeno: true }), ` ${x.fotos}`]) : null]),
        el('td', {}, x.profissionais.length ? x.profissionais.map((d) => el('span', { class: 'pf-prof' }, [d.foto ? el('img', { class: 'pf-mini pf-foto', src: fotoUrl(d.foto), alt: '', width: '28', height: '28' }) : el('span', { class: 'pf-mini', 'aria-hidden': 'true', text: iniciais(d.nome) }), ` ${d.nome}`])) : [el('span', { class: 'p-sec', text: '—' })]),
        el('td', { text: ORIGEM_R[x.origem] || x.origem }),
        el('td', {}, [el('span', { class: `selo ${sc} rc-situ`, text: st }), x.situacao === 'encerrada' ? el('small', { class: 'cl-ident p-sec', text: `${RESULTADOS[x.resultado] || '—'} · ${RESOLUCOES[x.resolucao] || '—'}` }) : null]),
        // perfil-7: prazo em pílula (verde dentro, vermelho fora) com o detalhe embaixo
        el('td', {}, [(() => { const [cab, ...resto] = prazo.texto.split(': '); const dentro = /^(Dentro|Antes|Após a liberação)/.test(prazo.texto); return el('span', { class: 'rc-prazo' }, [
          el('span', { class: `rc-prazo-selo ${dentro ? 'rc-dentro' : prazo.codigo === 'a_verificar' ? '' : 'rc-fora'}` }, [icone(dentro ? 'ok' : 'relogio', { pequeno: true }), ` ${resto.length ? cab : prazo.texto}`]), resto.length ? el('small', { class: 'p-sec', text: resto.join(': ') }) : null]); })()]),
        el('td', {}, [botao('Ver', { ic: 'olho', aoClicar: () => detalhe(x, prazo) })]),
      ]);
    });
    trocar(alvo, el('section', { class: 'p-bloco p-bloco-solto u-col' }, [
      el('div', { class: 'u-entre pf-tit-sub' }, [el('h2', {}, [icone('aviso'), el('span', {}, ['Reclamações', el('small', { class: 'p-sec', text: 'Registro, acompanhamento e resolução das reclamações da cliente.' })])]), botao('+ Registrar reclamação', { tom: 'primario', aoClicar: () => registrar() })]),
      el('div', { class: 'pc-barra-linha' }, [el('div', { class: 'u-fila', role: 'group', 'aria-label': 'Situação' }, [chip('', 'Todas', c.todas), chip('aberto', 'Em aberto', c.aberto), chip('em_analise', 'Em análise', c.em_analise), chip('encerrada', 'Encerradas', c.encerrada)]),
        el('div', { class: 'u-fila' }, [seletor('Motivo', est.f.motivo, Object.entries(MOTIVOS_RECLAMACAO), (v) => { est.f.motivo = v || undefined; carregar(); }), seletor('Origem', est.f.origem, Object.entries(ORIGEM_R), (v) => { est.f.origem = v || undefined; carregar(); }),
          seletor('Resultado', est.f.resultado, Object.entries(RESULTADOS), (v) => { est.f.resultado = v || undefined; carregar(); })])]),
      tabela(['Registro', 'Atendimento', 'Motivo', 'Profissional', 'Origem', 'Situação', 'Prazo da reclamação', 'Ações'], linhas, { rotulo: 'Reclamações da cliente', vazioTexto: 'Nenhuma reclamação.' }),
      r.total ? paginacao({ total: r.total, pagina: est.pagina, limite: 15, rotulo: 'reclamações', aoMudar: (m) => { est.pagina = m.pagina || 1; carregar(); } }) : null,
    ]));
  }
  function registrar() {
    const at = el('select', {}, [el('option', { value: '', text: 'Escolha o atendimento' }), ...atendimentos.map((a) => el('option', { value: a.id, text: `${formatarData(a.data)} · ${nomeServ(a.servico)}${a.profissional ? ` · ${a.profissional}` : ''}` }))]);
    const mot = el('select', {}, [el('option', { value: '', text: 'Motivo' }), ...Object.entries(MOTIVOS_RECLAMACAO).map(([v, t]) => el('option', { value: v, text: t }))]);
    const desc = el('textarea', { rows: '4', maxlength: '1000' }); const canal = el('select', {}, [['whatsapp', 'WhatsApp'], ['telefone', 'Telefone'], ['email', 'E-mail'], ['presencial', 'Presencial'], ['outro', 'Outro']].map(([v, t]) => el('option', { value: v, text: t })));
    const origem = el('select', {}, [['interno', 'Recebida pela equipe'], ['retorno', 'Formalizada após retorno negativo']].map(([v, t]) => el('option', { value: v, text: t })));
    const rec = el('input', { type: 'datetime-local' }); const erro = erroP();
    modal({ titulo: '+ Registrar reclamação', corpo: el('div', { class: 'u-col' }, [campo('Atendimento', at), campo('Motivo', mot), campo('Relato', desc), campo('Canal', canal), campo('Origem', origem),
      campo('Recebida em (data e hora em que a cliente reclamou)', rec), el('p', { class: 'p-sec', text: 'O registro no sistema fica com a data e a hora de agora. Nada financeiro acontece sozinho.' }), erro]),
    botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Registrar', { tom: 'primario', aoClicar: async () => {
      try { await api.registrarReclamacao(clienteId, { atendimentoId: at.value, motivo: mot.value, descricao: desc.value, canal: canal.value, origem: origem.value, recebidoEm: rec.value ? new Date(rec.value).toISOString() : '' }, { chave: crypto.randomUUID() }); fechar(); carregar(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
    } })] });
  }
  function detalhe(x, prazo) {
    const a = x.atendimento;
    const sec = (t, filhos) => el('section', { class: 'rc-sec' }, [el('h3', { text: t }), ...filhos]);
    const txt = (v) => el('p', { class: 'ct-quebra', text: v || '—' });
    const acao = (rot, dados, depois) => botao(rot, { acao: (k) => api.acaoReclamacao(x.id, dados(), { chave: k }), sucesso: 'Registrado.', aoSucesso: depois });
    let fecharM = () => {};
    const novoTexto = (titulo, chaveAcao) => {
      fecharM();
      const t = el('textarea', { rows: '4', maxlength: '2000' }); const erro = erroP();
      modal({ titulo, corpo: el('div', { class: 'u-col' }, [t, erro]), botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Salvar', { tom: 'primario', aoClicar: async () => {
        try { await api.acaoReclamacao(x.id, { acao: chaveAcao, texto: t.value }, { chave: crypto.randomUUID() }); fechar(); carregar(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
      } })] });
    };
    const encerrar = () => {
      fecharM();
      const res = el('select', {}, [el('option', { value: '', text: 'Resultado' }), ...Object.entries(RESULTADOS).map(([v, t]) => el('option', { value: v, text: t }))]);
      const sol = el('select', {}, [el('option', { value: '', text: 'Resolução' }), ...Object.entries(RESOLUCOES).map(([v, t]) => el('option', { value: v, text: t }))]);
      const conc = el('textarea', { rows: '2', maxlength: '2000' }); const resp = el('textarea', { rows: '3', maxlength: '2000' }); const erro = erroP();
      modal({ titulo: 'Encerrar reclamação', corpo: el('div', { class: 'u-col' }, [campo('Resultado', res), campo('Resolução', sol), campo('Conclusão interna (só a Prime vê)', conc), campo('Resposta oficial para a cliente', resp),
        el('p', { class: 'p-sec', text: 'Encerrar não é o mesmo que resolver. Ajuste, crédito ou estorno, se houver, é lançado no Financeiro da cliente (nada é automático).' }), erro]),
      botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Encerrar', { tom: 'primario', aoClicar: async () => {
        try { await api.acaoReclamacao(x.id, { acao: 'encerrar', resultado: res.value, resolucao: sol.value, conclusao: conc.value, respostaOficial: resp.value }, { chave: crypto.randomUUID() }); fechar(); carregar(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
      } })] });
    };
    const aberta = x.situacao !== 'encerrada';
    fecharM = modal({ titulo: `Reclamação: ${MOTIVOS_RECLAMACAO[x.motivo] || x.motivo}`, corpo: el('div', { class: 'u-col rc-det' }, [
      sec('Identificação', [el('dl', { class: 'p-numeros' }, [['Atendimento', a ? `${formatarData(a.data)} · ${nomeServ(a.servico)}${a.horaInicio ? ` · ${a.horaInicio}` : ''}${a.duracaoMinutos ? ` (${horas(a.duracaoMinutos)})` : ''}` : '—'], ['Imóvel', a?.imovel || '—'],
        ['Profissionais', x.profissionais.map((d) => d.nome).join(', ') || '—'], ['Origem', `${ORIGEM_R[x.origem]}${x.canal ? ` (${x.canal})` : ''}`], ['Recebida em', formatarInstante(x.recebidoEm)], ['Registrada em', `${formatarInstante(x.registradoEm)}${x.registradoPorNome ? ` por ${x.registradoPorNome}` : ''}`],
        ['Prazo da reclamação', prazo.texto], ['Gravidade', x.gravidade || 'Não classificada']].map(([k, v]) => el('div', {}, [el('dt', { text: k }), el('dd', { text: v })])))]),
      sec('Relato', [txt(x.descricao), ...(x.notasInternas || []).filter((n) => n.acao === 'complemento').map((n) => el('p', { class: 'p-sec ct-quebra', text: `Complemento (${formatarInstante(n.em)}): ${n.texto}` }))]),
      sec('Evidências', [blocoAnexos({ contexto: 'reclamacao', refId: x.id, aceita: 'foto', rotulo: 'Anexar fotos (até 5, evidência interna)' }), x.fotoAntiga ? el('p', { class: 'p-sec', text: 'Há também a foto enviada pelo portal antes do novo envio (abrir pela tela de Ocorrências).' }) : null]),
      sec('Manifestação da profissional', [txt(x.manifestacaoProfissional)]),
      sec('Apuração interna', [txt(x.apuracao)]),
      sec('Tratativas', [(x.notasInternas || []).filter((n) => n.acao === 'tratativa').length ? el('ul', { class: 'p-lista' }, x.notasInternas.filter((n) => n.acao === 'tratativa').map((n) => el('li', { text: `${formatarInstante(n.em)} · ${n.por}: ${n.texto}` }))) : txt(null)]),
      sec('Encerramento', [x.situacao === 'encerrada' ? el('p', { text: `${RESULTADOS[x.resultado]} · ${RESOLUCOES[x.resolucao]} · ${x.encerradoEm ? formatarInstante(x.encerradoEm) : ''}` }) : txt('Em andamento.'),
        x.conclusaoInterna ? el('p', { class: 'p-sec ct-quebra', text: `Conclusão interna: ${x.conclusaoInterna}` }) : null, x.respostaOficial ? el('p', { class: 'ct-quebra', text: `Resposta oficial: ${x.respostaOficial}` }) : null]),
    ]), botoes: (fechar) => [
      botao('Fechar', { aoClicar: () => fechar() }),
      aberta && x.situacao === 'aberto' ? acao('Colocar em análise', () => ({ acao: 'analisar' }), () => { fechar(); carregar(); }) : null,
      aberta ? botao('Manifestação da profissional', { aoClicar: () => novoTexto('Manifestação da profissional', 'manifestacao') }) : null,
      aberta ? botao('Apuração', { aoClicar: () => novoTexto('Apuração interna', 'apuracao') }) : null,
      aberta ? botao('Tratativa', { aoClicar: () => novoTexto('Nova tratativa', 'tratativa') }) : null,
      botao('Complemento', { aoClicar: () => novoTexto('Complemento do relato', 'complemento') }),
      aberta ? botao('Encerrar', { tom: 'primario', aoClicar: () => encerrar() }) : null,
      el('a', { class: 'btn btn-p btn-secundario', href: url('painel/', { tela: 'clientes', cliente: clienteId, sec: 'financeiro' }) }, ['Ajuste no Financeiro']),
    ].filter(Boolean) });
  }
  await carregar();
}
