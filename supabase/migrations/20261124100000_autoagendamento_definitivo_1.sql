-- Autoagendamento definitivo, PR 1 de 3 (regras e textos). Fonte: spec-autoagendamento-definitivo.md + respostas-isa-24-11.md
-- (24/11/2026). Espelho de src/domain/agendamento-v3.js; paridade em scripts/testa-paridade-v3.mjs.
--
-- O que muda (só pra pedido NOVO; pedido já gravado não é relido por estas regras):
--  D1   2 horas só em empresarial, condominial e passadoria (PRECOS.v3.duracoesPorServico); a recomendação que daria 2h vira
--       a menor carga do serviço e o envio recusa a duração que o serviço não oferece.
--  8    a ciência da duração insuficiente deixa de ser erro da cotação: a cotação devolve `duracao` e só o ENVIO trava.
--  11   mudança = duração residencial calculada + 0 / 2 / 4 horas pela sujeira; acima de 8 devolve a estimativa real.
--  13   passadoria por categoria (minutos por peça + margem, faixas em minutos); parâmetros editáveis (editar_passadoria);
--       o atendimento guarda os parâmetros com que foi calculado.
--  6.4  pacote: forma de pagamento (duas etapas ou integral) e validade em dias corridos a partir da primeira diária.
--  F1   frequência do pacote: só as de PRECOS.v3.pacote.frequencias (semanal e datas avulsas).
--  4.1  identificação da unidade (complemento) obrigatória nos tipos de imóvel com unidade.
--  5.2  endereço "usar somente nesta contratação" não entra em pacote.
--  16.1 solicitação pro mesmo dia (antecedência própria do autoagendamento), só com horário que ainda não passou.
-- Funções redefinidas a partir da ÚLTIMA definição de cada uma: v3_recomendar, v3_validar_car, v3_validar_pedido, cotar_v3
-- (20261006100000), v3_parcelas (20261017130000), v3_parcelas_do_pedido (20261017110000), v3_endereco e substituir_endereco
-- (20261006110000), v3_montar, public.cotar_v3 e public.solicitar_v3 (20261017100000).

-- ---------------------------------------------------------------- configuração vigente (linha nova, como em 20261006100000)
insert into public.precos (vigente_desde, tabela)
select now(), jsonb_set(p.tabela, '{PRECOS,v3}', ((p.tabela #> '{PRECOS,v3}') - 'avisoMetragemAcima') || '{
    "mudancaHorasPorCondicao": {"leve": 0, "moderada": 2, "intensa": 4},
    "duracoesPorServico": {"residencial": [4, 6, 8], "pre_pos_mudanca": [4, 6, 8], "pre_pos_evento": [4, 6, 8],
                           "empresarial": [2, 4, 6, 8], "condominial": [2, 4, 6, 8], "passadoria": [2, 4, 6, 8]},
    "passadoria": {
      "categorias": ["diaADia", "camaMesaBanho", "sociais", "complexas"],
      "minutosPorPeca": {"diaADia": 5, "camaMesaBanho": 7, "sociais": 9, "complexas": 12},
      "margemPercentual": 10,
      "faixasMinutos": [{"ate": 120, "horas": 2}, {"ate": 240, "horas": 4}, {"ate": 360, "horas": 6}, {"ate": 480, "horas": 8}],
      "maximoPorCategoria": 300
    },
    "pacote": {"validadeDias": 30, "frequencias": ["semanal", "datas"], "formasPagamento": ["duas_etapas", "integral"]},
    "antecedenciaMinimaDias": 0
  }'::jsonb)
  from public.precos p where p.vigente_desde <= now() order by p.vigente_desde desc, p.id desc limit 1;

-- ---------------------------------------------------------------- duração por serviço e passadoria
/** duracoesDoServico: as horas que o serviço oferece, em ordem (sem lista própria: todas as da tabela). */
create or replace function privado.v3_duracoes(p_servico text, cfg jsonb) returns int[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(h order by h), '{}') from (
    select (x #>> '{}')::int h
      from jsonb_array_elements(case when jsonb_typeof(cfg #> array['PRECOS', 'v3', 'duracoesPorServico', coalesce(p_servico, '')]) = 'array'
                                      and jsonb_array_length(cfg #> array['PRECOS', 'v3', 'duracoesPorServico', coalesce(p_servico, '')]) > 0
                                     then cfg #> array['PRECOS', 'v3', 'duracoesPorServico', coalesce(p_servico, '')]
                                     else (select coalesce(jsonb_agg(k::int), '[]') from jsonb_object_keys(cfg #> '{PRECOS,duracoes}') k) end) x
     where (cfg #> '{PRECOS,duracoes}') ? (x #>> '{}')) z
$$;

/** contaPassadoria: {pecas, comparavel} (comparavel = soma dos minutos x (100 + margem), em centésimos de minuto); null sem peça. */
create or replace function privado.v3_passadoria_conta(car jsonb, cfg jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare Z jsonb := cfg #> '{PRECOS,v3,passadoria}'; pp jsonb := car -> 'pecasPorTipo'; k text; q int; v_pecas int := 0; v_soma bigint := 0;
begin
  if not privado.v3_obj(pp) then return null; end if;
  for k in select jsonb_array_elements_text(Z -> 'categorias') loop
    q := case when privado.v3_int(pp -> k) and (pp ->> k)::int > 0 then (pp ->> k)::int else 0 end;
    v_pecas := v_pecas + q;
    v_soma := v_soma + q * (Z -> 'minutosPorPeca' ->> k)::int;
  end loop;
  if v_pecas < 1 then return null; end if;
  return jsonb_build_object('pecas', v_pecas, 'comparavel', v_soma * (100 + (Z ->> 'margemPercentual')::int));
end $$;

/** recomendarDuracao: {horas, estimadaHoras, excedente, orientacao} */
create or replace function privado.v3_recomendar(p_servico text, car jsonb, p_segmento text, cfg jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare V jsonb := cfg #> '{PRECOS,v3}'; tab jsonb; n int; i int; i_a int; amb numeric; m int; c jsonb; h int; est int; perm int[]; piso int; teto int;
        vazio jsonb := '{"horas": null, "estimadaHoras": null, "excedente": false, "orientacao": null}';
begin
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

/** calculoPassadoria: o que o atendimento guarda (parâmetros usados, peças, minutos e horas recomendadas). */
create or replace function privado.v3_passadoria_calculo(car jsonb, cfg jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare Z jsonb := cfg #> '{PRECOS,v3,passadoria}'; c jsonb := privado.v3_passadoria_conta(car, cfg);
begin
  if c is null then return null; end if;
  return jsonb_build_object('minutosPorPeca', Z -> 'minutosPorPeca', 'margemPercentual', (Z ->> 'margemPercentual')::int, 'faixasMinutos', Z -> 'faixasMinutos',
    'pecas', (c ->> 'pecas')::int, 'minutosCalculados', ceil((c ->> 'comparavel')::numeric / 100)::int,
    'horasRecomendadas', privado.v3_recomendar('passadoria', car, 'residencial', cfg) -> 'horas');
end $$;

/** validarCaracteristicas: mesmas mensagens e ordem do JS. */
create or replace function privado.v3_validar_car(p_servico text, car jsonb, cfg jsonb) returns text[]
language plpgsql stable set search_path = '' as $$
declare V jsonb := cfg #> '{PRECOS,v3}'; P jsonb := cfg -> 'PRECOS'; e text[] := '{}'; amb jsonb; amb_ok boolean; an jsonb; soma int; mx int; pp jsonb;
begin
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

-- ---------------------------------------------------------------- parcelas (6.4)
/**
 * calcularParcelas com a forma de pagamento do pacote: 'integral' = uma parcela na confirmação com o total exato;
 * qualquer outro valor (inclusive NULL, dos pedidos antigos) = duas etapas, como sempre foi.
 */
create or replace function privado.v3_parcelas_forma(p_modalidade text, datas text[], total bigint, fat jsonb, cfg jsonb, p_forma text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare pg jsonb := cfg #> '{PRECOS,v3,pagamento}'; ds text[]; p1 bigint; mc text; v1 date; v2 date;
begin
  select array_agg(d order by d) into ds from (select distinct unnest(datas) d) z;
  if ds is null then return '[]'; end if;
  if privado.v3_obj(fat) then
    return jsonb_build_array(jsonb_build_object('parcela', 'faturamento', 'marco', 'confirmacao', 'valorCentavos', total,
      'venceEm', to_char(ds[cardinality(ds)]::date + coalesce((fat ->> 'prazoDias')::int, 0), 'YYYY-MM-DD'), 'venceAs', null));
  end if;
  v1 := privado.dia_util_anterior(ds[1]::date, cfg);
  -- avulsa, várias profissionais, pacote que ficou com uma data só ou pacote com pagamento integral: cobrança única
  if p_modalidade <> 'pacote' or cardinality(ds) < 2 or coalesce(p_forma, '') = 'integral' then
    return jsonb_build_array(jsonb_build_object('parcela', 'integral', 'marco', 'confirmacao', 'valorCentavos', total, 'venceEm', to_char(v1, 'YYYY-MM-DD'), 'venceAs', pg ->> 'horaPrazo'));
  end if;
  p1 := round(total * (pg ->> 'percentualPrimeiraParcela')::numeric / 100);
  mc := privado.v3_marco(ds);
  v2 := privado.dia_util_anterior(mc::date, cfg);
  return jsonb_build_array(
    jsonb_build_object('parcela', 'metade_1', 'marco', 'confirmacao', 'valorCentavos', p1, 'venceEm', to_char(v1, 'YYYY-MM-DD'), 'venceAs', pg ->> 'horaPrazo'),
    jsonb_build_object('parcela', 'metade_2', 'marco', 'segunda_metade', 'marcoData', mc, 'valorCentavos', total - p1, 'venceEm', to_char(v2, 'YYYY-MM-DD'),
      'venceAs', pg ->> 'horaPrazo', 'envioEm', to_char(v2 - (pg ->> 'parcela2DiasAntesEnvio')::int, 'YYYY-MM-DD')));
end $$;

/** A assinatura antiga continua valendo (duas etapas) pra quem ainda chama sem a forma. */
create or replace function privado.v3_parcelas(p_modalidade text, datas text[], total bigint, fat jsonb, cfg jsonb) returns jsonb
language sql stable set search_path = '' as $$ select privado.v3_parcelas_forma(p_modalidade, datas, total, fat, cfg, null) $$;

/**
 * Parcelas previstas pela agenda VIGENTE do pedido, com a forma de pagamento que o pedido gravou (pedido antigo não tem:
 * duas etapas). É por aqui que passam a confirmação, o recálculo das cobranças, a rotina da 2ª parcela e a remarcação.
 */
create or replace function privado.v3_parcelas_do_pedido(p public.pedidos) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_datas text[]; v_fat jsonb;
begin
  select array_agg(to_char(a.data, 'YYYY-MM-DD') order by a.data) into v_datas from public.atendimentos a where a.pedido_id = p.id and a.status <> 'cancelado';
  if p.faturamento then
    select jsonb_build_object('prazoDias', f.prazo_dias, 'forma', f.forma, 'nf', f.nf) into v_fat from public.faturamento_empresarial f where f.cliente_id = p.cliente_id;
    v_fat := coalesce(v_fat, '{"prazoDias": 0, "forma": "pix", "nf": true}');
  end if;
  return privado.v3_parcelas_forma(p.modalidade, coalesce(v_datas, '{}'), p.total_centavos, v_fat, privado.cfg_v3(), p.pacote ->> 'pagamentoPacote');
end $$;

-- ---------------------------------------------------------------- validação do pedido
/** validarPedidoV3: mesmas mensagens e ordem do JS. */
create or replace function privado.v3_validar_pedido(p jsonb, cfg jsonb) returns text[]
language plpgsql stable set search_path = '' as $$
declare P0 jsonb := cfg -> 'PRECOS'; V jsonb := cfg #> '{PRECOS,v3}'; e text[] := '{}'; at jsonb; a jsonb; i int; n text; servs jsonb; x text; lim2 int;
        modal text := p ->> 'modalidade'; v_freqs jsonb; v_formas jsonb; v_val int; v_min date; v_max date;
begin
  if not privado.v3_obj(p) then return array['Solicitação não informada']; end if;
  if coalesce(p ->> 'segmento', '') not in ('residencial', 'empresa') or jsonb_typeof(p -> 'segmento') is distinct from 'string' then e := e || 'Escolha onde será realizado o atendimento'::text; end if;
  if coalesce(modal, '') not in ('avulsa', 'multi_profissional', 'pacote') or jsonb_typeof(p -> 'modalidade') is distinct from 'string' then e := e || 'Escolha a modalidade'::text; end if;
  if modal = 'pacote' and jsonb_typeof(p -> 'modalidade') = 'string' then
    -- pedido novo: só as frequências oferecidas hoje e a forma de pagamento (6.4)
    v_freqs := case when jsonb_typeof(V #> '{pacote,frequencias}') = 'array' then V #> '{pacote,frequencias}' else '["semanal", "quinzenal", "mensal", "datas"]'::jsonb end;
    v_formas := case when jsonb_typeof(V #> '{pacote,formasPagamento}') = 'array' then V #> '{pacote,formasPagamento}' else '["duas_etapas", "integral"]'::jsonb end;
    if jsonb_typeof(p -> 'frequencia') is distinct from 'string' or not v_freqs ? (p ->> 'frequencia') then e := e || 'Escolha a frequência'::text; end if;
    if jsonb_typeof(p -> 'pagamentoPacote') is distinct from 'string' or not v_formas ? (p ->> 'pagamentoPacote') then e := e || 'Escolha a forma de pagamento do pacote'::text; end if;
  end if;
  if privado.tem_valor(p -> 'cienteDuracao') and jsonb_typeof(p -> 'cienteDuracao') is distinct from 'boolean' then e := e || 'Confirmação de ciência inválida'::text; end if;
  at := p -> 'atendimentos';
  if jsonb_typeof(at) is distinct from 'array' or jsonb_array_length(at) < 1 then return e || 'Escolha a data do atendimento'::text; end if;
  if modal = 'avulsa' and jsonb_array_length(at) <> 1 then e := e || 'Diária avulsa é uma diária em uma única data'::text; end if;
  if modal = 'multi_profissional' then
    if jsonb_array_length(at) < 2 then e := e || 'Escolha 2 ou mais profissionais'::text;
    elsif jsonb_array_length(at) > (V #>> '{limites,maximoProfissionais}')::int then e := e || ('No máximo ' || (V #>> '{limites,maximoProfissionais}') || ' profissionais'); end if;
    if (select count(distinct coalesce(y -> 'data', 'null'::jsonb)) from jsonb_array_elements(at) y) > 1 then e := e || 'Todas as profissionais atendem no mesmo dia'::text; end if;
  end if;
  if modal = 'pacote' then
    if jsonb_array_length(at) < 2 then e := e || 'Escolha 2 ou mais datas'::text;
    elsif jsonb_array_length(at) > (V #>> '{limites,maximoDiarias}')::int then e := e || ('No máximo ' || (V #>> '{limites,maximoDiarias}') || ' diárias por solicitação'); end if;
    if (select count(distinct coalesce(y -> 'data', 'null'::jsonb)) from jsonb_array_elements(at) y) <> jsonb_array_length(at) then e := e || 'A mesma data foi escolhida duas vezes'::text; end if;
    -- validade (6.4): todas as datas até validadeDias dias corridos depois da primeira
    v_val := case when privado.v3_int(V #> '{pacote,validadeDias}') then (V #>> '{pacote,validadeDias}')::int end;
    select min((y ->> 'data')::date), max((y ->> 'data')::date), count(*) into v_min, v_max, i
      from jsonb_array_elements(at) y where privado.v3_obj(y) and privado.data_ok(y -> 'data');
    if v_val is not null and i > 1 and v_max - v_min > v_val then
      e := e || ('Todas as datas do pacote devem ficar dentro de ' || v_val || ' dias corridos a partir da primeira diária');
    end if;
  end if;
  servs := coalesce(P0 -> 'servicosPorTipoCliente' -> (case when jsonb_typeof(p -> 'segmento') = 'string' then p ->> 'segmento' end), '[]');
  lim2 := (P0 #>> '{duracoes,2,metragemMaxima}')::int;
  i := 0;
  for a in select y from jsonb_array_elements(at) y loop
    i := i + 1; n := 'Diária ' || i || ': ';
    if not privado.v3_obj(a) then e := e || (n || 'dados inválidos'); continue; end if;
    if jsonb_typeof(a -> 'servico') is distinct from 'string' or not coalesce(servs ? (a ->> 'servico'), false) then e := e || (n || 'escolha o serviço'); end if;
    if not privado.v3_int(a -> 'duracaoHoras') or not (P0 -> 'duracoes') ? (a ->> 'duracaoHoras') then e := e || (n || 'escolha a duração (2, 4, 6 ou 8 horas)');
    elsif jsonb_typeof(a -> 'servico') = 'string' and coalesce(servs ? (a ->> 'servico'), false)
          and not (a ->> 'duracaoHoras')::int = any(privado.v3_duracoes(a ->> 'servico', cfg)) then
      e := e || (n || 'a diária de ' || (a ->> 'duracaoHoras') || ' horas não está disponível para este serviço');
    end if;
    if not privado.data_ok(a -> 'data') then e := e || (n || 'escolha a data'); end if;
    if jsonb_typeof(a -> 'horaInicio') is distinct from 'string' or (a ->> 'horaInicio') !~ '^([01][0-9]|2[0-3]):([0-5][0-9])$' then e := e || (n || 'escolha o horário'); end if;
    if not privado.v3_obj(a -> 'endereco') then e := e || (n || 'escolha o endereço'); end if;
    if jsonb_typeof(a -> 'localRefeicao') is distinct from 'boolean' then e := e || (n || 'responda sobre o local para a refeição'); end if;
    if (i = 1 or privado.tem_valor(a -> 'caracteristicas')) and jsonb_typeof(a -> 'servico') = 'string' and servs ? (a ->> 'servico') then
      foreach x in array privado.v3_validar_car(a ->> 'servico', a -> 'caracteristicas', cfg) loop e := e || (n || x); end loop;
    end if;
    if privado.v3_int(a -> 'duracaoHoras') and (a ->> 'duracaoHoras')::int = 2 and lim2 is not null and a ->> 'servico' is distinct from 'passadoria'
       and privado.v3_int(a #> '{caracteristicas,metragem}') and (a #>> '{caracteristicas,metragem}')::int > lim2 then
      e := e || (n || 'a diária de 2 horas é só para locais até ' || lim2 || ' m²');
    end if;
    if privado.tem_valor(a -> 'justificativa') and (jsonb_typeof(a -> 'justificativa') <> 'string' or char_length(a ->> 'justificativa') > 500) then
      e := e || (n || 'justificativa com no máximo 500 caracteres');
    end if;
  end loop;
  return e;
end $$;

-- ---------------------------------------------------------------- duração contratada x estimada (8.5)
/**
 * avaliarDuracao: {estimadaHoras, excedente, contratadaHoras, insuficiente, ciente}. Só chamar com o pedido já validado.
 * Estimativa: a do 1º atendimento. Contratada: soma das horas dos atendimentos do mesmo serviço.
 */
create or replace function privado.v3_avaliar_duracao(p jsonb, cfg jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare a0 jsonb := p -> 'atendimentos' -> 0; rec jsonb; v_est int; v_exc boolean := false; v_contr int; v_teto int; v_ins boolean; perm int[];
begin
  if privado.tem_valor(a0 -> 'caracteristicas') then
    rec := privado.v3_recomendar(a0 ->> 'servico', a0 -> 'caracteristicas', p ->> 'segmento', cfg);
    v_est := (rec ->> 'estimadaHoras')::int; v_exc := (rec ->> 'excedente')::boolean;
  end if;
  select coalesce(sum((y ->> 'duracaoHoras')::int), 0) into v_contr from jsonb_array_elements(p -> 'atendimentos') y where y ->> 'servico' = a0 ->> 'servico';
  perm := privado.v3_duracoes(a0 ->> 'servico', cfg); v_teto := perm[cardinality(perm)];
  v_ins := case when v_est is not null then v_contr < v_est else v_exc and v_contr <= v_teto end;
  return jsonb_build_object('estimadaHoras', v_est, 'excedente', v_exc, 'contratadaHoras', v_contr, 'insuficiente', coalesce(v_ins, false), 'ciente', coalesce((p -> 'cienteDuracao') = 'true'::jsonb, false));
end $$;

-- ---------------------------------------------------------------- cotação
/**
 * cotarV3. ctx: {hoje, agora?, cupom, condicao, primeiraContratacao, faturamento} (cupom e condição já resolvidos pelo chamador).
 * Mesma saída do JS: {versao, modalidade, segmento, frequencia, pagamentoPacote, atendimentos, subtotalCentavos, descontos,
 * descontoCentavos, totalCentavos, cupom, condicaoAplicada, parcelas, duracao}.
 */
create or replace function privado.cotar_v3(p jsonb, ctx jsonb, cfg0 jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  cfg jsonb; P0 jsonb := cfg0 -> 'PRECOS'; V jsonb := cfg0 #> '{PRECOS,v3}';
  erros text[] := privado.v3_validar_pedido(p, cfg0); hoje date := (ctx ->> 'hoje')::date; modal text := p ->> 'modalidade';
  v_agora text := case when coalesce(ctx ->> 'agora', '') ~ '^([01][0-9]|2[0-3]):([0-5][0-9])$' then ctx ->> 'agora' end;
  probs jsonb := '[]'; ats jsonb := '[]'; r record; seq int := 0; motivo text; reg jsonb; tipo jsonb; itens jsonb; base bigint;
  sab boolean; fer boolean; tx jsonb; rec jsonb; recomendada int; valor bigint; subtotal bigint := 0; qtd int; desc_qtd bigint;
  cupom jsonb := null; av jsonb; c jsonb := ctx -> 'cupom'; valor_cupom bigint := 0; base_cupom bigint; cond jsonb := null; valor_esp bigint := 0;
  cand jsonb := '[]'; sem_esp jsonb; restante bigint; descontos jsonb := '[]'; d jsonb; cc bigint; datas text[];
begin
  if cardinality(erros) > 0 then perform privado.erro('DADOS_INVALIDOS', array_to_string(erros, '; '), to_jsonb(erros)); end if;
  -- 16.1: o autoagendamento tem a própria antecedência (mesmo dia); as outras regras de data são as do calendário
  cfg := privado.cfg_agenda(case when privado.v3_int(V -> 'antecedenciaMinimaDias')
    then jsonb_set(cfg0, '{regrasCalendario}', coalesce(cfg0 -> 'regrasCalendario', '{}') || jsonb_build_object('antecedenciaMinimaDias', (V ->> 'antecedenciaMinimaDias')::int))
    else cfg0 end);
  for r in select y a, o - 1 i from jsonb_array_elements(p -> 'atendimentos') with ordinality t(y, o)
            order by y ->> 'data', y ->> 'horaInicio', o loop
    seq := seq + 1;
    motivo := privado.motivo_data(r.a -> 'data', hoje, cfg);
    if motivo is not null then probs := probs || jsonb_build_object('sequencia', seq, 'data', r.a ->> 'data', 'motivo', motivo);
    elsif not (r.a ->> 'horaInicio') = any(privado.v3_horarios((r.a ->> 'duracaoHoras')::int, (r.a ->> 'data')::date, cfg0)) then
      probs := probs || jsonb_build_object('sequencia', seq, 'data', r.a ->> 'data', 'motivo',
        'horário ' || (r.a ->> 'horaInicio') || ' fora do horário de atendimento para ' || (r.a ->> 'duracaoHoras') || ' horas');
    elsif (r.a ->> 'data')::date = hoje and v_agora is not null and (r.a ->> 'horaInicio') <= v_agora then
      probs := probs || jsonb_build_object('sequencia', seq, 'data', r.a ->> 'data', 'motivo',
        'o horário ' || (r.a ->> 'horaInicio') || ' já passou. Escolha um horário mais tarde ou outra data');
    end if;
    reg := privado.v3_regiao(r.a -> 'endereco', cfg0);
    if reg is null then perform privado.erro('REGIAO_NAO_ATENDIDA', 'Ainda não realizamos agendamentos automáticos nessa região (' || coalesce(nullif(r.a #>> '{endereco,cidade}', ''), 'CEP') || ')'); end if;
    if coalesce((reg ->> 'sobConsulta')::boolean, false) then perform privado.erro('REGIAO_SOB_CONSULTA', (reg ->> 'nome') || ': atendimento sob consulta. Fale com a Prime pelo WhatsApp.'); end if;
    tipo := P0 -> 'tiposServico' -> (r.a ->> 'servico');
    itens := jsonb_build_array(jsonb_build_object('codigo', 'diaria', 'descricao', 'Diária de ' || (r.a ->> 'duracaoHoras') || ' horas',
      'centavos', (P0 -> 'duracoes' -> (r.a ->> 'duracaoHoras') ->> 'centavos')::bigint));
    if coalesce((tipo ->> 'centavos')::bigint, 0) > 0 then
      itens := itens || jsonb_build_object('codigo', 'servico:' || (r.a ->> 'servico'), 'descricao', tipo ->> 'nome', 'centavos', (tipo ->> 'centavos')::bigint);
    end if;
    select sum((x ->> 'centavos')::bigint) into base from jsonb_array_elements(itens) x;
    sab := privado.dia_semana((r.a ->> 'data')::date) = 6;
    fer := coalesce((cfg0 -> 'feriados') @> to_jsonb(r.a ->> 'data'), false);
    tx := jsonb_build_object(
      'sabado', case when sab and (not fer or coalesce((V #>> '{taxas,acumulaSabadoFeriado}')::boolean, false)) then (V #>> '{taxas,sabadoCentavos}')::bigint else 0 end,
      'feriado', case when fer then (V #>> '{taxas,feriadoCentavos}')::bigint else 0 end,
      'refeicao', case when (r.a -> 'localRefeicao') = 'true' then 0 else (V #>> '{taxas,semRefeicaoCentavos}')::bigint end,
      'deslocamento', coalesce((reg ->> 'taxaCentavos')::bigint, 0));
    if (tx ->> 'sabado')::bigint > 0 then itens := itens || jsonb_build_object('codigo', 'sabado', 'descricao', 'Sábado', 'centavos', (tx ->> 'sabado')::bigint); end if;
    if (tx ->> 'feriado')::bigint > 0 then itens := itens || jsonb_build_object('codigo', 'feriado', 'descricao', 'Feriado', 'centavos', (tx ->> 'feriado')::bigint); end if;
    if (tx ->> 'refeicao')::bigint > 0 then itens := itens || jsonb_build_object('codigo', 'sem_refeicao', 'descricao', 'Sem local para aquecer refeição', 'centavos', (tx ->> 'refeicao')::bigint); end if;
    if (tx ->> 'deslocamento')::bigint > 0 then itens := itens || jsonb_build_object('codigo', 'deslocamento', 'descricao', 'Deslocamento (' || (reg ->> 'nome') || ')', 'centavos', (tx ->> 'deslocamento')::bigint); end if;
    rec := case when privado.tem_valor(r.a -> 'caracteristicas') then privado.v3_recomendar(r.a ->> 'servico', r.a -> 'caracteristicas', p ->> 'segmento', cfg0) end;
    recomendada := (rec ->> 'horas')::int;
    select sum((x ->> 'centavos')::bigint) into valor from jsonb_array_elements(itens) x;
    ats := ats || jsonb_build_object('sequencia', seq, 'posicao', r.i, 'servico', r.a ->> 'servico', 'data', r.a ->> 'data', 'horaInicio', r.a ->> 'horaInicio',
      'duracaoMinutos', (r.a ->> 'duracaoHoras')::int * 60, 'regiao', reg ->> 'nome', 'itens', itens, 'baseCentavos', base, 'taxas', tx,
      'valorCentavos', valor, 'duracaoRecomendadaHoras', recomendada);
    subtotal := subtotal + valor;
  end loop;
  if jsonb_array_length(probs) > 0 then
    perform privado.erro('DATA_INVALIDA', (select string_agg('Diária ' || (pb ->> 'sequencia') || ' (' || (pb ->> 'data') || '): ' || (pb ->> 'motivo'), '; ') from jsonb_array_elements(probs) pb), probs);
  end if;
  qtd := jsonb_array_length(ats);
  desc_qtd := privado.v3_desconto_qtd(modal, qtd, cfg0);
  if privado.tem_valor(c) or privado.tem_valor(p -> 'cupom') then
    av := privado.v3_avaliar_cupom(c, modal, hoje, coalesce((ctx ->> 'primeiraContratacao')::boolean, false));
    cupom := jsonb_build_object('codigo', upper(coalesce(nullif(p ->> 'cupom', ''), c ->> 'codigo', '')), 'aplicado', (av ->> 'ok')::boolean)
          || case when (av ->> 'ok')::boolean then '{}'::jsonb else jsonb_build_object('motivo', av ->> 'motivo') end;
    if (av ->> 'ok')::boolean then
      base_cupom := case when coalesce((c ->> 'primeiraContratacao')::boolean, false) then (ats -> 0 ->> 'valorCentavos')::bigint else subtotal end;
      valor_cupom := case when c ->> 'tipo' = 'percentual' then round(base_cupom * (c ->> 'valor')::numeric / 100) else least((c ->> 'valor')::bigint, base_cupom) end;
    end if;
  end if;
  if privado.v3_obj(ctx -> 'condicao') and privado.v3_avaliar_condicao(ctx -> 'condicao', modal, qtd, hoje) then
    cond := ctx -> 'condicao';
    valor_esp := case when cond ->> 'tipo' = 'percentual' then round(subtotal * (cond ->> 'valor')::numeric / 100) else (cond ->> 'valor')::bigint end;
  end if;
  -- semEspecial()
  if coalesce((cupom ->> 'aplicado')::boolean, false) and not coalesce((c ->> 'acumula')::boolean, false) then
    sem_esp := jsonb_build_array(jsonb_build_object('codigo', 'cupom', 'descricao', 'Cupom ' || (cupom ->> 'codigo'), 'centavos', valor_cupom));
  else
    sem_esp := '[]';
    if desc_qtd > 0 then sem_esp := sem_esp || jsonb_build_object('codigo', 'quantidade', 'descricao', case when modal = 'pacote' then 'Desconto do pacote' else 'Desconto por profissionais' end, 'centavos', desc_qtd); end if;
    if coalesce((cupom ->> 'aplicado')::boolean, false) then sem_esp := sem_esp || jsonb_build_object('codigo', 'cupom', 'descricao', 'Cupom ' || (cupom ->> 'codigo'), 'centavos', valor_cupom); end if;
  end if;
  if cond is not null then
    cand := jsonb_build_array(jsonb_build_object('codigo', 'especial', 'descricao', 'Desconto especial', 'centavos', valor_esp));
    if coalesce((cond ->> 'acumula')::boolean, false) then cand := cand || sem_esp;
    elsif coalesce((cupom ->> 'aplicado')::boolean, false) then cupom := jsonb_build_object('codigo', cupom ->> 'codigo', 'aplicado', false, 'motivo', 'nao_acumula'); end if;
  else cand := sem_esp; end if;
  restante := subtotal;
  for d in select x from jsonb_array_elements(cand) x loop
    cc := least((d ->> 'centavos')::bigint, restante);
    if cc > 0 then descontos := descontos || (d || jsonb_build_object('centavos', cc)); restante := restante - cc; end if;
  end loop;
  select array_agg(x ->> 'data') into datas from jsonb_array_elements(ats) x;
  return jsonb_build_object('versao', 3, 'modalidade', modal, 'segmento', p ->> 'segmento', 'frequencia', case when modal = 'pacote' then p ->> 'frequencia' end,
    'pagamentoPacote', case when modal = 'pacote' then p ->> 'pagamentoPacote' end,
    'atendimentos', ats, 'subtotalCentavos', subtotal, 'descontos', descontos, 'descontoCentavos', subtotal - restante, 'totalCentavos', restante,
    'cupom', cupom, 'condicaoAplicada', cond is not null,
    'parcelas', privado.v3_parcelas_forma(modal, datas, restante, case when privado.v3_obj(ctx -> 'faturamento') then ctx -> 'faturamento' end, cfg0,
                                           case when modal = 'pacote' then p ->> 'pagamentoPacote' end),
    'duracao', privado.v3_avaliar_duracao(p, cfg0));
end $$;

-- ---------------------------------------------------------------- endereço (4.1 e 5.2)
/** Tipos de imóvel com unidade individualizada (TIPOS_COM_UNIDADE em src/config/agendamento-v3.js). */
create or replace function privado.tipos_com_unidade() returns jsonb
language sql immutable set search_path = '' as $$
  select '["Apartamento", "Cobertura", "Flat", "Kitnet", "Loft", "Sala comercial", "Consultório"]'::jsonb
$$;

/**
 * Endereço novo do fluxo (validarEnderecoV3 no JS): CEP obrigatório, campos do item 7, tipo do imóvel do segmento (item 8,
 * "Outro" pede o texto), ponto de referência opcional e, desde o definitivo 4.1, a identificação da unidade (complemento)
 * obrigatória nos tipos com unidade. Erros com a chave "endereco.<campo>".
 */
create or replace function privado.v3_endereco(e0 jsonb, p_segmento text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare e jsonb := coalesce(e0, '{}'); limpa text := '\s+'; c jsonb; erros jsonb; m text;
begin
  if jsonb_typeof(e) <> 'object' then e := '{}'; end if;
  c := jsonb_build_object('cep', privado.so_digitos(e ->> 'cep'),
    'logradouro', regexp_replace(trim(coalesce(e ->> 'logradouro', '')), limpa, ' ', 'g'), 'numero', regexp_replace(trim(coalesce(e ->> 'numero', '')), limpa, ' ', 'g'),
    'complemento', regexp_replace(trim(coalesce(e ->> 'complemento', '')), limpa, ' ', 'g'), 'bairro', regexp_replace(trim(coalesce(e ->> 'bairro', '')), limpa, ' ', 'g'),
    'cidade', regexp_replace(trim(coalesce(e ->> 'cidade', '')), limpa, ' ', 'g'), 'uf', upper(coalesce(e ->> 'uf', '')),
    'pontoReferencia', regexp_replace(trim(coalesce(e ->> 'pontoReferencia', '')), limpa, ' ', 'g'),
    'tipoImovel', trim(coalesce(e ->> 'tipoImovel', '')), 'tipoImovelOutro', regexp_replace(trim(coalesce(e ->> 'tipoImovelOutro', '')), limpa, ' ', 'g'));
  select coalesce(jsonb_object_agg(k, v), '{}') into erros from jsonb_each(privado.v_endereco(c)) as x(k, v);
  if privado.tipos_com_unidade() ? (c ->> 'tipoImovel') and c ->> 'complemento' = '' and not erros ? 'complemento' then
    erros := erros || '{"complemento": "Informe a identificação da unidade (bloco, torre, andar, apartamento ou sala)."}';
  end if;
  if char_length(c ->> 'pontoReferencia') > 120 then erros := erros || '{"pontoReferencia": "Máximo de 120 caracteres"}'; end if;
  if c ->> 'tipoImovel' = '' then erros := erros || '{"tipoImovel": "Escolha o tipo do imóvel"}';
  elsif c ->> 'tipoImovel' <> 'Outro' and not privado.tipos_imovel(p_segmento) ? (c ->> 'tipoImovel') then erros := erros || '{"tipoImovel": "Escolha o tipo do imóvel"}';
  elsif c ->> 'tipoImovel' = 'Outro' and char_length(c ->> 'tipoImovelOutro') not between 2 and 40 then erros := erros || '{"tipoImovelOutro": "Informe o tipo do imóvel"}'; end if;
  if c ->> 'tipoImovel' <> 'Outro' then c := c || '{"tipoImovelOutro": ""}'; end if;
  if erros <> '{}' then
    perform privado.erro('DADOS_INVALIDOS', (select v #>> '{}' from jsonb_each(erros) as y(k, v) limit 1),
      (select jsonb_object_agg('endereco.' || k, v) from jsonb_each(erros) as z(k, v)));
  end if;
  return c;
end $$;

/**
 * Troca a referência de endereço de cada atendimento ('salvo:<id>' da cliente logada ou 'novo:<k>' de p_dados.enderecosNovos)
 * pelo endereço de verdade, validado. Devolve {pedido, refs:[...], novos:{k: endereço normalizado + uso + apelido}}.
 * Definitivo 5.2: endereço novo com uso 'unico' (só nesta contratação) não entra em pacote.
 */
create or replace function privado.v3_montar(p_dados jsonb, q jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_ped jsonb := p_dados -> 'pedido'; v_ats jsonb := '[]'; v_refs jsonb := '[]'; v_novos jsonb := '{}'; a jsonb; i int := 0; v_ref text;
        v_e public.enderecos; v_n jsonb; v_end jsonb; v_uso text;
        v_eventual constant text := 'Este endereço será utilizado somente nesta contratação. Para incluí-lo em um pacote, entre em contato com a Prime para verificar a possibilidade.';
begin
  if jsonb_typeof(v_ped) is distinct from 'object' or jsonb_typeof(v_ped -> 'atendimentos') is distinct from 'array' then
    perform privado.erro('DADOS_INVALIDOS', 'Solicitação não informada');
  end if;
  for a in select x from jsonb_array_elements(v_ped -> 'atendimentos') x loop
    i := i + 1;
    v_ref := case when jsonb_typeof(a -> 'endereco') = 'object' then a #>> '{endereco,ref}' end;
    if v_ref ~ '^salvo:[0-9a-f-]{36}$' then
      if q ->> 'modo' is distinct from 'logada' then perform privado.erro('DADOS_INVALIDOS', 'Diária ' || i || ': escolha o endereço'); end if;
      select * into v_e from public.enderecos e where e.id = substr(v_ref, 7)::uuid and e.cliente_id = (q ->> 'clienteId')::uuid and e.ativo;
      if not found then perform privado.erro('DADOS_INVALIDOS', 'Diária ' || i || ': endereço não encontrado. Escolha outro.', jsonb_build_object('endereco', 'Endereço não encontrado')); end if;
      v_end := privado.j_endereco(v_e);
    elsif v_ref ~ '^novo:[0-9]{1,2}$' then
      if not v_novos ? v_ref then
        v_n := p_dados -> 'enderecosNovos' -> v_ref;
        v_end := privado.v3_endereco(v_n, v_ped ->> 'segmento');
        v_uso := coalesce(v_n ->> 'uso', '');
        if v_uso not in ('salvar', 'unico') then perform privado.erro('DADOS_INVALIDOS', 'Escolha como deseja utilizar este endereço', '{"endereco.uso": "Escolha como deseja utilizar este endereço"}'); end if;
        if v_ped ->> 'modalidade' = 'pacote' and v_uso = 'unico' then
          perform privado.erro('CONDICAO_NAO_ATENDIDA', v_eventual, jsonb_build_object('endereco.uso', v_eventual, 'enderecoEventualPacote', true));
        end if;
        v_novos := v_novos || jsonb_build_object(v_ref, v_end || jsonb_build_object('uso', v_uso,
          'apelido', case when v_uso = 'salvar' then nullif(left(regexp_replace(trim(coalesce(v_n ->> 'apelido', '')), '\s+', ' ', 'g'), 40), '') end));
      end if;
      v_end := v_novos -> v_ref;
    else
      perform privado.erro('DADOS_INVALIDOS', 'Diária ' || i || ': escolha o endereço');
    end if;
    v_ats := v_ats || jsonb_set(a, '{endereco}', jsonb_build_object('cep', coalesce(v_end ->> 'cep', ''), 'cidade', v_end ->> 'cidade', 'uf', v_end ->> 'uf'));
    v_refs := v_refs || jsonb_build_object('ref', v_ref, 'endereco', v_end);
  end loop;
  return jsonb_build_object('pedido', jsonb_set(v_ped, '{atendimentos}', v_ats), 'refs', v_refs, 'novos', v_novos);
end $$;

/** "Substituir endereço" (item 9). Só muda aqui a mensagem do CEP fora da cobertura (definitivo 3.1). */
create or replace function public.substituir_endereco(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; ant public.enderecos; cli public.clientes; e jsonb; novo public.enderecos; apelido text; reg jsonb;
begin
  if s ->> 'ator' <> 'cliente' or s ->> 'id' is null then perform privado.erro('ATOR_SEM_PERMISSAO', 'Entre na sua conta'); end if;
  r := privado.idem_ler('substituirEndereco', s, p_chave, jsonb_build_object('id', p_id, 'dados', p_dados));
  if r is not null then return r; end if;
  select * into ant from public.enderecos where id = p_id and cliente_id = (s ->> 'id')::uuid for update;
  if not found or not ant.ativo then perform privado.erro('NAO_ENCONTRADO', 'Endereço não encontrado'); end if;
  select * into cli from public.clientes where id = ant.cliente_id;
  e := privado.v3_endereco(p_dados -> 'endereco', cli.tipo);
  reg := privado.v3_regiao(e, privado.cfg_v3());
  if reg is null or coalesce((reg ->> 'sobConsulta')::boolean, false) then
    perform privado.erro('REGIAO_NAO_ATENDIDA', 'Ainda não realizamos agendamentos automáticos nessa região.', '{"endereco.cep": "Ainda não realizamos agendamentos automáticos nessa região."}');
  end if;
  apelido := nullif(left(regexp_replace(trim(coalesce(p_dados ->> 'apelido', '')), '\s+', ' ', 'g'), 40), '');
  update public.enderecos set ativo = false, principal = false, inativado_em = now(), inativado_motivo = 'substituido' where id = ant.id;
  insert into public.enderecos (cliente_id, cep, logradouro, numero, complemento, bairro, cidade, uf, ponto_referencia, tipo_imovel, tipo_imovel_outro,
                                apelido, principal, origem, ficticio)
  values (ant.cliente_id, e ->> 'cep', e ->> 'logradouro', e ->> 'numero', e ->> 'complemento', e ->> 'bairro', e ->> 'cidade', e ->> 'uf', e ->> 'pontoReferencia',
          e ->> 'tipoImovel', nullif(e ->> 'tipoImovelOutro', ''), apelido, ant.principal, 'site', ant.ficticio)
  returning * into novo;
  update public.enderecos set substituido_por = novo.id where id = ant.id;
  r := privado.j_endereco(novo);
  perform privado.idem_gravar('substituirEndereco', s, p_chave, jsonb_build_object('id', p_id, 'dados', p_dados), r);
  return r;
end $$;

-- ---------------------------------------------------------------- cotação e envio públicos
/** Hora de agora em São Paulo ('HH:MM'): o mesmo relógio de privado.hoje_sp(). */
create or replace function privado.agora_hm_sp() returns text
language sql stable set search_path = '' as $$ select to_char(now() at time zone 'America/Sao_Paulo', 'HH24:MI') $$;

/** Cotação da revisão. p_dados: {pedido, enderecosNovos, ticket?}. Devolve a cotação + {pacoteEnderecoNovo, faturamento}. */
create or replace function public.cotar_v3(p_dados jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare q jsonb := privado.v3_quem(p_dados ->> 'ticket'); m jsonb; v_ctx jsonb; v_cot jsonb;
begin
  q := coalesce(q, '{"modo": "anonimo"}');
  m := privado.v3_montar(p_dados, q);
  v_ctx := privado.v3_contexto(q, m #>> '{pedido,cupom}') || jsonb_build_object('agora', privado.agora_hm_sp());
  v_cot := privado.cotar_v3(m -> 'pedido', privado.v3_ctx_publico(v_ctx), privado.cfg_v3());
  return v_cot || jsonb_build_object('pacoteEnderecoNovo', privado.v3_pacote_endereco_novo(m -> 'pedido', m, q), 'faturamento', v_ctx -> 'faturamento');
end $$;

/**
 * Envia a solicitação v3. p_dados: {pedido, enderecosNovos, ticket?, origem?: {origem, quemIndicou?, outroQual?},
 * aceite: {condicoes, legal, leuTermos: true}, valorEsperadoCentavos}. Devolve {pedido: {id, numero}}.
 * Definitivo: Termos de Contratação nas mensagens, ciência da duração insuficiente (8.5), horário de hoje reconferido com
 * o relógio do servidor (16.1) e os parâmetros da passadoria gravados no atendimento (13).
 */
create or replace function public.solicitar_v3(p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare q jsonb := privado.v3_quem(p_dados ->> 'ticket'); s jsonb; r jsonb; v_conteudo jsonb; m jsonb; v_ctx jsonb; v_cot jsonb; v_cli public.clientes;
        v_ped jsonb; v_esperado jsonb := p_dados -> 'valorEsperadoCentavos'; v_origem jsonb; v_o text; v_ref text; v_novo jsonb; v_ids jsonb := '{}';
        v_e public.enderecos; v_p public.pedidos; v_at jsonb; v_orig jsonb; v_rf jsonb; v_end_id uuid; v_vinc boolean; v_tem_principal boolean;
        v_hdr jsonb; v_info jsonb; v_hash text; v_cond_v text; v_legal_v text; v_ag jsonb; v_cupom_id uuid; v_cond_id uuid; v_cfg jsonb; v_car jsonb; v_calc jsonb;
begin
  if q is null then
    -- repetição de um envio que já usou o ticket (resposta perdida): a mesma chave devolve o mesmo pedido
    select jsonb_build_object('clienteId', t.cliente_id) into q from public.tickets_fluxo t
     where coalesce(p_dados ->> 'ticket', '') ~ '^[0-9a-f]{64}$' and t.hash = encode(extensions.digest(p_dados ->> 'ticket', 'sha256'), 'hex') and t.usado_em is not null;
    if q is not null then
      r := privado.idem_ler('solicitarV3', '{"ator": "publico"}', p_chave, p_dados - 'ticket' || jsonb_build_object('cliente', q ->> 'clienteId'));
      if r is not null then return r; end if;
    end if;
    perform privado.erro('ATOR_SEM_PERMISSAO', 'Entre na sua conta ou conclua o cadastro para enviar.');
  end if;
  s := case when q ->> 'modo' = 'logada' then privado.ator() else jsonb_build_object('ator', 'publico') end;
  v_conteudo := p_dados - 'ticket' || jsonb_build_object('cliente', q ->> 'clienteId');
  r := privado.idem_ler('solicitarV3', s, p_chave, v_conteudo);
  if r is not null then return r; end if;
  perform set_config('app.ator', 'cliente', true);
  if q ? 'ticketHash' then
    perform 1 from public.tickets_fluxo t where t.hash = q ->> 'ticketHash' and t.usado_em is null for update;
    if not found then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Esta solicitação já foi enviada.'); end if;
  end if;
  -- aceite único (itens 52 e 53): a versão vigente dos três documentos e a abertura dos Termos de Contratação
  v_ag := p_dados -> 'aceite';
  v_cond_v := privado.versao_condicoes(); v_legal_v := privado.versao_legal();
  if jsonb_typeof(v_ag) is distinct from 'object' or (v_ag -> 'leuTermos') is distinct from 'true'::jsonb then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Leia e aceite os Termos de Contratação para enviar.', '{"aceite": "Leia e aceite os Termos de Contratação"}');
  end if;
  if v_ag ->> 'condicoes' is distinct from v_cond_v or v_ag ->> 'legal' is distinct from v_legal_v then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Os Termos de Contratação mudaram. Leia a versão nova e aceite de novo.', '{"aceite": "Versão nova dos termos"}');
  end if;
  -- origem (item 36), opcional
  v_origem := p_dados -> 'origem';
  if jsonb_typeof(v_origem) = 'object' and coalesce(v_origem ->> 'origem', '') <> '' then
    v_o := v_origem ->> 'origem';
    if v_o not in ('indicacao', 'instagram', 'google', 'whatsapp', 'outro') then perform privado.erro('DADOS_INVALIDOS', 'Origem inválida'); end if;
    v_origem := jsonb_build_object('origem', v_o) || case when v_o = 'indicacao' and coalesce(trim(v_origem ->> 'quemIndicou'), '') <> '' then jsonb_build_object('quemIndicou', left(trim(v_origem ->> 'quemIndicou'), 80)) else '{}' end
             || case when v_o = 'outro' and coalesce(trim(v_origem ->> 'outroQual'), '') <> '' then jsonb_build_object('outroQual', left(trim(v_origem ->> 'outroQual'), 80)) else '{}' end;
  else v_origem := null; end if;
  select * into v_cli from public.clientes where id = (q ->> 'clienteId')::uuid for update;
  if v_cli.anonimizado_em is not null then perform privado.erro('ATOR_SEM_PERMISSAO', 'Cadastro indisponível. Fale com a Prime.'); end if;
  m := privado.v3_montar(p_dados, q);
  v_ped := m -> 'pedido';
  if v_cli.tipo is distinct from v_ped ->> 'segmento' then
    perform privado.erro('DADOS_INVALIDOS', 'Seu cadastro é de ' || case when v_cli.tipo = 'empresa' then 'empresa' else 'pessoa física' end || '. Escolha o tipo de atendimento do seu cadastro ou fale com a Prime.');
  end if;
  v_cfg := privado.cfg_v3();
  v_ctx := privado.v3_contexto(q, v_ped ->> 'cupom') || jsonb_build_object('agora', privado.agora_hm_sp());
  v_cot := privado.cotar_v3(v_ped, privado.v3_ctx_publico(v_ctx), v_cfg);
  -- o valor que a pessoa viu na revisão é obrigatório (v2: revisão do GPT)
  if jsonb_typeof(v_esperado) is distinct from 'number' then perform privado.erro('DADOS_INVALIDOS', 'Confira o valor na revisão antes de enviar.', '{"valor": "Confira o valor na revisão"}'); end if;
  if (v_esperado #>> '{}')::numeric is distinct from (v_cot ->> 'totalCentavos')::numeric then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'O valor foi atualizado. Confira a revisão antes de enviar.', jsonb_build_object('valor', (v_cot ->> 'totalCentavos')::bigint, 'precoMudou', true));
  end if;
  -- definitivo 8.5 e 18.4: contratação abaixo da estimativa só segue com a ciência declarada
  if coalesce((v_cot #>> '{duracao,insuficiente}')::boolean, false) and not coalesce((v_cot #>> '{duracao,ciente}')::boolean, false) then
    perform privado.erro('CONDICAO_NAO_ATENDIDA', 'Confirme que está ciente da duração escolhida para enviar.', '{"cienteDuracao": "Confirme que está ciente da duração escolhida"}');
  end if;
  -- endereços novos (item 9): salvo vira ativo (principal se ainda não tem), uso único fica só no histórico; pelo ticket de
  -- CPF já cadastrado, sempre uso único (a conta não é alterada sem login)
  v_vinc := q ->> 'modo' = 'vinculado';
  for v_ref, v_novo in select k, v from jsonb_each(m -> 'novos') x(k, v) loop
    v_tem_principal := exists (select 1 from public.enderecos e where e.cliente_id = v_cli.id and e.principal and e.ativo);
    insert into public.enderecos (cliente_id, cep, logradouro, numero, complemento, bairro, cidade, uf, ponto_referencia, tipo_imovel, tipo_imovel_outro,
                                  apelido, uso_unico, ativo, principal, origem, ficticio)
    values (v_cli.id, v_novo ->> 'cep', v_novo ->> 'logradouro', v_novo ->> 'numero', v_novo ->> 'complemento', v_novo ->> 'bairro', v_novo ->> 'cidade', v_novo ->> 'uf',
            v_novo ->> 'pontoReferencia', v_novo ->> 'tipoImovel', nullif(v_novo ->> 'tipoImovelOutro', ''),
            case when not v_vinc and v_novo ->> 'uso' = 'salvar' then v_novo ->> 'apelido' end,
            v_vinc or v_novo ->> 'uso' = 'unico', not v_vinc and v_novo ->> 'uso' = 'salvar',
            not v_vinc and v_novo ->> 'uso' = 'salvar' and not v_tem_principal, 'site', v_cli.ficticio)
    returning * into v_e;
    v_ids := v_ids || jsonb_build_object(v_ref, v_e.id);
  end loop;
  v_cupom_id := case when coalesce((v_cot #>> '{cupom,aplicado}')::boolean, false) then (v_ctx #>> '{cupom,_id}')::uuid end;
  v_cond_id := case when (v_cot ->> 'condicaoAplicada')::boolean then (v_ctx #>> '{condicao,_id}')::uuid end;
  insert into public.pedidos (cliente_id, pacote, status, historico, total_centavos, entrada_centavos, restante_centavos, ficticio, endereco, dados_informados,
                              aceite_condicoes, modalidade, origem_cliente, cupom_id, condicao_comercial_id, pacote_endereco_novo, faturamento)
  values (v_cli.id,
          v_cot || jsonb_build_object('tipoCliente', v_cot ->> 'segmento', 'tipoServico', v_cot #>> '{atendimentos,0,servico}', 'duracaoHoras', (v_cot #>> '{atendimentos,0,duracaoMinutos}')::int / 60,
                                      'quantidadeDiarias', jsonb_array_length(v_cot -> 'atendimentos'), 'modoPagamento', 'v3', 'horasExtras', 0),
          'solicitado', jsonb_build_array(jsonb_build_object('de', 'rascunho', 'para', 'solicitado', 'evento', 'solicitar', 'em', privado.agora_iso(), 'ator', 'cliente')),
          (v_cot ->> 'totalCentavos')::bigint, null, null, v_cli.ficticio,
          (select r2 -> 'endereco' from jsonb_array_elements(m -> 'refs') with ordinality z(r2, o) order by o limit 1) - 'uso' - 'id',
          case when v_vinc then q -> 'dadosInformados' end,
          jsonb_build_object('versao', v_cond_v, 'em', privado.agora_iso()),
          v_cot ->> 'modalidade', v_origem, v_cupom_id, v_cond_id, privado.v3_pacote_endereco_novo(v_ped, m, q), v_ctx ? 'faturamento')
  returning * into v_p;
  for v_at in select x from jsonb_array_elements(v_cot -> 'atendimentos') x loop
    v_orig := v_ped -> 'atendimentos' -> ((v_at ->> 'posicao')::int);
    v_rf := m -> 'refs' -> ((v_at ->> 'posicao')::int);
    v_end_id := case when v_rf ->> 'ref' like 'salvo:%' then substr(v_rf ->> 'ref', 7)::uuid else (v_ids ->> (v_rf ->> 'ref'))::uuid end;
    -- passadoria (13): o atendimento guarda os parâmetros com que foi calculado
    v_car := case when jsonb_typeof(v_orig -> 'caracteristicas') = 'object' then v_orig -> 'caracteristicas' end;
    v_calc := case when v_car is not null and v_at ->> 'servico' = 'passadoria' then privado.v3_passadoria_calculo(v_car, v_cfg) end;
    if v_calc is not null then v_car := v_car || jsonb_build_object('calculo', v_calc); end if;
    insert into public.atendimentos (pedido_id, sequencia, data, turno, hora_inicio, duracao_minutos, status, valor_dia_centavos, taxa_dia_centavos, deslocada,
                                     endereco_id, endereco, servico, caracteristicas, local_refeicao, duracao_recomendada_horas, justificativa, taxas, itens)
    values (v_p.id, (v_at ->> 'sequencia')::int, (v_at ->> 'data')::date, null, (v_at ->> 'horaInicio')::time, (v_at ->> 'duracaoMinutos')::int, 'agendado',
            (v_at ->> 'valorCentavos')::bigint, (v_at #>> '{taxas,sabado}')::bigint + (v_at #>> '{taxas,feriado}')::bigint, false,
            v_end_id, (v_rf -> 'endereco') - 'uso' - 'id', v_at ->> 'servico', v_car,
            (v_orig -> 'localRefeicao') = 'true'::jsonb, (v_at ->> 'duracaoRecomendadaHoras')::int,
            nullif(left(trim(coalesce(v_orig ->> 'justificativa', '')), 500), ''), v_at -> 'taxas', v_at -> 'itens');
  end loop;
  -- evidência do aceite (item 53): quem, o quê (versões + hash dos textos), quando e de onde
  v_hdr := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}');
  v_info := case when v_vinc then q -> 'dadosInformados' else jsonb_build_object('nome', v_cli.nome, 'documento', v_cli.documento, 'telefone', v_cli.telefone) end;
  v_hash := encode(extensions.digest(jsonb_build_object(
    'pedido', v_p.numero_solicitacao, 'cliente', v_cli.id, 'nome', v_info ->> 'nome', 'documento', coalesce(v_info ->> 'documento', v_info ->> 'cpf', v_info ->> 'cnpj'),
    'condicoes', jsonb_build_object('versao', v_cond_v, 'sha256', (select texto_sha256 from public.condicoes_atendimento where versao = v_cond_v)),
    'legal', jsonb_build_object('versao', v_legal_v, 'sha256', (select texto_sha256 from public.documentos_legais where versao = v_legal_v)),
    'em', privado.agora_iso())::text, 'sha256'), 'hex');
  insert into public.aceites_solicitacao (pedido_id, cliente_id, nome, documento, whatsapp, versao_condicoes, versao_termos_uso, versao_privacidade, hash_aceite, user_agent, ip_aproximado)
  values (v_p.id, v_cli.id, coalesce(v_info ->> 'nome', v_cli.nome), coalesce(v_info ->> 'documento', v_info ->> 'cpf', v_info ->> 'cnpj', v_cli.documento),
          coalesce(v_info ->> 'telefone', v_cli.telefone), v_cond_v, v_legal_v, v_legal_v, v_hash,
          left(v_hdr ->> 'user-agent', 400), left(coalesce(v_hdr ->> 'cf-connecting-ip', split_part(v_hdr ->> 'x-forwarded-for', ',', 1)), 64));
  if v_cli.usuario_id is not null and not v_vinc then
    insert into public.aceites_termos (user_id, titular_tipo, titular_id, versao, origem) values (v_cli.usuario_id, 'cliente', v_cli.id, v_legal_v, 'cadastro_cliente')
    on conflict (titular_tipo, titular_id, versao) do nothing;
  end if;
  if q ? 'ticketHash' then update public.tickets_fluxo set usado_em = now(), usado_pedido = v_p.id where hash = q ->> 'ticketHash'; end if;
  update public.clientes set status_prospeccao = 'convertido' where id = v_cli.id and status_prospeccao <> 'convertido';
  perform privado.evento('pedido_criado', jsonb_build_object('pedidoId', v_p.id, 'clienteId', v_cli.id));
  r := jsonb_build_object('pedido', jsonb_build_object('id', v_p.id, 'numero', v_p.numero_solicitacao));
  perform privado.idem_gravar('solicitarV3', s, p_chave, v_conteudo, r);
  return r;
end $$;

-- ---------------------------------------------------------------- painel: parâmetros da passadoria (13)
/**
 * Tempos por peça (minutos inteiros de 1 a 120, as 4 categorias) e margem operacional (inteiro de 0 a 100, em %). Só
 * prime_admin. Grava uma versão nova da tabela vigente (mesma história dos preços e dos horários): vale pros pedidos
 * feitos depois; os já feitos guardam os valores com que foram calculados. p_dados: {minutosPorPeca: {...}, margemPercentual}.
 */
create or replace function public.editar_passadoria(p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; t jsonb; z jsonb; conteudo jsonb := jsonb_build_object('passadoria', p_dados); m jsonb := p_dados -> 'minutosPorPeca'; cats jsonb;
begin
  perform privado.exigir_prime(s);
  if not privado.eh_prime_admin() then perform privado.erro('ATOR_SEM_PERMISSAO', 'Só a administração da Prime muda os parâmetros da passadoria'); end if;
  r := privado.idem_ler('editarPassadoria', s, p_chave, conteudo);
  if r is not null then return r; end if;
  perform pg_advisory_xact_lock(hashtext('editar_precos'));
  select tabela into t from public.precos where vigente_desde <= now() order by vigente_desde desc, id desc limit 1;
  cats := t #> '{PRECOS,v3,passadoria,categorias}';
  if jsonb_typeof(cats) is distinct from 'array' then perform privado.erro('CONDICAO_NAO_ATENDIDA', 'A tabela vigente ainda não tem os parâmetros da passadoria'); end if;
  if not privado.v3_obj(m) or (select count(*) from jsonb_object_keys(m)) <> jsonb_array_length(cats)
     or exists (select 1 from jsonb_array_elements_text(cats) k where not privado.v3_int(m -> k) or (m ->> k)::int not between 1 and 120) then
    perform privado.erro('DADOS_INVALIDOS', 'Tempo por peça: minutos inteiros de 1 a 120 em cada categoria');
  end if;
  if not privado.v3_int(p_dados -> 'margemPercentual') or (p_dados ->> 'margemPercentual')::int not between 0 and 100 then
    perform privado.erro('DADOS_INVALIDOS', 'Margem operacional: número inteiro de 0 a 100 (%)');
  end if;
  z := (t #> '{PRECOS,v3,passadoria}') || jsonb_build_object(
    'minutosPorPeca', (select jsonb_object_agg(k, (m ->> k)::int) from jsonb_array_elements_text(cats) k),
    'margemPercentual', (p_dados ->> 'margemPercentual')::int);
  insert into public.precos (vigente_desde, tabela, criado_por) values (now(), jsonb_set(t, '{PRECOS,v3,passadoria}', z), auth.uid());
  r := jsonb_build_object('passadoria', z);
  perform privado.idem_gravar('editarPassadoria', s, p_chave, conteudo, r);
  return r;
end $$;
revoke execute on function public.editar_passadoria(jsonb, text) from public, anon;
grant execute on function public.editar_passadoria(jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------- paridade (testes, papel de serviço)
create or replace function public.paridade_v3_passadoria(p_car jsonb, p_cfg jsonb default null) returns jsonb
language sql stable security definer set search_path = '' as $$ select privado.v3_passadoria_calculo(p_car, coalesce(p_cfg, privado.cfg_v3())) $$;
revoke execute on function public.paridade_v3_passadoria(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.paridade_v3_passadoria(jsonb, jsonb) to service_role;
