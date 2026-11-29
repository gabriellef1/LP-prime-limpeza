-- Autoagendamento definitivo, fase B (28/11/2026): formulários empresarial (9) e condominial (10) com ambientes próprios.
-- Aditiva: uma linha nova em `precos` (ambientesPorServico, pesos SUGERIDOS) e funções redefinidas a partir da última
-- definição (20261124100000): v3_recomendar e v3_validar_car. Espelho de cfgAmbientes/validarCaracteristicas em
-- src/domain/agendamento-v3.js; paridade em scripts/testa-paridade-v3.mjs. Pedido já gravado não é relido.

insert into public.precos (vigente_desde, tabela)
select now(), jsonb_set(p.tabela, '{PRECOS,v3,ambientesPorServico}', '{
    "empresarial": {"tipos": ["salasEscritorios", "banheiros", "copasCozinhas", "recepcao", "circulacao", "outros"],
                    "pesos": {"salasEscritorios": 1, "banheiros": 1.5, "copasCozinhas": 1.5, "recepcao": 1, "circulacao": 0.5, "outros": 1}},
    "condominial": {"tipos": ["hallRecepcao", "corredores", "escadarias", "elevadores", "banheirosComuns", "salaoFestas", "outras"],
                    "pesos": {"hallRecepcao": 1, "corredores": 0.5, "escadarias": 1, "elevadores": 0.5, "banheirosComuns": 1.5, "salaoFestas": 2, "outras": 1}}
  }'::jsonb, true)
  from public.precos p where p.vigente_desde <= now() order by p.vigente_desde desc, p.id desc limit 1;

/** cfgAmbientes: a configuração com os ambientes (tipos e pesos) do serviço, quando ele tem os próprios. */
create or replace function privado.v3_cfg_amb(p_servico text, cfg jsonb) returns jsonb
language sql stable set search_path = '' as $$
  select case when jsonb_typeof(cfg #> array['PRECOS', 'v3', 'ambientesPorServico', coalesce(p_servico, ''), 'tipos']) = 'array'
               and jsonb_array_length(cfg #> array['PRECOS', 'v3', 'ambientesPorServico', coalesce(p_servico, ''), 'tipos']) > 0
              then jsonb_set(jsonb_set(cfg, '{PRECOS,v3,ambientes,tipos}', cfg #> array['PRECOS', 'v3', 'ambientesPorServico', p_servico, 'tipos']),
                             '{PRECOS,v3,pesosAmbientes}', coalesce(cfg #> array['PRECOS', 'v3', 'ambientesPorServico', p_servico, 'pesos'], '{}'::jsonb))
              else cfg end
$$;

create or replace function privado.v3_recomendar(p_servico text, car jsonb, p_segmento text, cfg jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare V jsonb := cfg #> '{PRECOS,v3}'; tab jsonb; n int; i int; i_a int; amb numeric; m int; c jsonb; h int; est int; perm int[]; piso int; teto int;
        vazio jsonb := '{"horas": null, "estimadaHoras": null, "excedente": false, "orientacao": null}';
begin
  cfg := privado.v3_cfg_amb(p_servico, cfg); V := cfg #> '{PRECOS,v3}'; -- definitivo 9 e 10: ambientes do serviço
  if not privado.v3_obj(car) then return vazio; end if;
  if p_servico = 'passadoria' then
    c := privado.v3_passadoria_conta(car, cfg);
    if c is null then return vazio; end if;
    select (f ->> 'horas')::int into h from jsonb_array_elements(V #> '{passadoria,faixasMinutos}') with ordinality x(f, o)
     where (c ->> 'comparavel')::bigint <= (f ->> 'ate')::bigint * 100 order by o limit 1;
    if h is null then
      return jsonb_build_object('horas', null, 'estimadaHoras', ceil((c ->> 'comparavel')::numeric / 12000)::int * 2, 'excedente', true, 'orientacao', 'dividir_diarias');
    end if;
    return jsonb_build_object('horas', h, 'estimadaHoras', h, 'excedente', false, 'orientacao', null);
  end if;
  if not privado.v3_int(car -> 'metragem') or (car ->> 'metragem')::int < 1 then return vazio; end if;
  m := (car ->> 'metragem')::int;
  tab := V -> 'faixas' -> (case when p_segmento = 'empresa' then 'empresa' else 'residencial' end); n := jsonb_array_length(tab);
  amb := case when p_servico = 'pre_pos_evento' then (case when privado.v3_int(car -> 'ambientesTotal') then (car ->> 'ambientesTotal')::int else 0 end)
              else privado.v3_amb(car -> 'ambientes', cfg, true) end;
  select coalesce(min(o - 1), n - 1) into i from jsonb_array_elements(tab) with ordinality x(f, o) where m <= (f ->> 'metragem')::int;
  if amb > 0 then
    select coalesce(min(o - 1), n) into i_a from jsonb_array_elements(tab) with ordinality x(f, o) where amb <= (f ->> 'ambientes')::numeric;
    i := greatest(i, least(i_a, i + (V ->> 'subidaMaximaPorAmbientes')::int));
  end if;
  perm := privado.v3_duracoes(p_servico, cfg); piso := perm[1]; teto := perm[cardinality(perm)];
  if p_servico = 'pre_pos_mudanca' then
    -- seção 11: a duração residencial calculada (com o piso do serviço) + horas pela sujeira, uma vez só
    if i >= n then return '{"horas": null, "estimadaHoras": null, "excedente": true, "orientacao": "mais_profissionais"}'; end if;
    est := greatest((tab -> i ->> 'horas')::int, piso) + coalesce((V -> 'mudancaHorasPorCondicao' ->> coalesce(car ->> 'condicao', ''))::int, 0);
    if est > teto then return jsonb_build_object('horas', null, 'estimadaHoras', est, 'excedente', true, 'orientacao', 'mais_profissionais'); end if;
    return jsonb_build_object('horas', est, 'estimadaHoras', est, 'excedente', false, 'orientacao', null);
  end if;
  if p_servico = 'pre_pos_evento' and car ->> 'momento' = 'depois' then
    i := i + coalesce((V -> 'condicao' ->> coalesce(car ->> 'condicao', ''))::int, 0);
  end if;
  if i >= n then return '{"horas": null, "estimadaHoras": null, "excedente": true, "orientacao": "mais_profissionais"}'; end if;
  h := greatest((tab -> i ->> 'horas')::int, piso);
  return jsonb_build_object('horas', h, 'estimadaHoras', h, 'excedente', false, 'orientacao', null);
end $$;

create or replace function privado.v3_validar_car(p_servico text, car jsonb, cfg jsonb) returns text[]
language plpgsql stable set search_path = '' as $$
declare V jsonb := cfg #> '{PRECOS,v3}'; P jsonb := cfg -> 'PRECOS'; e text[] := '{}'; amb jsonb; amb_ok boolean; an jsonb; soma int; mx int; pp jsonb;
begin
  cfg := privado.v3_cfg_amb(p_servico, cfg); V := cfg #> '{PRECOS,v3}'; -- definitivo 9 e 10: ambientes do serviço
  if not privado.v3_obj(car) then return array['Conte um pouco sobre o local']; end if;
  if p_servico = 'passadoria' then
    mx := (V #>> '{passadoria,maximoPorCategoria}')::int; pp := car -> 'pecasPorTipo';
    if not (privado.v3_obj(pp)
            and not exists (select 1 from jsonb_object_keys(pp) k where not (V #> '{passadoria,categorias}') ? k)
            and not exists (select 1 from jsonb_each(pp) x where not privado.v3_int(x.value) or (x.value #>> '{}')::int < 0 or (x.value #>> '{}')::int > mx)) then
      e := e || ('Quantidade de peças: de 0 a ' || mx || ' em cada tipo');
    elsif privado.v3_passadoria_conta(car, cfg) is null then e := e || 'Informe a quantidade de peças de pelo menos um tipo'::text; end if;
  else
    if not privado.v3_int(car -> 'metragem') or (car ->> 'metragem')::int < (P #>> '{metragem,minimo}')::int or (car ->> 'metragem')::int > (P #>> '{metragem,maximo}')::int then
      e := e || ('Metragem deve ser um inteiro entre ' || (P #>> '{metragem,minimo}') || ' e ' || (P #>> '{metragem,maximo}') || ' m²');
    end if;
    if p_servico = 'pre_pos_evento' then
      mx := (V #>> '{ambientes,maximoTotalEventos}')::int;
      if coalesce(car ->> 'momento', '') not in ('antes', 'depois') or jsonb_typeof(car -> 'momento') is distinct from 'string' then e := e || 'Informe se o atendimento será antes ou após o evento'::text; end if;
      if not privado.v3_int(car -> 'ambientesTotal') or (car ->> 'ambientesTotal')::int < 1 or (car ->> 'ambientesTotal')::int > mx then e := e || ('Quantidade de ambientes: de 1 a ' || mx); end if;
      if car ->> 'momento' = 'depois' and jsonb_typeof(car -> 'momento') = 'string'
         and (coalesce(car ->> 'condicao', '') not in ('leve', 'moderado', 'intenso') or jsonb_typeof(car -> 'condicao') is distinct from 'string') then
        e := e || 'Informe como estará o espaço após o evento'::text;
      end if;
    else
      amb := car -> 'ambientes';
      amb_ok := privado.v3_obj(amb)
        and not exists (select 1 from jsonb_object_keys(amb) k where not (V #> '{ambientes,tipos}') ? k)
        and not exists (select 1 from jsonb_each(amb) x where not privado.v3_int(x.value) or (x.value #>> '{}')::int < 0 or (x.value #>> '{}')::int > (V #>> '{ambientes,maximoPorTipo}')::int);
      if not amb_ok then e := e || 'Quantidade de ambientes inválida'::text;
      elsif privado.v3_amb(amb, cfg, false) < 1 then e := e || 'Informe pelo menos um ambiente'::text; end if;
      if p_servico = 'pre_pos_mudanca' then
        if coalesce(car ->> 'mobiliado', '') not in ('vazio', 'parcial', 'mobiliado') or jsonb_typeof(car -> 'mobiliado') is distinct from 'string' then e := e || 'Informe se o imóvel está vazio ou mobiliado'::text; end if;
        if coalesce(car ->> 'condicao', '') not in ('leve', 'moderada', 'intensa') or jsonb_typeof(car -> 'condicao') is distinct from 'string' then e := e || 'Informe a condição atual do imóvel'::text; end if;
      end if;
    end if;
  end if;
  an := car -> 'animais';
  -- empresarial e condominial não perguntam sobre animais: ausente vale; se vier, segue a mesma conferência
  if p_servico in ('empresarial', 'condominial') and (an is null or (privado.v3_obj(an) and (an -> 'tem') is distinct from 'true'::jsonb)) then return e; end if;
  if not privado.v3_obj(an) or jsonb_typeof(an -> 'tem') is distinct from 'boolean' then e := e || 'Responda se há animais no local'::text;
  elsif (an -> 'tem') = 'true' then
    if exists (select 1 from unnest(array['caes', 'gatos', 'outros']) k where not privado.v3_int(an -> k) or (an ->> k)::int < 0 or (an ->> k)::int > 20) then
      e := e || 'Quantidade de animais inválida'::text;
    else
      soma := (an ->> 'caes')::int + (an ->> 'gatos')::int + (an ->> 'outros')::int;
      if soma < 1 then e := e || 'Informe quantos animais há no local'::text;
      elsif (an ->> 'outros')::int > 0 and not coalesce(jsonb_typeof(an -> 'outrosQual') = 'string' and char_length(trim(an ->> 'outrosQual')) >= 2 and char_length(an ->> 'outrosQual') <= 60, false) then
        e := e || 'Informe qual animal'::text;
      end if;
    end if;
  end if;
  return e;
end $$;
