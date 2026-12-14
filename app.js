const cfg = window.FOTOS_CONFIG || {};
const $ = (id) => document.getElementById(id);
const KEY_STORAGE = "fotos-muse-anon-key";
const PENDING_CALLBACK = "fotos-muse-pending-auth-callback";
const APP_URL = cfg.appUrl || "https://omatheusdesouza.github.io/fotos-muse/";
// Captura o retorno do link mágico ANTES de qualquer tela: se este navegador
// ainda não tiver a chave pública salva, os tokens não podem se perder.
const callbackParams = new URLSearchParams(location.hash.replace(/^#/, ""));
const queryParams = new URLSearchParams(location.search);
const hasAuthCallback = ["access_token","refresh_token","error","error_description","error_code"].some(k=>callbackParams.has(k)) || queryParams.has("code") || queryParams.has("error");
if (hasAuthCallback && !anonKey()) {
  sessionStorage.setItem(PENDING_CALLBACK, location.search + location.hash);
}
let sb = null;
let done = 0, failed = 0, total = 0, uploading = false;

function anonKey() {
  return cfg.supabaseAnonKey || localStorage.getItem(KEY_STORAGE) || "";
}
function initClient() {
  const key = anonKey();
  if (!cfg.supabaseUrl || !key || !window.supabase) return false;
  sb = window.supabase.createClient(cfg.supabaseUrl, key, {
    auth: { detectSessionInUrl: true, persistSession: true, autoRefreshToken: true, flowType: "implicit" }
  });
  return true;
}
function show(id) {
  for (const s of ["setup", "auth", "app"]) $(s).hidden = s !== id;
}

function authMessage(msg) {
  show("auth");
  $("authStatus").textContent = msg;
}
async function handleAuthCallback() {
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const query = new URLSearchParams(location.search);
  const err = hash.get("error_description") || query.get("error_description") || hash.get("error") || query.get("error");
  if (err) {
    history.replaceState(null, "", APP_URL);
    authMessage(`O link não entrou: ${decodeURIComponent(err.replace(/\+/g, " "))}. Peça um link novo e abra logo em seguida, neste mesmo navegador.`);
    return false;
  }
  try {
    if (query.get("code")) {
      const { error } = await sb.auth.exchangeCodeForSession(query.get("code"));
      if (error) throw error;
    } else if (hash.get("access_token") && hash.get("refresh_token")) {
      const { error } = await sb.auth.setSession({
        access_token: hash.get("access_token"),
        refresh_token: hash.get("refresh_token")
      });
      if (error) throw error;
    } else return true;
    history.replaceState(null, "", APP_URL);
    sessionStorage.removeItem(PENDING_CALLBACK);
    return true;
  } catch (e) {
    history.replaceState(null, "", APP_URL);
    authMessage(`O link chegou, mas a sessão não foi aceita: ${e.message || e}. Peça um link novo e abra neste mesmo navegador.`);
    return false;
  }
}
async function refreshSession() {
  if (!sb) {
    show("setup");
    if (sessionStorage.getItem(PENDING_CALLBACK)) {
      $("setupStatus").textContent = "Link de entrada recebido e guardado nesta aba. Cole a chave pública acima para concluir a entrada — não feche esta aba.";
    }
    return;
  }
  const { data, error } = await sb.auth.getSession();
  if (error) return authMessage(`Erro ao conferir a sessão: ${error.message}`);
  if (data.session?.user) {
    $("who").textContent = `Conectado como ${data.session.user.email}`;
    show("app");
    loadGallery();
  } else {
    show("auth");
  }
}

$("saveKey").onclick = () => {
  const key = $("anonKey").value.trim();
  if (key.length < 20) return ($("setupStatus").textContent = "Chave muito curta, confira se copiou inteira.");
  if (key.includes("service_role")) return ($("setupStatus").textContent = "Essa é a chave secreta. Cole só a pública anon/publishable.");
  localStorage.setItem(KEY_STORAGE, key);
  const pending = sessionStorage.getItem(PENDING_CALLBACK);
  if (pending && !location.hash && !location.search) {
    history.replaceState(null, "", APP_URL.replace(/\/$/, "") + "/" + pending.replace(/^\//, ""));
  }
  if (initClient()) boot();
  else $("setupStatus").textContent = "Não consegui iniciar. Confira a chave e recarregue.";
};

function validEmail() {
  const email = $("email").value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    $("authStatus").textContent = "Preencha um e-mail válido.";
    return "";
  }
  return email;
}
$("loginPassword").onclick = async () => {
  const email = validEmail();
  if (!email) return;
  if (!$("password").value) return ($("authStatus").textContent = "Preencha sua senha.");
  $("authStatus").textContent = "Entrando…";
  const { error } = await sb.auth.signInWithPassword({ email, password: $("password").value });
  $("authStatus").textContent = error
    ? `Não entrou: ${error.message}. Se ainda não tem conta, crie abaixo; se esqueceu a senha, use o link mágico.`
    : "Entrando…";
  if (!error) refreshSession();
};
$("signupPassword").onclick = async () => {
  const email = validEmail();
  if (!email) return;
  const password = $("password").value;
  if (password.length < 8) return ($("authStatus").textContent = "Crie uma senha com pelo menos 8 caracteres.");
  if (password !== $("passwordConfirm").value) return ($("authStatus").textContent = "As senhas não conferem. Digite a mesma senha nos dois campos.");
  $("authStatus").textContent = "Criando sua conta…";
  const { data, error } = await sb.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: APP_URL }
  });
  if (error) {
    $("authStatus").textContent = /already|registered|exists/i.test(error.message)
      ? "Este e-mail já tem conta. Use Entrar com senha ou o link mágico."
      : `Não consegui criar: ${error.message}`;
    return;
  }
  // Com confirmação de e-mail ativa, o Supabase pode não devolver sessão.
  // identities vazio também indica e-mail já cadastrado (resposta anti-enumeração).
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    $("authStatus").textContent = "Este e-mail já tem conta. Use Entrar com senha ou o link mágico.";
  } else if (data.session) {
    $("authStatus").textContent = "Conta criada. Entrando…";
    refreshSession();
  } else {
    $("authStatus").textContent = "Conta criada. Confira seu e-mail e toque no link de confirmação; ele volta para este app. Depois entre com e-mail e senha.";
  }
};
$("loginOtp").onclick = async () => {
  const email = $("email").value.trim();
  if (!email.includes("@")) return ($("authStatus").textContent = "Preencha seu e-mail primeiro.");
  $("authStatus").textContent = "Enviando link…";
  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: APP_URL, shouldCreateUser: true }
  });
  $("authStatus").textContent = error
    ? `Não consegui enviar: ${error.message}`
    : "Link enviado. Abra o e-mail e toque no link neste mesmo aparelho/navegador. Ele volta para esta página já conectado.";
};
$("logout").onclick = async () => { await sb.auth.signOut(); refreshSession(); };
$("refresh").onclick = loadGallery;

async function compress(file, maxSide, quality) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", quality));
  if (!blob) throw new Error("não consegui converter a foto");
  return { blob, width: canvas.width, height: canvas.height };
}
async function sha256(blob) {
  const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function update() {
  const finished = done + failed;
  $("progress").style.width = total ? `${Math.round(finished / total * 100)}%` : "0";
  $("summary").textContent = total
    ? `${done} de ${total} fotos enviadas${failed ? `, ${failed} com erro` : ""}.`
    : "Nenhuma foto na fila.";
}

async function uploadOne(file, user, album) {
  const li = document.createElement("li");
  li.textContent = `${file.name}: preparando…`;
  $("queue").append(li);
  try {
    const main = await compress(file, 2048, 0.82);
    const thumb = await compress(file, 480, 0.72);
    const hash = await sha256(main.blob);
    const { data: existing } = await sb.from("photos").select("id")
      .eq("owner_id", user.id).eq("sha256", hash).maybeSingle();
    if (existing) {
      li.textContent = `${file.name}: já estava enviada, pulada`;
      li.className = "ok"; done++; return;
    }
    const id = crypto.randomUUID();
    const storagePath = `${user.id}/originais/${id}.jpg`;
    const thumbPath = `${user.id}/miniaturas/${id}.jpg`;
    for (const [path, blob] of [[storagePath, main.blob], [thumbPath, thumb.blob]]) {
      let lastError = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const { error } = await sb.storage.from("fotos")
          .upload(path, blob, { contentType: "image/jpeg", upsert: false });
        if (!error) { lastError = null; break; }
        lastError = error;
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      }
      if (lastError) throw lastError;
    }
    const { error } = await sb.from("photos").insert({
      id, owner_id: user.id, storage_path: storagePath, thumb_path: thumbPath,
      original_name: file.name, size_bytes: main.blob.size,
      width: main.width, height: main.height, sha256: hash,
      taken_at: new Date(file.lastModified || Date.now()).toISOString(),
      album: album || null
    });
    if (error) throw error;
    li.textContent = `${file.name}: enviada`;
    li.className = "ok"; done++;
  } catch (e) {
    li.textContent = `${file.name}: erro — ${e.message || e}`;
    li.className = "err"; failed++;
  } finally { update(); }
}

$("files").onchange = async (event) => {
  const files = [...event.target.files];
  event.target.value = "";
  if (!files.length || uploading) return;
  const { data } = await sb.auth.getUser();
  if (!data.user) return alert("Entre primeiro.");
  uploading = true;
  done = 0; failed = 0; total = files.length;
  $("queue").innerHTML = ""; update();
  const album = $("album").value.trim();
  const queue = [...files];
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (queue.length) await uploadOne(queue.shift(), data.user, album);
  }));
  uploading = false;
  $("summary").textContent += " Lote terminado.";
  loadGallery();
};

async function loadGallery() {
  if (!sb) return;
  $("galleryStatus").textContent = "Carregando…";
  const { data, error } = await sb.from("photos")
    .select("id,thumb_path,album,original_name,uploaded_at,status")
    .order("uploaded_at", { ascending: false }).limit(60);
  if (error) return ($("galleryStatus").textContent = `Erro: ${error.message}`);
  $("galleryStatus").textContent = data.length
    ? `Mostrando ${data.length} foto(s) mais recentes.`
    : "Nenhuma foto ainda. Envie o primeiro lote acima.";
  const gallery = $("gallery");
  gallery.innerHTML = "";
  for (const photo of data) {
    const figure = document.createElement("figure");
    const img = document.createElement("img");
    img.alt = photo.original_name || "foto";
    img.loading = "lazy";
    const caption = document.createElement("figcaption");
    caption.textContent = [photo.album, photo.status].filter(Boolean).join(" · ");
    figure.append(img, caption);
    gallery.append(figure);
    if (photo.thumb_path) {
      sb.storage.from("fotos").createSignedUrl(photo.thumb_path, 3600)
        .then(({ data: signed }) => { if (signed?.signedUrl) img.src = signed.signedUrl; });
    }
  }
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
let booted = false;
async function boot() {
  if (!sb && !initClient()) return refreshSession();
  if (await handleAuthCallback()) await refreshSession();
  if (!booted) {
    booted = true;
    sb.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") refreshSession();
    });
  }
}
boot();
