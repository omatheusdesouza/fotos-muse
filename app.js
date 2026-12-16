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
let galleryPhotos = [];
let selectMode = false;
const selectedPhotos = new Set();

function cookieKey() {
  const m = document.cookie.match(/(?:^|; )fotos-muse-anon-key=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : "";
}
function anonKey() {
  return cfg.supabaseAnonKey || localStorage.getItem(KEY_STORAGE) || cookieKey() || "";
}
function persistKey(key) {
  try { localStorage.setItem(KEY_STORAGE, key); } catch {}
  try { document.cookie = `${KEY_STORAGE}=${encodeURIComponent(key)}; Max-Age=31536000; Path=/fotos-muse/; SameSite=Lax; Secure`; } catch {}
  // IndexedDB: segunda cópia, sobrevive melhor no PWA do iPhone.
  try {
    const req = indexedDB.open("prisma-config", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("kv");
    req.onsuccess = () => { try { req.result.transaction("kv", "readwrite").objectStore("kv").put(key, KEY_STORAGE); } catch {} };
  } catch {}
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}
function restoreKeyFromIndexedDB() {
  return new Promise((resolve) => {
    if (anonKey()) { persistKey(anonKey()); return resolve(anonKey()); }
    try {
      const req = indexedDB.open("prisma-config", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onerror = () => resolve("");
      req.onsuccess = () => {
        try {
          const get = req.result.transaction("kv").objectStore("kv").get(KEY_STORAGE);
          get.onsuccess = () => { const k = get.result || ""; if (k) persistKey(k); resolve(k); };
          get.onerror = () => resolve("");
        } catch { resolve(""); }
      };
    } catch { resolve(""); }
  });
}
// Transferência computador -> celular: link com a chave PÚBLICA no hash.
// O app salva, limpa o endereço e nunca pede de novo neste aparelho.
(function importKeyFromLink() {
  const h = new URLSearchParams(location.hash.replace(/^#/, ""));
  const k = (h.get("prismaKey") || "").trim();
  if (k.length >= 20 && !k.includes("service_role")) {
    persistKey(k);
    history.replaceState(null, "", APP_URL);
  }
})();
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
    loadDrafts();
  } else {
    show("auth");
  }
}

$("saveKey").onclick = () => {
  const key = $("anonKey").value.trim();
  if (key.length < 20) return ($("setupStatus").textContent = "Chave muito curta, confira se copiou inteira.");
  if (key.includes("service_role")) return ($("setupStatus").textContent = "Essa é a chave secreta. Cole só a pública anon/publishable.");
  persistKey(key);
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
$("shareKeyLink") && ($("shareKeyLink").onclick = async () => {
  const key = anonKey();
  if (!key) return;
  const link = `${APP_URL}#prismaKey=${encodeURIComponent(key)}`;
  try { await navigator.clipboard.writeText(link); $("who").textContent += " · link do celular copiado"; }
  catch { prompt("Copie o link e abra no celular (chave pública):", link); }
});
$("logout").onclick = async () => { await sb.auth.signOut(); refreshSession(); };
$("refresh").onclick = loadGallery;

function withTimeout(promise, ms, label) {
  return Promise.race([promise, new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`${label} demorou demais`)), ms))]);
}
async function decodeImage(file) {
  // 1) createImageBitmap (rápido). No iPhone pode falhar/travar com HEIC: timeout.
  if (window.createImageBitmap) {
    try { return await withTimeout(createImageBitmap(file), 15000, "abrir a foto"); } catch {}
  }
  // 2) <img> com object URL (Safari decodifica HEIC por aqui em muitos casos).
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    await withTimeout(new Promise((resolve, reject) => {
      img.onload = resolve; img.onerror = () => reject(new Error("formato não abriu no aparelho"));
      img.src = url;
    }), 20000, "abrir a foto");
    if (img.decode) { try { await withTimeout(img.decode(), 10000, "decodificar a foto"); } catch {} }
    if (!img.naturalWidth) throw new Error("foto sem dimensões");
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
function canvasJpeg(source, maxSide, quality) {
  const w = source.width || source.naturalWidth, h = source.height || source.naturalHeight;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return withTimeout(new Promise((resolve, reject) => {
    let doneCb = false;
    try {
      canvas.toBlob((blob) => { doneCb = true; blob ? resolve({ blob, width: canvas.width, height: canvas.height }) : reject(new Error("não consegui converter a foto")); }, "image/jpeg", quality);
    } catch (e) { reject(e); }
    // Safari antigo/PWA: toBlob pode nunca chamar o callback.
    setTimeout(() => {
      if (doneCb) return;
      try {
        const data = canvas.toDataURL("image/jpeg", quality);
        const bytes = atob(data.split(",")[1] || "");
        const arr = new Uint8Array(bytes.length);
        for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
        resolve({ blob: new Blob([arr], { type: "image/jpeg" }), width: canvas.width, height: canvas.height });
      } catch (e) { reject(e); }
    }, 8000);
  }), 20000, "converter a foto");
}
async function preparePhoto(file) {
  // Decodifica UMA vez e gera principal+miniatura (antes eram 2 decodificações
  // x 3 em paralelo = estouro de memória no iPhone, envio travava sem erro).
  try {
    const source = await decodeImage(file);
    try {
      const main = await canvasJpeg(source, 2048, 0.82);
      const thumb = await canvasJpeg(source, 480, 0.72);
      return { main, thumb, contentType: "image/jpeg", ext: "jpg", converted: true };
    } finally { if (source.close) source.close(); }
  } catch (e) {
    // Fallback: sobe o ORIGINAL sem compressão (ex.: HEIC que o Safari não
    // converteu). Melhor a foto chegar do que travar silencioso.
    const ext = ((file.name || "").split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
    const type = file.type || (ext === "heic" || ext === "heif" ? "image/heic" : "application/octet-stream");
    const original = { blob: file, width: null, height: null };
    return { main: original, thumb: original, contentType: type, ext, converted: false, fallbackReason: e.message || String(e) };
  }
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

async function tagPhoto(photoId, ownerId, tags) {
  if (!tags.length) return;
  await sb.from("photo_tags").upsert(tags.map((tag) => ({ photo_id: photoId, owner_id: ownerId, tag })),
    { onConflict: "photo_id,tag", ignoreDuplicates: true });
}
async function uploadOne(file, user, album, meta = {}) {
  const li = document.createElement("li");
  li.textContent = `${file.name}: preparando…`;
  $("queue").append(li);
  try {
    li.textContent = `${file.name}: preparando no aparelho…`;
    const prepared = await preparePhoto(file);
    const main = prepared.main, thumb = prepared.thumb;
    if (!prepared.converted) li.textContent = `${file.name}: enviando original sem compressão (${prepared.fallbackReason})…`;
    const hash = await sha256(main.blob);
    const { data: existing } = await sb.from("photos").select("id")
      .eq("owner_id", user.id).eq("sha256", hash).maybeSingle();
    if (existing) {
      if (meta.urgent) {
        await sb.from("photos").update({ album: album || null, description: meta.description || null,
          location_label: meta.location || null, status: "selected" }).eq("id", existing.id);
        await tagPhoto(existing.id, user.id, meta.tags || []);
      }
      li.textContent = `${file.name}: já estava enviada${meta.urgent ? ", marcada urgente" : ", pulada"}`;
      li.className = "ok"; done++; return existing.id;
    }
    const id = crypto.randomUUID();
    const storagePath = `${user.id}/originais/${id}.${prepared.ext}`;
    const thumbPath = prepared.converted ? `${user.id}/miniaturas/${id}.jpg` : storagePath;
    const parts = prepared.converted ? [[storagePath, main.blob], [thumbPath, thumb.blob]] : [[storagePath, main.blob]];
    for (const [path, blob] of parts) {
      let lastError = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const { error } = await sb.storage.from("fotos")
          .upload(path, blob, { contentType: path === storagePath ? prepared.contentType : "image/jpeg", upsert: false });
        if (!error) { lastError = null; break; }
        lastError = error;
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      }
      if (lastError) throw lastError;
    }
    const { error } = await sb.from("photos").insert({
      id, owner_id: user.id, storage_path: storagePath, thumb_path: thumbPath,
      original_name: file.name, mime_type: prepared.contentType, size_bytes: main.blob.size,
      width: main.width, height: main.height, sha256: hash,
      taken_at: new Date(file.lastModified || Date.now()).toISOString(),
      album: album || null,
      description: meta.description || null,
      location_label: meta.location || null,
      status: meta.urgent ? "selected" : "new"
    });
    if (error) throw error;
    await tagPhoto(id, user.id, meta.tags || []);
    li.textContent = `${file.name}: enviada${prepared.converted ? "" : " (original)"}${meta.urgent ? " ⚡" : ""}`;
    li.className = "ok"; done++; return id;
  } catch (e) {
    li.textContent = `${file.name}: erro — ${e.message || e}`;
    li.className = "err"; failed++; return null;
  } finally { update(); }
}

const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif|gif|avif|bmp|tiff?)$/i;
function isImage(file) {
  return (file.type && file.type.startsWith("image/")) || IMAGE_EXT.test(file.name || "");
}
function folderNameOf(files) {
  const rel = files.find((f) => f.webkitRelativePath)?.webkitRelativePath || "";
  return rel.split("/").filter(Boolean)[0] || "";
}
async function startUpload(selected, { fromFolder = false, meta = {} } = {}) {
  const all = [...selected];
  const files = all.filter(isImage);
  const ignored = all.length - files.length;
  if (uploading) {
    $("summary").textContent = "Já existe um envio em andamento. Aguarde terminar e tente de novo.";
    return [];
  }
  if (!files.length) {
    $("summary").textContent = ignored
      ? `Nenhuma foto encontrada (${ignored} arquivo(s) ignorado(s) por não serem imagem).`
      : "Nenhuma foto selecionada. Toque em Escolher fotos e confirme com OK/Adicionar.";
    return [];
  }
  uploading = true;
  done = 0; failed = 0; total = files.length;
  $("queue").innerHTML = ""; update();
  $("summary").textContent = `${files.length} foto(s) recebida(s). Preparando envio…`;
  const uploadedIds = [];
  try {
    if (!sb) throw new Error("app ainda não conectou. Toque em Atualizar Prisma e entre de novo.");
    const { data, error } = await withTimeout(sb.auth.getUser(), 20000, "conferir login");
    if (error) throw error;
    if (!data.user) throw new Error("sessão expirada. Saia e entre de novo para enviar.");
    const typedAlbum = $("album").value.trim();
    const folderAlbum = fromFolder ? folderNameOf(files) : "";
    const album = meta.album || typedAlbum || folderAlbum;
    if (fromFolder && folderAlbum && !typedAlbum) $("album").value = folderAlbum;
    if (ignored) $("summary").textContent += ` ${ignored} arquivo(s) não-imagem ignorado(s).`;
    if (album) $("summary").textContent += ` Álbum: ${album}.`;
    const queue = [...files];
    // iPhone: 1 por vez evita estouro de memória do canvas; desktop: 2.
    const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const workers = isIOS ? 1 : 2;
    await Promise.all(Array.from({ length: workers }, async () => {
      while (queue.length) {
        const id = await uploadOne(queue.shift(), data.user, album, meta);
        if (id) uploadedIds.push(id);
      }
    }));
    $("summary").textContent += failed
      ? ` Lote terminado com ${failed} erro(s) — veja a lista acima e tente essas de novo.`
      : " Lote terminado. ✅";
    loadGallery();
    return uploadedIds;
  } catch (e) {
    $("summary").textContent = `Não consegui enviar: ${e.message || e}`;
    return uploadedIds;
  } finally {
    uploading = false;
    updateSendButton();
  }
}
// Seleção explícita: no iPhone o OK da galeria só SELECIONA; o envio começa
// no botão grande. Assim nada fica invisível se o change atrasar/falhar.
let pendingSelection = [], pendingFromFolder = false;
function stageSelection(selected, fromFolder = false) {
  const all = [...(selected || [])];
  const files = all.filter(isImage);
  pendingSelection = files;
  pendingFromFolder = fromFolder;
  const box = $("selectionBox");
  if (!all.length) {
    box.hidden = true;
    $("summary").textContent = "Nenhuma foto chegou da galeria. Toque em Escolher fotos, selecione e confirme com OK/Adicionar.";
    return;
  }
  if (!files.length) {
    box.hidden = true;
    $("summary").textContent = `Recebi ${all.length} arquivo(s), mas nenhum é foto reconhecida. Tente fotos da galeria (JPG/HEIC/PNG).`;
    return;
  }
  box.hidden = false;
  const names = files.slice(0, 3).map((f) => f.name).join(", ");
  $("selectionText").textContent = `${files.length} foto(s) selecionada(s)${names ? `: ${names}${files.length > 3 ? "…" : ""}` : ""}. Toque em Enviar para subir.`;
  $("summary").textContent = `${files.length} foto(s) pronta(s) para enviar.`;
  updateSendButton();
  box.scrollIntoView({ behavior: "smooth", block: "center" });
}
function updateSendButton() {
  const btn = $("sendSelected");
  if (!btn) return;
  btn.disabled = uploading || !pendingSelection.length;
  btn.textContent = uploading ? "Enviando…" :
    pendingSelection.length ? `Enviar ${pendingSelection.length} foto(s) agora` : "Enviar fotos selecionadas";
}
$("sendSelected").onclick = async () => {
  if (!pendingSelection.length) return ($("summary").textContent = "Selecione as fotos primeiro.");
  const files = pendingSelection, fromFolder = pendingFromFolder;
  pendingSelection = []; $("selectionBox").hidden = true; updateSendButton();
  await startUpload(files, { fromFolder });
};
$("clearSelected").onclick = () => {
  pendingSelection = []; $("selectionBox").hidden = true;
  $("summary").textContent = "Seleção limpa. Nenhuma foto na fila.";
  updateSendButton();
};
function bindFileInput(id, handler) {
  const input = $(id);
  if (!input) return;
  let lastAt = 0, lastKey = "";
  const onPick = () => {
    const files = [...(input.files || [])];
    // Não zerar antes de copiar; zerar depois p/ poder escolher as mesmas de novo.
    setTimeout(() => { try { input.value = ""; } catch {} }, 0);
    const key = files.map((f) => `${f.name}:${f.size}:${f.lastModified}`).join("|");
    const now = Date.now();
    if (key && key === lastKey && now - lastAt < 1500) return; // input+change duplicados
    lastKey = key; lastAt = now;
    handler(files);
  };
  input.addEventListener("change", onPick);
  input.addEventListener("input", onPick);
}
bindFileInput("files", (files) => stageSelection(files, false));
const folderInput = $("folderFiles");
const folderSupported = folderInput && "webkitdirectory" in folderInput;
if (!folderSupported) {
  // iPhone/Safari sem seleção de pasta: cai para escolher vários arquivos.
  $("folderHint").textContent = "No iPhone, selecione várias fotos de uma vez";
  $("folderDrop").addEventListener("click", (event) => {
    event.preventDefault();
    $("files").click();
  });
}
bindFileInput("folderFiles", (files) => stageSelection(files, true));

function visiblePhotos() {
  const filter = $("albumFilter").value || "__all__";
  return filter === "__all__" ? galleryPhotos : galleryPhotos.filter((p) => albumLabel(p) === filter);
}
function updateDeleteToolbar() {
  $("toggleSelect").textContent = selectMode ? "Cancelar seleção" : "Selecionar várias";
  $("selectVisible").hidden = !selectMode;
  $("deleteSelected").hidden = !selectMode;
  $("deleteSelected").disabled = !selectedPhotos.size;
  $("deleteSelected").textContent = `Excluir selecionadas (${selectedPhotos.size})`;
  const filter = $("albumFilter").value || "__all__";
  $("deleteAlbum").hidden = filter === "__all__" || !visiblePhotos().length;
  $("deleteAll").hidden = !galleryPhotos.length;
}
async function deletePhotos(photos, label) {
  if (!photos.length) return;
  const typed = prompt(
    `Excluir ${photos.length} foto(s) ${label}?\nIsso apaga os arquivos e os registros, sem volta.\nDigite EXCLUIR para confirmar:`
  );
  if (typed !== "EXCLUIR") {
    if (typed !== null) alert("Exclusão cancelada: confirmação não confere.");
    return;
  }
  $("galleryStatus").textContent = `Excluindo ${photos.length} foto(s)…`;
  try {
    const paths = photos.flatMap((p) => [p.storage_path, p.thumb_path]).filter(Boolean);
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await sb.storage.from("fotos").remove(paths.slice(i, i + 100));
      if (error) throw error;
    }
    const ids = photos.map((p) => p.id);
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await sb.from("photos").delete().in("id", ids.slice(i, i + 100));
      if (error) throw error;
    }
    ids.forEach((id) => selectedPhotos.delete(id));
    await loadGallery();
    $("galleryStatus").textContent = `${photos.length} foto(s) excluída(s) do Prisma.`;
  } catch (e) {
    $("galleryStatus").textContent = `Erro ao excluir: ${e.message || e}`;
    await loadGallery();
  }
}
function albumLabel(photo) { return (photo.album || "").trim() || "Sem álbum"; }
function renderGallery() {
  const filter = $("albumFilter").value || "__all__";
  const visible = filter === "__all__"
    ? galleryPhotos
    : galleryPhotos.filter((p) => albumLabel(p) === filter);
  $("galleryStatus").textContent = galleryPhotos.length
    ? (filter === "__all__"
        ? `Mostrando ${galleryPhotos.length} foto(s), agrupadas por álbum.`
        : `${visible.length} foto(s) em “${filter}”.`)
    : "Nenhuma foto ainda. Envie o primeiro lote acima.";
  updateDeleteToolbar();
  const gallery = $("gallery");
  gallery.innerHTML = "";
  const groups = new Map();
  for (const photo of visible) {
    const key = albumLabel(photo);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(photo);
  }
  for (const [album, photos] of groups) {
    const section = document.createElement("section");
    section.className = "album-group";
    const title = document.createElement("h3");
    title.textContent = album;
    const count = document.createElement("span");
    count.className = "album-count";
    count.textContent = `${photos.length} foto(s)`;
    title.append(count);
    const deleteAlbumBtn = document.createElement("button");
    deleteAlbumBtn.type = "button";
    deleteAlbumBtn.className = "album-delete";
    deleteAlbumBtn.textContent = "Excluir álbum";
    deleteAlbumBtn.onclick = () => deletePhotos(photos, `do álbum “${album}”`);
    title.append(deleteAlbumBtn);
    const grid = document.createElement("div");
    grid.className = "album-grid";
    for (const photo of photos) {
      const figure = document.createElement("figure");
      const img = document.createElement("img");
      img.alt = photo.original_name || "foto";
      img.loading = "lazy";
      const caption = document.createElement("figcaption");
      caption.textContent = [photo.original_name, photo.status].filter(Boolean).join(" · ");
      figure.className = selectedPhotos.has(photo.id) ? "selected" : "";
      if (selectMode) {
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "photo-select";
        checkbox.checked = selectedPhotos.has(photo.id);
        checkbox.setAttribute("aria-label", `Selecionar ${photo.original_name || "foto"}`);
        checkbox.onchange = () => {
          checkbox.checked ? selectedPhotos.add(photo.id) : selectedPhotos.delete(photo.id);
          figure.classList.toggle("selected", checkbox.checked);
          updateDeleteToolbar();
        };
        figure.append(checkbox);
      }
      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "photo-delete";
      deleteBtn.textContent = "×";
      deleteBtn.title = "Excluir esta foto";
      deleteBtn.setAttribute("aria-label", `Excluir ${photo.original_name || "foto"}`);
      deleteBtn.onclick = () => deletePhotos([photo], `“${photo.original_name || "sem nome"}”`);
      if ((photo.album || "").includes("Urgente") || (photo.description || "").startsWith("[URGENTE]")) {
        const urgentBadge = document.createElement("span");
        urgentBadge.className = "photo-urgent"; urgentBadge.textContent = "⚡ URGENTE";
        figure.append(urgentBadge);
      }
      figure.append(img, deleteBtn, caption);
      grid.append(figure);
      if (photo.thumb_path) {
        sb.storage.from("fotos").createSignedUrl(photo.thumb_path, 3600)
          .then(({ data: signed }) => { if (signed?.signedUrl) img.src = signed.signedUrl; });
      }
    }
    section.append(title, grid);
    gallery.append(section);
  }
}
async function loadGallery() {
  if (!sb) return;
  $("galleryStatus").textContent = "Carregando…";
  const { data, error } = await sb.from("photos")
    .select("id,storage_path,thumb_path,album,original_name,uploaded_at,status,description,location_label")
    .order("uploaded_at", { ascending: false }).limit(500);
  if (error) return ($("galleryStatus").textContent = `Erro: ${error.message}`);
  galleryPhotos = data;
  let savedAlbums = [];
  try { savedAlbums = JSON.parse(localStorage.getItem("prisma-albums") || "[]"); } catch {}
  const albums = [...new Set([...savedAlbums, ...data.map(albumLabel)])]
    .filter(Boolean).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const select = $("albumFilter");
  const current = select.value;
  select.innerHTML = "";
  const allOption = document.createElement("option");
  allOption.value = "__all__";
  allOption.textContent = "Todos os álbuns";
  select.append(allOption);
  for (const album of albums) {
    const option = document.createElement("option");
    option.value = album;
    option.textContent = album;
    select.append(option);
  }
  select.value = [...select.options].some((o) => o.value === current) ? current : "__all__";
  renderGallery();
}
$("albumFilter").onchange = () => {
  const value = $("albumFilter").value;
  if (value && value !== "__all__" && value !== "Sem álbum") $("album").value = value;
  renderGallery();
};
$("toggleSelect").onclick = () => {
  selectMode = !selectMode;
  if (!selectMode) selectedPhotos.clear();
  renderGallery();
};
$("selectVisible").onclick = () => {
  visiblePhotos().forEach((p) => selectedPhotos.add(p.id));
  renderGallery();
};
$("deleteSelected").onclick = () =>
  deletePhotos(galleryPhotos.filter((p) => selectedPhotos.has(p.id)), "selecionadas");
$("deleteAlbum").onclick = () => {
  const filter = $("albumFilter").value;
  deletePhotos(visiblePhotos(), `do álbum “${filter}”`);
};
$("deleteAll").onclick = async () => {
  // Busca tudo de novo para não depender do limite da galeria.
  const { data, error } = await sb.from("photos")
    .select("id,storage_path,thumb_path,album,original_name");
  if (error) return alert(`Erro: ${error.message}`);
  deletePhotos(data, "de todo o repositório do Prisma");
};

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
let booted = false;
async function boot() {
  await restoreKeyFromIndexedDB();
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


// ---- Autorizações de publicação (instagram_drafts) ----
const FORMAT_LABEL = { carousel: "Carrossel", reel: "Reels", story: "Story", single: "Foto única" };
const STATUS_LABEL = { proposed: "Aguardando você", approved: "Aprovado", rejected: "Recusado", published: "Publicado" };

function switchTab(which) {
  for (const name of ["fotos", "urgente", "autorizacoes"]) {
    const panel = name === "fotos" ? $("panelFotos") : name === "urgente" ? $("panelUrgente") : $("panelAutorizacoes");
    const tab = name === "fotos" ? $("tabFotos") : name === "urgente" ? $("tabUrgente") : $("tabAutorizacoes");
    panel.hidden = which !== name;
    tab.classList.toggle("active", which === name);
    tab.setAttribute("aria-selected", which === name);
  }
  if (which === "autorizacoes") loadDrafts();
  if (which === "urgente") $("urgentLocation").focus({ preventScroll: true });
}
$("tabFotos").onclick = () => switchTab("fotos");
$("tabUrgente").onclick = () => switchTab("urgente");
$("tabAutorizacoes").onclick = () => switchTab("autorizacoes");
$("refreshDrafts").onclick = loadDrafts;

function fmtWhen(iso) {
  if (!iso) return "horário a combinar";
  return new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

async function decideDraft(draft, status, note, buttons, extraMetrics = {}) {
  buttons.forEach((b) => (b.disabled = true));
  const metrics = { ...(draft.metrics || {}), ...extraMetrics, decision_note: note || "", decided_at: new Date().toISOString() };
  const { error } = await sb.from("instagram_drafts")
    .update({ status, metrics, updated_at: new Date().toISOString() }).eq("id", draft.id);
  if (error) {
    $("draftsStatus").textContent = `Não consegui salvar: ${error.message}`;
    buttons.forEach((b) => (b.disabled = false));
    return;
  }
  $("draftsStatus").textContent = extraMetrics.revision_requested
    ? "Nova versão solicitada. O Muse refaz e coloca aqui de novo."
    : status === "approved"
      ? "Aprovado. O Muse só posta depois desta autorização."
      : "Recusado. O Muse não posta e pode propor outra versão.";
  loadDrafts();
}

async function deleteDraft(draft, buttons) {
  if (!confirm(`Excluir a proposta “${draft.title || "Publicação"}”? As fotos originais continuam no Prisma.`)) return;
  buttons.forEach((b) => (b.disabled = true));
  const paths = draft.metrics?.edited_slide_paths || [];
  if (paths.length) await sb.storage.from("fotos").remove(paths);
  const { error } = await sb.from("instagram_drafts").delete().eq("id", draft.id);
  if (error) {
    $("draftsStatus").textContent = `Não consegui excluir: ${error.message}`;
    buttons.forEach((b) => (b.disabled = false));
    return;
  }
  $("draftsStatus").textContent = "Proposta excluída.";
  loadDrafts();
}
function isUrgentDraft(draft) {
  return draft.metrics?.urgent === true || draft.metrics?.priority === "urgent" || (draft.title || "").startsWith("⚡");
}
function draftCard(draft, photoMap) {
  const card = document.createElement("article");
  card.className = `draft${isUrgentDraft(draft) ? " urgent" : ""}`;
  const top = document.createElement("div"); top.className = "draft-top";
  const head = document.createElement("div");
  const title = document.createElement("h3");
  title.textContent = draft.title || FORMAT_LABEL[draft.format] || "Publicação";
  const meta = document.createElement("p"); meta.className = "draft-meta";
  meta.textContent = `${FORMAT_LABEL[draft.format] || draft.format} · ${fmtWhen(draft.scheduled_for)}${draft.metrics?.location ? ` · ${draft.metrics.location}` : ""}`;
  head.append(title, meta);
  const pill = document.createElement("span");
  pill.className = `pill ${draft.status}`;
  pill.textContent = isUrgentDraft(draft) && draft.status === "proposed"
    ? "⚡ Urgente" : (STATUS_LABEL[draft.status] || draft.status);
  if (isUrgentDraft(draft) && draft.status === "proposed") pill.classList.add("urgent");
  top.append(head, pill);
  card.append(top);

  const editedPaths = draft.metrics?.edited_slide_paths || [];
  const label = document.createElement("p"); label.className = "draft-meta draft-slides-label";
  label.textContent = editedPaths.length
    ? `Slides editados (${editedPaths.length}) — arrasta para ver como vai postar`
    : "Fotos originais (slides editados ainda não anexados)";
  card.append(label);
  const strip = document.createElement("div");
  strip.className = editedPaths.length ? "draft-photos edited" : "draft-photos";
  const addSlide = (path, alt) => {
    const img = document.createElement("img");
    img.alt = alt; img.loading = "lazy"; strip.append(img);
    if (path) sb.storage.from("fotos").createSignedUrl(path, 3600)
      .then(({ data }) => { if (data?.signedUrl) img.src = data.signedUrl; });
  };
  if (editedPaths.length) editedPaths.forEach((path, i) => addSlide(path, `slide editado ${i + 1}`));
  else for (const id of draft.photo_ids || []) {
    const photo = photoMap.get(id);
    addSlide(photo?.storage_path || photo?.thumb_path, photo?.original_name || "foto da proposta");
  }
  if (strip.children.length) card.append(strip);

  if (draft.caption) {
    const cap = document.createElement("p"); cap.className = "draft-caption";
    cap.textContent = draft.caption; card.append(cap);
  }
  if (draft.hashtags?.length) {
    const tags = document.createElement("p"); tags.className = "draft-tags";
    tags.textContent = draft.hashtags.map((t) => t.startsWith("#") ? t : `#${t}`).join(" ");
    card.append(tags);
  }
  if (draft.published_url) {
    const link = document.createElement("p");
    const a = document.createElement("a");
    a.href = draft.published_url; a.target = "_blank"; a.rel = "noopener";
    a.textContent = "Ver publicação no Instagram"; a.style.color = "#7dd3fc";
    link.append(a); card.append(link);
  }
  if (draft.metrics?.decision_note) {
    const note = document.createElement("p"); note.className = "draft-meta";
    note.textContent = `Sua observação: ${draft.metrics.decision_note}`;
    card.append(note);
  }
  if (draft.metrics?.revision_requested) {
    const rev = document.createElement("p"); rev.className = "draft-meta";
    rev.textContent = "🔄 Nova versão solicitada — aguardando o Muse refazer.";
    card.append(rev);
  }
  const note = document.createElement("input");
  note.placeholder = "Observação (ex.: sem tag no topo, troca a 2ª foto)";
  const actions = document.createElement("div"); actions.className = "draft-actions";
  const buttons = [];
  if (draft.status === "proposed") {
    const approve = document.createElement("button");
    approve.className = "approve"; approve.textContent = "Aprovar publicação";
    const revise = document.createElement("button");
    revise.className = "revise"; revise.textContent = "Solicitar nova versão";
    const reject = document.createElement("button");
    reject.className = "reject"; reject.textContent = "Recusar";
    buttons.push(approve, revise, reject);
    approve.onclick = () => decideDraft(draft, "approved", note.value.trim(), buttons);
    revise.onclick = () => decideDraft(draft, "rejected", note.value.trim(), buttons,
      { revision_requested: true, revision_requested_at: new Date().toISOString() });
    reject.onclick = () => decideDraft(draft, "rejected", note.value.trim(), buttons);
    actions.append(approve, revise, reject);
  } else if (draft.status !== "published") {
    const revise = document.createElement("button");
    revise.className = "revise"; revise.textContent = "Solicitar nova versão";
    buttons.push(revise);
    revise.onclick = () => decideDraft(draft, "rejected", note.value.trim(), buttons,
      { revision_requested: true, revision_requested_at: new Date().toISOString() });
    actions.append(revise);
  }
  const del = document.createElement("button");
  del.className = "reject"; del.textContent = "Excluir proposta";
  buttons.push(del);
  del.onclick = () => deleteDraft(draft, buttons);
  actions.append(del);
  card.append(note, actions);
  return card;
}

async function loadDrafts() {
  if (!sb) return;
  const { data, error } = await sb.from("instagram_drafts")
    .select("id,format,title,caption,hashtags,photo_ids,scheduled_for,status,published_url,metrics,created_at,updated_at")
    .order("created_at", { ascending: false }).limit(100);
  if (error) return ($("draftsStatus").textContent = `Erro ao carregar autorizações: ${error.message}`);
  const byPriority = (a, b) =>
    Number(isUrgentDraft(b)) - Number(isUrgentDraft(a)) ||
    new Date(a.scheduled_for || a.created_at) - new Date(b.scheduled_for || b.created_at);
  // Regra do Matheus (15/12/2026): card aprovado e já publicado some da
  // Agenda; proposta não aprovada vencida há mais de 24h também some da tela
  // (a exclusão definitiva é feita pela verificação automática do Muse).
  const now = Date.now();
  const expiredUnapproved = (d) => {
    if (d.status !== "proposed" && d.status !== "rejected") return false;
    const when = new Date(d.scheduled_for || "").getTime();
    return Number.isFinite(when) && now - when > 24 * 60 * 60 * 1000;
  };
  const visible = data.filter((d) => d.status !== "published" && !expiredUnapproved(d));
  const pending = visible.filter((d) => d.status === "proposed").sort(byPriority);
  const agenda = visible.filter((d) => d.status === "approved")
    .sort((a, b) => new Date(a.scheduled_for || a.created_at) - new Date(b.scheduled_for || b.created_at));
  const history = visible.filter((d) => d.status === "rejected");
  const badge = $("pendingBadge");
  badge.hidden = pending.length === 0;
  badge.textContent = pending.length;
  if (!$("draftsStatus").textContent.startsWith("Aprovado") && !$("draftsStatus").textContent.startsWith("Recusado")) {
    $("draftsStatus").textContent = pending.length
      ? `${pending.length} publicação(ões) esperando sua autorização.`
      : "Nenhuma publicação esperando autorização agora.";
  }
  const ids = [...new Set(visible.flatMap((d) => d.photo_ids || []))];
  const photoMap = new Map();
  if (ids.length) {
    const { data: photos } = await sb.from("photos")
      .select("id,thumb_path,storage_path,original_name").in("id", ids);
    for (const ph of photos || []) photoMap.set(ph.id, ph);
  }
  const pendingBox = $("draftsPending"); pendingBox.innerHTML = "";
  if (!pending.length) pendingBox.innerHTML = '<p class="empty">Quando o Muse propor uma publicação, ela aparece aqui para você aprovar ou recusar.</p>';
  for (const d of pending) pendingBox.append(draftCard(d, photoMap));
  const agendaBox = $("draftsAgenda"); agendaBox.innerHTML = "";
  if (!agenda.length) agendaBox.innerHTML = '<p class="empty">Nenhuma publicação aprovada aguardando horário. Aprove uma proposta acima e ela entra na agenda.</p>';
  for (const d of agenda) agendaBox.append(draftCard(d, photoMap));
  const historyBox = $("draftsHistory"); historyBox.innerHTML = "";
  if (!history.length) historyBox.innerHTML = '<p class="empty">Nada no histórico ainda.</p>';
  for (const d of history) historyBox.append(draftCard(d, photoMap));
}

$("refreshApp").onclick = async () => {
  const btn = $("refreshApp");
  btn.disabled = true;
  btn.textContent = "Atualizando…";
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((reg) => reg.unregister()));
    }
  } catch {}
  const url = new URL(location.href);
  url.searchParams.set("atualizado", Date.now().toString());
  location.replace(url.toString());
};

$("createAlbum").onclick = () => {
  const name = $("newAlbum").value.trim().replace(/\s+/g, " ");
  if (!name) {
    $("albumStatus").textContent = "Digite um nome para a pasta/álbum.";
    $("newAlbum").focus();
    return;
  }
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem("prisma-albums") || "[]"); } catch {}
  if (!saved.includes(name)) saved.push(name);
  try { localStorage.setItem("prisma-albums", JSON.stringify(saved)); } catch {}
  $("album").value = name;
  $("newAlbum").value = "";
  const select = $("albumFilter");
  if (![...select.options].some((o) => o.value === name)) {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    select.append(option);
  }
  select.value = name;
  renderGallery();
  $("albumStatus").textContent = `Pasta/álbum “${name}” criada. Agora escolha fotos ou envie uma pasta: elas entram nela.`;
  document.querySelector(".upload-options")?.scrollIntoView({ behavior: "smooth", block: "center" });
};
$("newAlbum").addEventListener("keydown", (event) => {
  if (event.key === "Enter") { event.preventDefault(); $("createAlbum").click(); }
});

// ---- Urgente em tempo real ----
async function startUrgentUpload(selected) {
  const files = [...selected].filter(isImage);
  if (!files.length) return ($("urgentStatus").textContent = "Escolha uma foto para enviar urgente.");
  const location = $("urgentLocation").value.trim();
  const context = $("urgentContext").value.trim();
  const format = $("urgentFormat").value;
  const deadlineMinutes = Number($("urgentDeadline").value || 0);
  const scheduled = new Date(Date.now() + deadlineMinutes * 60000);
  $("urgentStatus").textContent = "Enviando agora e marcando como urgente…";
  const ids = await startUpload(files, { meta: {
    urgent: true, album: "⚡ Urgente", location,
    description: `[URGENTE] ${context || "Foto em tempo real para edição e postagem rápida."}${location ? ` Local: ${location}.` : ""}`,
    tags: ["urgente", "tempo-real"],
  }});
  if (!ids.length) return ($("urgentStatus").textContent = "Não consegui enviar. Confira a fila na aba Fotos e tente de novo.");
  const { data: userData } = await sb.auth.getUser();
  const { error } = await sb.from("instagram_drafts").insert({
    owner_id: userData.user.id, format,
    title: `⚡ Urgente${location ? ` · ${location}` : ""}`,
    caption: context || "Foto em tempo real — Muse, edite e proponha a legenda final.",
    hashtags: [], photo_ids: ids.slice(0, 20),
    scheduled_for: scheduled.toISOString(), status: "proposed",
    metrics: { urgent: true, priority: "urgent", source: "prisma-urgent", needs_edit: true,
      location, context, requested_at: new Date().toISOString(), deadline_minutes: deadlineMinutes },
  });
  if (error) {
    $("urgentStatus").textContent = `Fotos enviadas e marcadas urgentes, mas a proposta não entrou na Agenda: ${error.message}`;
    return;
  }
  $("urgentStatus").textContent = "⚡ Enviado! Proposta urgente criada no topo da Agenda para aprovação rápida.";
  await loadDrafts();
  switchTab("autorizacoes");
}
bindFileInput("urgentCamera", (files) => {
  if (!files.length) return ($("urgentStatus").textContent = "Nenhuma foto chegou da câmera. Tente de novo.");
  $("urgentStatus").textContent = `${files.length} foto(s) recebida(s). Enviando urgente…`;
  startUrgentUpload(files);
});
bindFileInput("urgentFiles", (files) => {
  if (!files.length) return ($("urgentStatus").textContent = "Nenhuma foto chegou da galeria. Selecione e confirme com OK/Adicionar.");
  $("urgentStatus").textContent = `${files.length} foto(s) recebida(s). Enviando urgente…`;
  startUrgentUpload(files);
});
// Atualização quase em tempo real de propostas/agenda quando o app está aberto.
setInterval(() => { if (sb && !document.hidden && !$("app").hidden) loadDrafts(); }, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && sb && !$("app").hidden) loadDrafts(); });

window.addEventListener("error", (e) => {
  const el = $("summary");
  if (el && !$("app").hidden) el.textContent = `Erro no app: ${e.message || "inesperado"}. Toque em Atualizar Prisma e tente de novo.`;
});
window.addEventListener("unhandledrejection", (e) => {
  const el = $("summary");
  if (el && !$("app").hidden) el.textContent = `Erro no envio: ${e.reason?.message || e.reason || "inesperado"}. Tente de novo.`;
});

// ---- Notificações Web Push (igual Fynvault) ----
// Avisa no iPhone, mesmo com o app fechado: proposta pronta para
// aprovação, urgente editado, post agendado/publicado. No iPhone exige
// o Prisma instalado na tela de início (Safari → Compartilhar →
// Adicionar à Tela de Início) e permissão concedida pelo botão.
function urlBase64ToUint8Array(base64) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}
async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function refreshNotifyUI() {
  const card = $("notifySettings"), btn = $("toggleNotify"), status = $("notifyStatus");
  if (!card || !btn) return;
  if (!pushSupported()) {
    card.hidden = false;
    btn.disabled = true;
    status.textContent = "Instale na tela de início.";
    return;
  }
  if (Notification.permission === "denied") {
    card.hidden = false;
    btn.disabled = true;
    status.textContent = "Bloqueadas nos Ajustes.";
    return;
  }
  btn.disabled = false;
  const sub = await currentSubscription().catch(() => null);
  card.hidden = !!sub;
  btn.textContent = sub ? "Desativar" : "Ativar";
  status.textContent = sub ? "Ativadas" : "";
}
async function saveSubscription(sub) {
  const json = sub.toJSON();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error("entre na sua conta primeiro");
  const { error } = await sb.from("push_subscriptions").upsert({
    owner_id: user.id,
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
    user_agent: navigator.userAgent.slice(0, 500),
    updated_at: new Date().toISOString(),
  }, { onConflict: "endpoint" });
  if (error) throw new Error(error.message);
}
$("toggleNotify").onclick = async () => {
  const btn = $("toggleNotify"), status = $("notifyStatus");
  btn.disabled = true;
  try {
    const existing = await currentSubscription();
    if (existing) {
      await sb.from("push_subscriptions").delete().eq("endpoint", existing.endpoint);
      await existing.unsubscribe();
      status.textContent = "Desativadas";
    } else {
      if (!cfg.vapidPublicKey) throw new Error("chave de notificação não configurada");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("permissão não concedida");
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.vapidPublicKey),
      });
      await saveSubscription(sub);
      $("notifySettings").hidden = true;
      status.textContent = "Ativadas";
      reg.showNotification("Prisma", {
        body: "Avisos de propostas ativados.",
        icon: "icon-192.png", badge: "icon-192.png", tag: "prisma-teste",
      }).catch(() => {});
    }
  } catch (e) {
    status.textContent = "Não consegui ativar.";
  } finally {
    btn.disabled = false;
    refreshNotifyUI();
  }
};
// Ao abrir logado, renova a assinatura salva (endpoint pode mudar) e
// abre direto na Agenda quando vier de uma notificação (?tab=agenda).
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshNotifyUI(); });
setTimeout(async () => {
  refreshNotifyUI();
  try {
    const sub = await currentSubscription();
    if (sub && sb) await saveSubscription(sub);
  } catch {}
  if (queryParams.get("tab") === "agenda" && !$("app").hidden) switchTab("autorizacoes");
}, 1500);
