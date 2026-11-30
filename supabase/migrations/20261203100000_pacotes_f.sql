-- Módulo Pacotes (spec-modulo-pacotes.md), fase F. ADITIVA: tabelas pacotes_gestao, pacotes_eventos e config_pacotes,
-- funções novas. Nada de drop, rename ou troca de tipo; nenhuma linha existente é alterada aqui.
-- Princípios: o pacote É o pedido (modalidade pacote); cobranças são as linhas de public.pagamentos de sempre (nenhuma
-- obrigação paralela, nenhuma cobrança por diária); renovação cria uma SOLICITAÇÃO nova pela mesma cotação do
-- autoagendamento (cotar_v3), que a equipe confirma no fluxo normal. Renovação automática nasce DESLIGADA e, mesmo ligada,
-- só roda em cliente fictícia enquanto `somenteFicticio` for true.

-- ---------------------------------------------------------------- tabelas
create table if not exists public.pacotes_gestao (
  pedido_id uuid primary key references public.pedidos(id) on delete cascade,
  renovacao_modo text not null default 'manual' check (renovacao_modo in ('manual', 'automatica')),
  renovacao_situacao text check (renovacao_situacao in ('a_confirmar', 'aguardando', 'atendimento_solicitado', 'confirmada', 'renovado', 'pausada', 'nao_renovado')),
  renovacao_obs text,
  proximo_pedido_id uuid references public.pedidos(id) on delete set null,
  anterior_pedido_id uuid references public.pedidos(id) on delete set null,
  nf jsonb not null default '{}',            -- {numero, emitidaEm, competencia, valorCentavos, obs, registradaEm, enviadaEm, canal}
  conferencia jsonb not null default '{}',   -- {versao, enviadaEm, canal, por}
  atualizado_em timestamptz not null default now()
);
create unique index if not exists pacotes_gestao_proximo_uk on public.pacotes_gestao (proximo_pedido_id) where proximo_pedido_id is not null;
create unique index if not exists pacotes_gestao_anterior_uk on public.pacotes_gestao (anterior_pedido_id) where anterior_pedido_id is not null;
alter table public.pacotes_gestao enable row level security;
alter table public.pacotes_gestao force row level security;

create table if not exists public.pacotes_eventos (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references public.pedidos(id) on delete cascade,
  tipo text not null,
  dados jsonb not null default '{}',
  por uuid,
  por_nome text,
  origem text not null default 'equipe',     -- equipe | sistema | rotina
  em timestamptz not null default now()
);
create index if not exists pacotes_eventos_pedido_idx on public.pacotes_eventos (pedido_id, em desc);
alter table public.pacotes_eventos enable row level security;
alter table public.pacotes_eventos force row level security;

create table if not exists public.config_pacotes (
  id boolean primary key default true check (id),   -- uma linha só
  valor jsonb not null,
  atualizado_em timestamptz not null default now()
);
alter table public.config_pacotes enable row level security;
alter table public.config_pacotes force row level security;
insert into public.config_pacotes (valor) values ('{"renovacao": {"automaticaLigada": false, "somenteFicticio": true, "antecedenciaDias": 5}, "cobrancaJanelaDias": 7}')
on conflict (id) do nothing;

-- ---------------------------------------------------------------- helpers
create or replace function privado.eh_pacote(p public.pedidos) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p.modalidade = 'pacote', false) or (p.modalidade is null and coalesce(p.pacote ->> 'frequencia', 'avulso') in ('semanal', 'quinzenal', 'mensal'))
$$;

create or replace function privado.cfg_pacotes() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce((select valor from public.config_pacotes where id), '{"renovacao": {"automaticaLigada": false, "somenteFicticio": true, "antecedenciaDias": 5}, "cobrancaJanelaDias": 7}')
$$;

create or replace function privado.codigo_pacote(p public.pedidos) returns text
language sql immutable set search_path = '' as $$ select 'PCT-' || lpad(coalesce(p.numero_solicitacao, 0)::text, 5, '0') $$;

create or replace function privado.pacote_evento(p_pedido uuid, p_tipo text, p_dados jsonb, s jsonb, p_origem text default 'equipe') returns void
language sql set search_path = '' as $$
  insert into public.pacotes_eventos (pedido_id, tipo, dados, por, por_nome, origem)
  values (p_pedido, p_tipo, coalesce(p_dados, '{}'), nullif(s ->> 'id', '')::uuid,
          coalesce(s ->> 'nome', (select u.raw_user_meta_data ->> 'nome' from auth.users u where u.id = nullif(s ->> 'id', '')::uuid),
                   case s ->> 'papel' when 'prime_admin' then 'Administração' when 'prime_atendimento' then 'Atendimento' else 'Sistema' end), p_origem)
$$;

/** Resumo completo de um pacote (cards, tabela, página individual e perfil da cliente usam este mesmo objeto). */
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
  select coalesce(sum(x.valor_centavos) filter (where x.status = 'confirmado'), 0),
         coalesce(sum(x.valor_centavos) filter (where x.status in ('pendente', 'informado_pelo_cliente')), 0),
         coalesce(sum(x.valor_centavos) filter (where x.status in ('pendente', 'informado_pelo_cliente') and x.vence_em < hoje), 0),
         max(x.confirmado_em) filter (where x.status = 'confirmado')
    into v_pago, v_pend, v_venc, v_quit from public.pagamentos x where x.pedido_id = p.id and x.parcela <> 'hora_extra';
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'parcela', x.parcela, 'valorCentavos', x.valor_centavos, 'status', x.status, 'venceEm', x.vence_em,
           'envioEm', x.envio_em, 'enviadoEm', x.enviado_em, 'metodo', x.metodo, 'formaFaturamento', x.forma_faturamento, 'confirmadoEm', x.confirmado_em, 'informadoEm', x.informado_em,
           'brcode', case when x.status = 'pendente' then x.brcode end) order by x.vence_em nulls last, x.criado_em), '[]')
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
      'aCobrar', exists (select 1 from public.pagamentos x where x.pedido_id = p.id and x.status = 'pendente' and x.enviado_em is null
                          and case when x.envio_em is not null then x.envio_em <= hoje else x.vence_em <= hoje + v_janela end),
      'parcelas', v_parc),
    'cobrancaNf', case when v_cob = 'atraso' then 'atraso' when v_nf in ('nf_a_emitir', 'nf_pendente_envio') then v_nf else coalesce(v_cob, v_nf, 'sem_pendencias') end,
    'cobranca', v_cob, 'nf', v_nf, 'nfDados', coalesce(g.nf, '{}'),
    'renovacao', jsonb_build_object('modo', coalesce(g.renovacao_modo, 'manual'), 'situacao', v_ren, 'obs', g.renovacao_obs,
      'proximo', (select jsonb_build_object('id', n.id, 'codigo', privado.codigo_pacote(n), 'status', n.status,
                   'diarias', (select count(*) from public.atendimentos a where a.pedido_id = n.id and a.status <> 'cancelado'),
                   'inicio', (select min(a.data) from public.atendimentos a where a.pedido_id = n.id), 'fim', (select max(a.data) from public.atendimentos a where a.pedido_id = n.id))
                  from public.pedidos n where n.id = g.proximo_pedido_id),
      'anterior', (select jsonb_build_object('id', n.id, 'codigo', privado.codigo_pacote(n)) from public.pedidos n where n.id = g.anterior_pedido_id)),
    'conferencia', coalesce(g.conferencia, '{}'), 'criadoEm', p.criado_em);
end $$;

-- ---------------------------------------------------------------- página geral (02)
create or replace function public.pacotes_lista(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); v_tam int; v_pag int; hoje date := (now() at time zone 'America/Sao_Paulo')::date; v_busca text; v_dig text;
begin
  perform privado.exigir_prime(s);
  p := coalesce(p, '{}');
  v_tam := case when (p ->> 'tamanho') in ('15', '30', '50') then (p ->> 'tamanho')::int else 15 end;
  v_pag := greatest(coalesce(nullif(p ->> 'pagina', '')::int, 1), 1);
  v_busca := privado.sem_acento(lower(trim(coalesce(p ->> 'busca', '')))); v_dig := privado.so_digitos(coalesce(p ->> 'busca', ''));
  return (
    with todos as (
      select pe.id, privado.pacote_j(pe) j from public.pedidos pe
       where privado.eh_pacote(pe) and pe.status <> 'rascunho' and (coalesce(p ->> 'cliente', '') = '' or pe.cliente_id::text = p ->> 'cliente')),
    aba as (select * from todos where coalesce(p ->> 'aba', 'gestao') = 'todas' or ((j ->> 'emGestao')::boolean = (coalesce(p ->> 'aba', 'gestao') = 'gestao'))),
    f as (
      select * from aba
       where (v_busca = '' or privado.sem_acento(lower(j #>> '{cliente,nome}')) like '%' || v_busca || '%' or privado.sem_acento(lower(coalesce(j #>> '{cliente,razaoSocial}', ''))) like '%' || v_busca || '%'
              or lower(j ->> 'codigo') like '%' || v_busca || '%' or (length(v_dig) >= 3 and (j ->> 'numero') like '%' || v_dig || '%')
              or (length(v_dig) >= 4 and exists (select 1 from public.clientes c where c.id = (j #>> '{cliente,id}')::uuid and privado.so_digitos(coalesce(c.documento, '')) like '%' || v_dig || '%'))
              or exists (select 1 from public.atendimentos a where a.pedido_id = aba.id and privado.sem_acento(lower(concat_ws(' ', a.endereco ->> 'logradouro', a.endereco ->> 'bairro', a.endereco ->> 'cidade', a.endereco ->> 'apelido'))) like '%' || v_busca || '%'))
         and (coalesce(p ->> 'indicador', '') = '' or (p ->> 'indicador' = 'gestao' and (j ->> 'emGestao')::boolean) or (p ->> 'indicador' = 'cobrar' and (j #>> '{financeiro,aCobrar}')::boolean)
              or (p ->> 'indicador' = 'atraso' and (j #>> '{financeiro,vencidoCentavos}')::bigint > 0) or (p ->> 'indicador' = 'nf' and j ->> 'nf' in ('nf_a_emitir', 'nf_pendente_envio'))
              or (p ->> 'indicador' = 'renovacoes' and j #>> '{renovacao,situacao}' in ('a_confirmar', 'aguardando', 'atendimento_solicitado', 'confirmada'))
              or (p ->> 'indicador' = 'operacional' and ((j #>> '{periodo,semProfissional}')::int > 0 or j ->> 'situacao' = 'a_confirmar')))
         and (coalesce(p ->> 'situacao', '') = '' or j ->> 'situacao' = p ->> 'situacao')
         and (coalesce(p ->> 'servico', '') = '' or j ->> 'servico' = p ->> 'servico')
         and (coalesce(p ->> 'renovacao', '') = '' or j #>> '{renovacao,modo}' = p ->> 'renovacao' or j #>> '{renovacao,situacao}' = p ->> 'renovacao')
         and (coalesce(p ->> 'cobranca', '') = '' or j ->> 'cobrancaNf' = p ->> 'cobranca')
         and (coalesce(p ->> 'profissionalModo', '') = '' or j #>> '{profissional,modo}' = p ->> 'profissionalModo')
         and (coalesce(p ->> 'carga', '') = '' or (j #>> '{periodo,cargaMinutos}')::int = (p ->> 'carga')::int * 60 or (p ->> 'carga' = 'mista' and (j #>> '{periodo,cargaMista}')::boolean))
         and (coalesce(p ->> 'diarias', '') = '' or (j #>> '{periodo,contratadas}')::int = (p ->> 'diarias')::int)
         and (coalesce(p ->> 'desconto', '') = '' or (j #>> '{financeiro,descontoEspecial}')::boolean)
         and (coalesce(p ->> 'de', '') = '' or coalesce((j #>> ('{periodo,' || case when p ->> 'referencia' = 'fim' then 'fim' else 'inicio' end || '}')::text[])::date, hoje) >= (p ->> 'de')::date)
         and (coalesce(p ->> 'ate', '') = '' or coalesce((j #>> ('{periodo,' || case when p ->> 'referencia' = 'fim' then 'fim' else 'inicio' end || '}')::text[])::date, hoje) <= (p ->> 'ate')::date)),
    ord as (
      select f.*, case coalesce(p ->> 'ordem', 'prioridade')
        when 'cliente' then privado.sem_acento(lower(j #>> '{cliente,nome}'))
        when 'periodo' then coalesce(j #>> '{periodo,inicio}', '9999')
        when 'vencimento' then coalesce((select min(x ->> 'venceEm') from jsonb_array_elements(j #> '{financeiro,parcelas}') x where x ->> 'status' = 'pendente'), '9999')
        else lpad((case when (j #>> '{financeiro,vencidoCentavos}')::bigint > 0 then 0 when j ->> 'situacao' = 'a_confirmar' then 1 when (j #>> '{financeiro,aCobrar}')::boolean then 2
                         when j ->> 'nf' in ('nf_a_emitir', 'nf_pendente_envio') then 3 when (j #>> '{periodo,semProfissional}')::int > 0 then 4 else 5 end)::text, 1, '0')
             || coalesce(j #>> '{periodo,proxima,data}', j #>> '{periodo,fim}', '9999') end chave
      from f)
    select jsonb_build_object(
      'indicadores', jsonb_build_object(
        'gestao', (select count(*) from todos where (j ->> 'emGestao')::boolean),
        'cobrar', (select count(*) from todos where (j #>> '{financeiro,aCobrar}')::boolean),
        'cobrarCentavos', coalesce((select sum((x ->> 'valorCentavos')::bigint) from todos, jsonb_array_elements(j #> '{financeiro,parcelas}') x
                                    where (j #>> '{financeiro,aCobrar}')::boolean and x ->> 'status' = 'pendente' and x ->> 'enviadoEm' is null
                                      and case when x ->> 'envioEm' is not null then (x ->> 'envioEm')::date <= hoje
                                               else (x ->> 'venceEm')::date <= hoje + coalesce((privado.cfg_pacotes() ->> 'cobrancaJanelaDias')::int, 7) end), 0),
        'atraso', (select count(*) from todos where (j #>> '{financeiro,vencidoCentavos}')::bigint > 0),
        'atrasoCentavos', coalesce((select sum((j #>> '{financeiro,vencidoCentavos}')::bigint) from todos), 0),
        'nf', (select count(*) from todos where j ->> 'nf' in ('nf_a_emitir', 'nf_pendente_envio')),
        'renovacoes', (select count(*) from todos where j #>> '{renovacao,situacao}' in ('a_confirmar', 'aguardando', 'atendimento_solicitado', 'confirmada')),
        'renovacoesAutomaticas', (select count(*) from todos where j #>> '{renovacao,situacao}' in ('a_confirmar', 'aguardando', 'atendimento_solicitado', 'confirmada') and j #>> '{renovacao,modo}' = 'automatica'),
        'operacional', (select count(*) from todos where (j #>> '{periodo,semProfissional}')::int > 0 or j ->> 'situacao' = 'a_confirmar')),
      'contagem', jsonb_build_object('gestao', (select count(*) from todos where (j ->> 'emGestao')::boolean), 'historico', (select count(*) from todos where not (j ->> 'emGestao')::boolean)),
      'total', (select count(*) from f),
      'itens', coalesce((select jsonb_agg(x.j order by x.chave, x.j ->> 'codigo') from (select j, chave from ord order by chave, j ->> 'codigo' limit v_tam offset (v_pag - 1) * v_tam) x), '[]'),
      'pagina', v_pag, 'tamanho', v_tam)
  );
end $$;

-- ---------------------------------------------------------------- página individual (03)
create or replace function public.pacote_detalhe(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); pe public.pedidos; c public.clientes;
begin
  perform privado.exigir_prime(s);
  select * into pe from public.pedidos where id = p_id;
  if not found or not privado.eh_pacote(pe) then perform privado.erro('NAO_ENCONTRADO', 'Pacote não encontrado'); end if;
  select * into c from public.clientes where id = pe.cliente_id;
  return privado.pacote_j(pe) || jsonb_build_object(
    'diarias', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'sequencia', a.sequencia, 'data', a.data, 'horaInicio', a.hora_inicio, 'duracaoMinutos', a.duracao_minutos,
        'status', a.status, 'servico', a.servico, 'enderecoId', a.endereco_id, 'endereco', a.endereco, 'profissional', d.nome, 'profissionalId', a.diarista_id,
        'dataOriginal', a.data_original, 'valorCentavos', v.valor) order by a.data, a.hora_inicio nulls last)
      from public.atendimentos a left join public.diaristas d on d.id = a.diarista_id left join privado.valores_pedido(pe.id) v on v.atendimento_id = a.id where a.pedido_id = pe.id), '[]'),
    'clienteDados', jsonb_build_object('id', c.id, 'nome', c.nome, 'razaoSocial', c.razao_social, 'documento', c.documento, 'tipoDocumento', c.tipo_documento, 'telefone', c.telefone),
    'enderecoFiscal', (select privado.j_endereco(e) from public.enderecos e where e.cliente_id = c.id and e.ativo and not e.uso_unico order by e.principal desc, e.criado_em limit 1),
    'eventos', coalesce((select jsonb_agg(jsonb_build_object('tipo', x.tipo, 'dados', x.dados, 'porNome', x.por_nome, 'origem', x.origem, 'em', x.em) order by x.em desc)
                         from public.pacotes_eventos x where x.pedido_id = pe.id), '[]'),
    'historicoPedido', coalesce(pe.historico, '[]'),
    'condicaoComercial', (select jsonb_build_object('tipo', x.tipo, 'valor', x.valor, 'validade', x.validade, 'validoAte', x.valido_ate, 'acumula', x.acumula) from public.condicoes_comerciais x where x.id = pe.condicao_comercial_id));
end $$;

-- ---------------------------------------------------------------- ações rápidas (mesma obrigação financeira de sempre)
create or replace function public.pacote_acao(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; pe public.pedidos; g public.pacotes_gestao; a text := p_dados ->> 'acao'; x public.pagamentos; v_canal text; v_data date; j jsonb;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('pacote_acao', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados)); if r is not null then return r; end if;
  select * into pe from public.pedidos where id = p_id for update;
  if not found or not privado.eh_pacote(pe) then perform privado.erro('NAO_ENCONTRADO', 'Pacote não encontrado'); end if;
  insert into public.pacotes_gestao (pedido_id) values (pe.id) on conflict (pedido_id) do nothing;
  select * into g from public.pacotes_gestao where pedido_id = pe.id for update;
  v_canal := coalesce(nullif(p_dados ->> 'canal', ''), 'whatsapp');
  if v_canal not in ('whatsapp', 'email', 'telefone', 'presencial', 'outro') then perform privado.erro('DADOS_INVALIDOS', 'Canal inválido'); end if;
  if a in ('registrar_envio_cobranca', 'programar_cobranca', 'alterar_vencimento') then
    select * into x from public.pagamentos where id = nullif(p_dados ->> 'pagamentoId', '')::uuid and pedido_id = pe.id for update;
    if not found then perform privado.erro('NAO_ENCONTRADO', 'Cobrança não encontrada neste pacote'); end if;
    -- 7.6: antes de enviar, confere saldo e situação; quitada não reenvia
    if x.status <> 'pendente' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Esta cobrança não está em aberto (já paga, informada ou cancelada).'); end if;
  end if;
  case a
    when 'registrar_envio_cobranca' then
      -- 8.3: faturado via NF só cobra depois da nota registrada
      if coalesce(pe.faturamento, false) and coalesce(g.nf ->> 'numero', '') = '' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Registre a NF antes de enviar a cobrança.'); end if;
      update public.pagamentos set enviado_em = now(), atualizado_em = now() where id = x.id;
      perform privado.pacote_evento(pe.id, 'cobranca_enviada', jsonb_build_object('pagamentoId', x.id, 'parcela', x.parcela, 'canal', v_canal, 'valorCentavos', x.valor_centavos), s);
    when 'programar_cobranca' then
      v_data := nullif(p_dados ->> 'data', '')::date;
      if v_data is null or v_data < (now() at time zone 'America/Sao_Paulo')::date then perform privado.erro('DADOS_INVALIDOS', 'Escolha uma data a partir de hoje'); end if;
      update public.pagamentos set envio_em = v_data, atualizado_em = now() where id = x.id;
      perform privado.pacote_evento(pe.id, 'cobranca_programada', jsonb_build_object('pagamentoId', x.id, 'data', v_data), s);
    when 'alterar_vencimento' then
      perform privado.exigir_admin(s);
      v_data := nullif(p_dados ->> 'data', '')::date;
      if v_data is null then perform privado.erro('DADOS_INVALIDOS', 'Informe o novo vencimento'); end if;
      if coalesce(trim(p_dados ->> 'motivo'), '') = '' then perform privado.erro('DADOS_INVALIDOS', 'Informe o motivo', '{"motivo": "Informe o motivo"}'); end if;
      update public.pagamentos set vence_em = v_data, atualizado_em = now() where id = x.id;
      perform privado.pacote_evento(pe.id, 'vencimento_alterado', jsonb_build_object('pagamentoId', x.id, 'de', x.vence_em, 'para', v_data, 'motivo', left(trim(p_dados ->> 'motivo'), 300)), s);
    when 'registrar_envio_conferencia' then
      if coalesce(p_dados ->> 'versao', '') !~ '^[0-9a-f]{6,64}$' then perform privado.erro('DADOS_INVALIDOS', 'Versão da programação inválida'); end if;
      update public.pacotes_gestao set conferencia = jsonb_build_object('versao', p_dados ->> 'versao', 'enviadaEm', now(), 'canal', v_canal, 'por', s ->> 'nome'), atualizado_em = now() where pedido_id = pe.id;
      perform privado.pacote_evento(pe.id, 'conferencia_enviada', jsonb_build_object('versao', p_dados ->> 'versao', 'canal', v_canal), s);
    when 'encaminhar_contador' then
      perform privado.pacote_evento(pe.id, 'contador_encaminhado', jsonb_build_object('canal', v_canal), s);
    when 'registrar_nf' then
      if coalesce(trim(p_dados ->> 'numero'), '') !~ '^[0-9A-Za-z./-]{1,30}$' then perform privado.erro('DADOS_INVALIDOS', 'Informe o número da NF', '{"numero": "Informe o número da NF"}'); end if;
      if nullif(p_dados ->> 'emitidaEm', '') is null then perform privado.erro('DADOS_INVALIDOS', 'Informe a data de emissão', '{"emitidaEm": "Informe a data de emissão"}'); end if;
      j := jsonb_build_object('numero', trim(p_dados ->> 'numero'), 'emitidaEm', (p_dados ->> 'emitidaEm')::date, 'competencia', nullif(left(p_dados ->> 'competencia', 7), ''),
        'valorCentavos', coalesce(nullif(p_dados ->> 'valorCentavos', '')::bigint, pe.total_centavos), 'obs', nullif(left(trim(coalesce(p_dados ->> 'obs', '')), 500), ''), 'registradaEm', now());
      update public.pacotes_gestao set nf = j, atualizado_em = now() where pedido_id = pe.id;
      perform privado.pacote_evento(pe.id, 'nf_registrada', j, s);
    when 'registrar_envio_nf' then
      if coalesce(g.nf ->> 'numero', '') = '' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Registre a NF antes de enviar.'); end if;
      update public.pacotes_gestao set nf = nf || jsonb_build_object('enviadaEm', now(), 'canal', v_canal), atualizado_em = now() where pedido_id = pe.id;
      perform privado.pacote_evento(pe.id, 'nf_enviada', jsonb_build_object('numero', g.nf ->> 'numero', 'canal', v_canal), s);
    when 'renovacao' then
      if g.proximo_pedido_id is not null then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Este pacote já foi renovado. Consulte o próximo pacote.'); end if;
      if coalesce(p_dados ->> 'modo', g.renovacao_modo) not in ('manual', 'automatica') then perform privado.erro('DADOS_INVALIDOS', 'Modo inválido'); end if;
      if coalesce(p_dados ->> 'situacao', '') <> '' and p_dados ->> 'situacao' not in ('a_confirmar', 'aguardando', 'atendimento_solicitado', 'confirmada', 'pausada', 'nao_renovado') then
        perform privado.erro('DADOS_INVALIDOS', 'Situação inválida');
      end if;
      update public.pacotes_gestao set renovacao_modo = coalesce(nullif(p_dados ->> 'modo', ''), renovacao_modo),
        renovacao_situacao = coalesce(nullif(p_dados ->> 'situacao', ''), renovacao_situacao), renovacao_obs = coalesce(nullif(left(trim(coalesce(p_dados ->> 'obs', '')), 500), ''), renovacao_obs),
        atualizado_em = now() where pedido_id = pe.id;
      perform privado.pacote_evento(pe.id, 'renovacao', jsonb_build_object('modo', p_dados ->> 'modo', 'situacao', p_dados ->> 'situacao', 'canal', p_dados ->> 'canal'), s);
    else perform privado.erro('DADOS_INVALIDOS', 'Ação desconhecida');
  end case;
  r := jsonb_build_object('ok', true);
  perform privado.idem_gravar('pacote_acao', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados), r);
  return r;
end $$;

-- ---------------------------------------------------------------- renovação (09): nova solicitação pela mesma cotação
-- p_datas: [{data, horaInicio, duracaoMinutos, enderecoId}] (vazio = mesmo modelo, todas as ocorrências do próximo mês).
-- Mesma regra de src/domain/pacotes.js datasRecorrencia (paridade em testa-pacotes-homolog): semanal = todas do mês;
-- quinzenal = passo de 14 dias a partir da última diária do item (sem última: a 1ª de cada bloco de 14 dias); mensal = só a 1ª.
create or replace function privado.datas_recorrencia(p_modelo jsonb, p_ano int, p_mes int, p_freq text default 'semanal') returns jsonb
language sql immutable set search_path = '' as $$
  with base as (
    select m, o, d::date dia, row_number() over (partition by o order by d) n, ((extract(day from d)::int - 1) / 14) bloco
      from generate_series(make_date(p_ano, p_mes, 1), (make_date(p_ano, p_mes, 1) + interval '1 month' - interval '1 day'), interval '1 day') d
      join jsonb_array_elements(coalesce(p_modelo, '[]')) with ordinality x(m, o) on (m ->> 'diaSemana')::int = extract(dow from d)::int),
  escolhidos as (
    select m, dia from base b
     where coalesce(p_freq, 'semanal') not in ('quinzenal', 'mensal')
        or (p_freq = 'mensal' and n = 1)
        or (p_freq = 'quinzenal' and case when m ? 'ultima' and m ->> 'ultima' <> '' then (dia - (m ->> 'ultima')::date) % 14 = 0
                                          else n = (select min(n2.n) from base n2 where n2.o = b.o and n2.bloco = b.bloco) end))
  select coalesce(jsonb_agg(m || jsonb_build_object('data', dia) order by dia, m ->> 'horaInicio'), '[]') from escolhidos
$$;
create or replace function public.paridade_datas_recorrencia(p_modelo jsonb, p_ano int, p_mes int, p_freq text default 'semanal') returns jsonb
language sql immutable security definer set search_path = '' as $$ select privado.datas_recorrencia(p_modelo, p_ano, p_mes, p_freq) $$;
revoke all on function public.paridade_datas_recorrencia(jsonb, int, int, text) from public, anon, authenticated;
grant execute on function public.paridade_datas_recorrencia(jsonb, int, int, text) to service_role;

create or replace function privado.modelo_recorrencia(p_pedido uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(x.m order by (x.m ->> 'diaSemana')::int), '[]') from (
    select distinct on (extract(dow from a.data), a.endereco_id)
           jsonb_build_object('diaSemana', extract(dow from a.data)::int, 'horaInicio', to_char(a.hora_inicio, 'HH24:MI'), 'duracaoMinutos', a.duracao_minutos, 'enderecoId', a.endereco_id, 'ultima', a.data) m
      from public.atendimentos a where a.pedido_id = p_pedido and a.status <> 'cancelado' and a.endereco_id is not null
     order by extract(dow from a.data), a.endereco_id, a.data desc) x
$$;

create or replace function privado.gerar_renovacao(p_pedido uuid, p_datas jsonb, s jsonb, p_origem text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare pe public.pedidos; g public.pacotes_gestao; c public.clientes; v_ult date; v_ano int; v_mes int; v_datas jsonb; q jsonb; v_ped jsonb; m jsonb; v_cfg jsonb; v_ctx jsonb; v_cot jsonb;
  v_p public.pedidos; v_at jsonb; v_rf jsonb; i int := 0; v_a0 public.atendimentos;
begin
  select * into pe from public.pedidos where id = p_pedido for update;
  if not found or not privado.eh_pacote(pe) then perform privado.erro('NAO_ENCONTRADO', 'Pacote não encontrado'); end if;
  insert into public.pacotes_gestao (pedido_id) values (pe.id) on conflict (pedido_id) do nothing;
  select * into g from public.pacotes_gestao where pedido_id = pe.id for update;
  -- 9.5: sem renovação duplicada
  if g.proximo_pedido_id is not null then perform privado.erro('CONFLITO', 'Este pacote já foi renovado.'); end if;
  if pe.status in ('cancelado', 'recusado') then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Pacote cancelado não renova.'); end if;
  select * into c from public.clientes where id = pe.cliente_id;
  if c.anonimizado_em is not null then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Cadastro indisponível.'); end if;
  select max(a.data) into v_ult from public.atendimentos a where a.pedido_id = pe.id and a.status <> 'cancelado';
  v_ano := extract(year from coalesce(v_ult, current_date))::int; v_mes := extract(month from coalesce(v_ult, current_date))::int;
  if v_mes = 12 then v_ano := v_ano + 1; v_mes := 1; else v_mes := v_mes + 1; end if;
  v_datas := case when jsonb_typeof(p_datas) = 'array' and jsonb_array_length(p_datas) > 0 then p_datas else privado.datas_recorrencia(privado.modelo_recorrencia(pe.id), v_ano, v_mes, coalesce(pe.pacote ->> 'frequencia', 'semanal')) end;
  if jsonb_array_length(v_datas) = 0 then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Sem datas para o próximo ciclo. Programe as diárias.'); end if;
  if jsonb_array_length(v_datas) > 31 then perform privado.erro('DADOS_INVALIDOS', 'Programação longa demais'); end if;
  select * into v_a0 from public.atendimentos a where a.pedido_id = pe.id and a.status <> 'cancelado' order by a.data desc limit 1;
  -- mesmo serviço, características e condições; a cotação recalcula valores, faixas de desconto e condição comercial vigente
  v_ped := jsonb_build_object('segmento', coalesce(pe.pacote ->> 'segmento', pe.pacote ->> 'tipoCliente', case when c.tipo = 'empresa' then 'empresa' else 'residencial' end),
    'modalidade', 'pacote', 'frequencia', coalesce(pe.pacote ->> 'frequencia', 'semanal'), 'pagamentoPacote', pe.pacote ->> 'pagamentoPacote',
    'atendimentos', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('servico', coalesce(ua.servico, v_a0.servico, pe.pacote ->> 'tipoServico'), 'caracteristicas', coalesce(ua.caracteristicas, v_a0.caracteristicas),
        'duracaoHoras', coalesce((d ->> 'duracaoMinutos')::int, v_a0.duracao_minutos) / 60, 'data', d ->> 'data', 'horaInicio', coalesce(d ->> 'horaInicio', to_char(v_a0.hora_inicio, 'HH24:MI')),
        'endereco', jsonb_build_object('ref', 'salvo:' || coalesce(d ->> 'enderecoId', v_a0.endereco_id::text)), 'localRefeicao', coalesce(ua.local_refeicao, v_a0.local_refeicao))) order by d ->> 'data')
      from jsonb_array_elements(v_datas) d
      left join lateral (select a.servico, a.caracteristicas, a.local_refeicao from public.atendimentos a where a.pedido_id = pe.id and a.status <> 'cancelado'
                          and a.endereco_id = coalesce(nullif(d ->> 'enderecoId', '')::uuid, v_a0.endereco_id) order by a.data desc limit 1) ua on true));
  q := jsonb_build_object('modo', 'logada', 'clienteId', c.id);
  m := privado.v3_montar(jsonb_build_object('pedido', v_ped), q);
  v_ped := m -> 'pedido';
  v_cfg := privado.cfg_v3();
  v_ctx := privado.v3_contexto(q, null) || jsonb_build_object('agora', privado.agora_hm_sp());
  v_cot := privado.cotar_v3(v_ped, privado.v3_ctx_publico(v_ctx), v_cfg);
  insert into public.pedidos (cliente_id, pacote, status, historico, total_centavos, ficticio, endereco, aceite_condicoes, modalidade, condicao_comercial_id, pacote_endereco_novo, faturamento)
  values (c.id, v_cot || jsonb_build_object('tipoCliente', v_cot ->> 'segmento', 'tipoServico', v_cot #>> '{atendimentos,0,servico}', 'duracaoHoras', (v_cot #>> '{atendimentos,0,duracaoMinutos}')::int / 60,
            'quantidadeDiarias', jsonb_array_length(v_cot -> 'atendimentos'), 'modoPagamento', 'v3', 'horasExtras', 0, 'renovacaoDe', pe.id),
          'solicitado', jsonb_build_array(jsonb_build_object('de', 'rascunho', 'para', 'solicitado', 'evento', 'renovar', 'em', privado.agora_iso(), 'ator', coalesce(s ->> 'ator', 'sistema'))),
          (v_cot ->> 'totalCentavos')::bigint, c.ficticio, (m #> '{refs,0,endereco}') - 'uso' - 'id', pe.aceite_condicoes || jsonb_build_object('renovacaoDe', pe.id),
          'pacote', case when (v_cot ->> 'condicaoAplicada')::boolean then (v_ctx #>> '{condicao,_id}')::uuid end, false, coalesce(pe.faturamento, false))
  returning * into v_p;
  for v_at in select x from jsonb_array_elements(v_cot -> 'atendimentos') x loop
    i := i + 1;
    v_rf := m -> 'refs' -> ((v_at ->> 'posicao')::int);
    insert into public.atendimentos (pedido_id, sequencia, data, turno, hora_inicio, duracao_minutos, status, valor_dia_centavos, taxa_dia_centavos, deslocada,
                                     endereco_id, endereco, servico, caracteristicas, local_refeicao, taxas, itens)
    values (v_p.id, (v_at ->> 'sequencia')::int, (v_at ->> 'data')::date, null, (v_at ->> 'horaInicio')::time, (v_at ->> 'duracaoMinutos')::int, 'agendado',
            (v_at ->> 'valorCentavos')::bigint, coalesce((v_at #>> '{taxas,sabado}')::bigint, 0) + coalesce((v_at #>> '{taxas,feriado}')::bigint, 0), false,
            substr(v_rf ->> 'ref', 7)::uuid, (v_rf -> 'endereco') - 'uso' - 'id', v_at ->> 'servico', v_ped #> array['atendimentos', ((v_at ->> 'posicao')::int)::text, 'caracteristicas'],
            coalesce((v_ped #>> array['atendimentos', ((v_at ->> 'posicao')::int)::text, 'localRefeicao'])::boolean, v_a0.local_refeicao), v_at -> 'taxas', v_at -> 'itens');
  end loop;
  -- profissional fixa continua como vínculo (a escala confirma; presença não é prometida)
  insert into public.vinculos_fixos (pedido_id, dia_semana, diarista_id, vigente_desde, criado_por)
  select v_p.id, vf.dia_semana, vf.diarista_id, now(), nullif(s ->> 'id', '')::uuid from public.vinculos_fixos vf where vf.pedido_id = pe.id and vf.encerrado_em is null;
  insert into public.pacotes_gestao (pedido_id, renovacao_modo, anterior_pedido_id) values (v_p.id, g.renovacao_modo, pe.id)
  on conflict (pedido_id) do update set anterior_pedido_id = excluded.anterior_pedido_id;
  update public.pacotes_gestao set proximo_pedido_id = v_p.id, renovacao_situacao = 'renovado', atualizado_em = now() where pedido_id = pe.id;
  perform privado.pacote_evento(pe.id, 'renovado', jsonb_build_object('novo', v_p.id, 'codigo', privado.codigo_pacote(v_p), 'diarias', i, 'origem', p_origem), s, p_origem);
  perform privado.pacote_evento(v_p.id, 'criado_por_renovacao', jsonb_build_object('anterior', pe.id, 'codigo', privado.codigo_pacote(pe)), s, p_origem);
  perform privado.evento('pedido_criado', jsonb_build_object('pedidoId', v_p.id, 'clienteId', c.id));
  return v_p.id;
end $$;

create or replace function public.gerar_renovacao(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; v_id uuid;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('gerar_renovacao', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados)); if r is not null then return r; end if;
  v_id := privado.gerar_renovacao(p_id, coalesce(p_dados -> 'datas', '[]'), s, 'equipe');
  r := jsonb_build_object('id', v_id, 'codigo', (select privado.codigo_pacote(x) from public.pedidos x where x.id = v_id));
  perform privado.idem_gravar('gerar_renovacao', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados), r);
  return r;
end $$;

-- 9.1 rotina da renovação automática: DESLIGADA por padrão; ligada, só cliente fictícia enquanto somenteFicticio = true.
-- Gera o pacote do mês seguinte N dias (padrão 5) antes do dia 1. Impedimento vira pendência (situação a_confirmar), não erro.
create or replace function public.rodar_renovacoes_automaticas(p_hoje date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); cfg jsonb := privado.cfg_pacotes() -> 'renovacao'; hoje date := coalesce(p_hoje, (now() at time zone 'America/Sao_Paulo')::date);
  v_inicio date; pe public.pedidos; v_ok int := 0; v_pend int := 0; v_ult date;
begin
  if coalesce(s ->> 'papel', '') <> 'service_role' then perform privado.exigir_admin(s); end if;
  if not coalesce((cfg ->> 'automaticaLigada')::boolean, false) then return jsonb_build_object('ligada', false, 'geradas', 0, 'pendencias', 0); end if;
  v_inicio := (date_trunc('month', hoje) + interval '1 month')::date;
  if hoje < v_inicio - coalesce((cfg ->> 'antecedenciaDias')::int, 5) then return jsonb_build_object('ligada', true, 'geradas', 0, 'pendencias', 0, 'cedo', true); end if;
  for pe in select x.* from public.pedidos x join public.pacotes_gestao gg on gg.pedido_id = x.id join public.clientes c on c.id = x.cliente_id
             where gg.renovacao_modo = 'automatica' and gg.proximo_pedido_id is null and coalesce(gg.renovacao_situacao, '') not in ('pausada', 'nao_renovado')
               and x.status not in ('cancelado', 'recusado', 'rascunho') and (c.ficticio or not coalesce((cfg ->> 'somenteFicticio')::boolean, true)) loop
    select max(a.data) into v_ult from public.atendimentos a where a.pedido_id = pe.id and a.status <> 'cancelado';
    continue when v_ult is null or v_ult >= v_inicio;
    begin
      perform privado.gerar_renovacao(pe.id, '[]', jsonb_build_object('ator', 'sistema', 'nome', 'Renovação automática'), 'rotina');
      v_ok := v_ok + 1;
    exception when others then
      update public.pacotes_gestao set renovacao_situacao = 'a_confirmar', renovacao_obs = left('Renovação automática não gerada: ' || sqlerrm, 500), atualizado_em = now() where pedido_id = pe.id;
      perform privado.pacote_evento(pe.id, 'renovacao_falhou', jsonb_build_object('erro', left(sqlerrm, 300)), jsonb_build_object('nome', 'Renovação automática'), 'rotina');
      v_pend := v_pend + 1;
    end;
  end loop;
  return jsonb_build_object('ligada', true, 'geradas', v_ok, 'pendencias', v_pend);
end $$;

create or replace function public.salvar_config_pacotes(p_dados jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); v jsonb := privado.cfg_pacotes(); d int; j int;
begin
  perform privado.exigir_admin(s);
  d := coalesce(nullif(p_dados ->> 'antecedenciaDias', '')::int, (v #>> '{renovacao,antecedenciaDias}')::int);
  j := coalesce(nullif(p_dados ->> 'cobrancaJanelaDias', '')::int, (v ->> 'cobrancaJanelaDias')::int);
  if d not between 1 and 20 or j not between 0 and 30 then perform privado.erro('DADOS_INVALIDOS', 'Antecedência de 1 a 20 dias; janela de cobrança de 0 a 30 dias'); end if;
  -- ligar a rotina continua só pra fictícias: somenteFicticio não muda por aqui
  v := jsonb_set(jsonb_set(v, '{renovacao,antecedenciaDias}', to_jsonb(d)), '{cobrancaJanelaDias}', to_jsonb(j));
  if p_dados ? 'automaticaLigada' then v := jsonb_set(v, '{renovacao,automaticaLigada}', to_jsonb(coalesce((p_dados ->> 'automaticaLigada')::boolean, false))); end if;
  insert into public.config_pacotes (id, valor) values (true, v) on conflict (id) do update set valor = excluded.valor, atualizado_em = now();
  return v;
end $$;

-- ---------------------------------------------------------------- 11.1 pendências no "Precisa de você" (sem duplicar)
create or replace function privado.pendencias_pacotes() returns jsonb
language plpgsql stable set search_path = '' as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date; v jsonb := '[]';
begin
  -- NF a emitir ou enviar (e o lembrete geral do dia 25 quando houver NF pendente)
  v := v || coalesce((select jsonb_agg(jsonb_build_object('tipo', 'pacote_nf', 'titulo', case when x.j ->> 'nf' = 'nf_a_emitir' then 'NF a emitir' else 'NF pendente de envio' end,
          'detalhe', concat_ws(' · ', x.j ->> 'codigo', x.j #>> '{cliente,nome}', case when extract(day from hoje) >= 25 then 'lembrete de faturamento do dia 25' end),
          'ref', jsonb_build_object('pedidoId', x.id), 'urgente', extract(day from hoje) >= 25))
     from (select pe.id, privado.pacote_j(pe) j from public.pedidos pe where privado.eh_pacote(pe) and pe.status not in ('rascunho', 'recusado')
             and (coalesce(pe.faturamento, false) or exists (select 1 from public.pagamentos g where g.pedido_id = pe.id and g.nf_emitir))) x
    where x.j ->> 'nf' in ('nf_a_emitir', 'nf_pendente_envio')), '[]');
  -- renovação: falha da automática ou cliente pediu atendimento
  v := v || coalesce((select jsonb_agg(jsonb_build_object('tipo', 'pacote_renovacao', 'titulo', case when g.renovacao_situacao = 'atendimento_solicitado' then 'Renovação: cliente pediu atendimento' else 'Renovação a tratar' end,
          'detalhe', concat_ws(' · ', privado.codigo_pacote(pe), c.nome, g.renovacao_obs), 'ref', jsonb_build_object('pedidoId', pe.id), 'urgente', g.renovacao_situacao = 'atendimento_solicitado'))
     from public.pacotes_gestao g join public.pedidos pe on pe.id = g.pedido_id join public.clientes c on c.id = pe.cliente_id
    where g.proximo_pedido_id is null and (g.renovacao_situacao = 'atendimento_solicitado' or (g.renovacao_situacao = 'a_confirmar' and g.renovacao_obs like 'Renovação automática não gerada%'))), '[]');
  -- desconto especial (condição comercial) perto do fim
  v := v || coalesce((select jsonb_agg(jsonb_build_object('tipo', 'condicao_terminando', 'titulo', 'Condição especial perto do fim', 'detalhe', concat_ws(' · ', c.nome, 'até ' || to_char(x.valido_ate, 'DD/MM')),
          'ref', jsonb_build_object('clienteId', c.id), 'urgente', false))
     from public.condicoes_comerciais x join public.clientes c on c.id = x.cliente_id
    where x.ativa and x.valido_ate between hoje and hoje + 10 and c.anonimizado_em is null), '[]');
  return v;
end $$;

-- painel_pendencias e painel_resumo passam a incluir as de pacotes (iguais à versão da fase C + pendencias_pacotes)
create or replace function public.painel_pendencias() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); l jsonb;
begin
  perform privado.exigir_prime(s);
  l := privado.painel_pendencias_lista() || privado.pendencias_definitivo() || privado.pendencias_pacotes();
  return jsonb_build_object('itens', (select coalesce(jsonb_agg(x order by (x ->> 'urgente')::boolean desc, x ->> 'em'), '[]') from jsonb_array_elements(l) x),
    'urgentes', (select count(*) from jsonb_array_elements(l) x where (x ->> 'urgente')::boolean));
end $$;

create or replace function public.painel_resumo()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare s jsonb := privado.ator(); l jsonb;
begin
  perform privado.exigir_prime(s);
  l := privado.painel_pendencias_lista() || privado.pendencias_definitivo() || privado.pendencias_pacotes();
  return jsonb_build_object('solicitacoesNovas', (select count(*) from public.pedidos where status = 'solicitado'),
    'pendencias', jsonb_array_length(l), 'urgentes', (select count(*) from jsonb_array_elements(l) x where (x ->> 'urgente')::boolean));
end $$;

-- ---------------------------------------------------------------- permissões
do $$ declare f text; begin
  foreach f in array array['pacotes_lista(jsonb)', 'pacote_detalhe(uuid)', 'pacote_acao(uuid, jsonb, text)', 'gerar_renovacao(uuid, jsonb, text)',
                           'rodar_renovacoes_automaticas(date)', 'salvar_config_pacotes(jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
grant execute on function public.rodar_renovacoes_automaticas(date) to service_role;
