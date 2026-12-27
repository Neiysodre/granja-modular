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

Funções sem dados ou serviços reais foram removidas ou identificadas como indisponíveis: sensores e acionamento ESP32, alertas externos, calendário sanitário, comparação de ração, rastreabilidade/certificação, anexos e pagamentos. Não há valores de sensores, preços, tarefas ou pagamentos fictícios. Para habilitá-las, será necessário escolher e configurar as respectivas fontes/serviços antes de implementar a integração.

O conteúdo só ficará visível no GitHub Pages depois de configurar o Supabase e publicar os arquivos atualizados. O roteiro Gemini pode orientar futuras integrações, mas ESP32, notificações, Pix, armazenamento de anexos e PWA/offline exigem hardware, credenciais e/ou configuração de serviços que ainda não foram fornecidos; não estão ativos neste site.
