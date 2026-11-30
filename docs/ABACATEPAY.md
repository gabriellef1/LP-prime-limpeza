# AbacatePay: o que a integração do Pix automático vai precisar

Decisão da Gabrielle em 30/11/2026: o Pix automático vai ser pela AbacatePay, não mais pelo Asaas. **Nada foi construído ainda**: não há conta nem chave. Este documento registra só o que está na documentação pública da AbacatePay (lida em 30/11/2026), com a página de onde veio cada ponto. O que a documentação não diz está marcado como "não encontrado" e precisa ser confirmado no modo de teste antes de construir.

## O que a Prime precisa providenciar
- **Conta no CNPJ da Prime** na AbacatePay.
- **Chave de API** criada no painel da AbacatePay (com as permissões da integração; ver abaixo). Vai como segredo do Supabase; nunca no repositório, em conversa ou no navegador.
- **Webhook** cadastrado no painel apontando pra function que vamos criar, com um secret de 32 caracteres ou mais (gerado por nós e guardado como segredo do Supabase).
- Uma chave de **modo de teste** (`abc_dev_...`) pra construir e testar antes da chave de produção (`abc_prod_...`).

## Autenticação e modo de teste
- Toda chamada leva `Authorization: Bearer <chave>`. Base: `https://api.abacatepay.com/v2`. ([chaves de API](https://docs.abacatepay.com/pages/comecar/chaves-de-api), [índice](https://docs.abacatepay.com/llms.txt))
- Chave de teste começa com `abc_dev_`, de produção com `abc_prod_`; "a URL é a mesma": o ambiente vem da chave. Cobranças, chaves e webhooks do modo de teste ficam separados dos de produção; as respostas trazem `devMode`. ([modo de teste](https://docs.abacatepay.com/pages/comecar/modo-teste))
- Cada rota exige uma permissão da chave (ex.: `TRANSPARENT:CREATE`); sem ela, 401 `Insufficient permissions`. As permissões não podem ser editadas depois de criada a chave: criar já com as necessárias (`TRANSPARENT:CREATE`, `TRANSPARENT:READ` e, se cadastrar webhook por API, `WEBHOOK:CREATE`). ([chaves de API](https://docs.abacatepay.com/pages/comecar/chaves-de-api))
- No modo de teste existe a simulação de pagamento do Pix: `POST /transparents/simulate-payment` ("só no Modo Teste"). O corpo exato não foi lido; conferir em [simulate-payment](https://docs.abacatepay.com/pages/transparents/simulate-payment) antes de usar. ([modo de teste](https://docs.abacatepay.com/pages/comecar/modo-teste))

## Criar a cobrança Pix (QR e copia e cola)
- `POST https://api.abacatepay.com/v2/transparents/create` com `"method": "PIX"`. ([transparents/create](https://docs.abacatepay.com/pages/transparents/create))
- `data.amount` em centavos, mínimo `100`. Opcionais em `data`: `expiresIn` (segundos), `description` (até 500 caracteres), `customer` (`name`, `taxId`, `email`, `cellphone`; no Pix, se informar, todos são obrigatórios), `externalId` ("ID no seu sistema para idempotência"), `metadata`.
- A resposta traz `id`, `amount`, `status` (ex.: `PENDING`), `devMode`, `brCode` (copia e cola), `brCodeBase64` (imagem do QR em `data:image/png;base64,...`), `platformFee` (taxa em centavos), `receiptUrl`, `createdAt`, `updatedAt`, `expiresAt`, `metadata`.
- Status possíveis incluem `PENDING` e `EXPIRED` (enum da página de criação).
- Consulta de status: `GET /transparents/check` (permissão `TRANSPARENT:READ`). Parâmetros não lidos: conferir em [transparents/check](https://docs.abacatepay.com/pages/transparents/check).

## Expiração
- `data.expiresIn`, em segundos; mínimo 300 (erro `expiresIn must be at least 300 seconds`). A resposta traz `expiresAt`. ([transparents/create](https://docs.abacatepay.com/pages/transparents/create))
- **Não encontrado na documentação lida:** valor padrão e limite máximo do `expiresIn`, e a regra exata de quando o status vira `EXPIRED`. Conferir em [pagamentos/pix](https://docs.abacatepay.com/pages/pagamentos/pix) e no modo de teste.
- Na Prime, o prazo é até 14h do dia útil anterior à diária: o `expiresIn` sai da diferença entre agora e esse prazo (com o mínimo de 300 s).

## Webhook de pagamento
- Cadastro no painel (Integração, Webhooks, "Webhook v2": nome, URL HTTPS pública, secret de 32 caracteres ou mais, eventos) ou por `POST /v2/webhooks/create` (permissão `WEBHOOK:CREATE`). Webhook não pode ser editado depois. ([webhooks](https://docs.abacatepay.com/pages/notificacoes/webhooks))
- Evento do Pix pago: `transparent.completed` ("uma cobrança do checkout transparente é paga"). Também existem `transparent.refunded`, `transparent.disputed` e `transparent.lost`.
- Envelope: `id`, `event`, `apiVersion` (2), `devMode`, `data`. O conteúdo de `data` do `transparent.completed` não foi lido: conferir em [eventos do transparente](https://docs.abacatepay.com/pages/webhooks/events/transparent).
- **Verificação, em duas provas** ([segurança](https://docs.abacatepay.com/pages/notificacoes/seguranca)):
  1. o secret chega na URL (`?webhookSecret=`) e no header `X-Webhook-Secret`: comparar em tempo constante com o nosso e responder 401 se não bater;
  2. o header `X-Webhook-Signature` (base64) é HMAC-SHA256 do **corpo bruto** (antes de interpretar o JSON), com a chave pública da AbacatePay que aparece na página de segurança (não é o nosso secret).
- Entrega: qualquer 2xx em até 30 s conta como entregue; até 7 tentativas em cerca de 18 horas em falha de conexão, 5xx, 408 ou 429; `410` desativa o webhook. ([webhooks](https://docs.abacatepay.com/pages/notificacoes/webhooks))
- Duplicidade e ordem: "guarde o `id` de cada evento processado"; o `id` se repete nas retentativas automáticas, mas o reenvio manual chega com `id` novo; os eventos não chegam necessariamente em ordem.
- Limite: 100 requisições por segundo por loja (429 com `RateLimit-*`). ([índice](https://docs.abacatepay.com/llms.txt))

## Como isso encaixa no que já existe (conferido no banco em 30/11/2026)
- **Identificação única da obrigação:** cada cobrança é uma linha de `pagamentos` com `id` (uuid) e `pix_txid` únicos, e índices parciais garantem uma cobrança ativa por diária, por pacote e por parcela. O `externalId` da AbacatePay leva o `pagamentos.id`.
- **Id do provedor:** a coluna `asaas_id` (única) guarda o id da cobrança no provedor; o nome fica como está (decisão: nada de migration só pra renomear) e passa a receber o `id` da AbacatePay. `asaas_invoice_url` pode receber o `receiptUrl`.
- **Baixa idempotente:** `confirmar_pagamento` é idempotente pela chave (`idem_ler`/`idem_gravar`, com trava por chave) e recusa confirmar duas vezes ("Pagamento já confirmado"). A baixa manual (`registrar_pagamento_manual`) usa a mesma função.
- **Falta pra integração (não construído):**
  - o webhook chega com a chave de serviço, que o banco vê como ator "público": `confirmar_pagamento` exige Prime ou "sistema", e nada produz o ator "sistema" hoje. Precisa de uma função própria, só pro papel de serviço, que confirme pela `asaas_id`/`externalId` e confira valor e situação;
  - uma tabela de eventos processados (id do evento como chave única), pra retentativa não baixar duas vezes; o reenvio manual (id novo) cai em "já confirmado" e deve responder 2xx;
  - valor recebido conferido contra `valor_centavos` antes da baixa; evento de pagamento de cobrança cancelada vira tratativa, não baixa.
