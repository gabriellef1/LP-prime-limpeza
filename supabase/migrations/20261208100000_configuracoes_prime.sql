-- Rodada 30/11/2026, itens 2 e 11: Configurações da Prime (módulo próprio) com os prazos e valores num lugar só.
-- ADITIVA: tabela config_prime (validade do pacote e valor do adicional de alimentação), histórico de toda mudança de
-- configuração (gatilho em config_clientes, config_pacotes e config_prime: quem, quando, de, para) e duas funções:
-- prazos_valores (leitura da equipe) e salvar_prazo_valor (só administração). Cada valor continua onde a regra que o usa
-- já lê: prazos da LGPD em config_clientes.lgpd, janela das cobranças e renovação automática em config_pacotes.
-- A validação é a de src/domain/prazos-valores.js (paridade em scripts/testa-prazos-valores-homolog.mjs).

create table if not exists public.config_prime (
  id boolean primary key default true check (id),   -- uma linha só
  valor jsonb not null check (jsonb_typeof(valor) = 'object'),
  atualizado_em timestamptz not null default now()
);
alter table public.config_prime enable row level security;
alter table public.config_prime force row level security;
revoke all on public.config_prime from public, anon, authenticated;
insert into public.config_prime (valor) values ('{"pacoteValidadeDias": 31, "alimentacaoValorCentavos": 2500}') on conflict (id) do nothing;

create table if not exists public.config_historico (
  id bigint generated always as identity primary key,
  chave text not null,
  de jsonb, para jsonb,
  por uuid,
  em timestamptz not null default now()
);
create index if not exists config_historico_em_idx on public.config_historico (em desc);
alter table public.config_historico enable row level security;
alter table public.config_historico force row level security;
revoke all on public.config_historico from public, anon, authenticated;

-- uma linha de histórico por chave que mudou (de/para), com quem gravou (auth.uid() da sessão; nulo = sistema)
create or replace function privado.config_registrar_historico() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k text; base text := tg_table_name || coalesce('.' || (to_jsonb(new) ->> 'chave'), '');
  antigo jsonb := case when tg_op = 'UPDATE' then coalesce(old.valor, '{}') else '{}' end;
begin
  for k in select key from jsonb_each(coalesce(new.valor, '{}')) union select key from jsonb_each(antigo) loop
    if (antigo -> k) is distinct from (new.valor -> k) then
      insert into public.config_historico (chave, de, para, por) values (base || '.' || k, antigo -> k, new.valor -> k, auth.uid());
    end if;
  end loop;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['config_clientes', 'config_pacotes', 'config_prime'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_historico', t);
    execute format('create trigger %I after insert or update of valor on public.%I for each row execute function privado.config_registrar_historico()', t || '_historico', t);
  end loop;
end $$;

create or replace function privado.cfg_prime() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select valor from public.config_prime where id), '{"pacoteValidadeDias": 31, "alimentacaoValorCentavos": 2500}')
$$;

/** Os valores atuais, no formato plano da tela (chaves de src/domain/prazos-valores.js). */
create or replace function privado.prazos_valores_atuais() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'lgpd.diasPrazo', (l ->> 'diasPrazo')::int, 'lgpd.diasAviso', (l ->> 'diasAviso')::int,
    'lgpd.porTipo.acesso', coalesce(l #> '{porTipo,acesso}', 'null'), 'lgpd.porTipo.exclusao', coalesce(l #> '{porTipo,exclusao}', 'null'),
    'cobrancaJanelaDias', (pc ->> 'cobrancaJanelaDias')::int, 'renovacaoAutomatica', coalesce((pc #>> '{renovacao,automaticaLigada}')::boolean, false),
    'pacoteValidadeDias', (cp ->> 'pacoteValidadeDias')::int, 'alimentacaoValorCentavos', (cp ->> 'alimentacaoValorCentavos')::int)
  from (select privado.cfg_clientes('lgpd') l, privado.cfg_pacotes() pc, privado.cfg_prime() cp) x
$$;

/** Mesma regra de validarPrazoValor (JS): faixa por chave, e o aviso da LGPD menor que todo prazo. */
create or replace function privado.v_prazo_valor(p_chave text, p_valor jsonb, p_atuais jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare t text; mn int; mx int; v jsonb; av int;
begin
  select x.t, x.mn, x.mx into t, mn, mx from (values
    ('lgpd.diasPrazo', 'dias', 1, 90), ('lgpd.diasAviso', 'dias', 0, 30), ('lgpd.porTipo.acesso', 'dias_opcional', 1, 90), ('lgpd.porTipo.exclusao', 'dias_opcional', 1, 90),
    ('cobrancaJanelaDias', 'dias', 0, 30), ('pacoteValidadeDias', 'dias', 1, 120), ('alimentacaoValorCentavos', 'centavos', 0, 100000), ('renovacaoAutomatica', 'chave', null, null)
  ) x(k, t, mn, mx) where x.k = p_chave;
  if t is null then perform privado.erro('DADOS_INVALIDOS', 'Configuração inválida'); end if;
  if t = 'chave' then
    if jsonb_typeof(p_valor) is distinct from 'boolean' then perform privado.erro('DADOS_INVALIDOS', 'Ligada ou desligada'); end if;
    return p_valor;
  end if;
  if t = 'dias_opcional' and (p_valor is null or jsonb_typeof(p_valor) = 'null') then return 'null'::jsonb; end if;
  if not privado.v3_int(p_valor) or (p_valor #>> '{}')::numeric < mn or (p_valor #>> '{}')::numeric > mx then
    perform privado.erro('DADOS_INVALIDOS', format('Use um número inteiro de %s a %s', mn, mx));
  end if;
  v := p_atuais || jsonb_build_object(p_chave, p_valor);
  if p_chave like 'lgpd.%' then
    av := (v ->> 'lgpd.diasAviso')::int;
    if exists (select 1 from unnest(array[v ->> 'lgpd.diasPrazo', v ->> 'lgpd.porTipo.acesso', v ->> 'lgpd.porTipo.exclusao']) p where p is not null and av >= p::int) then
      perform privado.erro('DADOS_INVALIDOS', 'O aviso tem que vir antes do vencimento: menor que todos os prazos');
    end if;
  end if;
  return p_valor;
end $$;

create or replace function public.prazos_valores() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  perform privado.exigir_prime(s);
  return jsonb_build_object('valores', privado.prazos_valores_atuais(),
    'historico', coalesce((select jsonb_agg(jsonb_build_object('chave', h.chave, 'de', h.de, 'para', h.para, 'em', h.em,
        'por', coalesce((select coalesce(u.raw_user_meta_data ->> 'nome', u.email) from auth.users u where u.id = h.por), 'Sistema')) order by h.em desc, h.id desc)
      from (select * from public.config_historico order by em desc, id desc limit 100) h), '[]'));
end $$;

create or replace function public.salvar_prazo_valor(p_chave text, p_valor jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); v jsonb; tipo text;
begin
  perform privado.exigir_prime(s);
  if not privado.eh_prime_admin() then perform privado.erro('ATOR_SEM_PERMISSAO', 'Só a administração muda os prazos e valores'); end if;
  v := privado.v_prazo_valor(p_chave, p_valor, privado.prazos_valores_atuais());
  if p_chave in ('lgpd.diasPrazo', 'lgpd.diasAviso') then
    insert into public.config_clientes (chave, valor, atualizado_em, atualizado_por) values ('lgpd', privado.cfg_clientes('lgpd') || jsonb_build_object(split_part(p_chave, '.', 2), v), now(), auth.uid())
    on conflict (chave) do update set valor = public.config_clientes.valor || jsonb_build_object(split_part(p_chave, '.', 2), v), atualizado_em = now(), atualizado_por = auth.uid();
  elsif p_chave like 'lgpd.porTipo.%' then
    tipo := split_part(p_chave, '.', 3);
    insert into public.config_clientes (chave, valor, atualizado_em, atualizado_por) values ('lgpd', privado.cfg_clientes('lgpd'), now(), auth.uid()) on conflict (chave) do nothing;
    update public.config_clientes set atualizado_em = now(), atualizado_por = auth.uid(),
      valor = jsonb_set(valor, '{porTipo}', case when jsonb_typeof(v) = 'null' then coalesce(valor -> 'porTipo', '{}') - tipo else coalesce(valor -> 'porTipo', '{}') || jsonb_build_object(tipo, v) end)
     where chave = 'lgpd';
  elsif p_chave = 'cobrancaJanelaDias' then
    insert into public.config_pacotes (id, valor) values (true, jsonb_set(privado.cfg_pacotes(), '{cobrancaJanelaDias}', v))
    on conflict (id) do update set valor = jsonb_set(public.config_pacotes.valor, '{cobrancaJanelaDias}', v), atualizado_em = now();
  elsif p_chave = 'renovacaoAutomatica' then
    -- a rotina continua só pra clientes fictícias (somenteFicticio não muda por aqui): pra clientes reais, só com autorização da Isa
    insert into public.config_pacotes (id, valor) values (true, jsonb_set(privado.cfg_pacotes(), '{renovacao,automaticaLigada}', v))
    on conflict (id) do update set valor = jsonb_set(public.config_pacotes.valor, '{renovacao,automaticaLigada}', v), atualizado_em = now();
  else
    insert into public.config_prime (id, valor) values (true, privado.cfg_prime() || jsonb_build_object(p_chave, v))
    on conflict (id) do update set valor = public.config_prime.valor || jsonb_build_object(p_chave, v), atualizado_em = now();
  end if;
  return public.prazos_valores();
end $$;

-- a tela antiga de prazos (Clientes) grava por cima do objeto inteiro: agora mescla, pra não apagar o prazo por tipo
create or replace function public.salvar_config_clientes(p_chave text, p_valor jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  perform privado.exigir_prime(s);
  if not privado.eh_prime_admin() then perform privado.erro('ATOR_SEM_PERMISSAO', 'Só a administração muda os prazos'); end if;
  if p_chave = 'recuperacao' then
    if not (privado.v3_int(p_valor -> 'horasDisponivel') and (p_valor ->> 'horasDisponivel')::int between 1 and 72 and privado.v3_int(p_valor -> 'diasArquivar') and (p_valor ->> 'diasArquivar')::int between 1 and 365) then
      perform privado.erro('DADOS_INVALIDOS', 'Horas de 1 a 72 e dias de 1 a 365');
    end if;
  elsif p_chave = 'lgpd' then
    if not (privado.v3_int(p_valor -> 'diasPrazo') and (p_valor ->> 'diasPrazo')::int between 1 and 90 and privado.v3_int(p_valor -> 'diasAviso') and (p_valor ->> 'diasAviso')::int between 0 and 30) then
      perform privado.erro('DADOS_INVALIDOS', 'Prazo de 1 a 90 dias e aviso de 0 a 30');
    end if;
  else perform privado.erro('DADOS_INVALIDOS', 'Configuração inválida'); end if;
  insert into public.config_clientes (chave, valor, atualizado_em, atualizado_por) values (p_chave, p_valor, now(), auth.uid())
  on conflict (chave) do update set valor = public.config_clientes.valor || excluded.valor, atualizado_em = now(), atualizado_por = auth.uid();
  return privado.cfg_clientes(p_chave);
end $$;

revoke execute on function public.prazos_valores(), public.salvar_prazo_valor(text, jsonb), public.salvar_config_clientes(text, jsonb) from public, anon;
grant execute on function public.prazos_valores(), public.salvar_prazo_valor(text, jsonb), public.salvar_config_clientes(text, jsonb) to authenticated, service_role;
