-- Perfil da cliente, aba Financeiro (spec-modulo-clientes.md, seção 11), fase G. ADITIVA: tabelas novas
-- (lancamentos_financeiros, pagamentos_registros, cobrancas_envios, tratativas_financeiras) e funções novas;
-- painel_pendencias e painel_resumo passam a somar os retornos de tratativas. Nada de drop, rename ou troca de tipo.
-- Estrutura financeira ÚNICA: o extrato lê as MESMAS linhas de public.pagamentos (avulso, pacote, parcela, hora extra,
-- faturamento) e os lançamentos autorizados; registrar pagamento chama o confirmar_pagamento de sempre.

-- ---------------------------------------------------------------- tabelas
create table if not exists public.lancamentos_financeiros (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  pedido_id uuid references public.pedidos(id) on delete set null,
  atendimento_id uuid references public.atendimentos(id) on delete set null,
  pagamento_id uuid references public.pagamentos(id) on delete set null,   -- ajuste ligado a uma cobrança (preserva a original)
  tipo text not null check (tipo in ('multa', 'adicional', 'diferenca_carga', 'desconto_posterior', 'credito', 'compensacao', 'ajuste')),
  valor_centavos bigint not null check (valor_centavos > 0),
  sentido text not null check (sentido in ('a_receber', 'a_favor_cliente')),  -- multa/adicional: a receber; crédito/desconto: a favor
  descricao text not null,
  motivo text not null,
  vence_em date,
  situacao text not null default 'aberto' check (situacao in ('aberto', 'pago', 'cancelado', 'aplicado')),
  pago_em timestamptz, forma text check (forma is null or forma in ('pix', 'transferencia', 'dinheiro', 'cartao', 'compensacao')),
  criado_por uuid, criado_por_nome text, criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now(),
  historico jsonb not null default '[]'
);
create index if not exists lancamentos_financeiros_cliente_idx on public.lancamentos_financeiros (cliente_id);
alter table public.lancamentos_financeiros enable row level security;
alter table public.lancamentos_financeiros force row level security;

-- forma efetivamente usada, data real e observação de uma baixa feita pela equipe (a cobrança continua sendo a mesma linha)
create table if not exists public.pagamentos_registros (
  pagamento_id uuid primary key references public.pagamentos(id) on delete cascade,
  valor_centavos bigint not null, pago_em date not null, forma text not null check (forma in ('pix', 'transferencia', 'dinheiro', 'cartao')),
  observacao text, comprovante_informado boolean not null default false,
  por uuid, por_nome text, em timestamptz not null default now()
);
alter table public.pagamentos_registros enable row level security;
alter table public.pagamentos_registros force row level security;

-- histórico de envios de cobrança (automático ou pela equipe; falha também fica)
create table if not exists public.cobrancas_envios (
  id uuid primary key default gen_random_uuid(),
  pagamento_id uuid not null references public.pagamentos(id) on delete cascade,
  origem text not null check (origem in ('automatico', 'equipe')),
  canal text not null, situacao text not null check (situacao in ('enviada', 'falha')), detalhe text,
  por uuid, por_nome text, em timestamptz not null default now()
);
create index if not exists cobrancas_envios_pag_idx on public.cobrancas_envios (pagamento_id, em desc);
alter table public.cobrancas_envios enable row level security;
alter table public.cobrancas_envios force row level security;

create table if not exists public.tratativas_financeiras (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  pagamento_id uuid references public.pagamentos(id) on delete set null,
  lancamento_id uuid references public.lancamentos_financeiros(id) on delete set null,
  tipo text not null check (tipo in ('contato', 'negociacao', 'acordo', 'prazo', 'retorno', 'lembrete', 'providencia', 'observacao')),
  descricao text not null,
  proxima_providencia text,
  retorno_em timestamptz,
  situacao text not null default 'pendente' check (situacao in ('pendente', 'concluida', 'cancelada')),
  criado_por uuid, criado_por_nome text, criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now(),
  historico jsonb not null default '[]'
);
create index if not exists tratativas_financeiras_cliente_idx on public.tratativas_financeiras (cliente_id, situacao);
alter table public.tratativas_financeiras enable row level security;
alter table public.tratativas_financeiras force row level security;

create or replace function privado.nome_ator(s jsonb) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(s ->> 'nome', (select u.raw_user_meta_data ->> 'nome' from auth.users u where u.id = nullif(s ->> 'id', '')::uuid),
                  case s ->> 'papel' when 'prime_admin' then 'Administração' when 'prime_atendimento' then 'Atendimento' else 'Sistema' end)
$$;

-- ---------------------------------------------------------------- situações (11.4 e 11.5)
-- próxima cobrança = ainda não disponível pra pagamento (2ª parcela antes do marco, ou envio programado pra depois);
-- a faturar = cobrança de faturamento sem NF registrada. Uma cobrança nunca está em A receber e Próximas ao mesmo tempo.
create or replace function privado.fin_situacao(g public.pagamentos, p public.pedidos, hoje date) returns text
language sql stable set search_path = '' as $$
  select case
    when g.status = 'confirmado' then 'pago' when g.status = 'estornado' then 'estornado' when g.status = 'cancelado' or p.status in ('cancelado', 'recusado') and g.status <> 'confirmado' then 'cancelado'
    when (g.parcela = 'faturamento' or coalesce(p.faturamento, false)) and coalesce((select gg.nf ->> 'numero' from public.pacotes_gestao gg where gg.pedido_id = p.id), '') = '' then 'a_faturar'
    when (g.parcela = 'metade_2' and g.marco_data > hoje) or (g.envio_em > hoje and g.enviado_em is null) then 'futura'
    when g.vence_em < hoje then 'atraso' else 'aberto' end
$$;
create or replace function privado.fin_envio(g public.pagamentos) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('situacao', case when e.situacao = 'falha' then 'falha' when e.origem = 'automatico' then 'automatica' else 'manual' end, 'em', e.em, 'canal', e.canal)
       from public.cobrancas_envios e where e.pagamento_id = g.id order by e.em desc limit 1),
    (select jsonb_build_object('situacao', 'manual', 'em', x.em, 'canal', x.dados ->> 'canal') from public.pacotes_eventos x
      where x.tipo = 'cobranca_enviada' and x.dados ->> 'pagamentoId' = g.id::text order by x.em desc limit 1),
    case when g.enviado_em is not null then jsonb_build_object('situacao', case when g.parcela = 'metade_2' then 'automatica' else 'manual' end, 'em', g.enviado_em)
         when g.envio_em is not null and g.status = 'pendente' then jsonb_build_object('situacao', 'programada', 'em', g.envio_em)
         when g.status in ('pendente', 'informado_pelo_cliente') then jsonb_build_object('situacao', 'nao_enviada')
         else jsonb_build_object('situacao', null) end)
$$;

-- ---------------------------------------------------------------- extrato (11.2, 11.3, 11.6)
create or replace function public.perfil_financeiro(p_cliente uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); hoje date := (now() at time zone 'America/Sao_Paulo')::date; v_de date; v_ate date; v_tam int; v_pag int; v_busca text;
begin
  perform privado.exigir_prime(s);
  if not exists (select 1 from public.clientes where id = p_cliente and anonimizado_em is null) then perform privado.erro('NAO_ENCONTRADO', 'Cliente não encontrada'); end if;
  p := coalesce(p, '{}');
  v_de := nullif(p ->> 'de', '')::date; v_ate := nullif(p ->> 'ate', '')::date;
  v_tam := case when (p ->> 'tamanho') in ('15', '30', '50') then (p ->> 'tamanho')::int when (p ->> 'exportar') = 'true' then 2000 else 15 end;
  v_pag := greatest(coalesce(nullif(p ->> 'pagina', '')::int, 1), 1);
  v_busca := privado.sem_acento(lower(trim(coalesce(p ->> 'busca', ''))));
  return (
    with cob as (
      select g.id, 'cobranca' origem, g.criado_em lancado_em, g.vence_em, g.valor_centavos valor, g.status, g.parcela, g.metodo, g.forma_faturamento, g.confirmado_em, g.brcode, g.atendimento_id, g.pedido_id,
             privado.fin_situacao(g, pe, hoje) situacao, privado.fin_envio(g) envio, pe.modalidade, pe.numero_solicitacao, privado.eh_pacote(pe) pacote,
             (select a.data from public.atendimentos a where a.id = g.atendimento_id) data_diaria, r.forma forma_efetiva, r.pago_em, g.estorno,
             case when g.parcela = 'hora_extra' then 'hora_extra' when g.parcela = 'faturamento' or coalesce(pe.faturamento, false) then 'faturamento'
                  when privado.eh_pacote(pe) then case when g.parcela in ('metade_1', 'metade_2', 'entrada') then 'parcela' else 'pacote' end else 'diaria' end tipo
        from public.pagamentos g join public.pedidos pe on pe.id = g.pedido_id left join public.pagamentos_registros r on r.pagamento_id = g.id
       where pe.cliente_id = p_cliente),
    lan as (
      select l.id, 'lancamento' origem, l.criado_em lancado_em, l.vence_em, l.valor_centavos valor, l.situacao status, l.tipo parcela, null metodo, null forma_faturamento, l.pago_em confirmado_em, null brcode,
             l.atendimento_id, l.pedido_id,
             case when l.situacao = 'pago' then 'pago' when l.situacao = 'cancelado' then 'cancelado' when l.situacao = 'aplicado' then 'aplicado'
                  when l.sentido = 'a_favor_cliente' then 'credito' when l.vence_em < hoje then 'atraso' else 'aberto' end situacao,
             jsonb_build_object('situacao', null) envio, null modalidade, (select x.numero_solicitacao from public.pedidos x where x.id = l.pedido_id) numero_solicitacao, false pacote,
             null::date data_diaria, l.forma forma_efetiva, l.pago_em::date pago_em, null::jsonb estorno, l.tipo tipo
        from public.lancamentos_financeiros l where l.cliente_id = p_cliente),
    -- parcela prevista que ainda não virou cobrança (2ª metade antes da rotina liberar): só "Próxima cobrança", sem linha nova
    prev as (
      select null::uuid id, 'prevista' origem, pe.criado_em lancado_em, (c ->> 'venceEm')::date vence_em, (c ->> 'valorCentavos')::bigint valor, 'previsto' status, c ->> 'parcela' parcela,
             null metodo, null forma_faturamento, null::timestamptz confirmado_em, null brcode, null::uuid atendimento_id, pe.id pedido_id, 'futura' situacao,
             jsonb_build_object('situacao', case when c ->> 'envioEm' is not null then 'programada' end, 'em', c ->> 'envioEm') envio, pe.modalidade, pe.numero_solicitacao, true pacote,
             null::date data_diaria, null forma_efetiva, null::date pago_em, null::jsonb estorno, 'parcela' tipo
        from public.pedidos pe cross join lateral jsonb_array_elements(privado.v3_parcelas_do_pedido(pe)) c
       where pe.cliente_id = p_cliente and pe.status in ('aguardando_pagamento', 'confirmado') and privado.eh_pacote(pe) and pe.pacote ->> 'versao' = '3'
         and not exists (select 1 from public.pagamentos g where g.pedido_id = pe.id and g.parcela = c ->> 'parcela')),
    tudo as (select * from cob union all select * from lan union all select * from prev),
    f as (
      select * from tudo
       where (v_de is null or coalesce(case when p ->> 'referencia' = 'lancamento' then lancado_em::date when p ->> 'referencia' = 'pagamento' then coalesce(pago_em, confirmado_em::date) else vence_em end, lancado_em::date) >= v_de)
         and (v_ate is null or coalesce(case when p ->> 'referencia' = 'lancamento' then lancado_em::date when p ->> 'referencia' = 'pagamento' then coalesce(pago_em, confirmado_em::date) else vence_em end, lancado_em::date) <= v_ate)
         and (coalesce(p ->> 'rapido', 'extrato') = 'extrato' or (p ->> 'rapido' = 'pendencias' and situacao in ('aberto', 'atraso')) or (p ->> 'rapido' = 'proximas' and situacao = 'futura')
              or (p ->> 'rapido' = 'faturamentos' and (tipo = 'faturamento' or situacao = 'a_faturar')))
         and (coalesce(p ->> 'situacao', '') = '' or situacao = p ->> 'situacao')
         and (coalesce(p ->> 'tipo', '') = '' or tipo = p ->> 'tipo')
         and (coalesce(p ->> 'envio', '') = '' or envio ->> 'situacao' = p ->> 'envio')
         and (coalesce(p ->> 'forma', '') = '' or coalesce(forma_efetiva, forma_faturamento, metodo) = p ->> 'forma')
         and (coalesce(p ->> 'pacote', '') = '' or pedido_id::text = p ->> 'pacote')
         and (coalesce(p ->> 'vencidos', '') = '' or (p ->> 'vencidos' = 'vencidos' and situacao = 'atraso') or (p ->> 'vencidos' = 'futuros' and vence_em >= hoje))
         and (v_busca = '' or lower(coalesce(numero_solicitacao::text, '')) like '%' || v_busca || '%' or privado.sem_acento(lower(tipo || ' ' || parcela)) like '%' || v_busca || '%'))
    select jsonb_build_object(
      'indicadores', jsonb_build_object(
        'pagoCentavos', coalesce((select sum(valor) from tudo where situacao = 'pago' and (v_de is null or coalesce(pago_em, confirmado_em::date) >= v_de) and (v_ate is null or coalesce(pago_em, confirmado_em::date) <= v_ate)), 0),
        'abertoCentavos', coalesce((select sum(valor) from tudo where situacao = 'aberto'), 0),
        'atrasoCentavos', coalesce((select sum(valor) from tudo where situacao = 'atraso'), 0),
        'proximasCentavos', coalesce((select sum(valor) from tudo where situacao = 'futura'), 0), 'proximas', (select count(*) from tudo where situacao = 'futura'),
        'aFaturarCentavos', coalesce((select sum(valor) from tudo where situacao = 'a_faturar'), 0), 'aFaturar', (select count(*) from tudo where situacao = 'a_faturar'),
        'creditoCentavos', coalesce((select sum(valor) from tudo where situacao = 'credito'), 0)),
      'total', (select count(*) from f),
      'itens', coalesce((select jsonb_agg(x.j order by x.o1 desc nulls last, x.o2 desc) from (
        select coalesce(f.vence_em, f.lancado_em::date) o1, f.lancado_em o2, jsonb_build_object('id', f.id, 'origem', f.origem, 'tipo', f.tipo, 'parcela', f.parcela,
          'referencia', case when f.pacote then 'PCT-' || lpad(coalesce(f.numero_solicitacao, 0)::text, 5, '0') when f.numero_solicitacao is not null then 'Solicitação nº ' || f.numero_solicitacao end,
          'dataDiaria', f.data_diaria, 'lancadoEm', f.lancado_em, 'venceEm', f.vence_em, 'valorCentavos', f.valor, 'situacao', f.situacao, 'envio', f.envio,
          'formaPrevista', coalesce(f.forma_faturamento, case when f.origem = 'cobranca' then 'pix' end), 'formaEfetiva', case when f.situacao = 'pago' then coalesce(f.forma_efetiva, case when f.metodo = 'manual' then null else f.metodo end) end,
          'pagoEm', coalesce(f.pago_em, f.confirmado_em::date), 'brcode', case when f.situacao in ('aberto', 'atraso') then f.brcode end, 'pedidoId', f.pedido_id, 'atendimentoId', f.atendimento_id,
          'estorno', f.estorno, 'pacote', f.pacote, 'descricao', case when f.origem = 'lancamento' then (select l.descricao from public.lancamentos_financeiros l where l.id = f.id) end) j
          from f order by coalesce(f.vence_em, f.lancado_em::date) desc nulls last, f.lancado_em desc limit v_tam offset (v_pag - 1) * v_tam) x), '[]'),
      'pagina', v_pag, 'tamanho', v_tam,
      'tratativasPendentes', (select count(*) from public.tratativas_financeiras t where t.cliente_id = p_cliente and t.situacao = 'pendente')));
end $$;

-- ---------------------------------------------------------------- 11.8 pagamento pela equipe (mesma cobrança, sem segundo pagamento)
create or replace function public.registrar_pagamento_manual(p_pagamento uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; g public.pagamentos; v_valor bigint; v_data date; v_forma text;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('registrar_pagamento_manual', s, p_chave, jsonb_build_object('g', p_pagamento, 'd', p_dados)); if r is not null then return r; end if;
  -- mesma ordem de bloqueio do confirmar_pagamento (pedido, depois cobrança): sem deadlock com uma confirmação simultânea
  select * into g from public.pagamentos where id = p_pagamento;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Cobrança não encontrada'); end if;
  perform 1 from public.pedidos where id = g.pedido_id for update;
  select * into g from public.pagamentos where id = p_pagamento for update;
  if g.status = 'confirmado' then perform privado.erro('CONFLITO', 'Esta cobrança já está paga.'); end if;
  v_valor := nullif(p_dados ->> 'valorCentavos', '')::bigint; v_data := coalesce(nullif(p_dados ->> 'pagoEm', '')::date, (now() at time zone 'America/Sao_Paulo')::date);
  v_forma := coalesce(nullif(p_dados ->> 'forma', ''), 'pix');
  if v_forma not in ('pix', 'transferencia', 'dinheiro', 'cartao') then perform privado.erro('DADOS_INVALIDOS', 'Forma de pagamento inválida'); end if;
  if v_data > (now() at time zone 'America/Sao_Paulo')::date then perform privado.erro('DADOS_INVALIDOS', 'A data do pagamento não pode ser futura', '{"pagoEm": "Data futura"}'); end if;
  -- baixa parcial ainda não existe na estrutura de cobranças: valor diferente é barrado (sem criar saldo paralelo)
  if v_valor is distinct from g.valor_centavos then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'O valor recebido precisa ser o valor da cobrança. Diferenças entram como ajuste ou tratativa.', '{"valorCentavos": "Valor diferente da cobrança"}'); end if;
  perform public.confirmar_pagamento(g.id, 'rpm:' || encode(extensions.digest(coalesce(p_chave, gen_random_uuid()::text), 'sha256'), 'hex'));
  insert into public.pagamentos_registros (pagamento_id, valor_centavos, pago_em, forma, observacao, comprovante_informado, por, por_nome)
  values (g.id, v_valor, v_data, v_forma, nullif(left(trim(coalesce(p_dados ->> 'observacao', '')), 500), ''), coalesce((p_dados ->> 'comprovante')::boolean, false), nullif(s ->> 'id', '')::uuid, privado.nome_ator(s))
  on conflict (pagamento_id) do nothing;
  r := jsonb_build_object('ok', true);
  perform privado.idem_gravar('registrar_pagamento_manual', s, p_chave, jsonb_build_object('g', p_pagamento, 'd', p_dados), r);
  return r;
end $$;

-- 11.5 registrar envio feito pela equipe (abrir o WhatsApp não conta); quitada não reenvia
create or replace function public.registrar_envio_cobranca(p_pagamento uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; g public.pagamentos; p public.pedidos; v_canal text := coalesce(nullif(p_dados ->> 'canal', ''), 'whatsapp');
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('registrar_envio_cobranca', s, p_chave, jsonb_build_object('g', p_pagamento, 'd', p_dados)); if r is not null then return r; end if;
  select * into g from public.pagamentos where id = p_pagamento for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Cobrança não encontrada'); end if;
  if g.status <> 'pendente' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Esta cobrança não está em aberto (já paga, informada ou cancelada).'); end if;
  if v_canal not in ('whatsapp', 'email', 'telefone', 'presencial', 'outro') then perform privado.erro('DADOS_INVALIDOS', 'Canal inválido'); end if;
  select * into p from public.pedidos where id = g.pedido_id;
  if coalesce(p.faturamento, false) and coalesce((select x.nf ->> 'numero' from public.pacotes_gestao x where x.pedido_id = p.id), '') = '' then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Registre a NF antes de enviar a cobrança.');
  end if;
  update public.pagamentos set enviado_em = now(), atualizado_em = now() where id = g.id;
  insert into public.cobrancas_envios (pagamento_id, origem, canal, situacao, por, por_nome) values (g.id, 'equipe', v_canal, 'enviada', nullif(s ->> 'id', '')::uuid, privado.nome_ator(s));
  r := jsonb_build_object('ok', true);
  perform privado.idem_gravar('registrar_envio_cobranca', s, p_chave, jsonb_build_object('g', p_pagamento, 'd', p_dados), r);
  return r;
end $$;

-- ---------------------------------------------------------------- 11.12 lançamentos autorizados (só administração)
create or replace function public.criar_lancamento_financeiro(p_cliente uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; v_tipo text := p_dados ->> 'tipo'; v_valor bigint; v_ped uuid; l public.lancamentos_financeiros;
begin
  perform privado.exigir_admin(s);
  r := privado.idem_ler('criar_lancamento_financeiro', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados)); if r is not null then return r; end if;
  if not exists (select 1 from public.clientes where id = p_cliente and anonimizado_em is null) then perform privado.erro('NAO_ENCONTRADO', 'Cliente não encontrada'); end if;
  if v_tipo not in ('multa', 'adicional', 'diferenca_carga', 'desconto_posterior', 'credito', 'compensacao', 'ajuste') then perform privado.erro('DADOS_INVALIDOS', 'Escolha o tipo'); end if;
  v_valor := nullif(p_dados ->> 'valorCentavos', '')::bigint;
  if v_valor is null or v_valor <= 0 or v_valor > 10000000 then perform privado.erro('DADOS_INVALIDOS', 'Informe o valor', '{"valorCentavos": "Informe o valor"}'); end if;
  if char_length(trim(coalesce(p_dados ->> 'motivo', ''))) < 3 then perform privado.erro('DADOS_INVALIDOS', 'Informe o motivo', '{"motivo": "Informe o motivo"}'); end if;
  v_ped := nullif(p_dados ->> 'pedidoId', '')::uuid;
  if v_ped is not null and not exists (select 1 from public.pedidos where id = v_ped and cliente_id = p_cliente) then perform privado.erro('DADOS_INVALIDOS', 'Contratação de outra cliente'); end if;
  insert into public.lancamentos_financeiros (cliente_id, pedido_id, pagamento_id, tipo, valor_centavos, sentido, descricao, motivo, vence_em, criado_por, criado_por_nome)
  values (p_cliente, v_ped, (select id from public.pagamentos where id = nullif(p_dados ->> 'pagamentoId', '')::uuid and pedido_id in (select id from public.pedidos where cliente_id = p_cliente)),
          v_tipo, v_valor, case when v_tipo in ('desconto_posterior', 'credito', 'compensacao') then 'a_favor_cliente' else 'a_receber' end,
          left(coalesce(nullif(trim(p_dados ->> 'descricao'), ''), initcap(replace(v_tipo, '_', ' '))), 120), left(trim(p_dados ->> 'motivo'), 500),
          nullif(p_dados ->> 'venceEm', '')::date, nullif(s ->> 'id', '')::uuid, privado.nome_ator(s))
  returning * into l;
  r := jsonb_build_object('id', l.id);
  perform privado.idem_gravar('criar_lancamento_financeiro', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados), r);
  return r;
end $$;

create or replace function public.acao_lancamento_financeiro(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; l public.lancamentos_financeiros; a text := p_dados ->> 'acao';
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('acao_lancamento_financeiro', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados)); if r is not null then return r; end if;
  select * into l from public.lancamentos_financeiros where id = p_id for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Lançamento não encontrado'); end if;
  if l.situacao <> 'aberto' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Lançamento já resolvido.'); end if;
  if a = 'registrar_pagamento' then
    if l.sentido <> 'a_receber' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Crédito da cliente não recebe pagamento.'); end if;
    if coalesce(p_dados ->> 'forma', 'pix') not in ('pix', 'transferencia', 'dinheiro', 'cartao') then perform privado.erro('DADOS_INVALIDOS', 'Forma de pagamento inválida'); end if;
    update public.lancamentos_financeiros set situacao = 'pago', pago_em = now(), forma = coalesce(p_dados ->> 'forma', 'pix'), atualizado_em = now(),
      historico = historico || jsonb_build_array(jsonb_build_object('acao', 'pago', 'em', now(), 'por', privado.nome_ator(s))) where id = l.id;
  elsif a = 'aplicar' then
    if l.sentido <> 'a_favor_cliente' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Só crédito ou desconto é aplicado.'); end if;
    update public.lancamentos_financeiros set situacao = 'aplicado', atualizado_em = now(), historico = historico || jsonb_build_array(jsonb_build_object('acao', 'aplicado', 'em', now(), 'por', privado.nome_ator(s), 'obs', left(coalesce(p_dados ->> 'obs', ''), 300))) where id = l.id;
  elsif a = 'cancelar' then
    perform privado.exigir_admin(s);
    if char_length(trim(coalesce(p_dados ->> 'motivo', ''))) < 3 then perform privado.erro('DADOS_INVALIDOS', 'Informe o motivo'); end if;
    update public.lancamentos_financeiros set situacao = 'cancelado', atualizado_em = now(), historico = historico || jsonb_build_array(jsonb_build_object('acao', 'cancelado', 'em', now(), 'por', privado.nome_ator(s), 'motivo', left(trim(p_dados ->> 'motivo'), 300))) where id = l.id;
  else perform privado.erro('DADOS_INVALIDOS', 'Ação desconhecida'); end if;
  r := jsonb_build_object('ok', true);
  perform privado.idem_gravar('acao_lancamento_financeiro', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados), r);
  return r;
end $$;

-- ---------------------------------------------------------------- 11.11 tratativas financeiras
create or replace function public.tratativas_financeiras(p_cliente uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  perform privado.exigir_prime(s);
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'tipo', t.tipo, 'descricao', t.descricao, 'proximaProvidencia', t.proxima_providencia, 'retornoEm', t.retorno_em,
      'situacao', t.situacao, 'pagamentoId', t.pagamento_id, 'lancamentoId', t.lancamento_id, 'criadoPorNome', t.criado_por_nome, 'criadoEm', t.criado_em, 'historico', t.historico)
      order by (t.situacao = 'pendente') desc, coalesce(t.retorno_em, t.criado_em) desc) from public.tratativas_financeiras t where t.cliente_id = p_cliente), '[]');
end $$;

create or replace function public.salvar_tratativa_financeira(p_cliente uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; t public.tratativas_financeiras; v_tipo text := p_dados ->> 'tipo'; v_ret timestamptz;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('salvar_tratativa_financeira', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados)); if r is not null then return r; end if;
  if not exists (select 1 from public.clientes where id = p_cliente and anonimizado_em is null) then perform privado.erro('NAO_ENCONTRADO', 'Cliente não encontrada'); end if;
  if v_tipo not in ('contato', 'negociacao', 'acordo', 'prazo', 'retorno', 'lembrete', 'providencia', 'observacao') then perform privado.erro('DADOS_INVALIDOS', 'Escolha o tipo'); end if;
  if char_length(trim(coalesce(p_dados ->> 'descricao', ''))) < 3 then perform privado.erro('DADOS_INVALIDOS', 'Descreva a tratativa', '{"descricao": "Descreva a tratativa"}'); end if;
  v_ret := nullif(p_dados ->> 'retornoEm', '')::timestamptz;
  if v_tipo = 'retorno' and v_ret is null then perform privado.erro('DADOS_INVALIDOS', 'Informe a data do retorno', '{"retornoEm": "Informe a data do retorno"}'); end if;
  -- 11.11: acordo que muda valor ou vencimento NÃO mexe na cobrança por aqui (precisa de autorização e ação própria)
  insert into public.tratativas_financeiras (cliente_id, pagamento_id, tipo, descricao, proxima_providencia, retorno_em, situacao, criado_por, criado_por_nome)
  values (p_cliente, (select g.id from public.pagamentos g join public.pedidos pe on pe.id = g.pedido_id where g.id = nullif(p_dados ->> 'pagamentoId', '')::uuid and pe.cliente_id = p_cliente),
          v_tipo, left(trim(p_dados ->> 'descricao'), 1000), nullif(left(trim(coalesce(p_dados ->> 'proximaProvidencia', '')), 300), ''), v_ret,
          case when v_tipo = 'observacao' or (v_ret is null and coalesce(trim(p_dados ->> 'proximaProvidencia'), '') = '') then 'concluida' else 'pendente' end,
          nullif(s ->> 'id', '')::uuid, privado.nome_ator(s))
  returning * into t;
  r := jsonb_build_object('id', t.id, 'situacao', t.situacao);
  perform privado.idem_gravar('salvar_tratativa_financeira', s, p_chave, jsonb_build_object('c', p_cliente, 'd', p_dados), r);
  return r;
end $$;

create or replace function public.acao_tratativa_financeira(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; t public.tratativas_financeiras; a text := p_dados ->> 'acao'; v_ret timestamptz;
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('acao_tratativa_financeira', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados)); if r is not null then return r; end if;
  select * into t from public.tratativas_financeiras where id = p_id for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Tratativa não encontrada'); end if;
  if t.situacao <> 'pendente' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Tratativa já resolvida.'); end if;
  if a = 'reagendar' then
    v_ret := nullif(p_dados ->> 'retornoEm', '')::timestamptz;
    if v_ret is null then perform privado.erro('DADOS_INVALIDOS', 'Informe a nova data do retorno'); end if;
    update public.tratativas_financeiras set retorno_em = v_ret, atualizado_em = now(),
      historico = historico || jsonb_build_array(jsonb_build_object('acao', 'reagendada', 'de', t.retorno_em, 'para', v_ret, 'em', now(), 'por', privado.nome_ator(s))) where id = t.id;
  elsif a in ('concluir', 'cancelar') then
    update public.tratativas_financeiras set situacao = case when a = 'concluir' then 'concluida' else 'cancelada' end, atualizado_em = now(),
      historico = historico || jsonb_build_array(jsonb_build_object('acao', a, 'em', now(), 'por', privado.nome_ator(s), 'obs', nullif(left(coalesce(p_dados ->> 'obs', ''), 300), ''))) where id = t.id;
  else perform privado.erro('DADOS_INVALIDOS', 'Ação desconhecida'); end if;
  r := jsonb_build_object('ok', true);
  perform privado.idem_gravar('acao_tratativa_financeira', s, p_chave, jsonb_build_object('id', p_id, 'd', p_dados), r);
  return r;
end $$;

-- pendências de pacotes no formato da tela Início (a definição da fase F usava "detalhe" e não tinha id nem categoria)
create or replace function privado.pendencias_pacotes() returns jsonb
language plpgsql stable set search_path = '' as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date; v jsonb := '[]';
begin
  -- NF a emitir ou enviar (e o lembrete geral do dia 25 quando houver NF pendente)
  v := v || coalesce((select jsonb_agg(jsonb_build_object('id', 'pnf:' || x.id, 'tipo', 'pacote_nf', 'categoria', 'financeiro', 'titulo', (case when x.j ->> 'nf' = 'nf_a_emitir' then 'NF a emitir: ' else 'NF pendente de envio: ' end) || split_part(x.j #>> '{cliente,nome}', ' ', 1),
          'sub', concat_ws(' · ', x.j ->> 'codigo', case when extract(day from hoje) >= 25 then 'lembrete de faturamento do dia 25' end),
          'ref', jsonb_build_object('pedidoId', x.id), 'urgente', extract(day from hoje) >= 25, 'em', x.j ->> 'criadoEm'))
     from (select pe.id, privado.pacote_j(pe) j from public.pedidos pe where privado.eh_pacote(pe) and pe.status not in ('rascunho', 'recusado')
             and (coalesce(pe.faturamento, false) or exists (select 1 from public.pagamentos g where g.pedido_id = pe.id and g.nf_emitir))) x
    where x.j ->> 'nf' in ('nf_a_emitir', 'nf_pendente_envio')), '[]');
  -- renovação: falha da automática ou cliente pediu atendimento
  v := v || coalesce((select jsonb_agg(jsonb_build_object('id', 'pre:' || pe.id, 'tipo', 'pacote_renovacao', 'categoria', 'solicitacoes', 'titulo', (case when g.renovacao_situacao = 'atendimento_solicitado' then 'Renovação, cliente pediu atendimento: ' else 'Renovação a tratar: ' end) || split_part(c.nome, ' ', 1),
          'sub', concat_ws(' · ', privado.codigo_pacote(pe), g.renovacao_obs), 'ref', jsonb_build_object('pedidoId', pe.id), 'urgente', g.renovacao_situacao = 'atendimento_solicitado', 'em', g.atualizado_em))
     from public.pacotes_gestao g join public.pedidos pe on pe.id = g.pedido_id join public.clientes c on c.id = pe.cliente_id
    where g.proximo_pedido_id is null and (g.renovacao_situacao = 'atendimento_solicitado' or (g.renovacao_situacao = 'a_confirmar' and g.renovacao_obs like 'Renovação automática não gerada%'))), '[]');
  -- desconto especial (condição comercial) perto do fim
  v := v || coalesce((select jsonb_agg(jsonb_build_object('id', 'cct:' || x.id, 'tipo', 'condicao_terminando', 'categoria', 'financeiro', 'titulo', 'Condição especial perto do fim: ' || split_part(c.nome, ' ', 1), 'sub', 'até ' || to_char(x.valido_ate, 'DD/MM'),
          'ref', jsonb_build_object('clienteId', c.id), 'urgente', false, 'em', x.criado_em))
     from public.condicoes_comerciais x join public.clientes c on c.id = x.cliente_id
    where x.ativa and x.valido_ate between hoje and hoje + 10 and c.anonimizado_em is null), '[]');
  return v;
end $$;

-- ---------------------------------------------------------------- pendências: retornos de tratativa vencendo (sem duplicar)
-- Mesmo formato das outras pendências da tela Início: id, tipo, categoria, urgente, titulo, sub, ref, em.
create or replace function privado.pendencias_financeiro() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', 'trf:' || t.id, 'tipo', 'tratativa_retorno', 'categoria', 'financeiro', 'titulo', 'Retorno financeiro: ' || split_part(c.nome, ' ', 1),
           'sub', concat_ws(' · ', to_char(t.retorno_em at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI'), left(t.descricao, 80)),
           'ref', jsonb_build_object('clienteId', c.id, 'tratativaId', t.id), 'urgente', t.retorno_em <= now(), 'em', t.retorno_em) order by t.retorno_em), '[]')
    from public.tratativas_financeiras t join public.clientes c on c.id = t.cliente_id
   where t.situacao = 'pendente' and t.retorno_em is not null and t.retorno_em <= now() + interval '1 day' and c.anonimizado_em is null
$$;

-- painel_pendencias e painel_resumo passam a incluir as de pacotes (fase F + retornos de tratativas financeiras)
create or replace function public.painel_pendencias() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); l jsonb;
begin
  perform privado.exigir_prime(s);
  l := privado.painel_pendencias_lista() || privado.pendencias_definitivo() || privado.pendencias_pacotes() || privado.pendencias_financeiro();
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
  l := privado.painel_pendencias_lista() || privado.pendencias_definitivo() || privado.pendencias_pacotes() || privado.pendencias_financeiro();
  return jsonb_build_object('solicitacoesNovas', (select count(*) from public.pedidos where status = 'solicitado'),
    'pendencias', jsonb_array_length(l), 'urgentes', (select count(*) from jsonb_array_elements(l) x where (x ->> 'urgente')::boolean));
end $$;

-- ---------------------------------------------------------------- permissões
do $$ declare f text; begin
  foreach f in array array['perfil_financeiro(uuid, jsonb)', 'registrar_pagamento_manual(uuid, jsonb, text)', 'registrar_envio_cobranca(uuid, jsonb, text)',
                           'criar_lancamento_financeiro(uuid, jsonb, text)', 'acao_lancamento_financeiro(uuid, jsonb, text)', 'tratativas_financeiras(uuid)',
                           'salvar_tratativa_financeira(uuid, jsonb, text)', 'acao_tratativa_financeira(uuid, jsonb, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
