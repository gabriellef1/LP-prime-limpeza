-- Módulo Clientes, fase E: perfil individual (cabeçalho padronizado, Resumo, Atendimentos, Endereços e Imóveis).
-- ADITIVA: duas tabelas novas (perfil_cliente, imoveis_detalhe) e funções novas. Nada de drop, rename ou troca de tipo.
-- Leituras e gravações só pela Prime (prime_admin e prime_atendimento); cliente e anônimo não chamam nada daqui.

-- ---------------------------------------------------------------- tabelas
create table if not exists public.perfil_cliente (
  cliente_id uuid primary key references public.clientes(id) on delete cascade,
  profissional_preferida uuid references public.diaristas(id),
  dias_preferidos text[] not null default '{}',
  horario_preferido text,
  preferencias text,
  orientacoes text,                -- orientações gerais pra profissional (reaproveitadas nas próximas contratações)
  observacoes_internas text,       -- só da Prime: nunca vai pra cliente nem profissional
  destaque_agenda boolean not null default false,
  historico jsonb not null default '[]',
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid
);
alter table public.perfil_cliente enable row level security;
alter table public.perfil_cliente force row level security;

create table if not exists public.imoveis_detalhe (
  endereco_id uuid primary key references public.enderecos(id) on delete cascade,
  caracteristicas jsonb not null default '{}',   -- metragem, quartos, banheiros, salas, cozinhas, areaServico, areaExterna, andar, elevador, escadas, animais
  acesso text,                                    -- dado sensível: só a Prime lê
  orientacoes_limpeza text,
  observacoes text,
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid
);
alter table public.imoveis_detalhe enable row level security;
alter table public.imoveis_detalhe force row level security;

-- ---------------------------------------------------------------- rateio (clientes 8.2): maior resto, fecha no centavo
-- Mesmo algoritmo de src/domain/rateio.js (paridade em testa-perfil-homolog).
create or replace function privado.rateio(p_brutos bigint[], p_desconto bigint) returns bigint[]
language plpgsql immutable set search_path = '' as $$
declare n int := coalesce(array_length(p_brutos, 1), 0); total bigint := 0; d bigint; partes bigint[] := '{}'; falta bigint; i int; r record; k int := 0;
begin
  if n = 0 then return '{}'; end if;
  for i in 1..n loop total := total + p_brutos[i]; end loop;
  d := least(greatest(coalesce(p_desconto, 0), 0), total);
  if total = 0 then return p_brutos; end if;
  for i in 1..n loop partes := partes || ((p_brutos[i] * d) / total); end loop;
  falta := d; for i in 1..n loop falta := falta - partes[i]; end loop;
  while falta > 0 loop
    for r in select o.i from (select g i, (p_brutos[g] * d) % total resto from generate_series(1, n) g) o order by o.resto desc, o.i loop
      exit when falta = 0;
      partes[r.i] := partes[r.i] + 1; falta := falta - 1;
    end loop;
  end loop;
  return (select array_agg(p_brutos[g] - partes[g] order by g) from generate_series(1, n) g);
end $$;
create or replace function public.paridade_rateio(p_brutos bigint[], p_desconto bigint) returns bigint[]
language sql immutable security definer set search_path = '' as $$ select privado.rateio(p_brutos, p_desconto) $$;
revoke all on function public.paridade_rateio(bigint[], bigint) from public, anon, authenticated;
grant execute on function public.paridade_rateio(bigint[], bigint) to service_role;

-- valor proporcional de cada diária do pedido: líquido do pacote rateado pelos brutos das diárias não canceladas
create or replace function privado.valores_pedido(p_pedido uuid) returns table (atendimento_id uuid, valor bigint)
language plpgsql stable set search_path = '' as $$
declare ids uuid[]; brutos bigint[]; tot bigint; soma bigint := 0; liq bigint[]; i int; cupom bigint;
begin
  -- valor_dia_centavos já inclui a taxa de sábado/feriado (revisão do Codex): o bruto é ele
  select array_agg(a.id order by a.sequencia), array_agg(coalesce(a.valor_dia_centavos, 0) order by a.sequencia)
    into ids, brutos from public.atendimentos a where a.pedido_id = p_pedido and a.status <> 'cancelado';
  if ids is null then return; end if;
  select coalesce(p.total_centavos, 0) into tot from public.pedidos p where p.id = p_pedido;
  -- cupom de primeira contratação: fica só na primeira diária, fora do rateio (pacotes 6.4)
  select coalesce(sum(u.desconto_centavos), 0) into cupom from public.cupons_uso u where u.pedido_id = p_pedido;
  for i in 1..array_length(brutos, 1) loop soma := soma + brutos[i]; end loop;
  cupom := least(cupom, greatest(soma - tot, 0));
  liq := privado.rateio(brutos, greatest(soma - tot - cupom, 0));
  liq[1] := greatest(liq[1] - cupom, 0);
  for i in 1..array_length(ids, 1) loop atendimento_id := ids[i]; valor := liq[i]; return next; end loop;
end $$;

-- ---------------------------------------------------------------- situação financeira da cliente (6.1)
create or replace function privado.financeiro_cliente(p_cliente uuid) returns jsonb
language sql stable set search_path = '' as $$
  -- valor_centavos já é líquido (desconto_centavos é só informativo)
  with g as (select x.valor_centavos v, x.vence_em from public.pagamentos x join public.pedidos p on p.id = x.pedido_id
              where p.cliente_id = p_cliente and x.status in ('pendente', 'informado_pelo_cliente') and p.status not in ('cancelado', 'recusado'))
  select jsonb_build_object(
    'situacao', case when exists (select 1 from g where g.vence_em < (now() at time zone 'America/Sao_Paulo')::date) then 'atraso'
                     when exists (select 1 from g) then 'pendente' else 'em_dia' end,
    'vencidoCentavos', coalesce((select sum(g.v) from g where g.vence_em < (now() at time zone 'America/Sao_Paulo')::date), 0),
    'pendenteCentavos', coalesce((select sum(g.v) from g where g.vence_em >= (now() at time zone 'America/Sao_Paulo')::date or g.vence_em is null), 0))
$$;

-- ---------------------------------------------------------------- perfil_cliente: cabeçalho + Resumo
create or replace function public.perfil_cliente(p_cliente uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); c public.clientes; pf public.perfil_cliente; v_prox jsonb; v_princ jsonb; v_cond jsonb; v_tipo text;
  v_realizados int; v_pacotes int; v_recl int; v_recl_pend int;
begin
  perform privado.exigir_prime(s);
  select * into c from public.clientes where id = p_cliente;
  if not found or c.anonimizado_em is not null then perform privado.erro('NAO_ENCONTRADO', 'Cliente não encontrada'); end if;
  select * into pf from public.perfil_cliente where cliente_id = c.id;
  select count(*) into v_realizados from public.atendimentos a join public.pedidos p on p.id = a.pedido_id where p.cliente_id = c.id and a.status in ('finalizado', 'avaliado');
  select count(*) into v_pacotes from public.pedidos p where p.cliente_id = c.id and p.modalidade = 'pacote' and p.status not in ('rascunho', 'cancelado', 'recusado', 'concluido')
    and exists (select 1 from public.atendimentos a where a.pedido_id = p.id and a.status in ('agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento'));
  select count(*), count(*) filter (where o.estado in ('aberto', 'em_analise')) into v_recl, v_recl_pend from public.ocorrencias o where o.cliente_id = c.id;
  select to_jsonb(x) - 'cliente_id' into v_cond from public.condicoes_comerciais x where x.cliente_id = c.id and x.ativa;
  v_tipo := case when c.parceria is not null and c.parceria::text not in ('null', '{}', '""', 'false') then 'parceira'
                 when v_pacotes > 0 or exists (select 1 from public.vinculos_fixos vf join public.pedidos p on p.id = vf.pedido_id where p.cliente_id = c.id and vf.encerrado_em is null) then 'recorrente'
                 else 'avulsa' end;
  select jsonb_build_object('atendimentoId', a.id, 'data', a.data, 'horaInicio', a.hora_inicio, 'duracaoMinutos', a.duracao_minutos, 'servico', coalesce(a.servico, p.pacote ->> 'tipoServico'),
           'status', a.status, 'imovel', coalesce(a.endereco ->> 'apelido', a.endereco ->> 'bairro'), 'profissional', d.nome, 'modalidade', p.modalidade)
    into v_prox from public.atendimentos a join public.pedidos p on p.id = a.pedido_id left join public.diaristas d on d.id = a.diarista_id
   where p.cliente_id = c.id and a.status in ('agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento') and a.data >= (now() at time zone 'America/Sao_Paulo')::date
   order by a.data, a.hora_inicio nulls last limit 1;
  select privado.j_endereco(e) into v_princ from public.enderecos e where e.cliente_id = c.id and e.ativo order by e.principal desc, e.criado_em limit 1;
  return jsonb_build_object(
    'cabecalho', jsonb_build_object('id', c.id, 'nome', c.nome, 'tipo', c.tipo,
      'situacao', case when privado.cliente_definitivo(c) then 'ativo' else 'pre_cadastro' end,
      'perfilComercial', v_tipo, 'alertas', privado.alertas_ativos(c.id),
      'atendimentos', v_realizados, 'pacotesAtivos', v_pacotes, 'reclamacoes', v_recl, 'reclamacoesPendentes', v_recl_pend,
      'financeiro', privado.financeiro_cliente(c.id)),
    'dados', jsonb_build_object('nome', c.nome, 'razaoSocial', c.razao_social, 'tipoDocumento', c.tipo_documento, 'documento', c.documento, 'telefone', c.telefone,
      'email', c.email, 'criadoEm', c.criado_em, 'origem', case when c.importacao ->> 'origemCadastro' = 'interno' then 'interno' else c.origem end, 'temAcesso', c.usuario_id is not null),
    'comercial', jsonb_build_object('tipo', v_tipo, 'parceria', c.parceria, 'condicao', v_cond),
    'preferencias', jsonb_build_object('profissionalPreferida', pf.profissional_preferida, 'profissionalPreferidaNome', (select nome from public.diaristas where id = pf.profissional_preferida),
      'profissionaisFixas', coalesce((select jsonb_agg(distinct d.nome) from public.vinculos_fixos vf join public.pedidos p on p.id = vf.pedido_id join public.diaristas d on d.id = vf.diarista_id
                                       where p.cliente_id = c.id and vf.encerrado_em is null), '[]'),
      'diasPreferidos', coalesce(to_jsonb(pf.dias_preferidos), '[]'), 'horarioPreferido', pf.horario_preferido, 'texto', pf.preferencias),
    'orientacoes', jsonb_build_object('gerais', pf.orientacoes, 'internas', pf.observacoes_internas, 'destaqueAgenda', coalesce(pf.destaque_agenda, false),
      'atualizadoEm', pf.atualizado_em, 'historico', coalesce(pf.historico, '[]')),
    'proximo', v_prox, 'imovelPrincipal', v_princ);
end $$;

-- preferências, orientações gerais e observações internas (histórico guardado; observação livre nunca vira desconto)
create or replace function public.salvar_perfil_cliente(p_cliente uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; ant public.perfil_cliente; v_dias text[]; v_prof uuid;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('salvar_perfil_cliente', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados)); if r is not null then return r; end if;
  perform 1 from public.clientes where id = p_cliente and anonimizado_em is null for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Cliente não encontrada'); end if;
  if jsonb_typeof(coalesce(p_dados, 'null')) <> 'object' then perform privado.erro('DADOS_INVALIDOS', 'Dados inválidos'); end if;
  select coalesce(array_agg(x), '{}') into v_dias from jsonb_array_elements_text(coalesce(p_dados -> 'diasPreferidos', '[]')) x where x in ('seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom');
  v_prof := nullif(p_dados ->> 'profissionalPreferida', '')::uuid;
  if v_prof is not null and not exists (select 1 from public.diaristas where id = v_prof) then perform privado.erro('DADOS_INVALIDOS', 'Profissional não encontrada'); end if;
  if char_length(coalesce(p_dados ->> 'preferencias', '')) > 1000 or char_length(coalesce(p_dados ->> 'orientacoes', '')) > 2000 or char_length(coalesce(p_dados ->> 'internas', '')) > 2000 then
    perform privado.erro('DADOS_INVALIDOS', 'Texto longo demais');
  end if;
  select * into ant from public.perfil_cliente where cliente_id = p_cliente;
  insert into public.perfil_cliente as t (cliente_id, profissional_preferida, dias_preferidos, horario_preferido, preferencias, orientacoes, observacoes_internas, destaque_agenda, historico, atualizado_em, atualizado_por)
  values (p_cliente, v_prof, v_dias, left(nullif(trim(p_dados ->> 'horarioPreferido'), ''), 60), nullif(trim(p_dados ->> 'preferencias'), ''), nullif(trim(p_dados ->> 'orientacoes'), ''),
          nullif(trim(p_dados ->> 'internas'), ''), coalesce((p_dados ->> 'destaqueAgenda')::boolean, false), '[]', now(), (s ->> 'id')::uuid)
  on conflict (cliente_id) do update set profissional_preferida = excluded.profissional_preferida, dias_preferidos = excluded.dias_preferidos, horario_preferido = excluded.horario_preferido,
    preferencias = excluded.preferencias, orientacoes = excluded.orientacoes, observacoes_internas = excluded.observacoes_internas, destaque_agenda = excluded.destaque_agenda,
    historico = (t.historico || jsonb_build_array(jsonb_build_object('em', t.atualizado_em, 'por', t.atualizado_por, 'preferencias', t.preferencias, 'orientacoes', t.orientacoes, 'internas', t.observacoes_internas))),
    atualizado_em = now(), atualizado_por = excluded.atualizado_por;
  r := jsonb_build_object('ok', true);
  perform privado.idem_gravar('salvar_perfil_cliente', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados), r);
  return r;
end $$;

-- 7.1 edição autorizada dos dados cadastrais (sem trocar documento; duplicidade de telefone e e-mail barrada)
create or replace function public.editar_dados_cliente(p_cliente uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; c public.clientes; v_nome text; v_tel text; v_email text;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('editar_dados_cliente', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados)); if r is not null then return r; end if;
  select * into c from public.clientes where id = p_cliente and anonimizado_em is null for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Cliente não encontrada'); end if;
  v_nome := regexp_replace(trim(coalesce(p_dados ->> 'nome', c.nome)), '\s+', ' ', 'g');
  v_tel := regexp_replace(coalesce(p_dados ->> 'telefone', c.telefone, ''), '\D', '', 'g');
  v_email := lower(trim(coalesce(p_dados ->> 'email', c.email, '')));
  if char_length(v_nome) < 3 or char_length(v_nome) > 120 then perform privado.erro('DADOS_INVALIDOS', 'Informe o nome', '{"nome": "Informe o nome"}'); end if;
  if v_tel !~ '^[1-9][0-9]{9,10}$' then perform privado.erro('DADOS_INVALIDOS', 'Telefone inválido', '{"telefone": "Telefone com DDD"}'); end if;
  if v_email <> '' and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform privado.erro('DADOS_INVALIDOS', 'E-mail inválido', '{"email": "E-mail inválido"}'); end if;
  if exists (select 1 from public.clientes x where x.id <> c.id and x.anonimizado_em is null and (regexp_replace(coalesce(x.telefone, ''), '\D', '', 'g') = v_tel or (v_email <> '' and lower(x.email) = v_email))) then
    perform privado.erro('CONFLITO', 'Já existe outro cadastro com esse telefone ou e-mail.');
  end if;
  update public.clientes set nome = v_nome, telefone = v_tel, email = nullif(v_email, ''), atualizado_em = now() where id = c.id;
  insert into public.auditoria (tabela, registro_id, operacao, ator_user_id, ator_papel, depois)
  values ('clientes', c.id, 'UPDATE', auth.uid(), s ->> 'papel', jsonb_build_object('acao', 'editar_dados_cliente', 'campos', array_remove(array[case when v_nome <> c.nome then 'nome' end,
          case when v_tel <> regexp_replace(coalesce(c.telefone, ''), '\D', '', 'g') then 'telefone' end, case when v_email <> lower(coalesce(c.email, '')) then 'email' end], null)));
  r := jsonb_build_object('ok', true);
  perform privado.idem_gravar('editar_dados_cliente', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados), r);
  return r;
end $$;

-- ---------------------------------------------------------------- 08: atendimentos da cliente (mesmos registros da Agenda)
create or replace function public.perfil_atendimentos(p_cliente uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); v_de date; v_ate date; v_pag int; v_tam int; hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  perform privado.exigir_prime(s);
  p := coalesce(p, '{}');
  v_de := nullif(p ->> 'de', '')::date; v_ate := nullif(p ->> 'ate', '')::date;
  v_tam := case when (p ->> 'tamanho') in ('15', '30', '50') then (p ->> 'tamanho')::int else 15 end;
  v_pag := greatest(coalesce(nullif(p ->> 'pagina', '')::int, 1), 1);
  return (
    with base as (
      select a.*, pe.modalidade, pe.numero_solicitacao, pe.status pedido_status, pe.pacote pedido_pacote, d.nome prof_nome,
        (select v.valor from privado.valores_pedido(pe.id) v where v.atendimento_id = a.id) valor_prop,
        (select av.nota_final from public.avaliacoes av where av.atendimento_id = a.id limit 1) nota,
        exists (select 1 from public.ocorrencias o where o.atendimento_id = a.id) tem_recl
      from public.atendimentos a join public.pedidos pe on pe.id = a.pedido_id left join public.diaristas d on d.id = a.diarista_id
      where pe.cliente_id = p_cliente and pe.status <> 'rascunho'
        and (v_de is null or a.data >= v_de) and (v_ate is null or a.data <= v_ate)),
    fin as (
      select b.*,
        case when b.modalidade = 'pacote' then
               case when exists (select 1 from public.pagamentos g where g.pedido_id = b.pedido_id and g.status in ('pendente', 'informado_pelo_cliente') and g.vence_em < hoje) then 'pacote_atraso'
                    when exists (select 1 from public.pagamentos g where g.pedido_id = b.pedido_id and g.status in ('pendente', 'informado_pelo_cliente')) then 'pacote_aberto'
                    else 'pacote' end
             else coalesce((select case when g.status = 'confirmado' then 'pago' when g.status = 'estornado' then 'estornado' when g.status = 'cancelado' then 'cancelado'
                                        when g.vence_em < hoje then 'atraso' else 'aberto' end
                              from public.pagamentos g where g.atendimento_id = b.id order by g.criado_em desc limit 1),
                           (select case when g.status = 'confirmado' then 'pago' when g.vence_em < hoje then 'atraso' else 'aberto' end
                              from public.pagamentos g where g.pedido_id = b.pedido_id and g.atendimento_id is null order by g.criado_em desc limit 1), 'sem_cobranca') end pagamento,
        case when b.status = 'cancelado' then 'cancelado' when b.data_original is not null then 'reagendado'
             when b.status in ('finalizado', 'avaliado') then 'concluido' else 'agendado' end situacao,
        case when b.status not in ('finalizado', 'avaliado') then 'nao_aplicavel' when b.nota is null then 'nao_respondida' else 'recebida' end avaliacao
      from base b),
    f as (
      select * from fin
      where (coalesce(p ->> 'situacao', '') = '' or situacao = p ->> 'situacao')
        and (coalesce(p ->> 'profissional', '') = '' or diarista_id::text = p ->> 'profissional')
        and (coalesce(p ->> 'imovel', '') = '' or endereco_id::text = p ->> 'imovel')
        and (coalesce(p ->> 'servico', '') = '' or servico = p ->> 'servico')
        and (coalesce(p ->> 'carga', '') = '' or duracao_minutos = (p ->> 'carga')::int * 60)
        and (coalesce(p ->> 'modalidade', '') = '' or (p ->> 'modalidade' = 'pacote') = (modalidade = 'pacote'))
        and (coalesce(p ->> 'pacote', '') = '' or pedido_id::text = p ->> 'pacote')
        and (coalesce(p ->> 'avaliacao', '') = '' or avaliacao = p ->> 'avaliacao')
        and (coalesce(p ->> 'reclamacoes', '') = '' or tem_recl)
        and (coalesce(p ->> 'financeiro', '') = '' or (p ->> 'financeiro' = 'atraso' and pagamento in ('atraso', 'pacote_atraso'))
             or (p ->> 'financeiro' = 'aberto' and pagamento in ('aberto', 'pacote_aberto')) or (p ->> 'financeiro' = 'pago' and pagamento in ('pago', 'pacote'))))
    select jsonb_build_object(
      'indicadores', jsonb_build_object('concluidos', (select count(*) from fin where situacao = 'concluido'), 'reagendados', (select count(*) from fin where situacao = 'reagendado'),
                                        'cancelados', (select count(*) from fin where situacao = 'cancelado'), 'todos', (select count(*) from fin)),
      'total', (select count(*) from f),
      'itens', coalesce((select jsonb_agg(x order by x.ordem_data desc, x.ordem_hora desc) from (
        select f.data ordem_data, f.hora_inicio ordem_hora, jsonb_build_object('id', f.id, 'pedidoId', f.pedido_id, 'numero', f.numero_solicitacao, 'data', f.data, 'horaInicio', f.hora_inicio,
          'servico', coalesce(f.servico, f.pedido_pacote ->> 'tipoServico'), 'profissional', f.prof_nome, 'profissionalId', f.diarista_id,
          'duracaoMinutos', f.duracao_minutos, 'imovel', coalesce(f.endereco ->> 'apelido', f.endereco ->> 'bairro'), 'bairro', f.endereco ->> 'bairro', 'cidade', f.endereco ->> 'cidade',
          'valorCentavos', coalesce(f.valor_prop, f.valor_dia_centavos), 'modalidade', f.modalidade, 'sequencia', f.sequencia,
          'diariasPacote', case when f.modalidade = 'pacote' then (select count(*) from public.atendimentos z where z.pedido_id = f.pedido_id and z.status <> 'cancelado') end,
          'pagamento', f.pagamento, 'avaliacao', f.avaliacao, 'nota', f.nota, 'reclamacao', f.tem_recl, 'situacao', f.situacao, 'status', f.status) x
        from f order by f.data desc, f.hora_inicio desc nulls last limit v_tam offset (v_pag - 1) * v_tam) x(ordem_data, ordem_hora, x)), '[]'),
      'pagina', v_pag, 'tamanho', v_tam,
      'opcoes', jsonb_build_object(
        'profissionais', coalesce((select jsonb_agg(distinct jsonb_build_object('id', diarista_id, 'nome', prof_nome)) from base where diarista_id is not null), '[]'),
        'imoveis', coalesce((select jsonb_agg(distinct jsonb_build_object('id', endereco_id, 'nome', coalesce(endereco ->> 'apelido', endereco ->> 'bairro'))) from base where endereco_id is not null), '[]'),
        'pacotes', coalesce((select jsonb_agg(distinct jsonb_build_object('id', pedido_id, 'numero', numero_solicitacao)) from base where modalidade = 'pacote'), '[]')))
  );
end $$;

-- ---------------------------------------------------------------- 09: endereços e imóveis
create or replace function public.perfil_imoveis(p_cliente uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); cfg jsonb := privado.cfg_v3();
begin
  perform privado.exigir_prime(s);
  if not exists (select 1 from public.clientes where id = p_cliente and anonimizado_em is null) then perform privado.erro('NAO_ENCONTRADO', 'Cliente não encontrada'); end if;
  return jsonb_build_object(
    'imoveis', coalesce((select jsonb_agg(privado.j_endereco(e) || jsonb_build_object('usoUnico', e.uso_unico, 'ativo', e.ativo, 'inativadoMotivo', e.inativado_motivo,
        'caracteristicas', coalesce(dt.caracteristicas, (select a.caracteristicas from public.atendimentos a where a.endereco_id = e.id order by a.data desc limit 1), '{}'),
        'acesso', dt.acesso, 'orientacoesLimpeza', dt.orientacoes_limpeza, 'observacoes', dt.observacoes,
        'cobertura', case when r is null then 'autorizacao' when coalesce((r ->> 'sobConsulta')::boolean, false) then 'autorizacao'
                          when coalesce((r ->> 'taxaCentavos')::bigint, 0) > 0 then 'adicional' else 'atendida' end,
        'regiao', r ->> 'nome', 'adicionalCentavos', coalesce((r ->> 'taxaCentavos')::bigint, 0),
        'atendimentos', (select count(*) from public.atendimentos a where a.endereco_id = e.id and a.status <> 'cancelado'),
        'autorizacao', (select jsonb_build_object('situacao', z.situacao, 'expiraEm', z.expira_em, 'usadoEm', z.usado_em) from public.autorizacoes_cep z
                         where z.cliente_id = e.cliente_id and privado.so_digitos(z.cep) = privado.so_digitos(e.cep) order by z.criado_em desc limit 1))
        order by e.ativo desc, e.principal desc, e.uso_unico, e.criado_em)
      from public.enderecos e left join public.imoveis_detalhe dt on dt.endereco_id = e.id
      cross join lateral (select privado.v3_regiao(jsonb_build_object('cep', e.cep, 'cidade', e.cidade, 'uf', e.uf), cfg) r) rr
      where e.cliente_id = p_cliente), '[]'));
end $$;

create or replace function public.salvar_imovel_detalhe(p_endereco uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; e public.enderecos; v_car jsonb := '{}'; k text;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('salvar_imovel_detalhe', s, p_chave, jsonb_build_object('e', p_endereco, 'd', p_dados)); if r is not null then return r; end if;
  select * into e from public.enderecos where id = p_endereco for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Imóvel não encontrado'); end if;
  if jsonb_typeof(coalesce(p_dados -> 'caracteristicas', '{}')) <> 'object' then perform privado.erro('DADOS_INVALIDOS', 'Características inválidas'); end if;
  -- só números inteiros de 0 a 2000 nas contagens; booleanos onde é sim/não; animais como objeto
  for k in select jsonb_object_keys(coalesce(p_dados -> 'caracteristicas', '{}')) loop
    if k in ('metragem', 'quartos', 'banheiros', 'salas', 'cozinhas', 'areaServico', 'areaExterna', 'andar', 'escadas') then
      if (p_dados -> 'caracteristicas' ->> k) !~ '^[0-9]{1,4}$' then perform privado.erro('DADOS_INVALIDOS', 'Use números inteiros nas características'); end if;
      v_car := v_car || jsonb_build_object(k, (p_dados -> 'caracteristicas' ->> k)::int);
    elsif k = 'elevador' then v_car := v_car || jsonb_build_object(k, (p_dados -> 'caracteristicas' ->> k)::boolean);
    elsif k = 'animais' and jsonb_typeof(p_dados -> 'caracteristicas' -> k) = 'object' then
      v_car := v_car || jsonb_build_object('animais', jsonb_build_object('caes', least(greatest(coalesce((p_dados -> 'caracteristicas' -> k ->> 'caes')::int, 0), 0), 20),
                                                                         'gatos', least(greatest(coalesce((p_dados -> 'caracteristicas' -> k ->> 'gatos')::int, 0), 0), 20)));
    end if;
  end loop;
  if char_length(coalesce(p_dados ->> 'acesso', '')) > 1000 or char_length(coalesce(p_dados ->> 'orientacoesLimpeza', '')) > 2000 or char_length(coalesce(p_dados ->> 'observacoes', '')) > 2000 then
    perform privado.erro('DADOS_INVALIDOS', 'Texto longo demais');
  end if;
  insert into public.imoveis_detalhe as t (endereco_id, caracteristicas, acesso, orientacoes_limpeza, observacoes, atualizado_em, atualizado_por)
  values (e.id, v_car, nullif(trim(p_dados ->> 'acesso'), ''), nullif(trim(p_dados ->> 'orientacoesLimpeza'), ''), nullif(trim(p_dados ->> 'observacoes'), ''), now(), (s ->> 'id')::uuid)
  on conflict (endereco_id) do update set caracteristicas = excluded.caracteristicas, acesso = excluded.acesso, orientacoes_limpeza = excluded.orientacoes_limpeza,
    observacoes = excluded.observacoes, atualizado_em = now(), atualizado_por = excluded.atualizado_por;
  if coalesce((p_dados ->> 'apelido'), '') <> '' then update public.enderecos set apelido = left(trim(p_dados ->> 'apelido'), 60) where id = e.id; end if;
  r := jsonb_build_object('ok', true);
  perform privado.idem_gravar('salvar_imovel_detalhe', s, p_chave, jsonb_build_object('e', p_endereco, 'd', p_dados), r);
  return r;
end $$;

-- 9.4 definir como principal (um principal ativo por cliente)
create or replace function public.definir_imovel_principal(p_endereco uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); e public.enderecos;
begin
  perform privado.exigir_prime(s);
  select * into e from public.enderecos where id = p_endereco and ativo and not uso_unico for update;
  if not found then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Só um imóvel salvo e ativo pode ser o principal'); end if;
  update public.enderecos set principal = false where cliente_id = e.cliente_id and principal and id <> e.id;
  update public.enderecos set principal = true where id = e.id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- permissões: só usuário autenticado chama; a função exige a Prime
do $$ declare f text; begin
  foreach f in array array['perfil_cliente(uuid)', 'salvar_perfil_cliente(uuid, jsonb, text)', 'editar_dados_cliente(uuid, jsonb, text)', 'perfil_atendimentos(uuid, jsonb)',
                           'perfil_imoveis(uuid)', 'salvar_imovel_detalhe(uuid, jsonb, text)', 'definir_imovel_principal(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
