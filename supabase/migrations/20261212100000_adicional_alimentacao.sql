-- Rodada 30/11/2026, item 10 (complemento 3 da Isa): adicional de alimentação. ADITIVA (colunas, tabela, funções).
-- Só diárias de 6h e 8h, quando aplicável (marcação na diária > regra do pacote > regra da cliente; padrão: não).
-- Valor por profissional em Configurações da Prime (padrão R$ 25,00). A geração "no início do dia" é uma rotina pronta e
-- NÃO agendada (homolog sem rotina nova): public.rodar_adicionais_alimentacao(data), só papel de serviço. Cada adicional
-- gerado vira pendência no Precisa de você (nome, valor, Pix da profissional, OK pra confirmar; sem comprovante).
-- Confirmado, é um lançamento separado ("Adicional de alimentação") na Carteira da profissional e no Financeiro: não
-- entra no cálculo do repasse (privado.calcular_repasse não muda), então não desconta nem duplica no fechamento.
-- Diária cancelada antes da geração não gera; cancelada depois, o pendente é cancelado e o pago fica no histórico.

alter table public.diaristas add column if not exists chave_pix text check (chave_pix is null or char_length(chave_pix) between 1 and 77);
alter table public.atendimentos add column if not exists adicional_alimentacao boolean;   -- marcação na diária (nulo = segue a regra)
alter table public.clientes add column if not exists adicional_alimentacao boolean;       -- regra da cliente

create table if not exists public.adicionais_alimentacao (
  id uuid primary key default gen_random_uuid(),
  atendimento_id uuid not null references public.atendimentos (id),
  diarista_id uuid not null references public.diaristas (id),
  data date not null,
  valor_centavos bigint not null check (valor_centavos >= 0),
  situacao text not null default 'pendente' check (situacao in ('pendente', 'pago', 'cancelado')),
  gerado_em timestamptz not null default now(),
  pago_em timestamptz, pago_por uuid, pago_por_nome text,
  cancelado_em timestamptz,
  unique (atendimento_id, diarista_id)
);
create index if not exists adicionais_alimentacao_data on public.adicionais_alimentacao (data);
alter table public.adicionais_alimentacao enable row level security;
alter table public.adicionais_alimentacao force row level security;
revoke all on public.adicionais_alimentacao from public, anon, authenticated;

create or replace function privado.alimentacao_aplicavel(p_duracao int, p_marcacao boolean, p_pacote boolean, p_cliente boolean) returns boolean
language sql immutable set search_path = '' as $$
  select p_duracao in (360, 480) and coalesce(p_marcacao, p_pacote, p_cliente, false)
$$;

/** Rotina do início do dia: um adicional por profissional por diária aplicável da data (idempotente). */
create or replace function privado.gerar_adicionais_alimentacao(p_data date) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  insert into public.adicionais_alimentacao (atendimento_id, diarista_id, data, valor_centavos)
  select a.id, a.diarista_id, a.data, coalesce((privado.cfg_prime() ->> 'alimentacaoValorCentavos')::bigint, 2500)
    from public.atendimentos a join public.pedidos pe on pe.id = a.pedido_id join public.clientes c on c.id = pe.cliente_id
   where a.data = p_data and a.diarista_id is not null and a.status in ('agendado', 'confirmado', 'diarista_a_caminho', 'em_andamento', 'finalizado', 'avaliado')
     and privado.alimentacao_aplicavel(a.duracao_minutos, a.adicional_alimentacao, (pe.pacote ->> 'adicionalAlimentacao')::boolean, c.adicional_alimentacao)
  on conflict (atendimento_id, diarista_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
create or replace function public.rodar_adicionais_alimentacao(p_data date) returns int
language sql security definer set search_path = '' as $$ select privado.gerar_adicionais_alimentacao(p_data) $$;
revoke execute on function public.rodar_adicionais_alimentacao(date) from public, anon, authenticated;
grant execute on function public.rodar_adicionais_alimentacao(date) to service_role;

-- diária cancelada depois de gerado: o pendente é cancelado; o pago fica como está (histórico)
create or replace function privado.alimentacao_diaria_cancelada() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'cancelado' and old.status is distinct from 'cancelado' then
    update public.adicionais_alimentacao set situacao = 'cancelado', cancelado_em = now() where atendimento_id = new.id and situacao = 'pendente';
  end if;
  return new;
end $$;
drop trigger if exists alimentacao_diaria_cancelada on public.atendimentos;
create trigger alimentacao_diaria_cancelada after update of status on public.atendimentos for each row execute function privado.alimentacao_diaria_cancelada();

/** OK do Precisa de você: confirma o pagamento do adicional (sem comprovante). Idempotente. */
create or replace function public.confirmar_adicional_alimentacao(p_id uuid, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; x public.adicionais_alimentacao;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('confirmarAdicionalAlimentacao', s, p_chave, jsonb_build_object('id', p_id));
  if r is not null then return r; end if;
  select * into x from public.adicionais_alimentacao where id = p_id for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Adicional não encontrado'); end if;
  if x.situacao = 'cancelado' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'A diária foi cancelada: este adicional não é devido.'); end if;
  if x.situacao = 'pendente' then
    update public.adicionais_alimentacao set situacao = 'pago', pago_em = now(), pago_por = nullif(s ->> 'id', '')::uuid, pago_por_nome = privado.nome_ator(s) where id = p_id returning * into x;
  end if;
  r := jsonb_build_object('id', x.id, 'situacao', x.situacao, 'pagoEm', x.pago_em);
  perform privado.idem_gravar('confirmarAdicionalAlimentacao', s, p_chave, jsonb_build_object('id', p_id), r);
  return r;
end $$;

/** Lançamentos "Adicional de alimentação" (Carteira da profissional e Financeiro): filtros diarista, de, ate, situacao. */
create or replace function public.adicionais_alimentacao_lista(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  perform privado.exigir_prime(s);
  p := coalesce(p, '{}');
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'tipo', 'Adicional de alimentação', 'diaristaId', x.diarista_id, 'profissional', d.nome, 'chavePix', d.chave_pix,
      'atendimentoId', x.atendimento_id, 'data', x.data, 'valorCentavos', x.valor_centavos, 'situacao', x.situacao, 'pagoEm', x.pago_em, 'pagoPor', x.pago_por_nome, 'canceladoEm', x.cancelado_em)
      order by x.data desc, d.nome)
    from public.adicionais_alimentacao x join public.diaristas d on d.id = x.diarista_id
   where (coalesce(p ->> 'diarista', '') = '' or x.diarista_id::text = p ->> 'diarista')
     and (coalesce(p ->> 'de', '') = '' or x.data >= (p ->> 'de')::date) and (coalesce(p ->> 'ate', '') = '' or x.data <= (p ->> 'ate')::date)
     and (coalesce(p ->> 'situacao', '') = '' or x.situacao = p ->> 'situacao')), '[]');
end $$;

/** Marcação na diária, regra do pacote ou da cliente (null = tira a marcação e volta à regra). */
create or replace function public.marcar_adicional_alimentacao(p_alvo text, p_id uuid, p_valor boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  perform privado.exigir_prime(s);
  if p_alvo = 'diaria' then update public.atendimentos set adicional_alimentacao = p_valor where id = p_id;
  elsif p_alvo = 'cliente' then update public.clientes set adicional_alimentacao = p_valor where id = p_id;
  elsif p_alvo = 'pacote' then update public.pedidos set pacote = case when p_valor is null then pacote - 'adicionalAlimentacao' else coalesce(pacote, '{}') || jsonb_build_object('adicionalAlimentacao', p_valor) end where id = p_id;
  else perform privado.erro('DADOS_INVALIDOS', 'Alvo inválido'); end if;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Registro não encontrado'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.salvar_chave_pix_profissional(p_diarista uuid, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); v text := nullif(trim(coalesce(p_chave, '')), '');
begin
  perform privado.exigir_admin(s);
  if v is not null and char_length(v) > 77 then perform privado.erro('DADOS_INVALIDOS', 'Chave Pix muito longa'); end if;
  update public.diaristas set chave_pix = v where id = p_diarista;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Profissional não encontrada'); end if;
  return jsonb_build_object('ok', true, 'chavePix', v);
end $$;

revoke execute on function public.confirmar_adicional_alimentacao(uuid, text), public.adicionais_alimentacao_lista(jsonb), public.marcar_adicional_alimentacao(text, uuid, boolean), public.salvar_chave_pix_profissional(uuid, text) from public, anon;
grant execute on function public.confirmar_adicional_alimentacao(uuid, text), public.adicionais_alimentacao_lista(jsonb), public.marcar_adicional_alimentacao(text, uuid, boolean), public.salvar_chave_pix_profissional(uuid, text) to authenticated, service_role;

-- redefinida a partir de 20261209100000_lgpd_nao_prospectar.sql (+ adicional de alimentação)
create or replace function privado.pendencias_rodada() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_agg(jsonb_build_object('id', 'lgpd:' || t.id, 'tipo', 'lgpd_prazo', 'categoria', 'lgpd', 'urgente', sp = 'vencido',
      'titulo', 'Pedido de dados (LGPD): ' || split_part(coalesce(c.nome, d.nome, 'Titular'), ' ', 1),
      'sub', case t.tipo when 'acesso' then 'Acesso aos dados' else 'Exclusão dos dados' end || case when sp = 'vencido' then ' · venceu em ' else ' · vence em ' end
        || to_char((t.criado_em + make_interval(days => privado.lgpd_prazo_dias(t.tipo))) at time zone 'America/Sao_Paulo', 'DD/MM'),
      'ref', jsonb_build_object('pedidoTitularId', t.id, 'clienteId', c.id), 'em', t.criado_em + make_interval(days => privado.lgpd_prazo_dias(t.tipo))))
    from (select t.*, privado.lgpd_situacao_prazo(t.criado_em, t.tipo, t.estado <> 'aberto', now()) sp from public.pedidos_titular t where t.estado = 'aberto') t
    left join public.clientes c on t.titular_tipo = 'cliente' and c.id = t.titular_id
    left join public.diaristas d on t.titular_tipo = 'diarista' and d.id = t.titular_id
   where t.sp in ('proximo', 'vencido')), '[]')
  -- item 10: adicional de alimentação gerado e ainda não pago (uma pendência por profissional), do dia e atrasados
  || coalesce((select jsonb_agg(jsonb_build_object('id', 'ali:' || x.id, 'tipo', 'adicional_alimentacao', 'categoria', 'financeiro', 'urgente', x.data < (now() at time zone 'America/Sao_Paulo')::date,
      'titulo', 'Adicional de alimentação: ' || d.nome,
      'sub', replace(to_char(x.valor_centavos / 100.0, 'FM"R$ "999990D00'), '.', ',') || ' · Pix: ' || coalesce(d.chave_pix, 'não cadastrado') || ' · repasse integral no próprio dia, antes do almoço',
      'ref', jsonb_build_object('adicionalId', x.id, 'diaristaId', d.id, 'atendimentoId', x.atendimento_id, 'valorCentavos', x.valor_centavos, 'chavePix', d.chave_pix, 'data', x.data), 'em', x.data))
    from public.adicionais_alimentacao x join public.diaristas d on d.id = x.diarista_id
   where x.situacao = 'pendente' and x.data <= (now() at time zone 'America/Sao_Paulo')::date), '[]')
$$;

-- redefinida a partir de 20261203100000_pacotes_f.sql (+ marcação do adicional na diária)
create or replace function public.pacote_detalhe(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); pe public.pedidos; c public.clientes;
begin
  perform privado.exigir_prime(s);
  select * into pe from public.pedidos where id = p_id;
  if not found or not privado.eh_pacote(pe) then perform privado.erro('NAO_ENCONTRADO', 'Pacote não encontrado'); end if;
  select * into c from public.clientes where id = pe.cliente_id;
  return privado.pacote_j(pe) || jsonb_build_object(
    'diarias', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'adicionalAlimentacao', a.adicional_alimentacao, 'sequencia', a.sequencia, 'data', a.data, 'horaInicio', a.hora_inicio, 'duracaoMinutos', a.duracao_minutos,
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

-- redefinida a partir de 20261018120000_painel_v2_telas.sql (+ chave Pix da profissional)
create or replace function public.painel_profissionais(p_filtro jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); f jsonb := coalesce(p_filtro, '{}'); v_hoje date := privado.hoje_sp(); v_busca text := lower(trim(coalesce(f ->> 'busca', '')));
begin
  perform privado.exigir_prime(s);
  return jsonb_build_object('itens', coalesce((select jsonb_agg(x order by x ->> 'ordem', x ->> 'nome') from (
    select jsonb_build_object('id', d.id, 'nome', d.nome, 'telefone', d.telefone, 'chavePix', d.chave_pix, 'status', d.status, 'habilidades', to_jsonb(d.habilidades), 'disponibilidade', d.disponibilidade,
      'ordem', case d.status when 'pendente' then '0' when 'aprovada' then '1' else '2' end,
      'diariasSemana', (select count(*) from public.atendimentos a where a.diarista_id = d.id and a.status <> 'cancelado' and a.data between v_hoje and v_hoje + 6),
      'hojeStandby', d.status = 'aprovada' and jsonb_typeof(d.disponibilidade -> 'dias') = 'array' and (d.disponibilidade -> 'dias') @> to_jsonb(extract(dow from v_hoje)::int)
                     and not exists (select 1 from public.atendimentos a where a.diarista_id = d.id and a.data = v_hoje and a.status <> 'cancelado')
                     and not exists (select 1 from public.bloqueios_profissional b where b.diarista_id = d.id and v_hoje between b.de and b.ate),
      'bloqueadaHoje', exists (select 1 from public.bloqueios_profissional b where b.diarista_id = d.id and v_hoje between b.de and b.ate),
      'documentosVencidos', (select count(*) from public.documentos x where x.diarista_id = d.id and x.excluido_em is null and x.valido_ate < v_hoje
                               and not exists (select 1 from public.documentos y where y.diarista_id = x.diarista_id and y.tipo = x.tipo and y.excluido_em is null and y.criado_em > x.criado_em)),
      'mediaAvaliacoes', (select round(avg(v.nota_final), 1) from public.avaliacoes v join public.atendimentos a on a.id = v.atendimento_id where a.diarista_id = d.id),
      'avaliacoes', (select count(*) from public.avaliacoes v join public.atendimentos a on a.id = v.atendimento_id where a.diarista_id = d.id)) x
      from public.diaristas d
     where d.status <> 'rascunho' and (nullif(f ->> 'status', '') is null or d.status = f ->> 'status')
       and (v_busca = '' or lower(d.nome) like '%' || v_busca || '%')) y), '[]'));
end $$;
