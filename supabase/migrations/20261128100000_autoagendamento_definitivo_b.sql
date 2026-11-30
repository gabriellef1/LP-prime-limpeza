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

-- ---------------------------------------------------------------- pesos dos ambientes (resposta 4 da Isa: editáveis no painel)
/** Só a administração; idempotente; vale pros pedidos novos (linha nova em `precos`). Pesos de 0,5 a 5, de meio em meio. */
create or replace function public.editar_pesos_ambientes(p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; t jsonb; z jsonb; srv text := p_dados ->> 'servico'; ps jsonb := p_dados -> 'pesos'; tipos jsonb;
begin
  perform privado.exigir_prime(s);
  if not privado.eh_prime_admin() then perform privado.erro('ATOR_SEM_PERMISSAO', 'Só a administração da Prime muda os pesos dos ambientes'); end if;
  r := privado.idem_ler('editarPesosAmbientes', s, p_chave, p_dados);
  if r is not null then return r; end if;
  perform pg_advisory_xact_lock(hashtext('editar_precos'));
  select tabela into t from public.precos where vigente_desde <= now() order by vigente_desde desc, id desc limit 1;
  tipos := t #> array['PRECOS', 'v3', 'ambientesPorServico', coalesce(srv, ''), 'tipos'];
  if jsonb_typeof(tipos) is distinct from 'array' then perform privado.erro('DADOS_INVALIDOS', 'Serviço sem ambientes próprios'); end if;
  if not privado.v3_obj(ps) or (select count(*) from jsonb_object_keys(ps)) <> jsonb_array_length(tipos)
     or exists (select 1 from jsonb_array_elements_text(tipos) k where jsonb_typeof(ps -> k) is distinct from 'number'
                or (ps ->> k)::numeric not between 0.5 and 5 or ((ps ->> k)::numeric * 2) <> trunc((ps ->> k)::numeric * 2)) then
    perform privado.erro('DADOS_INVALIDOS', 'Peso: de 0,5 a 5, de meio em meio, em cada ambiente');
  end if;
  z := (select jsonb_object_agg(k, (ps ->> k)::numeric) from jsonb_array_elements_text(tipos) k);
  insert into public.precos (vigente_desde, tabela, criado_por) values (now(), jsonb_set(t, array['PRECOS', 'v3', 'ambientesPorServico', srv, 'pesos'], z), auth.uid());
  r := jsonb_build_object('servico', srv, 'pesos', z);
  perform privado.idem_gravar('editarPesosAmbientes', s, p_chave, p_dados, r);
  return r;
end $$;
revoke execute on function public.editar_pesos_ambientes(jsonb, text) from public, anon;
grant execute on function public.editar_pesos_ambientes(jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------- 2.4: cliente PF com imóvel empresarial
-- Colunas novas e opcionais (aditivas): a razão social e o CNPJ ficam no imóvel; o cadastro continua pelo CPF.
alter table public.enderecos add column if not exists empresa_razao_social text check (empresa_razao_social is null or char_length(empresa_razao_social) between 2 and 120);
alter table public.enderecos add column if not exists empresa_cnpj text check (empresa_cnpj is null or empresa_cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$');

create or replace function privado.j_endereco(e public.enderecos) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('id', e.id, 'cep', coalesce(e.cep, ''), 'logradouro', e.logradouro, 'numero', e.numero, 'complemento', e.complemento,
    'bairro', e.bairro, 'cidade', e.cidade, 'uf', e.uf, 'pontoReferencia', e.ponto_referencia, 'tipoImovel', e.tipo_imovel,
    'tipoImovelOutro', e.tipo_imovel_outro, 'apelido', e.apelido, 'principal', e.principal, 'usoUnico', e.uso_unico, 'ativo', e.ativo,
    'origem', e.origem, 'criadoEm', to_char(e.criado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'empresaRazaoSocial', coalesce(e.empresa_razao_social, ''), 'empresaCnpj', coalesce(e.empresa_cnpj, ''))
$$;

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
  -- definitivo 2.4: cliente PF com imóvel empresarial informa razão social e CNPJ do imóvel (não vira outro cadastro)
  c := c || jsonb_build_object('empresaRazaoSocial', regexp_replace(trim(coalesce(e ->> 'empresaRazaoSocial', '')), limpa, ' ', 'g'),
                                'empresaCnpj', privado.normalizar_cnpj(coalesce(e ->> 'empresaCnpj', '')));
  if c ->> 'empresaRazaoSocial' <> '' or c ->> 'empresaCnpj' <> '' then
    if char_length(c ->> 'empresaRazaoSocial') not between 2 and 120 then erros := erros || '{"empresaRazaoSocial": "Informe a razão social"}'; end if;
    if privado.v_cnpj(c ->> 'empresaCnpj') <> '' then erros := erros || jsonb_build_object('empresaCnpj', privado.v_cnpj(c ->> 'empresaCnpj')); end if;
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
  -- definitivo 2.4: PF pode contratar atendimento empresarial; os dados da empresa ficam no imóvel (sem segundo cadastro)
  if v_cli.tipo = 'empresa' and v_ped ->> 'segmento' is distinct from 'empresa' then
    perform privado.erro('DADOS_INVALIDOS', 'Seu cadastro é de empresa. Escolha o tipo de atendimento do seu cadastro ou fale com a Prime.');
  end if;
  if v_cli.tipo is distinct from 'empresa' and v_ped ->> 'segmento' = 'empresa'
     and exists (select 1 from jsonb_array_elements(v_ped -> 'atendimentos') with ordinality x(a, o)
                  join jsonb_array_elements(m -> 'refs') with ordinality y(rf, o2) on o2 = o
                 where x.a ->> 'servico' = 'empresarial' and coalesce(y.rf #>> '{endereco,empresaCnpj}', '') = '') then
    perform privado.erro('DADOS_INVALIDOS', 'Informe a razão social e o CNPJ da empresa do imóvel.', '{"endereco.empresaCnpj": "Informe a razão social e o CNPJ da empresa do imóvel."}');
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
                                  apelido, uso_unico, ativo, principal, origem, ficticio, empresa_razao_social, empresa_cnpj)
    values (v_cli.id, v_novo ->> 'cep', v_novo ->> 'logradouro', v_novo ->> 'numero', v_novo ->> 'complemento', v_novo ->> 'bairro', v_novo ->> 'cidade', v_novo ->> 'uf',
            v_novo ->> 'pontoReferencia', v_novo ->> 'tipoImovel', nullif(v_novo ->> 'tipoImovelOutro', ''),
            case when not v_vinc and v_novo ->> 'uso' = 'salvar' then v_novo ->> 'apelido' end,
            v_vinc or v_novo ->> 'uso' = 'unico', not v_vinc and v_novo ->> 'uso' = 'salvar',
            not v_vinc and v_novo ->> 'uso' = 'salvar' and not v_tem_principal, 'site', v_cli.ficticio,
            nullif(v_novo ->> 'empresaRazaoSocial', ''), nullif(v_novo ->> 'empresaCnpj', ''))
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

-- ---------------------------------------------------------------- 23.3: alteração depois do envio vai pra revisão da Prime
-- A cliente pede (o que mudar + descrição); a solicitação original NÃO muda e fica guardada (original). A Prime marca como
-- atendida (depois de ajustar pelo painel, com o histórico de sempre) ou recusada, com resposta.
create table if not exists public.pedidos_alteracoes (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references public.pedidos (id),
  cliente_id uuid not null references public.clientes (id),
  campos text[] not null check (cardinality(campos) between 1 and 6 and campos <@ array['endereco', 'data', 'horario', 'servico', 'duracao', 'quantidade']),
  descricao text not null check (char_length(descricao) between 3 and 500),
  original jsonb not null,
  situacao text not null default 'pendente' check (situacao in ('pendente', 'atendida', 'recusada')),
  resposta text check (resposta is null or char_length(resposta) <= 500),
  respondido_por uuid,
  respondido_em timestamptz,
  criado_em timestamptz not null default now(),
  ficticio boolean not null default false
);
create index if not exists pedidos_alteracoes_pedido on public.pedidos_alteracoes (pedido_id);
create index if not exists pedidos_alteracoes_pendentes on public.pedidos_alteracoes (criado_em) where situacao = 'pendente';
alter table public.pedidos_alteracoes enable row level security;
alter table public.pedidos_alteracoes force row level security;
revoke all on public.pedidos_alteracoes from public, anon, authenticated;

create or replace function privado.j_alteracao(a public.pedidos_alteracoes) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'pedidoId', a.pedido_id, 'campos', to_jsonb(a.campos), 'descricao', a.descricao, 'situacao', a.situacao,
    'resposta', a.resposta, 'criadoEm', a.criado_em, 'respondidoEm', a.respondido_em, 'original', a.original)
$$;

create or replace function public.pedir_alteracao(p_pedido uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; p public.pedidos; v_campos text[]; v_desc text; v_orig jsonb; a public.pedidos_alteracoes;
begin
  if s ->> 'ator' <> 'cliente' or s ->> 'id' is null then perform privado.erro('ATOR_SEM_PERMISSAO', 'Entre na sua conta'); end if;
  r := privado.idem_ler('pedirAlteracao', s, p_chave, jsonb_build_object('pedido', p_pedido, 'dados', p_dados));
  if r is not null then return r; end if;
  select * into p from public.pedidos where id = p_pedido and cliente_id = (s ->> 'id')::uuid for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Solicitação não encontrada'); end if;
  if p.status in ('cancelado', 'concluido', 'recusado') then perform privado.erro('TRANSICAO_PROIBIDA', 'Esta solicitação não pode mais ser alterada'); end if;
  if jsonb_typeof(p_dados -> 'campos') is distinct from 'array' then perform privado.erro('DADOS_INVALIDOS', 'Escolha o que deseja alterar', '{"campos": "Escolha o que deseja alterar"}'); end if;
  select coalesce(array_agg(distinct x), '{}') into v_campos from jsonb_array_elements_text(p_dados -> 'campos') x;
  if cardinality(v_campos) < 1 or not v_campos <@ array['endereco', 'data', 'horario', 'servico', 'duracao', 'quantidade'] then
    perform privado.erro('DADOS_INVALIDOS', 'Escolha o que deseja alterar', '{"campos": "Escolha o que deseja alterar"}');
  end if;
  v_desc := regexp_replace(trim(coalesce(p_dados ->> 'descricao', '')), '\s+', ' ', 'g');
  if char_length(v_desc) not between 3 and 500 then perform privado.erro('DADOS_INVALIDOS', 'Descreva a alteração (até 500 caracteres)', '{"descricao": "Descreva a alteração (até 500 caracteres)"}'); end if;
  -- o que foi enviado fica preservado (23.3): pedido e diárias como estavam no momento do pedido de alteração
  v_orig := jsonb_build_object('status', p.status, 'pacote', p.pacote, 'endereco', p.endereco,
    'atendimentos', (select coalesce(jsonb_agg(jsonb_build_object('sequencia', t.sequencia, 'data', t.data, 'status', t.status) order by t.sequencia), '[]')
                       from public.atendimentos t where t.pedido_id = p.id));
  insert into public.pedidos_alteracoes (pedido_id, cliente_id, campos, descricao, original, ficticio)
  values (p.id, p.cliente_id, v_campos, v_desc, v_orig, coalesce(p.ficticio, false)) returning * into a;
  r := privado.j_alteracao(a);
  perform privado.idem_gravar('pedirAlteracao', s, p_chave, jsonb_build_object('pedido', p_pedido, 'dados', p_dados), r);
  return r;
end $$;
revoke execute on function public.pedir_alteracao(uuid, jsonb, text) from public, anon;
grant execute on function public.pedir_alteracao(uuid, jsonb, text) to authenticated, service_role;

/** Alterações de uma solicitação: a cliente dona vê as dela; a Prime vê todas. */
create or replace function public.listar_alteracoes(p_pedido uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator(); p public.pedidos;
begin
  select * into p from public.pedidos where id = p_pedido;
  -- coalesce: cliente sem vínculo (id nulo) daria NULL e passaria pelo "not"
  if not found or not coalesce(s ->> 'ator' = 'prime' or (s ->> 'ator' = 'cliente' and s ->> 'id' is not null and p.cliente_id = (s ->> 'id')::uuid), false) then
    perform privado.erro('NAO_ENCONTRADO', 'Solicitação não encontrada');
  end if;
  return (select coalesce(jsonb_agg(privado.j_alteracao(a) order by a.criado_em desc), '[]') from public.pedidos_alteracoes a where a.pedido_id = p_pedido);
end $$;
revoke execute on function public.listar_alteracoes(uuid) from public, anon;
grant execute on function public.listar_alteracoes(uuid) to authenticated, service_role;

/** Pendentes pra Prime (painel e "Precisa de você"). */
create or replace function public.alteracoes_pendentes() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := privado.ator();
begin
  perform privado.exigir_prime(s);
  return (select coalesce(jsonb_agg(privado.j_alteracao(a) || jsonb_build_object('numero', p.numero_solicitacao, 'cliente', c.nome) order by a.criado_em), '[]')
            from public.pedidos_alteracoes a join public.pedidos p on p.id = a.pedido_id join public.clientes c on c.id = a.cliente_id
           where a.situacao = 'pendente');
end $$;
revoke execute on function public.alteracoes_pendentes() from public, anon;
grant execute on function public.alteracoes_pendentes() to authenticated, service_role;

create or replace function public.responder_alteracao(p_id uuid, p_dados jsonb, p_chave text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := privado.ator(); r jsonb; a public.pedidos_alteracoes; v_sit text := p_dados ->> 'situacao';
begin
  perform privado.exigir_prime(s);
  r := privado.idem_ler('responderAlteracao', s, p_chave, jsonb_build_object('id', p_id, 'dados', p_dados));
  if r is not null then return r; end if;
  if coalesce(v_sit, '') not in ('atendida', 'recusada') then perform privado.erro('DADOS_INVALIDOS', 'Escolha atendida ou recusada'); end if;
  if char_length(coalesce(p_dados ->> 'resposta', '')) > 500 then perform privado.erro('DADOS_INVALIDOS', 'Resposta: até 500 caracteres'); end if;
  select * into a from public.pedidos_alteracoes where id = p_id for update;
  if not found then perform privado.erro('NAO_ENCONTRADO', 'Alteração não encontrada'); end if;
  if a.situacao <> 'pendente' then perform privado.erro('TRANSICAO_PROIBIDA', 'Esta alteração já foi respondida'); end if;
  update public.pedidos_alteracoes set situacao = v_sit, resposta = nullif(trim(coalesce(p_dados ->> 'resposta', '')), ''),
    respondido_por = auth.uid(), respondido_em = now() where id = p_id returning * into a;
  r := privado.j_alteracao(a);
  perform privado.idem_gravar('responderAlteracao', s, p_chave, jsonb_build_object('id', p_id, 'dados', p_dados), r);
  return r;
end $$;
revoke execute on function public.responder_alteracao(uuid, jsonb, text) from public, anon;
grant execute on function public.responder_alteracao(uuid, jsonb, text) to authenticated, service_role;
