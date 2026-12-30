# Granja Modular

Plataforma web para gestão operacional de pequenas granjas de **postura e corte**. A aplicação reúne registros produtivos, acompanhamento de lotes, informações financeiras, calendário sanitário, rastreabilidade, clima e telemetria de dispositivos.

O frontend é uma aplicação web estática hospedada no GitHub Pages. Na arquitetura atual, a autenticação e os dados operacionais usam **Firebase Authentication e Cloud Firestore**. O **Cloudflare Worker** fornece endpoints protegidos para serviços auxiliares, incluindo assinatura de uploads e distribuição de alertas. Os anexos novos usam **Cloudinary**.

> **Fonte da verdade:** este documento descreve o código presente na branch `main`. A presença de um módulo ou de uma integração no repositório significa que sua implementação existe no código; não comprova, por si só, que o serviço externo esteja configurado, implantado ou homologado em produção.

## 1. Visão geral e objetivos

O Granja Modular foi desenvolvido para centralizar informações de uma operação avícola em uma interface acessível por computador e dispositivos móveis.

Os perfis produtivos contemplados são:

- **Poedeiras:** acompanhamento de postura, ovos, mortalidade, descartes, aves vivas e desempenho histórico.
- **Corte:** acompanhamento de peso, ganho de peso, conversão alimentar, índice de eficiência produtiva, mortalidade e desempenho do lote.

A aplicação também oferece lançamentos de manejo, despesas e vendas, comparação de ração, calendário sanitário, indicadores meteorológicos, rastreabilidade por QR Code e estrutura para telemetria ESP32.

O sistema é uma ferramenta de gestão e acompanhamento. Indicadores zootécnicos, recomendações de manejo, protocolos sanitários e resultados financeiros devem ser avaliados conforme as condições reais da granja e, quando aplicável, pelo responsável técnico. O resumo financeiro da aplicação não substitui escrituração ou análise contábil.

## 2. Arquitetura atual

A arquitetura da branch `main` é composta pelas seguintes partes:

| Camada | Tecnologia | Responsabilidade |
|---|---|---|
| Interface | HTML, CSS e JavaScript | Navegação, formulários, painéis, gráficos e módulos operacionais |
| Hospedagem | GitHub Pages | Distribuição dos arquivos estáticos do frontend |
| Autenticação | Firebase Authentication | Login por e-mail/senha e Google |
| Banco operacional | Cloud Firestore | Granjas, membros, lotes, registros, configurações, locks e telemetria |
| Autorização | Firestore Security Rules | Isolamento por granja e permissões por papel e tipo de dado |
| API auxiliar | Cloudflare Worker | Verificação de token e acesso à granja, assinatura Cloudinary e alertas |
| Anexos novos | Cloudinary | Armazenamento de fotos e comprovantes enviados pelo fluxo atual |
| Firmware | ESP32-WROOM / Arduino-ESP32 | Autenticação do dispositivo e envio de telemetria ao Firestore |
| Clima externo | Open-Meteo | Geocodificação e previsões meteorológicas |
| Mapa meteorológico | Windy | Visualização complementar carregada sob demanda |

Fluxo simplificado:

1. O navegador carrega a aplicação pelo GitHub Pages.
2. O frontend autentica o usuário pelo Firebase Authentication.
3. A ponte Firebase consulta e grava os documentos permitidos no Firestore.
4. As regras do Firestore verificam a identidade, a associação à granja, o papel e as restrições de cada operação.
5. Para operações auxiliares, o frontend envia ao Worker um Firebase ID Token. O Worker valida o token e confirma o acesso à granja antes de executar a operação autorizada.
6. Para anexos, o Worker assina os parâmetros de upload e o navegador envia o arquivo ao Cloudinary.
7. O ESP32 autentica-se como usuário de dispositivo e grava as métricas permitidas nos caminhos de telemetria do Firestore.

O Worker não substitui o Firestore como banco operacional. A autorização de acesso aos documentos do aplicativo continua sendo aplicada pelas regras do Firestore.

## 3. Estrutura do repositório

Os arquivos atualmente mantidos na `main` estão organizados assim:

### Aplicação web e PWA

- **index.html:** estrutura visual, estilos, navegação, estado da aplicação, integração dos serviços e telas principais.
- **manifest.webmanifest:** metadados de instalação e apresentação do PWA.
- **assets/granja-modular.svg:** identidade visual e ícone SVG da aplicação.

### Ponte Firebase e módulos operacionais

- **cloud-bridge.js:** integração modular com Firebase Authentication e Firestore, incluindo usuários, granjas, membros, registros, lotes, telemetria, configurações e operações auxiliares.
- **lot4-ui.js:** carregamento e integração do módulo operacional adicional.
- **lot4-ui.payload.b64:** payload compactado utilizado pelo carregador do Lote 4. Alterações nesse arquivo exigem validar novamente a codificação, a descompressão e a sintaxe do código resultante.
- **lotes-enhancements.js:** tela avançada de lotes, indicadores, diagnóstico, linha do tempo e operações de ciclo de vida.

### Firebase e manutenção

- **firebase-config.js:** configuração pública do Firebase Web e endereço de integração do Worker usados pelo frontend. Não é o local para credenciais privadas.
- **firebase-config.example.js:** modelo de configuração para outra instalação.
- **firebase/firestore.rules:** regras de autorização e validação dos documentos.
- **firebase/firestore.indexes.json:** índices compostos usados pelas consultas.
- **scripts/migrate-closed-flock-finance.mjs:** ferramenta administrativa opcional para migração/normalização de dados financeiros legados de lotes encerrados.

### Cloudflare Worker

- **worker/src/index.js:** endpoints, autenticação de chamadas, assinatura de uploads, envio de alertas e verificação agendada de dispositivos offline.
- **worker/wrangler.toml:** configuração de implantação, variáveis não secretas, origens permitidas e agendamento.

### ESP32

- **esp32/granja_modular_firebase.ino:** firmware atual para comunicação com Firebase.
- **esp32/granja_modular_telemetry_test.ino:** firmware da fase anterior de telemetria de teste baseada no Supabase.
- **esp32/secrets.example.h:** modelo de configuração local do firmware. O arquivo real de segredos deve permanecer fora do Git.

### Legado Supabase

- **supabase-config.js**
- **supabase/config.toml**
- **supabase/schema.sql**
- **supabase/storage.sql**
- **supabase/telemetry.sql**
- **supabase/functions/ingest-telemetry/index.ts**

Esses arquivos são mantidos como referência da arquitetura anterior e da migração. Eles não representam o backend operacional atual do frontend.

### Arquivos de raiz

- **README.md:** documentação do projeto.
- **.gitignore:** exclusão de arquivos locais e credenciais que não devem ser versionados.

## 4. Firebase Authentication e Firestore

### Configuração do frontend

A configuração pública do Firebase Web está no arquivo **firebase-config.js**. A aplicação usa essa configuração para inicializar os SDKs do Firebase e identificar o projeto Web. O arquivo já existe na branch principal.

Para preparar uma instalação própria:

1. Crie ou selecione um projeto Firebase.
2. Registre uma aplicação Web e configure os provedores de autenticação utilizados pelo frontend.
3. Cadastre o domínio de hospedagem nas configurações de domínios autorizados do Firebase Authentication.
4. Confira os campos da configuração pública do Firebase Web no arquivo correspondente, sem inserir chaves privadas, tokens ou credenciais de Service Account.
5. Configure o endereço do Worker de acordo com a implantação daquela instalação.

A configuração Web identifica o projeto, mas **não substitui as Firestore Security Rules**. A proteção dos dados depende das regras publicadas no projeto Firebase.

### Autenticação e workspace

A ponte Firebase oferece autenticação por e-mail/senha e Google, criação e recuperação de conta e associação do usuário a uma granja. O cadastro também integra o aceite da versão dos Termos de Uso e da Política de Privacidade/LGPD.

Os documentos de usuário, granja e associação de membros são usados para reconstruir o contexto de trabalho após a autenticação.

### Regras e índices

Antes de operar com dados reais, publique no projeto Firebase os arquivos:

- **firebase/firestore.rules**
- **firebase/firestore.indexes.json**

As regras devem ser avaliadas com contas de proprietário, operador, membros com e sem acesso financeiro, administrador e usuário de dispositivo. A publicação desses arquivos no GitHub não os publica automaticamente no projeto Firebase.

### Migração financeira de dados legados

O script **scripts/migrate-closed-flock-finance.mjs** é uma ferramenta administrativa opcional que percorre os arquivos em `closed_flocks` e os lotes ativos em `flocks`. Ele transfere/preenche os campos financeiros ausentes em `closed_flock_finance`, sanitiza os campos financeiros nos documentos de origem e também faz backfill do identificador e dos documentos de lock de galpão `__barn_lock__*` quando há `galpao` ou `setor` válido. O script verifica conflitos de ocupação e bloqueio sanitário antes de reconstruir locks de lotes ativos.

Para executar, requer Node.js, acesso administrativo de leitura/escrita ao Firestore e as variáveis locais `FIREBASE_PROJECT_ID` (ou `GCLOUD_PROJECT`) e `GOOGLE_APPLICATION_CREDENTIALS`, apontando para uma credencial de Service Account. O script não é executado automaticamente pelo frontend. Faça backup, revise o escopo e valide os resultados antes de executá-lo; nunca versione nem compartilhe o arquivo de credenciais.

## 5. Cloudflare Worker e Cloudinary

O Worker está em **worker/src/index.js**, com configuração em **worker/wrangler.toml**.

### Responsabilidades implementadas no código

- Verificar Firebase ID Tokens enviados no cabeçalho de autorização.
- Confirmar se o usuário é membro da granja com papel `owner` ou `operator`, ou se possui um documento `platform_admins/{uid}` ativo (`active: true`). Outros papéis de membro não são autorizados por esse fluxo do Worker.
- Verificar a origem CORS permitida.
- Gerar assinatura para upload Cloudinary.
- Distribuir alertas por canais configurados, incluindo ntfy, Discord e WhatsApp.
- Disponibilizar uma rota de saúde/configuração.
- Verificar periodicamente dispositivos sem comunicação e emitir alertas de indisponibilidade ou recuperação.

Rotas implementadas:

- `GET /health`: informa a disponibilidade do Worker e quais grupos de integração estão configurados.
- `POST /api/cloudinary/sign`: solicita os parâmetros de assinatura para upload.
- `POST /api/alerts/dispatch`: distribui um alerta.
- `POST /api/alerts/test`: executa um teste dos canais de alerta.

A rotina agendada consulta dispositivos ativos, considera o tempo desde o último heartbeat e aplica intervalo de controle para evitar repetição excessiva de alertas. Os valores padrão estão no arquivo de configuração do Worker.

### Configuração externa necessária

A implantação requer configurar o projeto Cloudflare e os bindings corretos. Não confunda variáveis comuns com secrets:

- O bloco `[vars]` de `worker/wrangler.toml` contém configurações **não secretas** versionadas, como `FIREBASE_PROJECT_ID`, `ALLOWED_ORIGINS`, `ALLOW_LOCALHOST`, `OFFLINE_TIMEOUT_MIN`, `ALERT_COOLDOWN_MIN` e as opções de versão/modo/modelo/idioma do template WhatsApp. Ajuste esses valores para cada ambiente.
- O Worker também precisa de identificadores e configurações de serviço, como `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `GOOGLE_SA_EMAIL`, `WA_PHONE_NUMBER_ID` e `WA_TO`; configure-os como variáveis quando apropriado.
- Valores privados devem ser configurados em **Cloudflare Secrets**, nunca no Git: principalmente `CLOUDINARY_API_SECRET`, `GOOGLE_SA_PRIVATE_KEY`, `NTFY_TOPIC`, `DISCORD_WEBHOOK_URL` e `WA_ACCESS_TOKEN`.

O nome de cada binding precisa corresponder ao código de `worker/src/index.js`. Não coloque chaves privadas, tokens de canal, webhooks ou credenciais de Service Account no `wrangler.toml`, no frontend ou em mensagens. Ajuste também as origens CORS para o domínio efetivo do frontend.

### Limite de privacidade e ciclo de vida dos anexos

Os uploads novos usam o tipo de entrega padrão **upload** do Cloudinary. Portanto, a URL do arquivo pode ser acessada por qualquer pessoa que a obtenha. A autenticação do Firestore protege o vínculo e os metadados do anexo no registro, mas não torna o objeto Cloudinary privado.

O fluxo atual limita cada arquivo a **5 MB**. Imagens são redimensionadas no navegador e enviadas como JPEG; PDFs permanecem no formato original. A interface só abre anexos Cloudinary por HTTPS no host `res.cloudinary.com` (URL com prefixo `https://res.cloudinary.com`).

Excluir um lançamento no Firestore **não apaga automaticamente o arquivo do Cloudinary**. O objeto permanece armazenado e precisa de uma política/processo separado de retenção e limpeza; a exclusão do registro não deve ser interpretada como exclusão segura do arquivo.

**Não trate os anexos como privados.** Não envie documentos com dados pessoais ou financeiros sensíveis enquanto não houver entrega privada/autenticada e URLs temporárias assinadas efetivamente configuradas e homologadas.

## 6. Módulos funcionais

### Dashboard

Apresenta resumos da granja, dados produtivos, indicadores e informações de telemetria disponíveis. As informações financeiras são condicionadas à permissão do usuário. O Dashboard também contém o widget de clima externo.

### Registros

Reúne lançamentos de manejo, produção, despesas e vendas, com filtros, edição, exclusão mediante confirmação e vínculo opcional a lotes. Registros vinculados são associados ao ciclo do lote para manter o histórico coerente.

### Lotes

Atende os perfis de poedeiras e corte. Inclui cadastro, edição, acompanhamento de indicadores, histórico, diagnóstico, comparação com lotes anteriores e ações de ciclo de vida.

Entre os indicadores calculados a partir dos registros estão aves vivas, viabilidade, mortalidade, descartes, postura, médias históricas, peso, ganho de peso, conversão alimentar e indicadores de produção. A disponibilidade de cada indicador depende dos dados efetivamente registrados e do perfil produtivo.

O diagnóstico do lote reúne linha do tempo de registros e eventos sanitários, evolução produtiva e, quando autorizado, informações financeiras.

O ciclo de vida usa transações e documentos de lock para coordenar alterações do lote e a ocupação do galpão. O encerramento registra um resumo do ciclo e inicia tarefas de vazio sanitário; a reabertura retoma o mesmo grupo de aves, enquanto um novo alojamento deve usar um novo lote após a liberação sanitária. Há também mecanismos administrativos para recuperar operações interrompidas.

### Financeiro e simulador

Apresenta despesas, vendas, saldos e simulações de cenário. A visualização e leitura de dados financeiros são limitadas pelas permissões do usuário. O simulador é demonstrativo e não representa promessa de retorno ou aconselhamento contábil.

### Alertas e sensores

Exibe dados de telemetria, situação de comunicação dos dispositivos, configuração de relés, comandos desejados e informações de retorno. O comando enviado a um relé **não comprova seu acionamento físico**; a confirmação depende de uma leitura de retorno confiável. A configuração atual declara `relayTransport: "firestore"`; não há adaptador EMQX ativo. O código mantém um ponto de extensão para EMQX, mas o adaptador da Fase 2 ainda não foi implementado/configurado.

### Ração

Oferece comparação matemática de custo e parâmetros nutricionais, como proteína bruta, energia e cálcio. Os resultados dependem dos valores informados e não substituem a formulação ou validação por profissional habilitado.

### Sanitário

Apresenta calendário e tarefas sanitárias associadas aos lotes, incluindo eventos de vazio sanitário. Produtos, concentrações, diluições, tempo de contato, inspeções e autorização para novo alojamento dependem do responsável técnico.

### Rastreabilidade

Gera código e QR Code para consulta de informações públicas do lote. O documento público é limitado aos campos autorizados pelas regras; a consulta pública não deve expor registros internos nem dados financeiros.

### Configurações

Concentra dados da granja, cidade, parâmetros de apresentação, localização e configurações disponíveis das integrações.

### Super Admin

Oferece ferramentas administrativas para gerenciamento de usuários, granjas e dispositivos, permissões, auditoria e exportação de dados. O acesso administrativo depende das autorizações existentes no Firebase.

### Planos Beta

As telas de planos são demonstrativas. O fluxo Pix atual é **sandbox/local**: não gera cobrança real, não confirma pagamento e não altera uma assinatura efetiva.

## 7. ESP32 e telemetria

O firmware atual está em **esp32/granja_modular_firebase.ino** e utiliza Arduino-ESP32 3.x, ArduinoJson 7.x e autenticação Firebase.

### Pipeline implementado

- Cada placa utiliza uma conta de dispositivo no Firebase Authentication.
- O UID configurado no firmware precisa corresponder ao documento de dispositivo.
- O dispositivo consulta sua configuração no Firestore no boot e periodicamente.
- O documento `devices/{DEVICE_UID}` contém, entre outros campos, `farmId`, `active`, `mode` e `enabledMetrics`.
- O firmware envia documentos de telemetria atual, histórico e heartbeat.
- O token Firebase é renovado periodicamente; após HTTP 401, o firmware tenta renovar a autenticação e repetir a solicitação.
- A comunicação HTTPS usa validação TLS, sem habilitar `setInsecure()`.

Intervalos padrão descritos no firmware:

| Operação | Intervalo |
|---|---:|
| Atualização de configuração do dispositivo | 10 minutos |
| Métricas atuais e heartbeat | 2 minutos; muda automaticamente para 5 minutos quando há mais de 6 métricas habilitadas |
| Histórico por métrica | Uma gravação por janela de 5 minutos |
| Renovação do Firebase ID Token | 45 minutos |

A seleção do intervalo de telemetria pode ser forçada para 5 minutos compilando com `FORCE_FIVE_MIN_INTERVAL=1`; o comentário do firmware recomenda esse modo ao habilitar 12 métricas ou usar duas ou mais placas na mesma granja. Com a configuração automática, a mudança ocorre quando `enabledMetricCount > 6`. O histórico usa identificadores determinísticos por dispositivo, métrica e janela de tempo para reduzir colisões. O último bucket histórico salvo (`lastHistoryBucket`) é persistido em NVS pelo namespace `granja-fw`, chave `historyBucket`, após um commit de histórico bem-sucedido, evitando repetir a mesma janela após reinicialização.

### Modos de operação: teste e sensor

É essencial diferenciar quatro situações:

1. **Pipeline de comunicação:** autenticação, envio ao Firestore e atualização do heartbeat. A existência desse código não comprova que o hardware esteja homologado.
2. **MODO TESTE:** o firmware gera valores artificiais para testar o percurso dos dados. Esses valores não são medições físicas.
3. **Modo sensor:** as funções de aquisição física estão previstas na estrutura, mas no firmware atual retornam `NaN` até que os sensores reais sejam ligados e as rotinas de leitura sejam implementadas. Leituras inválidas são descartadas.
4. **Confirmação de atuadores:** um comando de relé representa apenas a intenção de acionamento. O estado físico precisa ser medido e retornado por telemetria; não deve ser inferido pelo sucesso do comando.

O heartbeat atual utiliza marcadores conservadores enquanto não houver aquisição física implementada: `batteryPct = -1` para bateria não medida e `acOk = false` enquanto o detector de alimentação AC não estiver implementado.

### TLS e manutenção do firmware

No Arduino-ESP32 3.3.x, o firmware usa raízes GTS R1/R4 embarcadas porque a API de bundle integrado utilizada em cores mais recentes não está disponível nessa versão verificada. Em cores 4.x, o código utiliza o bundle integrado quando disponível.

O fallback com raízes fixadas é limitado e não equivale a um trust store completo e atualizável. Antes de operação prolongada em produção, deve ser planejada uma estratégia de atualização de certificados e firmware, com testes dos endpoints HTTPS. Não desabilite a validação TLS.

O arquivo **esp32/granja_modular_telemetry_test.ino** pertence à fase anterior de telemetria de teste com Supabase; não deve ser confundido com o firmware Firebase atual.

## 8. Segurança, permissões e proteção de dados

### Isolamento por granja

Os documentos operacionais ficam organizados no contexto da granja no Firestore. As regras verificam a identidade autenticada e a associação do usuário à granja antes de permitir operações.

### Papéis e permissões

As regras e a ponte consideram proprietário, operadores, membros com permissões específicas e administrador de plataforma. Entre os controles estão:

- Visualização financeira por meio de permissões como `canViewFinancials`.
- Controle de relés por meio de permissões como `canControlRelays`.
- Limitação das métricas de telemetria às métricas liberadas para o membro e para a granja.
- Restrições específicas para administração de lotes, galpões e ciclos.
- Acesso administrativo a documentos e operações de plataforma.

A interface ocultar um botão ou uma tela não é mecanismo de segurança suficiente. A autorização efetiva precisa continuar nas Firestore Security Rules e nos serviços de backend.

### Segregação financeira

Os dados financeiros de lotes encerrados são separados na subcoleção/documento protegido **closed_flock_finance**. As regras restringem a leitura financeira aos usuários autorizados e protegem os campos financeiros dos documentos de lotes ativos e arquivos encerrados que podem ser acessados por membros sem permissão financeira. A consulta pública é separada e restrita aos documentos publicados em **public_trace**.

A segregação precisa ser mantida em qualquer alteração futura de registros, fechamento, reabertura, exclusão ou migração de dados. O termo “público” não deve ser usado para esses documentos acessíveis a membros: a coleção de consulta realmente pública é **public_trace**, com campos explicitamente permitidos pelas regras.

### Locks e concorrência

A lógica de lotes utiliza locks de ciclo, lote e galpão, revisões e transações para proteger operações concorrentes, encerramento, reabertura, ocupação e vazio sanitário. Campos como `galpao` e `setor` precisam ser normalizados de forma consistente para evitar divergência de identificação.

### Rastreabilidade pública

A leitura pública é limitada aos documentos publicados e aos campos permitidos. Listagens públicas de documentos internos não são autorizadas pelas regras.

### Credenciais e segredos

Nunca versione ou compartilhe:

- Chaves privadas de Service Account.
- Tokens de dispositivos ou de APIs.
- Segredos Cloudinary.
- Tokens de WhatsApp ou webhooks privados.
- Senhas de Wi-Fi.
- Credenciais administrativas.

Configurações públicas do Firebase Web não substituem credenciais privadas e não dispensam Security Rules.

## 9. Execução local, GitHub Pages e PWA

### Execução local para desenvolvimento visual

A aplicação é estática e não possui um servidor de aplicação Node obrigatório na raiz. Para servir os arquivos localmente, com Python instalado, abra um terminal na raiz do repositório e execute:

```bash
python -m http.server 8000
```

Depois, acesse `http://localhost:8000/` no navegador. O uso de um servidor HTTP local evita limitações de origem que podem ocorrer ao abrir diretamente o arquivo HTML.

A execução local não configura Firebase, Worker ou Cloudinary automaticamente. Para testar operações autenticadas, configure os serviços e domínios autorizados correspondentes.

### GitHub Pages

O projeto é destinado à hospedagem estática pelo GitHub Pages. A publicação depende das configurações de Pages do repositório; integrar um commit à `main` não é, por si só, evidência de que uma implantação ou teste pós-publicação foi concluído.

### PWA e experiência mobile

O manifesto solicita apresentação em tela cheia e orientação retrato, com alternativa standalone. O frontend contém metadados mobile e ajustes de safe areas para recortes, navegação do sistema, conteúdo, notificações e modais.

O navegador e a versão do Android controlam o comportamento efetivo das barras do sistema. A configuração do manifesto não garante que todos os aparelhos exibam a aplicação exatamente da mesma forma.

### Limite do modo offline

**Não há Service Worker identificado na versão atual.** O manifesto PWA, por si só, não implementa cache offline. Portanto, não se deve anunciar funcionamento offline nem presumir que a aplicação continue operando sem conexão.

A homologação do PWA deve incluir instalação e testes físicos nos dispositivos Android de destino, além de testes em diferentes larguras de tela.

## 10. Migração e legado Supabase

O Supabase foi utilizado na fase inicial para autenticação, dados compartilhados, anexos e um primeiro pipeline de telemetria. Os arquivos SQL, a configuração antiga e a Edge Function permanecem no repositório como referência histórica e técnica.

Na arquitetura atual do frontend, a autenticação e os dados operacionais usam Firebase Authentication e Firestore. Os arquivos antigos do Supabase não representam o backend atual.

### Compatibilidade de anexos antigos

A interface pode preservar e exibir metadados/caminhos de anexos legados do Supabase que continuam gravados em registros antigos. Entretanto, o frontend atual não carrega o SDK JavaScript do Supabase nem `supabase-config.js`; por isso, o cliente Supabase legado não é inicializado e as ações de baixar ou excluir arquivos diretamente no Supabase Storage **não funcionam atualmente**. Reativar essas operações exigiria reintegrar e configurar explicitamente o cliente legado.

No legado, o limite documentado era de **10 MB por arquivo**, com tipos de imagem e PDF permitidos pelo Storage antigo. Esse limite não se aplica aos novos uploads Cloudinary, que possuem limite atual de 5 MB.

A compatibilidade de metadados não significa que novos anexos sejam enviados ao Supabase, que o armazenamento antigo esteja operacional no frontend atual ou que arquivos tenham sido migrados para o Cloudinary.

### Dados e contas

**Não existe migração automática** de dados, usuários ou credenciais do Supabase para Firebase Authentication/Firestore. A eventual migração precisa ser planejada, executada com autorização e validada separadamente, preservando vínculos, permissões, histórico e integridade financeira.

Não exclua o projeto Supabase nem seus dados antigos antes de confirmar que não há necessidade operacional, legal ou histórica de retenção.

## 11. Maturidade, testes e limitações conhecidas

Toda avaliação do projeto deve distinguir implementação no código, validação estática/simulada e homologação com serviços ou equipamentos reais.

| Área | Implementado no código | Testado estaticamente / simulado | Homologação real |
|---|---|---|---|
| Interface e módulos | Telas e integrações presentes na `main` | Há verificações estáticas registradas em PRs | Testes completos de uso devem ser feitos no ambiente publicado |
| Firebase e regras | Ponte, regras e índices versionados | Há revisões estáticas de regras e de código | Não presumir validação de permissões em contas reais sem evidência |
| Cloudflare Worker | Endpoints e rotina agendada versionados | Código pode ser inspecionado e validado localmente | Secrets, deploy, canais e cron precisam de confirmação externa |
| Cloudinary | Assinatura e fluxo de upload implementados | Fluxo e metadados foram revisados em PRs | Upload real e política de entrega precisam de teste no serviço |
| Open-Meteo / Windy | Consulta, widget e modal implementados | Parser, estruturas e código foram inspecionados | Disponibilidade e renderização devem ser testadas no navegador |
| ESP32 Firebase | Pipeline, autenticação e gravação previstos no firmware | Código e geração de dados de teste podem ser avaliados | Sensores físicos ainda não estão implementados nas funções de leitura |
| Relés | Transporte atual configurado como `firestore`; adaptador EMQX da Fase 2 ainda não implementado | Fluxos podem ser inspecionados | Acionamento e confirmação exigem hardware e telemetria reais |
| PWA Android | Manifesto e ajustes mobile presentes | Manifesto e scripts tiveram verificações estáticas em PRs | Instalação e comportamento precisam de teste físico |
| Offline | Não implementado por Service Worker | Ausência de Service Worker identificada no código atual | Não há homologação offline a declarar |

### Qualidade automatizada

Na revisão da branch `main` usada para esta documentação, não foi identificado workflow de CI configurado no repositório, nem uma suíte de testes ponta a ponta autenticada ou ambiente Firebase Emulator configurado por arquivos de projeto na raiz.

O histórico registra validações pontuais: por exemplo, o PR #16 documentou execução de `node --check` nos arquivos JS/MJS versionados e verificações do payload do Lote 4; o PR #17 documentou parse V8 e revisão estática do patch. Essas verificações são pontuais e **não equivalem a CI contínua nem a testes E2E em produção**.

### Pendências importantes antes de operação real

1. Confirmar publicação das Firestore Security Rules e índices e testar papéis diferentes com dados controlados.
2. Confirmar a configuração, implantação e funcionamento do Worker, seus secrets, CORS e canais de alerta.
3. Validar uploads Cloudinary e decidir/implementar a política de privacidade apropriada para arquivos sensíveis.
4. Testar o ciclo de vida dos lotes, concorrência, vazio sanitário e segregação financeira com contas autorizadas e cenários de falha.
5. Implementar e validar as leituras físicas dos sensores ESP32.
6. Validar confirmação física dos relés por telemetria de retorno.
7. Testar o clima no navegador e a instalação PWA em aparelhos Android reais.
8. Criar CI para sintaxe, payload compactado, JSON e verificações de consistência.
9. Criar testes integrados autenticados, preferencialmente com Firebase Emulator antes de testar dados reais.
10. Implantar e monitorar uma rotina de backup do Firestore em repositório privado e ambiente seguro.

Nenhum dos itens acima deve ser considerado homologado apenas porque seus arquivos estão presentes no GitHub.

## 12. Histórico resumido de evolução

Os Pull Requests integrados à branch `main` registram as principais etapas:

| PR | Evolução |
|---|---|
| #1 | Remoção de dados simulados e primeira configuração Supabase |
| #2 | Anexos privados na fase Supabase |
| #3 | Pipeline inicial de telemetria ESP32/Supabase em modo de teste |
| #4 | Correção de confiança TLS no firmware de teste |
| #5 | Integração da arquitetura Firebase, Firestore, Worker, ESP32 e interface operacional |
| #6–#7 | Correções de inicialização, listagem e abertura de anexos Cloudinary e legados |
| #8–#10 | Evolução do clima externo e indicadores de ambiência |
| #11–#14 | Padronização visual, paletas dinâmicas e experiência PWA/mobile |
| #15 | Indicadores reais, diagnóstico, transações e ciclo de vida dos lotes |
| #16 | Hotfix de runtime e edição do módulo Lote 4 |
| #17 | Correção de gravações Firestore de registros vinculados a lotes e diagnósticos de erro |

A arquitetura descrita neste README corresponde ao estado do código após o PR #17. Branches antigas podem permanecer no GitHub para histórico, mas qualquer desenvolvimento novo deve partir da versão atualizada de `main`.

---

## Referências do repositório

- [Código-fonte e arquivos](https://github.com/Neiysodre/granja-modular)
- [Histórico de Pull Requests](https://github.com/Neiysodre/granja-modular/pulls?q=is%3Apr)
- [Firebase Firestore Rules](https://github.com/Neiysodre/granja-modular/blob/main/firebase/firestore.rules)
- [Índices Firestore](https://github.com/Neiysodre/granja-modular/blob/main/firebase/firestore.indexes.json)
- [Cloudflare Worker](https://github.com/Neiysodre/granja-modular/tree/main/worker)
- [Firmware ESP32 Firebase](https://github.com/Neiysodre/granja-modular/blob/main/esp32/granja_modular_firebase.ino)
