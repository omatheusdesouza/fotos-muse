// Configuração pública do app Fotos do Matheus.
// A chave anon/publishable é pública por desenho do Supabase: quem protege
// os dados é o login + RLS + bucket privado. NUNCA coloque service_role aqui.
// Enquanto supabaseAnonKey estiver vazio, o app pede a chave na primeira
// abertura e guarda só neste aparelho (localStorage).
window.FOTOS_CONFIG = {
  supabaseUrl: "https://rcbjckdtqpibtuntmzcg.supabase.co",
  supabaseAnonKey: "",
  appUrl: "https://omatheusdesouza.github.io/fotos-muse/"
};
