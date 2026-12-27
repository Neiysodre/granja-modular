# Granja Modular

Interface web estática para gestão de pequenas granjas, hospedada no GitHub Pages. A autenticação e os dados compartilhados entre dispositivos são fornecidos pelo Supabase; o repositório/GitHub Pages não funciona como banco de dados.

## Configuração do Supabase

1. Crie um projeto Supabase e execute `supabase/schema.sql` no **SQL Editor**.
2. Em **Project Settings → API**, copie a Project URL e a chave pública `anon`/publishable para `supabase-config.js` (`url` e `anonKey`).
3. Em **Authentication → URL Configuration**, adicione o endereço publicado no GitHub Pages como Site URL e Redirect URL. Para teste local, adicione também `http://localhost:8000/**`.
4. Publique `index.html` e `supabase-config.js` no GitHub Pages. Faça login/cadastro pelo site; o Supabase pode exigir confirmação de e-mail antes do primeiro acesso.

A chave `anon` é pública e pode ficar no frontend porque as tabelas têm Row Level Security (RLS). **Nunca** coloque uma chave `service_role` ou outro segredo no repositório ou no navegador. Não desative RLS.

Cadastros criam uma granja e associação do usuário via função `create_my_farm`; consultas e gravações ficam isoladas pela associação da conta à granja. Lotes, lançamentos, perfil de produção e configurações passam a ser compartilhados entre dispositivos após a conexão. A URL e a chave pública do projeto fornecidas foram configuradas em `supabase-config.js`; ainda é necessário executar `supabase/schema.sql` no SQL Editor e configurar os redirects de autenticação antes de testar o cadastro e a persistência.

## Integrações ainda não conectadas

O dashboard usa os lançamentos e lotes salvos; o clima é consultado ao vivo pela API pública Open-Meteo quando uma cidade está configurada. O resumo financeiro é uma diferença de vendas e despesas registradas, não lucro contábil.

Anexos usam o bucket privado `farm-attachments` do Supabase Storage; execute `supabase/storage.sql` no SQL Editor do mesmo projeto Supabase para criar o bucket e as políticas de acesso por granja. Este passo é necessário mesmo para quem já executou `supabase/schema.sql`. Cada arquivo é limitado a 10 MB e a imagens JPEG/PNG/WebP/HEIC/HEIF ou PDF. Os arquivos só podem ser enviados para lançamentos da granja do usuário e são baixados por chamadas autenticadas.

Funções sem dados ou serviços reais foram removidas ou identificadas como indisponíveis: sensores e acionamento ESP32, alertas externos, calendário sanitário, comparação de ração, rastreabilidade/certificação e pagamentos. Não há valores de sensores, preços, tarefas ou pagamentos fictícios. Para habilitá-las, será necessário escolher e configurar as respectivas fontes/serviços antes de implementar a integração.

O conteúdo é hospedado no GitHub Pages. A autenticação e os dados estão no Supabase; o bucket de anexos exige executar `supabase/storage.sql` no SQL Editor do mesmo projeto. O roteiro Gemini pode orientar integrações futuras, mas ESP32, notificações, Pix e PWA/offline ainda exigem hardware, provedores e/ou configuração que não estão ativos neste site.
