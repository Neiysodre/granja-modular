# Granja Modular

Interface web estática para gestão de pequenas granjas, hospedada no GitHub Pages. A autenticação e os dados compartilhados entre dispositivos são fornecidos pelo Supabase; o repositório/GitHub Pages não funciona como banco de dados.

## Configuração do Supabase

1. Crie um projeto Supabase e execute `supabase/schema.sql` no **SQL Editor**.
2. Em **Project Settings → API**, copie a Project URL e a chave pública `anon`/publishable para `supabase-config.js` (`url` e `anonKey`).
3. Em **Authentication → URL Configuration**, adicione o endereço publicado no GitHub Pages como Site URL e Redirect URL. Para teste local, adicione também `http://localhost:8000/**`.
4. Publique os arquivos no GitHub Pages. Faça login/cadastro pelo site; o Supabase pode exigir confirmação de e-mail antes do primeiro acesso.

A chave `anon` é pública e pode ficar no frontend porque as tabelas têm Row Level Security (RLS). **Nunca** coloque uma chave `service_role` ou outro segredo no repositório ou no navegador. Não desative RLS.

Cadastros criam uma granja e associação do usuário via função `create_my_farm`; consultas e gravações ficam isoladas pela associação da conta à granja. Lotes, lançamentos, perfil de produção e configurações passam a ser compartilhados entre dispositivos após a conexão. A URL e a chave pública deste projeto estão em `supabase-config.js`.

## Anexos privados

Anexos usam o bucket privado `farm-attachments` do Supabase Storage. Para configurar uma instalação, execute `supabase/storage.sql` no SQL Editor do mesmo projeto, mesmo que `schema.sql` já tenha sido aplicado. Cada arquivo é limitado a 10 MB e a imagens JPEG/PNG/WebP/HEIC/HEIF ou PDF; políticas RLS restringem upload, leitura e remoção por granja. O SQL do bucket já foi aplicado no projeto conectado; o teste autenticado de upload e download ainda precisa ser confirmado.

## ESP32-WROOM — primeira fase de telemetria

A primeira fase usa o ESP32 físico para enviar um pacote HTTPS por minuto. Os valores de temperatura/umidade do DHT22, pressão do BMP280 e nível da caixa d'água são gerados no firmware de teste; o painel identifica `MODO TESTE` e não os apresenta como medições físicas confirmadas. O nível da água é representado em porcentagem (0–100).

1. Execute `supabase/telemetry.sql` no SQL Editor do projeto. A tabela é somente leitura para membros da granja; inserções passam pela Edge Function.
2. Descubra o ID da granja no SQL Editor com `select id, name from public.farms;`.
3. Execute o Supabase CLI e faça login (`npx.cmd --yes supabase login` no PowerShell do Windows; `npx --yes supabase login` em outros terminais). Configure os segredos da função sem compartilhá-los:

   ```powershell
   $farmId = "COLE_O_UUID_DA_GRANJA"
   $token = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   Write-Output $token
   npx.cmd --yes supabase secrets set "DEVICE_FARM_ID=$farmId" "DEVICE_ID=granja-wroom-01" "DEVICE_TOKEN=$token" "TELEMETRY_MODE=test" --project-ref wzlihvajegjghotcxast
   ```

   Copie o token exibido apenas para o arquivo local do firmware e para os segredos do Supabase. Não o envie em mensagens nem o versiona.
4. Publique a função: `npx.cmd --yes supabase functions deploy ingest-telemetry --project-ref wzlihvajegjghotcxast` no PowerShell, ou troque `npx.cmd --yes` por `npx` em outros terminais. `supabase/config.toml` desativa a verificação JWT padrão para esta função; a função valida `x-device-token` e grava com `SUPABASE_SERVICE_ROLE_KEY` somente no ambiente seguro do Supabase.
5. Copie `esp32/secrets.example.h` para `esp32/secrets.h` e preencha SSID/senha do Wi-Fi, chave pública publishable e o mesmo token. `secrets.h` está no `.gitignore`. Abra `esp32/granja_modular_telemetry_test.ino` no Arduino IDE com Arduino-ESP32 3.x, compile e grave no ESP32. O firmware valida HTTPS usando o certificado raiz público GTS Root R4 incluído no sketch; não desativa TLS. Atualize essa raiz se a cadeia TLS do endpoint mudar e antes do vencimento do certificado em 2036.
6. Após os pacotes chegarem, o painel atualiza a cada minuto e sinaliza ausência de telemetria após cinco minutos. Para usar sensores físicos depois, atualize o firmware e altere `TELEMETRY_MODE` para `sensor`; o sistema identifica o modo declarado, mas não valida fisicamente o sensor.

## Outras integrações

O dashboard usa lançamentos/lotes salvos e consulta o clima pela API pública Open-Meteo quando uma cidade está configurada. O resumo financeiro é a diferença de vendas e despesas registradas, não lucro contábil. Alertas externos, relés, calendário sanitário, comparação de ração, rastreabilidade/certificação, pagamentos Pix e PWA/offline ainda não estão conectados a serviços/dados reais.

O conteúdo é hospedado no GitHub Pages. A autenticação e os dados estão no Supabase; o bucket de anexos foi configurado no projeto conectado, mas o teste autenticado de ponta a ponta ainda não foi confirmado. A telemetria ESP32 tem firmware de teste e endpoint preparados, mas exige aplicar `supabase/telemetry.sql`, publicar a Edge Function e configurar segredos antes de receber pacotes. Alertas externos, relés, Pix e PWA/offline continuam sem provedores/configuração ativos.

## Migração de infraestrutura para Firebase e Cloudflare

A migração está sendo feita por etapas. Os arquivos em `firebase/`, `firebase-config.example.js` e `worker/` são a nova base técnica; eles **não significam que o frontend atual já foi migrado**. Até a conclusão e validação das próximas etapas, a interface existente continua utilizando a configuração Supabase documentada acima. A pasta `supabase/` e o arquivo `supabase-config.js` são preservados como histórico e referência.

### Configuração Web do Firebase e segredos

O arquivo `firebase-config.example.js` contém somente valores de exemplo. Quando a integração do frontend for ativada, copie-o para `firebase-config.js` e preencha os campos públicos fornecidos pelo Firebase Web App. Esse arquivo **não é ignorado pelo Git**, intencionalmente: `apiKey`, `authDomain`, `projectId`, `messagingSenderId` e `appId` identificam o projeto Web e podem ser entregues ao navegador. Eles não substituem as regras de segurança do Firestore.

Nunca coloque no frontend, neste repositório público ou em arquivos versionados: chaves privadas de Service Account, senhas, tokens de acesso, segredos de APIs, webhooks ou credenciais de Wi-Fi. A chave privada da Service Account, o segredo Cloudinary, o tópico privado de notificações e as credenciais de mensageria devem ficar exclusivamente nos **Secrets criptografados do Cloudflare Worker**. Não publique arquivos JSON de Service Account.

### Arquivos Firebase e Worker

- `firebase/firestore.rules`: regras de autorização do Firestore; precisam ser publicadas no projeto Firebase antes de usar a nova ponte.
- `firebase/firestore.indexes.json`: índices necessários para consultas de histórico, registros e membros.
- `worker/wrangler.toml` e `worker/src/index.js`: API Cloudflare Worker, com validação de Firebase ID Token, assinatura de upload Cloudinary, envio de alertas e monitoramento periódico de dispositivos.
- `firebase-config.example.js`: modelo da configuração pública do SDK Web. Não é um arquivo de credenciais privadas.

O Worker e as regras ainda exigem configuração/deploy nos respectivos consoles. Não considere a persistência Firebase, os uploads ou os alertas operacionais até concluir essas etapas e testar as permissões com contas de usuário e dispositivo.

## Integração Firebase — Lote 2

O arquivo `cloud-bridge.js` implementa a ponte modular Firebase Web SDK 11.1.0: Authentication (e-mail/senha e Google), workspace, Firestore, telemetria, registros, lotes, configurações, alertas, anexos Cloudinary, localização, painel administrativo e exportação LGPD. Na branch de trabalho, o `index.html` já carrega essa ponte e o frontend usa Firebase para autenticação/dados e Cloudinary para anexos. A integração continua em validação e não foi publicada na branch `main`.

### ESP32-WROOM

- Plataforma: Arduino-ESP32 3.x.
- Biblioteca adicional: **ArduinoJson 7.x** (instalar pelo Gerenciador de Bibliotecas da Arduino IDE).
- Copie `esp32/secrets.example.h` para `esp32/secrets.h` e preencha os valores localmente. O arquivo real `secrets.h` está ignorado pelo Git.
- Crie um usuário dedicado por placa em Firebase Authentication (provedor e-mail/senha). O `DEVICE_UID` em `secrets.h` precisa ser igual ao UID desse usuário.
- Cadastre em `devices/{DEVICE_UID}` os campos `farmId`, `active`, `mode` (`test` ou `sensor`) e `enabledMetrics` (array com os nomes de métricas permitidos). O `FARM_ID` do firmware precisa ser o ID do documento da granja.
- O firmware lê essa configuração no boot e a cada 10 min. Desativar a placa ou trocar o modo no documento muda o comportamento sem regravar o ESP32.
- No modo `sensor`, as funções de leitura física estão preparadas, mas retornam `NaN` até que os sensores reais sejam ligados e suas funções implementadas. Leituras inválidas são descartadas; não são apresentadas como medições físicas. O heartbeat usa `batteryPct = -1` como marcador de bateria ainda não medida; `acOk = false` é o estado conservador enquanto o detector AC não estiver implementado.

A telemetria `sensor_latest` usa o caminho `sensor_latest/{metricKey}/devices/{DEVICE_UID}`: a métrica no caminho permite às Security Rules autorizar a leitura da métrica e cada placa tem seu próprio documento. O histórico usa IDs determinísticos `DEVICE_UID_metricKey_epochBucket`, evitando colisões na mesma janela de 5 minutos. O campo `metricKey` também permanece no documento para consulta e auditoria.

O ciclo padrão envia `sensor_latest` e heartbeat a cada 2 min e histórico a cada 5 min. Para 12 métricas ou 2+ placas na mesma granja, configure `FORCE_FIVE_MIN_INTERVAL 1` em `secrets.h`. O firmware utiliza NTP UTC, renova o Firebase ID Token a cada 45 min e repete uma solicitação Firestore uma vez depois de HTTP 401.

**Observação TLS importante:** a API `HTTPClient::useBuiltinCACertBundle()` não está disponível no Arduino-ESP32 3.3.x verificado; por isso, o firmware 3.x usa as raízes GTS R1/R4 embarcadas no sketch, enquanto cores 4.x usam o bundle integrado quando disponível. Esse fallback com duas raízes é uma compatibilidade limitada, não um trust store completo. O próprio Google Trust Services alerta que suas cadeias e CAs emissoras não são estáticas, recomenda não fixar raízes/intermediárias e manter a lista de confiança atualizada pelo menos semestralmente. Antes de produção, substitua esse fallback por um bundle de CAs gerenciado/atualizável (ou use um core que ofereça bundle completo), teste os endpoints HTTPS e estabeleça processo de atualização do firmware. Nunca habilite `setInsecure()`.

### Backup do Firestore (repositório privado)

A consulta ao GitHub não permitiu confirmar acesso nem visibilidade `private` de `Neiysodre/granja-modular-backups`; por segurança, nenhum arquivo de backup foi enviado ao repositório público. O pacote com `.github/workflows/firestore-backup.yml`, `scripts/backup-firestore.mjs` e instruções de configuração foi entregue separadamente nesta conversa. Envie-o manualmente somente depois de confirmar que o repositório de destino está **Private**, e configure o Secret `FIREBASE_SERVICE_ACCOUNT_JSON`.

O agendamento previsto é 03:00 em São Luís (06:00 UTC), com retenção de 30 dias e execução manual por `workflow_dispatch`. A política atual do GitHub de suspender cron após 60 dias sem atividade aplica-se a repositórios públicos; mantenha a aba Actions monitorada mesmo no repositório privado.

## Frontend Firebase — Lote 3

O `index.html` existente foi preservado como base visual e passou a carregar `cloud-bridge.js` como módulo ES. A autenticação do frontend usa Firebase Authentication; o cadastro exige o aceite da versão dos Termos de Uso e da Política de Privacidade/LGPD, com registro de data e versão no documento de usuário. O `index.html` também integra o módulo operacional do Lote 4 através de `lot4-ui.js` e do payload gzip `lot4-ui.payload.b64`; o carregador requer suporte do navegador à API `DecompressionStream` (disponível nos navegadores modernos).

O arquivo `firebase-config.js` está presente com valores de exemplo para evitar uma referência quebrada e permitir que a aplicação abra em **Modo Demo**. Substitua seus campos pelos valores públicos do Firebase Web App para habilitar o acesso; não coloque tokens privados, senhas ou chaves de Service Account nele. O arquivo `firebase-config.example.js` continua como modelo.

O Dashboard agora recebe `sensor_latest` por `onSnapshot`, exibe somente a interseção das métricas liberadas em `member.allowedMetrics` e `farmAllowedMetrics` (ou todas para Super Admin), distingue `MODO TESTE`, calcula `ONLINE/OFFLINE` com base no heartbeat e permite escolher a placa quando mais de um ESP32 estiver cadastrado. O drill-down permite selecionar uma métrica e visualizar suas amostras das últimas 24 horas no dispositivo escolhido. O painel Energia AC utiliza as amostras booleanas de `ac_ok` nas últimas 24 horas, sem inferir AC ou bateria em intervalos sem telemetria.

A navegação inferior mobile e o hash routing foram adicionados. O resumo financeiro do Dashboard e o acesso às rotas financeiras são ocultados para membros sem `canViewFinancials`; o Lote 4 também protege abas, lançamentos, simulador e saldos arquivados.

**Estado da migração:** a branch de trabalho utiliza Firebase Authentication/Firestore para dados operacionais e Cloudinary assinado pelo Worker para anexos novos. Os artefatos antigos `supabase/` e `supabase-config.js` permanecem no repositório como referência de migração, mas não são carregados pela interface atual. A migração dos dados existentes do Supabase e a conversão das contas antigas para Firebase Authentication não são automáticas; planeje e execute essas etapas antes de aposentar o projeto Supabase.



## Frontend operacional — Lote 4

O módulo operacional está integrado na branch `feat/arquitetura-zero-cartao`:

- **Registros:** manejo de postura/corte, despesas e vendas, filtros por tipo/período/descrição, edição e exclusão com confirmação. O financeiro é filtrado por `canViewFinancials` tanto na interface quanto nas Security Rules.
- **Comprovantes:** imagens são redimensionadas no navegador e enviadas em JPEG; PDFs permanecem em formato original. O limite é 5 MB por arquivo. O Worker assina a solicitação de upload ao Cloudinary; URLs aceitas na abertura são apenas HTTPS do domínio `res.cloudinary.com`. **Privacidade:** o tipo atual de entrega é o padrão `upload`, portanto a URL do arquivo pode ser aberta por qualquer pessoa que a obtenha. As regras do Firestore protegem o vínculo do comprovante, mas não tornam privado o arquivo no Cloudinary. Não anexe documentos com dados pessoais/financeiros sensíveis até configurar entrega `authenticated`/privada e URLs temporárias assinadas.
- **Lotes:** cadastro, edição, encerramento e arquivo histórico. Ao encerrar, o resumo usa somente lançamentos vinculados ao `flockId`; cinco tarefas pendentes iniciam o checklist de vazio sanitário (resíduos, limpeza, desinfecção/controle de pragas, inspeção e liberação técnica). Produtos, diluições, tempos e liberação do próximo alojamento dependem do responsável técnico.
- **Financeiro e simulador:** vendas, despesas, fluxo de caixa ilustrativo e sensibilidade “E se?”. Não há promessa de retorno; quando não há ganho incremental, o simulador informa que não há retorno no cenário.
- **Alertas e sensores:** telemetria, configurações de relés, comandos desejados e retorno físico, teste sonoro e teste de canais externos. O estado do relé só é confirmado por telemetria; um comando não comprova acionamento físico.
- **Ração e sanidade:** comparador matemático de custo, proteína bruta, energia e cálcio; calendário sanitário por perfil, com registros persistidos no Firestore. Valores e protocolos devem ser conferidos pelo responsável técnico.
- **Rastreabilidade:** código público e QR apontam para `#trace/{codigo}`. O documento público contém apenas campos explicitamente permitidos pelas regras; listas públicas não são permitidas.
- **Configurações e Super Admin:** CEP, busca de cidade/coordenadas, clima Open-Meteo, estado do Worker, administração de usuários/granjas/dispositivos, permissões de sensores/financeiro/relés, auditoria e exportação JSON.
- **Planos Beta:** telas demonstrativas e Pix sandbox local; o modal não gera QR Pix real, não cobra e não altera assinatura.

#### Prévia pública da interface

Quando o Firebase ainda estiver com os valores de exemplo, a tela de login oferece **Abrir prévia visual (somente leitura)**. Essa sessão permite navegar pelo Dashboard, Registros, Lotes, Financeiro, Alertas, Ração, Sanitário, Rastreabilidade, Configurações e Planos para avaliar o layout, mas não carrega dados, não gera telemetria, não envia alertas, não aciona relés e não salva alterações. O formulário de login continua desabilitado até configurar o Firebase Web real.

## Configuração necessária antes de operação real

1. Preencha `firebase-config.js` com os valores públicos do Firebase Web App e ative os provedores de Authentication usados pela aplicação. Autorize o domínio onde o site será hospedado.
2. Publique `firebase/firestore.rules` e `firebase/firestore.indexes.json` no projeto Firebase. Teste as regras com contas owner, operator, administrador e dispositivo; em especial, confirme a interseção das métricas de membro/granja.
3. Configure e publique o Cloudflare Worker com `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` e os segredos dos canais que realmente serão usados (ntfy, Discord e/ou WhatsApp). Ajuste origens CORS para o domínio do frontend.
4. Configure `workerUrl` em `firebase-config.js`, configure o domínio autorizado do Firebase e execute os botões de saúde/teste do Worker.
5. Verifique as permissões, os anexos, os relés, a telemetria e a rastreabilidade com dados de teste antes de liberar usuários reais.

**Limites de validação desta entrega:** foram feitas verificações estáticas de sintaxe e integridade do pacote; não foi executado um teste ponta a ponta em navegador autenticado, Firebase Emulator/produção, Worker implantado, Cloudinary real ou hardware ESP32. O Firebase permanece em Modo Demo enquanto os valores de configuração forem placeholders. Nenhuma migração de dados Supabase foi realizada. A branch permanece separada da `main`.
