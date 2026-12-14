# Fotos do Matheus

App para Matheus enviar 100+ fotos de uma vez. As fotos ficam privadas no
Supabase (bucket privado + login + RLS); este repositório público contém só o
código do app, sem fotos e sem segredos. O Muse acessa as fotos pela API,
escolhe/edita e propõe posts no Instagram, publicando só com aprovação dele.

- App publicado: https://omatheusdesouza.github.io/fotos-muse/
- Supabase: projeto `fotos-muse` (sa-east-1), URL pública em `config.js`.
- A chave pública anon/publishable é pedida na primeira abertura e fica só no
  aparelho. Nunca colocar `service_role` neste repo ou no app.
- Login do dono por senha ou link mágico (Supabase Auth). Para o link mágico
  voltar ao app, cadastrar a URL publicada em Supabase → Authentication →
  URL Configuration (Site URL e Redirect URLs).
- Upload: seleção múltipla 100+, compressão no aparelho (2048px + miniatura
  480px), 3 envios simultâneos, progresso, retry, anti-duplicada por hash,
  galeria com miniaturas assinadas.
- Publicação: GitHub Pages a partir da branch `main`, raiz do repositório.
