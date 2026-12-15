// Edge Function fotos-api — acesso do Muse às fotos do Matheus.
// Publicar como função "fotos-api" com verify_jwt DESLIGADO: a autenticação
// é o token próprio no header x-assistant-token, conferido pelo hash em
// assistant_photo_tokens. SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são
// injetados pela plataforma; service_role nunca sai do servidor.
import { createClient } from "jsr:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

async function sha256(text: string) {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const PHOTO_FIELDS =
  "id,storage_path,thumb_path,original_name,mime_type,size_bytes,width,height,taken_at,uploaded_at,description,suggested_caption,album,location_label,status,instagram_post_url,used_at";

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "POST") return json({ error: "método não permitido" }, 405);
  const token = req.headers.get("x-assistant-token") || "";
  if (token.length < 32) return json({ error: "token inválido" }, 401);
  const { data: tokenRow } = await supabase
    .from("assistant_photo_tokens")
    .select("owner_id")
    .eq("token_hash", await sha256(token))
    .is("revoked_at", null)
    .maybeSingle();
  if (!tokenRow) return json({ error: "token inválido" }, 401);
  const owner = tokenRow.owner_id;

  const url = new URL(req.url);
  const action = url.pathname.split("/").filter(Boolean).pop();
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));

  if (action === "list" || action === "search") {
    const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
    let query = supabase.from("photos").select(PHOTO_FIELDS).eq("owner_id", owner)
      .order("taken_at", { ascending: false, nullsFirst: false }).limit(limit);
    if (action === "search" && q) {
      // Escapa curingas do ilike e separadores do filtro PostgREST.
      const safe = q.replace(/[%_\\,()]/g, " ").trim();
      if (!safe) return json({ photos: [] });
      const { data: tagged } = await supabase.from("photo_tags")
        .select("photo_id").eq("owner_id", owner).ilike("tag", `%${safe}%`).limit(100);
      const ids = [...new Set((tagged || []).map((t) => t.photo_id))];
      const orParts = [
        `description.ilike.%${safe}%`,
        `album.ilike.%${safe}%`,
        `original_name.ilike.%${safe}%`,
        `location_label.ilike.%${safe}%`,
      ];
      if (ids.length) orParts.push(`id.in.(${ids.join(",")})`);
      query = query.or(orParts.join(","));
    }
    const { data, error } = await query;
    if (error) return json({ error: error.message }, 500);
    const ids = data.map((photo: any) => photo.id);
    const { data: tagRows } = ids.length
      ? await supabase.from("photo_tags").select("photo_id,tag").eq("owner_id", owner).in("photo_id", ids)
      : { data: [] };
    const tagsByPhoto = new Map<string, string[]>();
    for (const row of tagRows || []) tagsByPhoto.set(row.photo_id, [...(tagsByPhoto.get(row.photo_id) || []), row.tag]);
    let photos = data.map((photo: any) => ({ ...photo, tags: tagsByPhoto.get(photo.id) || [],
      urgent: (tagsByPhoto.get(photo.id) || []).includes("urgente") ||
        String(photo.album || "").includes("Urgente") || String(photo.description || "").startsWith("[URGENTE]") }));
    if (url.searchParams.get("urgent") === "1" || q.toLowerCase() === "urgente") photos = photos.filter((photo: any) => photo.urgent);
    photos.sort((a: any, b: any) => Number(b.urgent) - Number(a.urgent) ||
      String(b.uploaded_at || "").localeCompare(String(a.uploaded_at || "")));
    await supabase.from("assistant_photo_audit")
      .insert({ owner_id: owner, action, detail: { q: action === "search" ? q : "", urgent: url.searchParams.get("urgent") === "1", count: photos.length } });
    return json({ photos });
  }

  if (action === "download") {
    const id = url.searchParams.get("id") || "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "id inválido" }, 400);
    const { data: photo } = await supabase.from("photos").select(PHOTO_FIELDS)
      .eq("owner_id", owner).eq("id", id).maybeSingle();
    if (!photo) return json({ error: "foto não encontrada" }, 404);
    const { data, error } = await supabase.storage.from("fotos")
      .createSignedUrl(photo.storage_path, 300);
    if (error) return json({ error: error.message }, 500);
    await supabase.from("assistant_photo_audit")
      .insert({ owner_id: owner, action, detail: { id } });
    return json({ photo, signed_url: data.signedUrl, expires_in: 300 });
  }


  // Propostas de publicação: Muse cria/lista; aprovação só no app pelo dono.
  // Nunca publica automaticamente.
  if (action === "drafts" && req.method === "GET") {
    const status = url.searchParams.get("status") || "";
    let query = supabase.from("instagram_drafts")
      .select("id,format,title,caption,hashtags,photo_ids,scheduled_for,status,published_url,metrics,created_at,updated_at")
      .eq("owner_id", owner).order("created_at", { ascending: false }).limit(limit);
    if (["proposed","approved","rejected","published"].includes(status)) query = query.eq("status", status);
    const { data: rows, error } = await query;
    const priority = url.searchParams.get("priority") || "";
    const isUrgent = (d: any) => d.metrics?.urgent === true || d.metrics?.priority === "urgent" || String(d.title || "").startsWith("⚡");
    let data = rows || [];
    if (priority === "urgent") data = data.filter(isUrgent);
    data = [...data].sort((a: any, b: any) => Number(isUrgent(b)) - Number(isUrgent(a)) ||
      String(a.scheduled_for || a.created_at).localeCompare(String(b.scheduled_for || b.created_at)));
    if (error) return json({ error: error.message }, 500);
    await supabase.from("assistant_photo_audit")
      .insert({ owner_id: owner, action: "drafts_list", detail: { status, count: data.length } });
    return json({ drafts: data });
  }
  if (action === "drafts" && req.method === "POST") {
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }
    const format = String(body.format || "");
    if (!["carousel","reel","story","single"].includes(format)) return json({ error: "format inválido" }, 400);
    const photoIds = Array.isArray(body.photo_ids) ? body.photo_ids.map(String) : [];
    if (!photoIds.length || photoIds.length > 20 || photoIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id)))
      return json({ error: "photo_ids inválidos" }, 400);
    const { data: owned } = await supabase.from("photos").select("id")
      .eq("owner_id", owner).in("id", photoIds);
    if (!owned || owned.length !== new Set(photoIds).size)
      return json({ error: "alguma foto não pertence ao dono" }, 400);
    const hashtags = Array.isArray(body.hashtags)
      ? body.hashtags.map((t) => String(t).replace(/^#/, "").slice(0, 60)).filter(Boolean).slice(0, 30) : [];
    const urgent = body.urgent === true || body.priority === "urgent";
    const scheduled = body.scheduled_for ? new Date(String(body.scheduled_for)) : (urgent ? new Date() : null);
    if (scheduled && isNaN(scheduled.getTime())) return json({ error: "scheduled_for inválido" }, 400);
    const { data, error } = await supabase.from("instagram_drafts").insert({
      owner_id: owner, format,
      title: body.title ? String(body.title).slice(0, 160) : (urgent ? "⚡ Urgente" : null),
      caption: body.caption ? String(body.caption).slice(0, 2200) : null,
      hashtags, photo_ids: photoIds,
      scheduled_for: scheduled ? scheduled.toISOString() : null,
      status: "proposed",
      metrics: { ...(typeof body.metrics === "object" && body.metrics ? body.metrics : {}),
        urgent, priority: urgent ? "urgent" : String(body.priority || "normal"),
        location: body.location ? String(body.location).slice(0, 160) : undefined,
        context: body.context ? String(body.context).slice(0, 500) : undefined,
        needs_edit: body.needs_edit === true || urgent },
    }).select("id,format,title,caption,hashtags,photo_ids,scheduled_for,status,metrics,created_at").single();
    if (error) return json({ error: error.message }, 500);
    await supabase.from("assistant_photo_audit")
      .insert({ owner_id: owner, action: "draft_create", detail: { id: data.id, format, urgent } });
    return json({ draft: data }, 201);
  }


  // Slides editados do draft: Muse sobe as imagens finais (base64) para o
  // bucket privado e a Agenda mostra os slides, não só as originais.
  if (action === "draft-slides" && req.method === "POST") {
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }
    const draftId = String(body.draft_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(draftId)) return json({ error: "draft_id inválido" }, 400);
    const slides = Array.isArray(body.slides) ? body.slides.map(String) : [];
    if (!slides.length || slides.length > 20) return json({ error: "slides inválidos" }, 400);
    const { data: draft } = await supabase.from("instagram_drafts")
      .select("id,metrics").eq("owner_id", owner).eq("id", draftId).maybeSingle();
    if (!draft) return json({ error: "draft não encontrado" }, 404);
    const paths: string[] = [];
    for (let i = 0; i < slides.length; i++) {
      const b64 = slides[i].replace(/^data:image\/jpe?g;base64,/, "");
      if (b64.length > 4000000) return json({ error: "slide grande demais" }, 400);
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const path = `${owner}/editados/${draftId}/${String(i + 1).padStart(2, "0")}.jpg`;
      const { error } = await supabase.storage.from("fotos")
        .upload(path, bytes, { contentType: "image/jpeg", upsert: true });
      if (error) return json({ error: error.message }, 500);
      paths.push(path);
    }
    const metrics = { ...(draft.metrics || {}), edited_slide_paths: paths,
      edited_at: new Date().toISOString(), needs_edit: false };
    const { error } = await supabase.from("instagram_drafts")
      .update({ metrics, updated_at: new Date().toISOString() })
      .eq("owner_id", owner).eq("id", draftId);
    if (error) return json({ error: error.message }, 500);
    await supabase.from("assistant_photo_audit")
      .insert({ owner_id: owner, action: "draft_slides", detail: { id: draftId, count: paths.length } });
    return json({ draft_id: draftId, edited_slide_paths: paths });
  }
  if (action === "draft-delete" && req.method === "POST") {
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }
    const draftId = String(body.draft_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(draftId)) return json({ error: "draft_id inválido" }, 400);
    const { data: draft } = await supabase.from("instagram_drafts")
      .select("id,metrics").eq("owner_id", owner).eq("id", draftId).maybeSingle();
    if (!draft) return json({ error: "draft não encontrado" }, 404);
    const paths = draft.metrics?.edited_slide_paths || [];
    if (paths.length) await supabase.storage.from("fotos").remove(paths);
    const { error } = await supabase.from("instagram_drafts")
      .delete().eq("owner_id", owner).eq("id", draftId);
    if (error) return json({ error: error.message }, 500);
    return json({ deleted: draftId });
  }

  // Assinaturas Web Push (notificações igual Fynvault): o conector lista
  // para enviar e remove as vencidas (404/410 do serviço push).
  if (action === "push-subscriptions" && req.method === "GET") {
    const { data, error } = await supabase.from("push_subscriptions")
      .select("endpoint,p256dh,auth,updated_at").eq("owner_id", owner)
      .order("updated_at", { ascending: false }).limit(20);
    if (error) return json({ error: error.message }, 500);
    return json({ subscriptions: data });
  }
  if (action === "push-subscriptions" && req.method === "POST") {
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }
    const endpoint = String(body.delete_endpoint || "");
    if (!endpoint) return json({ error: "delete_endpoint obrigatório" }, 400);
    const { error } = await supabase.from("push_subscriptions")
      .delete().eq("owner_id", owner).eq("endpoint", endpoint);
    if (error) return json({ error: error.message }, 500);
    return json({ deleted: true });
  }

  return json({ error: "ação desconhecida" }, 400);
});
