-- Rodada 30/11/2026: correções da revisão do GPT nas regras de negócio. ADITIVA (funções novas e redefinidas, gatilhos).
-- 1 (alta) cobrança reduzida (ex.: diária cancelada) abaixo do que já foi recebido parcialmente: em vez de saldo
--   negativo, a cobrança é quitada pela regra de sempre (libera as diárias que ela cobre) e o excedente vira crédito
--   da cliente (lançamento financeiro "crédito", a favor da cliente).
-- 2 (média) pacote faturado sem NF registrada: a cobrança não entra em "A enviar" (o envio só depois da NF).
-- 3 (média) âncora da validade preenchida nos pacotes que já existiam (a menor data de diária, inclusive canceladas):
--   remarcar ou cancelar a primeira diária não estende a validade.
-- 4 (alta) adicional de alimentação: troca de profissional cancela o pendente da anterior; não gera outro pra uma
--   diária que já teve adicional pago; a confirmação reconfere diária e profissional atuais.

create or replace function privado.grupo_cobranca_nf(p_aguarda_nf boolean, p_status text, p_vence date, p_envio date, p_enviado timestamptz, p_saldo bigint, p_hoje date, p_janela int) returns text
language sql immutable set search_path = '' as $$
  select case when g = 'a_enviar' and coalesce(p_aguarda_nf, false) then null else g end
    from (select privado.grupo_cobranca(p_status, p_vence, p_envio, p_enviado, p_saldo, p_hoje, p_janela) g) x
$$;

/** Quita uma cobrança cujo valor ficou menor ou igual ao recebido parcialmente (sistema), igual à baixa de sempre. */
create or replace function privado.quitar_por_recebimento(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare g public.pagamentos; p public.pedidos; a public.atendimentos; v_exc bigint;
begin
  select * into g from public.pagamentos where id = p_id for update;
  if not found or g.status not in ('pendente', 'informado_pelo_cliente') then return; end if;
  v_exc := privado.recebido_parcial(g.id) - g.valor_centavos;
  if v_exc < 0 then return; end if;
  perform set_config('app.ator', 'sistema', true);
  select * into p from public.pedidos where id = g.pedido_id for update;
  update public.pagamentos set status = 'confirmado', confirmado_em = now(), metodo = 'manual' where id = g.id returning * into g;
  perform privado.evento('pagamento_confirmado', jsonb_strip_nulls(jsonb_build_object('pedidoId', g.pedido_id, 'pagamentoId', g.id, 'atendimentoId', g.atendimento_id, 'clienteId', p.cliente_id)), jsonb_build_object('parcela', g.parcela, 'origem', 'recebimento_parcial'));
  for a in select * from public.atendimentos where pedido_id = p.id and status = 'agendado' order by sequencia loop
    if privado.v3_cobre(g, a) then perform privado.aplicar_transicao(a.id, 'confirmar', '{"ator": "sistema"}', null); end if;
  end loop;
  perform privado.atualizar_status_pedido(p.id, 'sistema', 'pagamento_confirmado');
  if v_exc > 0 then
    insert into public.lancamentos_financeiros (cliente_id, pedido_id, pagamento_id, tipo, valor_centavos, sentido, descricao, motivo, criado_por_nome)
    values (p.cliente_id, p.id, g.id, 'credito', v_exc, 'a_favor_cliente', 'Crédito: recebido acima do novo valor da cobrança',
            'A cobrança foi reduzida (ex.: diária cancelada) depois de um recebimento parcial maior que o novo valor.', 'Sistema');
  end if;
end $$;
create or replace function privado.cobranca_reduzida() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('pendente', 'informado_pelo_cliente') and privado.recebido_parcial(new.id) > 0 and privado.recebido_parcial(new.id) >= new.valor_centavos then
    perform privado.quitar_por_recebimento(new.id);
  end if;
  return new;
end $$;
drop trigger if exists cobranca_reduzida on public.pagamentos;
create trigger cobranca_reduzida after update of valor_centavos on public.pagamentos for each row when (new.valor_centavos < old.valor_centavos) execute function privado.cobranca_reduzida();

-- 3: âncora da validade nos pacotes que já existiam
insert into public.pacotes_gestao (pedido_id, validade_inicio)
select pe.id, min(a.data) from public.pedidos pe join public.atendimentos a on a.pedido_id = pe.id where privado.eh_pacote(pe) group by pe.id
on conflict (pedido_id) do update set validade_inicio = coalesce(public.pacotes_gestao.validade_inicio, excluded.validade_inicio);

-- 4: troca de profissional na diária cancela o adicional pendente da anterior
create or replace function privado.alimentacao_troca_profissional() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.diarista_id is distinct from old.diarista_id then
    update public.adicionais_alimentacao set situacao = 'cancelado', cancelado_em = now() where atendimento_id = new.id and situacao = 'pendente' and diarista_id is distinct from new.diarista_id;
  end if;
  return new;
end $$;
drop trigger if exists alimentacao_troca_profissional on public.atendimentos;
create trigger alimentacao_troca_profissional after update of diarista_id on public.atendimentos for each row execute function privado.alimentacao_troca_profissional();

-- redefinida a partir de 20261212100000_adicional_alimentacao.sql
create or replace function privado.gerar_adicionais_alimentacao(p_data date) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  -- profissional substituída depois de gerado: o pendente da anterior é cancelado (revisão do GPT, 30/11)
  update public.adicionais_alimentacao x set situacao = 'cancelado', cancelado_em = now()
    from public.atendimentos a where a.id = x.atendimento_id and x.data = p_data and x.situacao = 'pendente' and a.diarista_id is distinct from x.diarista_id;
  insert into public.adicionais_alimentacao (atendimento_id, diarista_id, data, valor_centavos)
  select a.id, a.diarista_id, a.data, coalesce((privado.cfg_prime() ->> 'alimentacaoValorCentavos')::bigint, 2500)
    from public.atendimentos a join public.pedidos pe on pe.id = a.pedido_id join public.clientes c on c.id = pe.cliente_id
   where a.data = p_data and a.diarista_id is not null and a.status in ('agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento', 'finalizado', 'avaliado')
     and privado.alimentacao_aplicavel(a.duracao_minutos, a.adicional_alimentacao, (pe.pacote ->> 'adicionalAlimentacao')::boolean, c.adicional_alimentacao)
     -- um pagamento por diária: se já houve adicional pago nela (outra profissional), não gera outro
     and not exists (select 1 from public.adicionais_alimentacao y where y.atendimento_id = a.id and y.situacao = 'pago')
  on conflict (atendimento_id, diarista_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- redefinida a partir de 20261212100000_adicional_alimentacao.sql
create or replace function public.confirmar_adicional_alimentacao(p_id uuid, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; x public.adicionais_alimentacao;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('confirmarAdicionalAlimentacao', s, p_chave, jsonb_build_object('id', p_id));
  if r is not null then return r; end if;
  select * into x from public.adicionais_alimentacao where id = p_id for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Adicional não encontrado'); end if;
  if x.situacao = 'pendente' and not exists (select 1 from public.atendimentos a where a.id = x.atendimento_id and a.status <> 'cancelado' and a.diarista_id = x.diarista_id) then
    -- diária cancelada ou outra profissional designada: este adicional não é mais devido
    update public.adicionais_alimentacao set situacao = 'cancelado', cancelado_em = now() where id = x.id returning * into x;
  end if;
  if x.situacao = 'cancelado' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'A diária foi cancelada ou outra profissional foi designada: este adicional não é devido.'); end if;
  if x.situacao = 'pendente' then
    update public.adicionais_alimentacao set situacao = 'pago', pago_em = now(), pago_por = nullif(s ->> 'id', '')::uuid, pago_por_nome = privado.nome_ator(s) where id = p_id returning * into x;
  end if;
  r := jsonb_build_object('id', x.id, 'situacao', x.situacao, 'pagoEm', x.pago_em);
  perform privado.idem_gravar('confirmarAdicionalAlimentacao', s, p_chave, jsonb_build_object('id', p_id), r);
  return r;
end $$;

-- redefinida a partir de 20261211100000_validade_pacote.sql (grupo considera NF pendente)
create or replace function privado.pacote_j(p public.pedidos) returns jsonb
language plpgsql stable set search_path = '' as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date; c public.clientes; g public.pacotes_gestao; cfg jsonb := privado.cfg_pacotes();
  v_ats jsonb; v_cont int; v_feitas int; v_rest int; v_semprof int; v_ini date; v_fim date; v_prox jsonb; v_cargas int; v_imoveis int; v_profs int; v_fixa text;
  v_pago bigint; v_pend bigint; v_venc bigint; v_parc jsonb; v_quit timestamptz; v_bruto bigint; v_desc bigint; v_situ text; v_cob text; v_nf text; v_gestao boolean;
  v_ren text; v_janela int := coalesce((cfg ->> 'cobrancaJanelaDias')::int, 7);
begin
  select * into c from public.clientes where id = p.cliente_id;
  select * into g from public.pacotes_gestao where pedido_id = p.id;
  select count(*) filter (where a.status <> 'cancelado'), count(*) filter (where a.status in ('finalizado', 'avaliado')),
         count(*) filter (where a.status in ('agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento')),
         count(*) filter (where a.status in ('agendado', 'confirmado') and a.diarista_id is null and a.data >= hoje),
         min(a.data) filter (where a.status <> 'cancelado'), max(a.data) filter (where a.status <> 'cancelado'),
         count(distinct a.duracao_minutos) filter (where a.status <> 'cancelado'), count(distinct coalesce(a.endereco_id::text, a.endereco ->> 'logradouro')) filter (where a.status <> 'cancelado'),
         count(distinct a.diarista_id) filter (where a.status <> 'cancelado' and a.diarista_id is not null),
         coalesce(sum(a.valor_dia_centavos) filter (where a.status <> 'cancelado'), 0)
    into v_cont, v_feitas, v_rest, v_semprof, v_ini, v_fim, v_cargas, v_imoveis, v_profs, v_bruto
    from public.atendimentos a where a.pedido_id = p.id;
  select jsonb_build_object('data', a.data, 'horaInicio', a.hora_inicio, 'profissional', d.nome, 'atendimentoId', a.id) into v_prox
    from public.atendimentos a left join public.diaristas d on d.id = a.diarista_id
   where a.pedido_id = p.id and a.status in ('agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento') and a.data >= hoje order by a.data, a.hora_inicio nulls last limit 1;
  select d.nome into v_fixa from public.vinculos_fixos vf join public.diaristas d on d.id = vf.diarista_id where vf.pedido_id = p.id and vf.encerrado_em is null order by vf.vigente_desde desc limit 1;
  -- rodada 30/11 (item 6): o recebido parcialmente conta como pago e sai do saldo; atraso pelo grupo (item 5)
  select coalesce(sum(x.valor_centavos) filter (where x.status = 'confirmado'), 0) + coalesce(sum(privado.recebido_parcial(x.id)) filter (where x.status in ('pendente', 'informado_pelo_cliente')), 0),
         coalesce(sum(x.valor_centavos - privado.recebido_parcial(x.id)) filter (where x.status in ('pendente', 'informado_pelo_cliente')), 0),
         coalesce(sum(x.valor_centavos - privado.recebido_parcial(x.id)) filter (where privado.grupo_cobranca_nf(coalesce(p.faturamento, false) and coalesce(g.nf ->> 'numero', '') = '', x.status, x.vence_em, x.envio_em, x.enviado_em, x.valor_centavos - privado.recebido_parcial(x.id), hoje, v_janela) = 'atraso'), 0),
         max(x.confirmado_em) filter (where x.status = 'confirmado')
    into v_pago, v_pend, v_venc, v_quit from public.pagamentos x where x.pedido_id = p.id and x.parcela <> 'hora_extra';
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'parcela', x.parcela, 'valorCentavos', x.valor_centavos, 'status', x.status, 'venceEm', x.vence_em,
           'envioEm', x.envio_em, 'enviadoEm', x.enviado_em, 'metodo', x.metodo, 'formaFaturamento', x.forma_faturamento, 'confirmadoEm', x.confirmado_em, 'informadoEm', x.informado_em,
           'brcode', case when x.status = 'pendente' then x.brcode end,
           'recebidoCentavos', privado.recebido_parcial(x.id), 'saldoCentavos', case when x.status in ('pendente', 'informado_pelo_cliente') then x.valor_centavos - privado.recebido_parcial(x.id) else 0 end,
           'grupo', privado.grupo_cobranca_nf(coalesce(p.faturamento, false) and coalesce(g.nf ->> 'numero', '') = '', x.status, x.vence_em, x.envio_em, x.enviado_em, x.valor_centavos - privado.recebido_parcial(x.id), hoje, v_janela)) order by x.vence_em nulls last, x.criado_em), '[]')
    into v_parc from public.pagamentos x where x.pedido_id = p.id and x.parcela <> 'hora_extra';
  v_desc := greatest(v_bruto - coalesce(p.total_centavos, 0), 0);
  -- situação do pacote
  v_situ := case when p.status in ('cancelado', 'recusado') then 'cancelado' when p.status in ('rascunho', 'solicitado', 'disponibilidade_confirmada') then 'a_confirmar'
                 when v_rest = 0 and v_cont > 0 then 'concluido' when v_feitas > 0 then 'em_andamento' else 'contratado' end;
  -- NF (só pra quem fatura): a emitir até registrar; pendente de envio até registrar o envio
  v_nf := case when not coalesce(p.faturamento, false) and not exists (select 1 from public.pagamentos x where x.pedido_id = p.id and x.nf_emitir) then null
               when coalesce(g.nf ->> 'enviadaEm', '') <> '' then 'nf_enviada' when coalesce(g.nf ->> 'numero', '') <> '' then 'nf_pendente_envio' else 'nf_a_emitir' end;
  v_cob := case when v_venc > 0 then 'atraso'
                when exists (select 1 from public.pagamentos x where x.pedido_id = p.id and x.status = 'pendente' and x.enviado_em is not null) then 'enviada'
                when exists (select 1 from public.pagamentos x where x.pedido_id = p.id and x.status = 'pendente' and x.envio_em > hoje) then 'programada'
                when exists (select 1 from public.pagamentos x where x.pedido_id = p.id and x.status = 'pendente') then 'a_enviar' else null end;
  v_ren := case when g.proximo_pedido_id is not null then 'renovado' else coalesce(g.renovacao_situacao, case when v_situ in ('em_andamento', 'contratado', 'concluido') and v_fim is not null and v_fim <= hoje + 10 then 'a_confirmar' end) end;
  -- em gestão: diária futura, pagamento pendente, NF não enviada ou cancelado com cobrança em aberto
  v_gestao := p.status <> 'recusado' and (v_rest > 0 or v_pend > 0 or v_nf in ('nf_a_emitir', 'nf_pendente_envio') or p.status in ('solicitado', 'disponibilidade_confirmada', 'aguardando_pagamento'));
  return jsonb_build_object(
    'id', p.id, 'codigo', privado.codigo_pacote(p), 'numero', p.numero_solicitacao, 'status', p.status, 'situacao', v_situ, 'emGestao', v_gestao,
    'cliente', jsonb_build_object('id', c.id, 'nome', c.nome, 'razaoSocial', c.razao_social, 'tipo', c.tipo, 'alertas', privado.alertas_ativos(c.id)),
    'servico', coalesce(p.pacote ->> 'tipoServico', (select a.servico from public.atendimentos a where a.pedido_id = p.id order by a.sequencia limit 1)),
    'imoveis', v_imoveis, 'frequencia', p.pacote ->> 'frequencia',
    'periodo', jsonb_build_object('inicio', v_ini, 'fim', v_fim, 'contratadas', v_cont, 'realizadas', v_feitas, 'restantes', v_rest,
      'cargaMinutos', case when v_cargas = 1 then (select a.duracao_minutos from public.atendimentos a where a.pedido_id = p.id and a.status <> 'cancelado' limit 1) end,
      'cargaMista', v_cargas > 1, 'proxima', v_prox, 'semProfissional', v_semprof),
    'profissional', jsonb_build_object('modo', case when v_fixa is not null then 'fixa' when v_profs > 1 then 'multiplas' when v_profs = 1 then 'variavel' else 'a_definir' end,
      'nome', coalesce(v_fixa, case when v_profs = 1 then (select d.nome from public.atendimentos a join public.diaristas d on d.id = a.diarista_id where a.pedido_id = p.id and a.status <> 'cancelado' limit 1) end)),
    'financeiro', jsonb_build_object('totalCentavos', coalesce(p.total_centavos, 0), 'brutoCentavos', v_bruto, 'descontoCentavos', v_desc,
      'descontoEspecial', p.condicao_comercial_id is not null, 'pagoCentavos', v_pago, 'saldoCentavos', v_pend, 'vencidoCentavos', v_venc,
      'condicao', case when coalesce(p.faturamento, false) then 'faturamento' else coalesce(p.pacote ->> 'pagamentoPacote', 'integral') end,
      'quitadoEm', case when v_pend = 0 and v_pago > 0 then v_quit end,
      -- item 5: "A cobrar" = cobranças a enviar agora; próximas e em atraso à parte (cada cobrança num grupo só)
      'aCobrar', exists (select 1 from jsonb_array_elements(v_parc) y where y ->> 'grupo' = 'a_enviar'),
      'proximas', exists (select 1 from jsonb_array_elements(v_parc) y where y ->> 'grupo' = 'proximas'),
      'parcelas', v_parc),
    'cobrancaNf', case when v_cob = 'atraso' then 'atraso' when v_nf in ('nf_a_emitir', 'nf_pendente_envio') then v_nf else coalesce(v_cob, v_nf, 'sem_pendencias') end,
    'cobranca', v_cob, 'nf', v_nf, 'nfDados', coalesce(g.nf, '{}'),
    'renovacao', jsonb_build_object('modo', coalesce(g.renovacao_modo, 'manual'), 'situacao', v_ren, 'obs', g.renovacao_obs,
      'proximo', (select jsonb_build_object('id', n.id, 'codigo', privado.codigo_pacote(n), 'status', n.status,
                   'diarias', (select count(*) from public.atendimentos a where a.pedido_id = n.id and a.status <> 'cancelado'),
                   'inicio', (select min(a.data) from public.atendimentos a where a.pedido_id = n.id), 'fim', (select max(a.data) from public.atendimentos a where a.pedido_id = n.id))
                  from public.pedidos n where n.id = g.proximo_pedido_id),
      'anterior', (select jsonb_build_object('id', n.id, 'codigo', privado.codigo_pacote(n)) from public.pedidos n where n.id = g.anterior_pedido_id)),
    'conferencia', coalesce(g.conferencia, '{}'), 'criadoEm', p.criado_em,
    -- item 8: validade de 31 dias (configurável) a partir da primeira diária, com prorrogação autorizada
    'validade', privado.pacote_validade(p));
end $$;
