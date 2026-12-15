// Configuração pública do app Prisma.
// A chave anon/publishable é pública por desenho do Supabase: quem protege
// os dados é o login + RLS + bucket privado. NUNCA coloque service_role aqui.
// Para NENHUM aparelho pedir a chave: cole a publishable/anon entre as aspas
// de supabaseAnonKey abaixo, uma vez, e publique. Ela é pública por desenho.
// Enquanto estiver vazio, cada aparelho pede uma vez e salva localmente
// (localStorage + IndexedDB + cookie), sem pedir de novo.
window.FOTOS_CONFIG = {
  supabaseUrl: "https://rcbjckdtqpibtuntmzcg.supabase.co",
  supabaseAnonKey: "sb_publishable_VYn2Udqif-m7O52OuKDA6w_KCv7jeUj",
  appUrl: "https://omatheusdesouza.github.io/fotos-muse/",
  // Chave pública VAPID das notificações push (pública por desenho;
  // a privada fica só com o Muse, fora do repo).
  vapidPublicKey: "BL0bky1u4W0570ciQTRj6VxJCRJRKs4D8Lh9TYqhr0WF_2JRYOWpzWCqxelyKVYfB-2KBb0dYug3XfuNDi-Px1g"
};
