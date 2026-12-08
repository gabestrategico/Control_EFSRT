// Panel Control EFSRT - datos y permisos en Supabase (funciones public.efsrt_*), ver supabase/1_schema.sql
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const norm = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const ASES = ["Tributaria", "Finanzas Aplicadas", "Mapeo de Procesos", "Mejora de Procesos", "Estrategias de Marketing Digital", "Evaluación de Créditos"];
const ERR = { archivo_invalido: "Archivo no válido. Sube un PDF o Word (máx. 15 MB).", enlace_invalido: "Escribe un enlace que empiece con https://", tiene_mypes: "Este docente tiene MYPE asignadas. Elimínalas primero en la pestaña Registros.", dni_no_registrado: "DNI no registrado. Pide a tu monitor que te agregue.", dni_invalido: "Escribe tu DNI.", demasiados_intentos: "Demasiados intentos. Espera unos minutos.", sin_permiso: "No tienes permiso para esa acción." };

// ---------- Conexión ----------
let token = localStorage.getItem("efsrt_token") || ""; if (!/^[0-9a-f-]{36}$/i.test(token)) { token = ""; localStorage.removeItem("efsrt_token"); }
let DB = { docentes: [], secciones: [], monitores: [], mypes: [], extra: {}, role: "", me: "" };

async function rpc(fn, args = {}) {
  if (!CONFIG.key || CONFIG.key.startsWith("PEGA")) throw new Error("Falta la clave publicable en config.js");
  const res = await fetch(`${CONFIG.url}/rest/v1/rpc/${fn}`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: CONFIG.key },
    body: JSON.stringify(args)
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    if (/sesion_invalida/.test(body?.message || "")) { const e = new Error("Sesión vencida"); e.expired = true; throw e; }
    throw new Error(ERR[(body?.message || "").trim()] || body?.message || "Error de conexión");
  }
  return body;
}
// Cada cambio en los datos pide (con una pequeña espera) actualizar las hojas de Google de BBDD y REPORTE
const MUT = new Set(["efsrt_save_mype", "efsrt_del_mype", "efsrt_asignar", "efsrt_save_trabajo", "efsrt_save_mejores", "efsrt_save_doc", "efsrt_save_sec", "efsrt_del_doc", "efsrt_add_estudiante", "efsrt_upd_estudiante"]);
let syncT;
function pedirSync() {
  if (!CONFIG.driveUrl) return;
  clearTimeout(syncT);
  syncT = setTimeout(() => fetch(CONFIG.driveUrl, { method: "POST", body: JSON.stringify({ accion: "sync", token }) }).catch(() => {}), 3000);
}
const call = async (fn, args = {}) => { const r = await rpc(fn, { p_token: token, ...args }); if (MUT.has(fn)) pedirSync(); return r; };
// Un solo mejor trabajo por sección: se reemplaza al subir uno nuevo y se borra del Drive al quitarlo o al retirar la MYPE
const trabajoActual = sec => trabajoUrl(DB.extra[sec]) || (DB.mypes.find(m => m.sec === sec && safeUrl(m.link)) || {}).link || "";
async function borrarArchivo(sec, url) {
  if (!CONFIG.driveUrl || !url) return;
  try { await fetch(CONFIG.driveUrl, { method: "POST", body: JSON.stringify({ accion: "borrar", token, sec, url }) }); } catch (e) {}
}
async function quitarMype(id) {
  const m = DB.mypes.find(x => x.id === id); if (!m) return;
  const url = trabajoActual(m.sec), otros = DB.mypes.filter(x => x.sec === m.sec && x.id !== id);
  const quitaArchivo = url && (!otros.length || m.link === url);
  if (quitaArchivo) await borrarArchivo(m.sec, url);
  await call("efsrt_del_mype", { p_id: id });
  if (quitaArchivo) await call("efsrt_save_trabajo", { p_sec: m.sec, p_tipo: "quitar" });
  // sin MYPE en la sección, tampoco quedan mejores estudiantes / grupo / título del trabajo
  if (!otros.length) await call("efsrt_save_mejores", { p_sec: m.sec, p_est: [], p_grupo: "", p_trab: "" });
}
const cleanSede = s => { const x = String(s || "").trim().toUpperCase().replace(/^CRT[-\s]*/, ""); return x === "VIR" ? "VIRTUAL" : x; };
// Mayúsculas en nombres: si viene todo en minúscula/MAYÚSCULA lo pasa a Formato Título; si no, solo pone mayúscula inicial a cada palabra
const CONN = new Set(["de", "del", "la", "las", "los", "y", "e", "el", "en", "al"]);
function tc(s) {
  s = String(s ?? "").trim(); if (!s) return s;
  const full = s === s.toLowerCase() || s === s.toUpperCase();
  return s.split(/(\s+)/).map((w, i) => { if (!w.trim()) return w; const l = w.toLowerCase();
    if (full) return i && CONN.has(l) ? l : l.replace(/(^|[("'-])([a-záéíóúüñ])/g, (_, a, b) => a + b.toUpperCase());
    return w[0] === w[0].toLowerCase() && w[0] !== w[0].toUpperCase() && !(i && CONN.has(l)) ? w[0].toUpperCase() + w.slice(1) : w; }).join("");
}
async function refresh() { DB = await call("efsrt_data"); DB.secciones.forEach(s => { s.sede = cleanSede(s.sede); });
  DB.docentes.forEach(d => d.name = tc(d.name)); (DB.monitores || []).forEach(m => m.name = tc(m.name));
  (DB.empresas || []).forEach(e => e.nombre = tc(e.nombre));
  DB.mypes.forEach(m => { m.mype = tc(m.mype); m.empresario = tc(m.empresario); (m.integ || []).forEach(i => i.nombre = tc(i.nombre)); }); }

const getDocs = () => DB.docentes, getSecs = () => DB.secciones, getMons = () => DB.monitores;
const docByKey = k => DB.docentes.find(d => d.key === k);
const safeUrl = u => /^https?:\/\//i.test(u || "") ? u : "";
const trabajoUrl = x => !x?.tipo ? "" : x.tipo === "archivo" ? `${CONFIG.url}/storage/v1/object/public/efsrt-trabajos/${x.ref}` : safeUrl(x.ref);
const MIME = { pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };

// ---------- Utilidades ----------
function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("show"); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove("show"), 2800); }
function download(name, rows) {
  const q = s => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + rows.map(r => r.map(q).join(",")).join("\n")], { type: "text/csv" }));
  a.download = name; a.click();
}
// Excel: archivo .xls (tabla HTML UTF-8) que Excel y Google Sheets abren directamente
function downloadXls(name, rows) {
  const t = rows.map((r, i) => `<tr>${r.map(c => `<${i ? "td" : "th"}>${esc(String(c ?? ""))}</${i ? "td" : "th"}>`).join("")}</tr>`).join("");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([`<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body><table border="1">${t}</table></body></html>`], { type: "application/vnd.ms-excel" }));
  a.download = name.replace(/\.csv$/i, "") + ".xls"; a.click();
}
function hl(s, t) {
  let h = esc(s);
  t.forEach(x => { if (x) h = h.replace(new RegExp("(" + x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "gi"), "<mark>$1</mark>"); });
  return h;
}
function fail(e) { if (e.expired) { toast("Tu sesión venció, ingresa de nuevo."); return logout(true); } toast(e.message); }
function modal(title, body, onSave, okText = "Guardar") {
  const ov = document.createElement("div"); ov.className = "ov";
  ov.innerHTML = `<form class="modal"><h2>${esc(title)}</h2>${body}<div class="acts"><button type="button" class="btn" data-x>Cancelar</button><button class="btn primary">${okText}</button></div></form>`;
  document.body.appendChild(ov);
  const close = () => ov.remove();
  ov.querySelector("[data-x]").onclick = close;
  ov.onmousedown = e => { if (e.target === ov) close(); };
  ov.querySelector("form").onsubmit = async e => {
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true;
    try { if ((await onSave(new FormData(e.target), ov)) !== false) close(); } catch (x) { fail(x); }
    btn.disabled = false;
  };
  return ov;
}
const inp = (label, name, v = "", opts = "") => `<label class="field ${opts.includes("full") ? "full" : ""}">${label}<input name="${name}" value="${esc(v)}" ${opts}></label>`;

const S = { tab: "docs", q: "", field: "all", sede: "", turno: "", mon: "", sel: new Set(), rq: "" };

// ---------- Login ----------
function renderLogin(err = "") {
  $("#app").innerHTML = `<div class="login"><div class="panel">
    <div class="brand" style="margin-bottom:6px"><span class="logo">E</span><div><h1>Control EFSRT</h1><p>Ingreso con DNI</p></div></div>
    <form id="lf"><input id="dni" inputmode="numeric" maxlength="12" placeholder="DNI" autocomplete="off" autofocus>
    <p class="err" id="err">${esc(err)}</p><button class="btn primary">Ingresar</button></form>
    <p class="note">Tu sesión se guarda en este navegador hasta que pulses "Salir".</p></div></div>`;
  $("#lf").onsubmit = async e => {
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true;
    try {
      const dni = $("#dni").value;
      let r = await rpc("efsrt_login", { p_dni: dni });
      if (r.error) { $("#err").textContent = ERR[r.error] || r.error; btn.disabled = false; return; }
      if (r.opciones) {
        $("#app").innerHTML = `<div class="login"><div class="panel"><div class="brand" style="margin-bottom:10px"><span class="logo">E</span><div><h1>Hola, ${esc(r.name)}</h1><p>${esc(r.rol || "")} y docente</p></div></div>
          <p class="note" style="margin:0 0 12px">¿Cómo quieres ingresar?</p>
          <button class="btn primary" id="m-doc" style="width:100%;margin-bottom:8px">Ingresar como docente (solo mis secciones)</button>
          <button class="btn" id="m-adm" style="width:100%">Acceso total</button><p class="err" id="err"></p></div></div>`;
        const ir = async modo => {
          try {
            const q = await rpc("efsrt_login", { p_dni: dni, p_modo: modo });
            if (q.error) { $("#err").textContent = ERR[q.error] || q.error; return; }
            token = q.token; localStorage.setItem("efsrt_token", token); boot();
          } catch (x) { $("#err").textContent = x.message; }
        };
        $("#m-doc").onclick = () => ir("doc"); $("#m-adm").onclick = () => ir("admin");
        return;
      }
      token = r.token; localStorage.setItem("efsrt_token", token); boot();
    } catch (x) { $("#err").textContent = x.message; btn.disabled = false; }
  };
}
async function logout(silent) {
  if (token && !silent) { try { await rpc("efsrt_logout", { p_token: token }); } catch {} }
  token = ""; localStorage.removeItem("efsrt_token"); S.sel.clear(); renderLogin();
}

function shell(name, role, inner) {
  $("#app").innerHTML = `<header class="topbar"><div class="brand"><span class="logo">E</span><div><h1>Control EFSRT</h1><p>Panel de docentes</p></div></div>
    <div class="who"><div><b>${esc(name)}</b><small>${esc(role)}</small></div><button class="btn sm" id="qrBtn" title="Ver el código QR y compartir el enlace">📲 Compartir</button><button class="btn sm" id="guiaBtn" title="Te va diciendo qué hacer en cada paso">🧭 Modo guiado</button><button class="btn" id="out">Salir</button></div></header>
    <main class="wrap">${inner}</main><div class="bar" id="bar" hidden></div>`;
  $("#out").onclick = () => logout();
  rpc("efsrt_dual", { p_token: token }).then(o => {
    const out = $("#out"); if (!o || !out || $("#vistaBtn")) return;
    const b = document.createElement("button"); b.className = "btn sm"; b.id = "vistaBtn";
    b.textContent = o === "doc" ? "Ver como docente" : "Acceso total";
    b.onclick = async () => {
      b.disabled = true;
      try { const r = await rpc("efsrt_cambiar_vista", { p_token: token }); if (r.error) throw new Error(r.error);
        token = r.token; localStorage.setItem("efsrt_token", token); S.tab = "docs"; S.sel.clear(); boot(); }
      catch (x) { b.disabled = false; alert(x.message); }
    };
    out.before(b);
  }).catch(() => {});
}

async function boot() {
  if (!token) return renderLogin();
  $("#app").innerHTML = `<div class="login"><div class="panel empty">Cargando…</div></div>`;
  try { await refresh(); } catch (e) { if (e.expired) return logout(true); $("#app").innerHTML = `<div class="login"><div class="panel empty">${esc(e.message)}<br><br><button class="btn" onclick="boot()">Reintentar</button></div></div>`; return; }
  render();
}
function render() {
  if (DB.role === "admin") { const m = DB.monitores.find(x => x.id === DB.me); return renderAdmin(m || { name: "PTC", rol: "PTC" }); }
  const d = docByKey(DB.me); renderDoc(d || { key: DB.me, name: "Docente", correo: "", tel: "" });
}
async function reload() { try { await refresh(); render(); document.dispatchEvent(new Event("efsrt-recargado")); } catch (e) { fail(e); } }

// ---------- Vista monitor / PTC ----------
function renderAdmin(me) {
  const tabs = [["docs", "Docentes"], ["regs", `Registros (${DB.mypes.length})`], ["ests", "Estudiantes"], ["mons", "PTC"]];
  shell(me.name, me.rol, `<div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${S.tab === k ? "on" : ""}" data-tab="${k}">${l}</button>`).join("")}</div><div id="body"></div>`);
  document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { S.tab = b.dataset.tab; S.sel.clear(); renderAdmin(me); });
  ({ docs: tabDocs, regs: tabRegs, ests: tabEsts, mons: tabMons })[S.tab]();
}

function docRows() {
  const secs = getSecs();
  return getDocs().map(d => {
    const ss = secs.filter(s => s.doc === d.key);
    const mon = ss.map(s => s.ptc || s.monitor).find(Boolean) || "";
    return { d, ss, mon, hay: norm([d.name, d.correo, d.dni, d.key, ...ss.flatMap(s => [s.nrc, s.seccion])].join(" ")), byF: {
      nrc: norm(ss.map(s => s.nrc).join(" ")), docente: norm(d.name + " " + d.key), seccion: norm(ss.map(s => s.seccion).join(" ")) } };
  }).sort((a, b) => a.d.name.localeCompare(b.d.name));
}

function tabDocs() {
  const all = docRows();
  const uniq = k => [...new Set(getSecs().map(s => s[k]).filter(Boolean))].sort();
  const opt = (arr, label, cur) => `<option value="">${label}</option>` + arr.map(x => `<option ${x === cur ? "selected" : ""}>${esc(x)}</option>`).join("");
  $("#body").innerHTML = `<div class="panel">
    <div class="searchbox"><input id="q" type="search" placeholder="Busca por NRC, nombre, apellido o sección…" value="${esc(S.q)}" autocomplete="off"></div>
    <div class="chips" id="chips">${[["all", "Todo"], ["nrc", "NRC"], ["docente", "Docente"], ["seccion", "Sección"]].map(([k, l]) => `<button class="chip ${S.field === k ? "on" : ""}" data-f="${k}">${l}</button>`).join("")}
      <select id="fSede">${opt(uniq("sede"), "Sede", S.sede)}</select></div>
    <div class="toolbar"><label class="check"><input type="checkbox" id="all"> Seleccionar todo</label><span class="count" id="count"></span><button class="btn sm primary" id="addDoc">+ Docente</button></div>
    <ul class="list" id="list"></ul></div>`;
  const paint = () => {
    const t = norm(S.q).split(/\s+/).filter(Boolean);
    const f = all.filter(r => t.every(x => (S.field === "all" ? r.hay : r.byF[S.field]).includes(x))
      && (!S.sede || r.ss.some(s => s.sede === S.sede)));
    $("#count").textContent = `${f.length} docente(s)`;
    $("#list").innerHTML = f.length ? f.slice(0, 150).map(r => `<li class="card ${S.sel.has(r.d.key) ? "sel" : ""}" data-k="${esc(r.d.key)}">
      <input type="checkbox" ${S.sel.has(r.d.key) ? "checked" : ""}>
      <div class="main"><div class="name">${hl(r.d.name, t)}</div>
        <div class="meta">${r.d.correo ? `<a href="mailto:${esc(r.d.correo)}">${hl(r.d.correo, t)}</a>` : `<span class="tag warn">Sin correo</span>`}
          ${r.d.tel ? `<span>${esc(r.d.tel)}</span>` : ""}${r.d.dni ? `<span>DNI ${hl(r.d.dni, t)}</span>` : `<span class="tag warn">Sin DNI</span>`}</div>
        <div class="meta">${r.ss.map(s => { const a = safeUrl(s.aula), x = `NRC ${hl(s.nrc, t)} - ${hl(s.seccion, t)}`; return a ? `<a class="tag" href="${esc(a)}" target="_blank" rel="noopener" title="Ir a la sección">${x} ↗</a>` : `<span class="tag">${x}</span>`; }).join("") ||`<span class="tag warn">Sin secciones</span>`}${r.ss.filter(s => (DB.nEst || {})[s.id]).map(s => `<button type="button" class="tag ok" data-est="${esc(s.id)}" style="cursor:pointer" title="Estudiantes de la sección">${esc(s.nrc)}: ${DB.nEst[s.id]} estudiantes</button>`).join("")}${r.ss.map(s => trabajoUrl(DB.extra[s.id])).filter(Boolean).map(u => `<a class="tag mp" href="${esc(u)}" target="_blank" rel="noopener">Mejor trabajo ↗</a>`).join("")}</div>
        ${DB.mypes.some(m => m.doc === r.d.key) ? `<div class="meta">${DB.mypes.filter(m => m.doc === r.d.key).map(m => `<span class="tag mp">MYPE: ${esc(m.mype)}</span>`).join("")}</div>` : ""}</div>
      <div style="display:flex;flex-direction:column;gap:6px"><button class="btn sm" data-edit>Editar</button><button class="btn sm danger" data-del>Eliminar</button></div></li>`).join("") : `<li class="empty">Sin resultados</li>`;
    const shown = f.slice(0, 150); $("#all").checked = shown.length > 0 && shown.every(r => S.sel.has(r.d.key)); paint.f = shown; bar();
  };
  const bar = () => {
    const b = $("#bar"), n = S.sel.size; b.hidden = !n;
    b.innerHTML = `<span><span class="badge">${n}</span> seleccionados</span><button class="btn primary" id="asg">Asignar MYPE</button><button class="btn ghost" id="rs">Vaciar</button>`;
    $("#asg").onclick = () => asignarMype(all.filter(r => S.sel.has(r.d.key)));
    $("#rs").onclick = () => { S.sel.clear(); paint(); };
  };
  $("#q").oninput = e => { S.q = e.target.value; paint(); };
  $("#chips").onclick = e => { const b = e.target.closest(".chip[data-f]"); if (b) { S.field = b.dataset.f; document.querySelectorAll(".chip[data-f]").forEach(x => x.classList.toggle("on", x === b)); paint(); } };
  $("#fSede").onchange = e => { S.sede = e.target.value; paint(); };
  $("#all").onchange = e => { paint.f.forEach(r => e.target.checked ? S.sel.add(r.d.key) : S.sel.delete(r.d.key)); paint(); };
  $("#addDoc").onclick = () => editDoc(null);
  $("#list").onclick = e => {
    const li = e.target.closest("li[data-k]"); if (!li || e.target.closest("a")) return;
    const k = li.dataset.k;
    if (e.target.closest("[data-del]")) return delDoc(docByKey(k));
    if (e.target.closest("[data-edit]")) return editDoc(docByKey(k));
    const on = e.target.matches("input") ? e.target.checked : !S.sel.has(k);
    on ? S.sel.add(k) : S.sel.delete(k); li.classList.toggle("sel", on); li.querySelector("input").checked = on; bar();
  };
  paint();
}

// Asignar MYPE a los docentes seleccionados: 1) asesoría  2) buscar y marcar una o varias MYPE  3) datos editables
function asignarMype(sel) {
  const emp = DB.empresas || [];
  const used = new Set(DB.mypes.map(m => m.ruc));
  const blocks = sel.map((r, i) => `<div class="sec" style="padding:12px" data-b="${i}"><b>${esc(r.d.name)}</b>${r.ss.length ? `<div class="grid" style="margin-top:8px">
      <label class="field">Sección<select name="sec${i}">${r.ss.map(s => `<option value="${esc(s.id)}">NRC ${esc(s.nrc)} - ${esc(s.seccion)}</option>`).join("")}</select></label>
      <label class="field">1. Tipo de asesoría<select name="ase${i}" data-ase="${i}"><option value="">- Elige -</option>${ASES.map(a => `<option>${esc(a)}</option>`).join("")}</select></label>
      <div class="field full">2. MYPE (puedes elegir varias)
        <input type="search" data-q="${i}" placeholder="Escribe una letra o nombre para filtrar…" disabled autocomplete="off">
        <div class="pick" data-list="${i}"><span class="sub" style="margin:6px">Primero elige la asesoría</span></div></div>
      <div class="full" id="cards${i}" style="grid-column:1/-1"></div>
      <div class="full" style="grid-column:1/-1"><button type="button" class="btn sm" data-new="${i}" disabled>+ Nueva MYPE (no está en la lista)</button></div></div>`
    : `<p class="sub" style="margin:6px 0 0">Este docente no tiene secciones. Agrégale una con "Editar".</p>`}</div>`).join("");
  const note = `<p class="note" style="background:var(--lime-soft);border:1.5px solid var(--ink);border-radius:14px;padding:8px 12px;margin:0 0 12px;color:var(--ink)">Al marcar una MYPE se muestran sus datos: puedes modificarlos o completarlos antes de asignar. Si la MYPE es nueva, usa "+ Nueva MYPE" y quedará guardada en el catálogo.</p>`;
  const ov = modal(`Asignar MYPE (${sel.length} docente${sel.length > 1 ? "s" : ""})`, note + blocks, async (fd, o) => {
    const items = [];
    for (const c of o.querySelectorAll(".mcard")) {
      const i = c.dataset.i, v = k => (c.querySelector(`[data-f="${k}"]`).value || "").trim(), ruc = v("ruc").replace(/\D/g, "");
      if (!v("mype") || ruc.length < 8) { toast(`Completa nombre y RUC (8 a 11 dígitos) de cada MYPE de ${sel[i].d.name}`); return false; }
      items.push({ sec: fd.get("sec" + i), ruc, mype: tc(v("mype")), empresario: tc(v("emp")), correoEmp: v("cor"), telEmp: v("tel"), sector: v("sector"), asesoria: fd.get("ase" + i), obs: v("obs") });
    }
    if (!items.length) { toast("Marca al menos una MYPE"); return false; }
    const n = await call("efsrt_asignar", { p_items: items });
    S.sel.clear(); toast(`${n} asignación(es) guardada(s)`); await reload();
  }, "Asignar");

  const chosen = {}; sel.forEach((_, i) => chosen[i] = new Set());
  const ase = i => $(`[name="ase${i}"]`, ov).value;
  const renderList = i => {
    const a = ase(i), q = norm($(`[data-q="${i}"]`, ov).value), list = $(`[data-list="${i}"]`, ov);
    const ok = e => !q || norm(e.nombre + " " + e.ruc).includes(q);
    const main = emp.filter(e => e.asesoria === a && ok(e)), alt = emp.filter(e => e.asesoria !== a && (e.otras || "").includes(a) && ok(e));
    const row = e => `<label class="pickrow"><input type="checkbox" data-ck="${i}" value="${esc(e.ruc)}" ${chosen[i].has(e.ruc) ? "checked" : ""}> <span>${esc(e.nombre)}</span>${used.has(e.ruc) ? ` <span class="tag warn">ya asignada</span>` : ""}</label>`;
    list.innerHTML = (main.length ? `<div class="pickh">Asesoría ${esc(a)} (${main.length})</div>` + main.map(row).join("") : "")
      + (alt.length ? `<div class="pickh">También la solicitaron (${alt.length})</div>` + alt.map(row).join("") : "") || `<span class="sub" style="margin:6px">Sin resultados</span>`;
  };
  const addCard = (i, e) => {
    const id = e ? e.ruc : "n" + Date.now();
    const f = (k, label, v, extra = "") => `<label class="field ${extra.includes("full") ? "full" : ""}">${label}<input data-f="${k}" value="${esc(v)}" ${extra}></label>`;
    $("#cards" + i, ov).insertAdjacentHTML("beforeend", `<div class="mcard" data-i="${i}" data-id="${esc(id)}">
      <div class="row" style="margin:0 0 8px"><b>${esc(e?.nombre || "Nueva MYPE")}</b><button type="button" class="btn sm danger" data-rmcard>Quitar</button></div>
      <div class="grid">${f("mype", "Nombre de la MYPE", e?.nombre, "required")}${f("ruc", "RUC", e?.ruc, "required inputmode=numeric maxlength=11")}
        ${f("emp", "Representante / empresario", "")}${f("sector", "Sector", e?.sector)}${f("cor", "Correo", e?.correo)}${f("tel", "Teléfono", e?.tel)}
        <label class="field full">Observación / comentario (opcional)<textarea data-f="obs" rows="2">${esc(e?.comentario)}</textarea></label></div></div>`);
  };
  ov.onchange = e => {
    const a = e.target.closest("select[data-ase]"), ck = e.target.closest("input[data-ck]");
    if (a) {
      const i = a.dataset.ase; chosen[i].clear(); $("#cards" + i, ov).innerHTML = "";
      $(`[data-q="${i}"]`, ov).disabled = !a.value; $(`[data-new="${i}"]`, ov).disabled = !a.value;
      if (a.value) renderList(i); else $(`[data-list="${i}"]`, ov).innerHTML = `<span class="sub" style="margin:6px">Primero elige la asesoría</span>`;
    }
    if (ck) {
      const i = ck.dataset.ck, em = emp.find(x => x.ruc === ck.value);
      if (ck.checked) { chosen[i].add(ck.value); addCard(i, em); }
      else { chosen[i].delete(ck.value); [...$("#cards" + i, ov).children].find(c => c.dataset.id === ck.value)?.remove(); }
    }
  };
  ov.oninput = e => { const q = e.target.closest("input[data-q]"); if (q) renderList(q.dataset.q); };
  ov.onclick = e => {
    const n = e.target.closest("[data-new]"), r = e.target.closest("[data-rmcard]");
    if (n) addCard(n.dataset.new, null);
    if (r) { const c = r.closest(".mcard"); chosen[c.dataset.i].delete(c.dataset.id); c.remove(); renderList(c.dataset.i); }
  };
}

// editar / agregar docente (monitor): datos + secciones + DNI
function editDoc(d) {
  const isNew = !d, secs = isNew ? [] : getSecs().filter(s => s.doc === d.key);
  const secRow = s => `<div class="integ" style="grid-template-columns:1fr 1fr 2fr auto"><input type="hidden" name="sid" value="${esc(s.id || "")}"><input name="snrc" placeholder="NRC" value="${esc(s.nrc || "")}"><input name="ssec" placeholder="Sección" value="${esc(s.seccion || "")}"><input name="saula" type="url" placeholder="Enlace del aula (https://…)" value="${esc(s.aula || "")}"><button type="button" class="btn sm danger" data-rm>×</button></div>`;
  const ov = modal(isNew ? "Agregar docente" : "Editar docente", `<div class="grid">
    ${inp("Nombre completo", "name", d?.name, "required full")}${inp("Correo", "correo", d?.correo, "type=email")}${inp("Teléfono", "tel", d?.tel)}
    ${inp("DNI (con este número ingresa el docente)", "dni", d?.dni, "inputmode=numeric maxlength=12 full")}</div>
    <h3 style="margin:16px 0 8px;font-size:.95rem">Secciones</h3><div id="srows">${secs.map(secRow).join("")}</div><button type="button" class="btn sm" id="addS">+ Sección</button>`,
  async fd => {
    const dni = (fd.get("dni") || "").replace(/\D/g, "");
    if (dni && dni.length < 6) { toast("DNI inválido"); return false; }
    const r = await call("efsrt_save_doc", { p_key: d?.key || null, p_dni: dni, p_patch: { name: tc(fd.get("name")), correo: fd.get("correo").trim(), tel: fd.get("tel").trim() } });
    const ids = fd.getAll("sid"), nrcs = fd.getAll("snrc"), sc = fd.getAll("ssec"), au = fd.getAll("saula");
    for (let i = 0; i < ids.length; i++) {
      if (ids[i]) await call("efsrt_save_sec", { p_sec: { id: ids[i], nrc: nrcs[i], seccion: sc[i], aula: au[i] } });
      else if (nrcs[i].trim() || sc[i].trim()) await call("efsrt_save_sec", { p_sec: { nrc: nrcs[i], seccion: sc[i], aula: au[i], doc: r.key } });
    }
    for (const s of secs.filter(s => !ids.includes(s.id))) await call("efsrt_save_sec", { p_sec: { id: s.id, doc: "" } });
    toast("Guardado"); await reload();
  });
  ov.onclick = e => {
    if (e.target.id === "addS") $("#srows", ov).insertAdjacentHTML("beforeend", secRow({}));
    if (e.target.matches("[data-rm]")) e.target.closest(".integ").remove();
  };
}

// Registros (MYPE / empresas cargadas) + exportaciones
function tabRegs() {
  const docs = Object.fromEntries(getDocs().map(d => [d.key, d])), secs = Object.fromEntries(getSecs().map(s => [s.id, s]));
  $("#body").innerHTML = `<div class="panel"><h2>Registros de docentes</h2><p class="sub">Lo que los docentes (o tú) cargan por sección. Exporta en el formato de tus hojas de Google.</p>
    <div class="searchbox"><input id="rq" type="search" placeholder="Buscar docente, MYPE, RUC, sección…" value="${esc(S.rq)}"></div>
    <div class="bigbtns"><button class="bigbtn" id="e1"><b>BBDD DOCENTES ALUMNOS MYPE</b><span>Ver la base de datos completa ↗</span></button><button class="bigbtn" id="e2"><b>REPORTE</b><span>Ver el reporte completo ↗</span></button></div>
    <div class="chips"><a class="btn sm primary" href="${DRIVE_CARPETA}" target="_blank" rel="noopener" title="Abre la carpeta de Drive con todos los trabajos subidos">📁 Ver archivos del Drive ↗</a><button class="btn sm" id="e4">Ver estudiantes (editar)</button><button class="btn sm" id="e5" title="Envía al panel lo que editaste en las hojas de Google y actualiza las hojas con lo último del panel">🔄 Sincronizar con las hojas de Google</button><a class="btn sm" href="https://docs.google.com/spreadsheets/d/1qRhEpBrCdn1yYY3UVHKP1N3_Tj3_9gGRFtczVNM6b1M/edit" target="_blank" rel="noopener">Abrir hoja BBDD ↗</a><a class="btn sm" href="https://docs.google.com/spreadsheets/d/16DRB32bvXVJHcU9y9RAqx9GuswZuHS7dFj2tLH5ifCE/edit" target="_blank" rel="noopener">Abrir hoja REPORTE ↗</a><button class="btn sm" id="e3">Ver mejores (estudiante/trabajo)</button></div>
    <ul class="list" id="rl"></ul></div>`;
  const list = () => DB.mypes.filter(m => !S.rq || norm([docs[m.doc]?.name, m.mype, m.ruc, m.empresario, secs[m.sec]?.seccion, secs[m.sec]?.nrc].join(" ")).includes(norm(S.rq)));
  const paint = () => {
    $("#rl").innerHTML = list().map(m => `<li class="card"><div class="main"><div class="name">${esc(m.mype || "(sin nombre)")} <span class="tag">RUC ${esc(m.ruc)}</span> ${ledHtml(m.sec)}</div>
      <div class="meta"><span>${esc(docs[m.doc]?.name || "")}</span><span>NRC ${esc(secs[m.sec]?.nrc || "")} - ${esc(secs[m.sec]?.seccion || "")}</span><span>${esc(m.asesoria)}</span>${(m.integ || []).length ? `<span>${m.integ.length} integrante(s)</span>` : ""}</div>
      <div class="meta">${DB.extra[m.sec]?.mejorEst ? `<span>Mejores estudiantes: ${esc(DB.extra[m.sec].mejorEst)}</span>` : ""}${DB.extra[m.sec]?.grupo ? `<span>Mejor grupo: ${esc(DB.extra[m.sec].grupo)}</span>` : ""}${trabajoUrl(DB.extra[m.sec]) || safeUrl(m.link) ? `<a class="tag mp" href="${esc(trabajoUrl(DB.extra[m.sec]) || m.link)}" target="_blank" rel="noopener">Mejor trabajo ↗</a>` : `<span class="tag warn">Sin mejor trabajo</span>`}${safeUrl(secs[m.sec]?.aula) ? `<a class="tag" href="${esc(secs[m.sec].aula)}" target="_blank" rel="noopener">Ir a la sección ↗</a>` : ""}</div></div>
      <div style="display:flex;flex-direction:column;gap:6px"><button class="btn sm primary" data-datos="${m.id}">Agregar datos</button><button class="btn sm danger" data-q="${m.id}">Quitar</button></div></li>`).join("") || `<li class="empty">Aún no hay registros.</li>`;
  };
  $("#rq").oninput = e => { S.rq = e.target.value; paint(); };
  $("#rl").onclick = async e => {
    const q = e.target.closest("[data-q]");
    if (q) { const m = DB.mypes.find(x => x.id === q.dataset.q); if (!confirm(`¿Quitar la MYPE "${m?.mype || ""}" de este docente?`)) return;
      try { await quitarMype(q.dataset.q); toast("MYPE quitada"); await reload(); } catch (x) { fail(x); } }
  };
  // Ventana tipo hoja de cálculo. "construir" devuelve { tabla: [encabezado, ...filas], ed: [[guardar | undefined, ...], ...] }:
  // las celdas con función "guardar" se editan ahí mismo (clic, escribir y Enter). Una tabla fija también sirve.
  const hoja = (titulo, archivo, construir) => {
    const ov = document.createElement("div"); ov.className = "ov";
    let cur = null;
    const dibujar = () => {
      cur = typeof construir === "function" ? construir() : { tabla: construir };
      const [H, ...R] = cur.tabla, ed = cur.ed || [];
      const w0 = ov.querySelector(".sheetwrap"), st = w0 ? [w0.scrollTop, w0.scrollLeft] : [0, 0];
      ov.innerHTML = `<div class="modal sheet"><div class="sheethead"><h2>${esc(titulo)}</h2><span class="count">${R.length} filas</span><span style="flex:1"></span><button class="btn sm primary" data-xls>Exportar Excel</button><button class="btn sm" data-exp>Exportar CSV</button><button class="btn sm" data-x>Cerrar</button></div>
        ${cur.ed ? `<p class="sheethint">Las celdas claras se pueden editar aquí mismo: haz clic, escribe y pulsa Enter (o sal de la celda) para guardar. Esc cancela.</p>` : ""}
        <div class="sheetwrap"><table class="sheettbl"><thead><tr><th></th>${H.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${R.map((r, i) => `<tr><td class="rn">${i + 1}</td>${r.map((c, j) => { const v = String(c ?? "");
          if (ed[i] && ed[i][j]) return `<td class="ed" contenteditable="true" spellcheck="false" data-i="${i}" data-j="${j}">${esc(v)}</td>`;
          return `<td>${/^https?:\/\//i.test(v) ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(v)}</a>` : esc(v)}</td>`; }).join("")}</tr>`).join("") || `<tr><td colspan="${H.length + 1}" class="empty">Aún no hay datos.</td></tr>`}</tbody></table></div></div>`;
      const w1 = ov.querySelector(".sheetwrap"); w1.scrollTop = st[0]; w1.scrollLeft = st[1];
    };
    ov.addEventListener("click", e => {
      if (e.target.closest("[data-x]")) ov.remove();
      if (e.target.closest("[data-exp]")) download(archivo, cur.tabla);
      if (e.target.closest("[data-xls]")) downloadXls(archivo, cur.tabla);
    });
    ov.addEventListener("focusin", e => { const c = e.target.closest("td.ed"); if (c) c._orig = c.textContent; });
    ov.addEventListener("keydown", e => {
      const c = e.target.closest("td.ed"); if (!c) return;
      if (e.key === "Enter") { e.preventDefault(); c.blur(); }
      if (e.key === "Escape") { c.textContent = c._orig; c.blur(); }
    });
    ov.addEventListener("focusout", async e => {
      const c = e.target.closest("td.ed"); if (!c || c._orig === undefined) return;
      const v = c.textContent.replace(/\s+/g, " ").trim(), orig = c._orig; c._orig = undefined;
      if (v === orig.trim()) return;
      c.classList.add("guardando");
      try { await cur.ed[+c.dataset.i][+c.dataset.j](v); toast("Guardado"); await refresh(); render(); }
      catch (x) { fail(x); }
      dibujar();
    });
    ov.onmousedown = e => { if (e.target === ov) ov.remove(); };
    document.body.appendChild(ov); dibujar();
  };
  $("#e4").onclick = () => { S.tab = "ests"; render(); };
  $("#e5").onclick = async e => {
    if (!CONFIG.driveUrl) return toast("Falta conectar las hojas (config.js).");
    const b = e.currentTarget; b.disabled = true; b.textContent = "Sincronizando…";
    try {
      const res = await fetch(CONFIG.driveUrl, { method: "POST", body: JSON.stringify({ accion: "sync", token }) });
      const j = await res.json().catch(() => ({}));
      if (!j.ok) throw new Error(j.error === "ocupado" ? "Hay otra sincronización en curso, intenta en unos segundos." : "No se pudo sincronizar" + (j.error ? ": " + j.error : "."));
      ESTS = null; toast(j.aplicados ? `Listo: ${j.aplicados} cambio(s) de las hojas pasaron al panel.` : "Listo: hojas y panel al día."); await reload();
    } catch (x) { fail(x); b.disabled = false; b.textContent = "🔄 Sincronizar con las hojas de Google"; }
  };
  // guardar un cambio hecho en una celda de las hojas
  const vCiclo = v => { v = v.toUpperCase(); if (!/^(II|IV|VI)$/.test(v)) throw new Error("El ciclo debe ser II, IV o VI."); return v; };
  const vAse = v => { const a = ASES.find(x => norm(x) === norm(v)); if (!a) throw new Error("Asesoría no válida. Opciones: " + ASES.join(", ") + "."); return a; };
  const vRuc = v => { const r = v.replace(/\D/g, ""); if (r.length < 8 || r.length > 11) throw new Error("El RUC debe tener de 8 a 11 dígitos."); return r; };
  const edM = (m, campo, val) => async v => { const w = val ? val(v) : v; await call("efsrt_save_mype", { p_m: { ...m, [campo]: w } }); };
  const edD = (d, campo) => async v => {
    const p = { name: d.name, correo: d.correo || "", tel: d.tel || "" }; let dni = d.dni || "";
    if (campo === "dni") { dni = v.replace(/\D/g, ""); if (dni.length < 6) throw new Error("El DNI debe tener al menos 6 dígitos."); }
    else p[campo] = campo === "name" ? tc(v) : v;
    await call("efsrt_save_doc", { p_key: d.key, p_dni: dni, p_patch: p });
  };
  const edE = (m, r, campo) => async v => {
    const x = r.x, n = { nombre: x.nombre, dni: x.dni || "", tel: x.tel || "", correo: x.correo || "" };
    n[campo] = campo === "nombre" ? tc(v) : campo === "dni" ? v.replace(/\D/g, "") : campo === "correo" ? v.toLowerCase() : v;
    if (r.t === "e") await call("efsrt_upd_estudiante", { p_sec: m.sec, p_codigo: x.codigo, p_nombre: n.nombre, p_dni: n.dni, p_tel: n.tel, p_correo: n.correo });
    else await call("efsrt_save_mype", { p_m: { ...m, integ: (m.integ || []).map((q, k) => k === r.k ? { ...q, ...n } : q) } });
    ESTS = null;
  };
  const fresco = () => ({ docs: Object.fromEntries(getDocs().map(d => [d.key, d])), secs: Object.fromEntries(getSecs().map(s => [s.id, s])) });
  $("#e1").onclick = () => {
    const H = ["N°", "Integrantes Equipo Representante", "DNI", "Teléfono", "Correo", "CICLO", "ASESORÍA", "RUC", "Representante de Mype", "Denominación de MYPE", "CORREO EMPRESARIO", "TELEFONO EMPRESARIO", "Docente", "DNI", "Teléfono", "Correo"];
    hoja("BBDD DOCENTES ALUMNOS MYPE", "BBDD_DOCENTES_ALUMNOS_MYPE.csv", () => {
      const { docs, secs } = fresco(); let n = 0; const tabla = [H], ed = [];
      DB.mypes.forEach(m => {
        const d = docs[m.doc] || {}, ex = DB.extra[m.sec] || {};
        const src = (ex.estSel || []).length ? ex.estSel.map(x => ({ t: "e", x: { ...x, nombre: tc(x.nombre) } })) : ((m.integ || []).length ? m.integ.map((x, k) => ({ t: "i", k, x })) : [{ t: "n", x: {} }]);
        src.forEach(r => {
          const i = r.x, noE = r.t === "n", dd = d.key ? c => edD(d, c) : () => undefined;
          tabla.push([++n, i.nombre, i.dni, i.tel, i.correo, m.ciclo || secs[m.sec]?.ciclo, m.asesoria, m.ruc, m.empresario, m.mype, m.correoEmp, m.telEmp, d.name, d.dni, d.tel, d.correo]);
          ed.push([undefined, ...["nombre", "dni", "tel", "correo"].map(c => noE ? undefined : edE(m, r, c)),
            edM(m, "ciclo", vCiclo), edM(m, "asesoria", vAse), edM(m, "ruc", vRuc), edM(m, "empresario", tc), edM(m, "mype", tc), edM(m, "correoEmp"), edM(m, "telEmp"),
            dd("name"), dd("dni"), dd("tel"), dd("correo")]);
        });
      });
      return { tabla, ed };
    });
  };
  $("#e2").onclick = () => {
    const H = ["CICLO", "ASESORÍA", "CARRERA", "SECCION", "NRC", "SEDE", "NOMBRE DOCENTE", "RUC", "MYPE", "NOMBRE EMPRESARIO", "LINK DEL MEJOR TRABAJO", "N°"];
    hoja("REPORTE", "REPORTE.csv", () => {
      const { docs, secs } = fresco(), tabla = [H], ed = [];
      DB.mypes.forEach((m, i) => {
        const s = secs[m.sec] || {}, d = docs[m.doc] || {};
        tabla.push([m.ciclo || s.ciclo, m.asesoria, m.carrera, s.seccion, s.nrc, s.sede, d.name, m.ruc, m.mype, m.empresario, trabajoActual(m.sec), i + 1]);
        ed.push([edM(m, "ciclo", vCiclo), edM(m, "asesoria", vAse), edM(m, "carrera"), undefined, undefined, undefined, d.key ? edD(d, "name") : undefined, edM(m, "ruc", vRuc), edM(m, "mype", tc), edM(m, "empresario", tc), undefined, undefined]);
      });
      return { tabla, ed };
    });
  };
  $("#e3").onclick = () => hoja("Mejores estudiantes / trabajo", "mejores.csv", [["Docente", "NRC", "Sección", "Mejores estudiantes", "Mejor grupo", "Mejor trabajo", "Enlace del trabajo", "Enlace de la sección"],
    ...Object.entries(DB.extra).filter(([id, v]) => DB.mypes.some(m => m.sec === id) && (v.mejorEst || v.grupo || v.mejorTrab || v.tipo)).map(([id, v]) => [docs[secs[id]?.doc]?.name, secs[id]?.nrc, secs[id]?.seccion, v.mejorEst, v.grupo, v.mejorTrab, trabajoUrl(v), secs[id]?.aula])]);
  paint();
}

// Estudiantes: ver y editar en la misma tabla
let ESTS = null;
async function tabEsts() {
  document.querySelector(".wrap")?.classList.add("ancho");
  const secs = Object.fromEntries(getSecs().map(s => [s.id, s])), docs = Object.fromEntries(getDocs().map(d => [d.key, d]));
  $("#body").innerHTML = `<div class="panel"><h2>Estudiantes</h2><p class="sub">Busca por nombre, DNI, NRC, sección o docente. Edita en la misma tabla: se guarda al salir de la casilla.</p>
    <div class="searchbox"><input id="sq" type="search" placeholder="Buscar estudiante, DNI, NRC, sección, docente…" value="${esc(S.sq || "")}"></div>
    <div class="toolbar"><span class="count" id="scount">Cargando…</span><span><button class="btn sm" id="sprev">← Anteriores 200</button> <button class="btn sm primary" id="snext">Siguientes 200 →</button></span></div>
    <div class="sheetwrap" style="max-height:none"><table class="sheettbl"><thead><tr><th>Estudiante</th><th>DNI</th><th>Teléfono</th><th>Correo</th><th>NRC</th><th>Sección</th><th>Docente</th><th></th></tr></thead><tbody id="sbody"></tbody></table></div></div>`;
  try { if (!ESTS) ESTS = await call("efsrt_estudiantes_todos"); } catch (e) { return fail(e); }
  const cell = (k, v, c) => `<td><input class="cellin" data-k="${k}" data-c="${esc(c)}" value="${esc(v)}"></td>`;
  let pag = 0, last = "";
  const paint = () => {
    const q = norm(S.sq || ""); if (q !== last) { pag = 0; last = q; }
    const f = ESTS.filter(e => !q || norm([e.nombre, e.dni, e.correo, secs[e.sec]?.nrc, secs[e.sec]?.seccion, docs[secs[e.sec]?.doc]?.name].join(" ")).includes(q));
    if (pag * 200 >= f.length) pag = Math.max(0, Math.ceil(f.length / 200) - 1);
    $("#scount").textContent = f.length ? `Mostrando ${pag * 200 + 1}-${Math.min(f.length, pag * 200 + 200)} de ${f.length} estudiantes` : "0 estudiantes";
    $("#sprev").disabled = pag === 0; $("#snext").disabled = (pag + 1) * 200 >= f.length;
    $("#sprev").hidden = $("#snext").hidden = f.length <= 200;
    window._pag = { next: () => { pag++; paint(); }, prev: () => { pag--; paint(); } };
    $("#sbody").innerHTML = f.slice(pag * 200, pag * 200 + 200).map(e => `<tr data-sec="${esc(e.sec)}" data-cod="${esc(e.codigo)}">${cell("nombre", tc(e.nombre), e.codigo)}${cell("dni", e.dni, e.codigo)}${cell("tel", e.tel, e.codigo)}${cell("correo", e.correo, e.codigo)}
      <td>${esc(secs[e.sec]?.nrc || "")}</td><td>${esc(secs[e.sec]?.seccion || "")}</td><td>${esc(docs[secs[e.sec]?.doc]?.name || "")}</td>
      <td><button class="btn sm" data-sec-go="${esc(e.sec)}" title="Elegir mejores de esta sección">Mejores</button></td></tr>`).join("") || `<tr><td colspan="8" class="empty">Sin resultados.</td></tr>`;
  };
  $("#sq").oninput = e => { S.sq = e.target.value; paint(); };
  $("#snext").onclick = () => { window._pag.next(); window.scrollTo({ top: 0, behavior: "smooth" }); };
  $("#sprev").onclick = () => { window._pag.prev(); window.scrollTo({ top: 0, behavior: "smooth" }); };
  $("#sbody").onchange = async e => {
    const i = e.target.closest(".cellin"); if (!i) return;
    const tr = i.closest("tr"), r = ESTS.find(x => x.codigo === tr.dataset.cod && x.sec === tr.dataset.sec), g = k => tr.querySelector(`[data-k="${k}"]`).value.trim();
    const nuevo = { nombre: tc(g("nombre")), dni: g("dni").replace(/\D/g, ""), tel: g("tel"), correo: g("correo").toLowerCase() };
    if (nuevo.nombre.length < 3) { toast("El nombre no puede quedar vacío."); i.value = tc(r.nombre); return; }
    if (!nuevo.correo && /^\d{8}$/.test(nuevo.dni)) nuevo.correo = nuevo.dni + "@certus.edu.pe";
    try { await call("efsrt_upd_estudiante", { p_sec: r.sec, p_codigo: r.codigo, p_nombre: nuevo.nombre, p_dni: nuevo.dni, p_tel: nuevo.tel, p_correo: nuevo.correo });
      Object.assign(r, nuevo); tr.querySelectorAll(".cellin").forEach(x => x.value = r[x.dataset.k] ?? ""); toast("Guardado"); } catch (x) { fail(x); }
  };
  $("#sbody").onclick = e => { const b = e.target.closest("[data-sec-go]"); if (b) elegirMejores(b.dataset.secGo); };
  paint();
}

// Monitores y PTC
function tabMons() {
  const ms = getMons();
  $("#body").innerHTML = `<div class="panel"><h2>PTC</h2><p class="sub">Pueden ingresar con su DNI y ver a todos los docentes. Completa los DNI y correos que falten.</p>
    <div class="toolbar"><span class="count">${ms.length} personas</span><button class="btn sm primary" id="addM">+ Agregar</button></div>
    <ul class="list">${ms.map(m => `<li class="card"><div class="main"><div class="name">${esc(m.name)} <span class="tag">${esc(m.rol)}</span></div>
      <div class="meta">${m.correo ? `<a href="mailto:${esc(m.correo)}">${esc(m.correo)}</a>` : `<span class="tag warn">Sin correo</span>`}${m.dni ? `<span>DNI ${esc(m.dni)}</span>` : m.hasDni ? `<span class="tag ok">DNI registrado</span>` : `<span class="tag warn">Falta DNI (no puede ingresar)</span>`}</div></div>
      <button class="btn sm" data-m="${m.id}">Editar</button></li>`).join("")}</ul></div>`;
  const form = m => modal(m ? "Editar" : "Agregar monitor / PTC", `<div class="grid">${inp("Nombre", "name", m?.name, "required full")}
    <label class="field">Rol<select name="rol"><option ${m?.rol === "PTC" ? "selected" : ""}>PTC</option></select></label>${inp("Correo", "correo", m?.correo, "type=email")}
    ${inp("DNI", "dni", m?.dni, "inputmode=numeric maxlength=12 full")}</div>`, async fd => {
    const dni = (fd.get("dni") || "").replace(/\D/g, "");
    if (dni && dni.length < 6) { toast("DNI inválido"); return false; }
    await call("efsrt_save_mon", { p_mon: { id: m?.id, name: fd.get("name").trim(), rol: fd.get("rol"), correo: fd.get("correo").trim() }, p_dni: dni });
    toast("Guardado"); await reload();
  });
  $("#addM").onclick = () => form(null);
  document.querySelectorAll("[data-m]").forEach(b => b.onclick = () => form(ms.find(m => m.id === b.dataset.m)));
}

// ---------- Vista docente ----------
function renderDoc(d) {
  const secs = getSecs().filter(s => s.doc === d.key);
  shell(d.name, "Docente", `<div class="panel"><h2>Mis datos</h2><p class="sub">Revisa que tu correo y teléfono estén correctos.</p>
    <form id="mf" class="grid">${inp("Correo", "correo", d.correo, "type=email")}${inp("Teléfono", "tel", d.tel)}<div class="field full"><button class="btn primary" style="align-self:flex-start">Guardar mis datos</button></div></form></div>
    <h2 style="margin:0 4px 10px;font-size:1.05rem">Mis secciones (${secs.length})</h2>
    ${secs.map(secCard).join("") || `<div class="panel empty">No tienes secciones asignadas. Avisa a tu monitor.</div>`}`);
  $("#mf").onsubmit = async e => { e.preventDefault(); const fd = new FormData(e.target);
    try { await call("efsrt_save_doc", { p_key: d.key, p_patch: { correo: fd.get("correo").trim(), tel: fd.get("tel").trim() } }); toast("Datos guardados"); await refresh(); } catch (x) { fail(x); } };
  document.querySelectorAll("[data-mej]").forEach(b => b.onclick = () => { if (!bloquea(b.dataset.mej, 3)) elegirMejores(b.dataset.mej); });
  document.querySelectorAll("[data-add]").forEach(b => b.onclick = () => mypeForm(null, { sec: b.dataset.add }));
  document.querySelectorAll("[data-md]").forEach(b => b.onclick = async () => { if (!confirm("¿Eliminar este registro?")) return;
    try { await quitarMype(b.dataset.md); await reload(); } catch (x) { fail(x); } });
}
function secCard(s) {
  const ex = DB.extra[s.id] || {}, ms = DB.mypes.filter(m => m.sec === s.id), e = estadoSec(s.id);
  return `<div class="sec panel"><h3>NRC ${esc(s.nrc)} - Sección ${esc(s.seccion)}</h3>
    <div class="row" style="margin-top:0"><div class="meta" style="margin:0">${["Experiencia formativa", /^(II|IV|VI)$/.test(s.ciclo) && "Ciclo " + s.ciclo, s.turno, s.sede, s.horario, s.alumnos && s.alumnos + " alumnos"].filter(Boolean).map(x => `<span class="tag">${esc(x)}</span>`).join("")}</div>
      ${safeUrl(s.aula) ? `<a class="btn sm primary" href="${esc(s.aula)}" target="_blank" rel="noopener">Ir a la sección ↗</a>` : ""}</div>
    <p class="orden"><b>Orden:</b> 1 Docente - 2 MYPE - 3 Estudiantes - 4 Mejor trabajo</p>
    ${e.falta.length && e.mype ? `<div class="warnbox">Falta: ${esc(e.falta.join(" - "))}</div>` : ""}
    <div class="paso"><div class="ph"><span class="n">2</span><b>MYPES / equipos (${ms.length})</b><button class="btn sm primary" data-add="${esc(s.id)}">+ Agregar MYPE</button></div>
      ${ms.map(m => `<div class="mype" style="background:#fff"><div class="row" style="margin:0"><span><b>${esc(m.mype)}</b> - RUC ${esc(m.ruc)}</span>${ledHtml(m.sec)}</div>
        <div class="meta"><span>${esc(m.asesoria)}</span>${m.obs ? `<span>Obs: ${esc(m.obs)}</span>` : ""}</div>
        <div class="row"><span></span><span><button class="btn sm primary" data-datos="${m.id}">Agregar datos</button> <button class="btn sm danger" data-md="${m.id}">Eliminar</button></span></div></div>`).join("") || `<p class="sub" style="margin:8px 0 0">Aún no hay MYPE. Empieza agregando una.</p>`}</div>
    <div class="paso ${e.mype ? "" : "bloq"}"><div class="ph"><span class="n">3</span><b>Mejores estudiantes</b></div>
      <div class="meta">${estudiantesTags(s.id)}</div>
      <div class="row"><span style="font-size:.8rem;color:var(--muted)">${(DB.nEst || {})[s.id] ? (DB.nEst[s.id] + " estudiantes en la sección") : "Sin lista de estudiantes cargada (puedes agregarlos a mano)"}</span>
        <button class="btn sm primary" data-mej="${esc(s.id)}">Elegir / agregar estudiantes</button></div></div>
    <div class="paso ${e.mype && e.est ? "" : "bloq"}"><div class="ph"><span class="n">4</span><b>Mejor trabajo</b></div>${trabajoBloque(s.id)}</div></div>`;
}

// ---------- Archivos: nombre formateado + subida (Drive si está configurado, si no Supabase Storage) ----------
const CARRERAS = ["Marketing", "Contabilidad y Tributación", "Administración"];
const slug = s => norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").split("-").map(w => w ? w[0].toUpperCase() + w.slice(1) : "").join("-");
// Formato: Tipo_Asesoria_NRC####_SECCION_Mype_Docente.ext
//   ej.:  Informe_Mapeo-De-Procesos_NRC1411_620M_Rivera-Zurita-Jael_Figueroa-Ynca-Fernando-Fredy.pdf
function nombreArchivo(tipo, sec, ase, mype, docente, ext) {
  const partes = [tipo, ase && slug(ase), sec?.nrc && "NRC" + String(sec.nrc).replace(/\W/g, ""), sec?.seccion && String(sec.seccion).toUpperCase().replace(/[^A-Z0-9]/g, ""), mype && slug(mype), docente && slug(docente)].filter(Boolean);
  return partes.join("_").slice(0, 150) + "." + ext;
}
async function subirArchivo(file, sec, name, prev = "") {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!MIME[ext]) throw new Error("Solo PDF o Word (.doc, .docx).");
  if (file.size > 15 * 1024 * 1024) throw new Error("El archivo pesa más de 15 MB.");
  if (CONFIG.driveUrl) {
    const data = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = bad; r.readAsDataURL(file); });
    const res = await fetch(CONFIG.driveUrl, { method: "POST", body: JSON.stringify({ token, sec, name, mime: MIME[ext], data, prev }) });
    const j = await res.json().catch(() => ({}));
    if (!j.url) throw new Error(j.error === "sin_permiso" ? ERR.sin_permiso : "No se pudo guardar en el Drive" + (j.error ? ": " + j.error : "."));
    return { url: j.url, nombre: j.name || name };
  }
  const path = await call("efsrt_prep_upload", { p_sec: sec, p_ext: ext });
  const up = await fetch(`${CONFIG.url}/storage/v1/object/efsrt-trabajos/${path}`, { method: "POST", headers: { apikey: CONFIG.key, "Content-Type": MIME[ext] }, body: file });
  if (!up.ok) throw new Error("No se pudo subir el archivo (" + up.status + ").");
  return { url: `${CONFIG.url}/storage/v1/object/public/efsrt-trabajos/${path}`, nombre: name };
}

// Formulario con los datos de la MYPE (agregar o editar). Los estudiantes y el mejor trabajo se cargan en "Agregar datos".
function mypeForm(m, base) {
  const cars = [...new Set([...CARRERAS, ...DB.mypes.map(x => x.carrera).filter(Boolean)])];
  const secObj = () => getSecs().find(x => x.id === (m?.sec || base?.sec));
  const catalogo = new Map();
  (DB.empresas || []).forEach(e => catalogo.set(e.ruc, { ruc: e.ruc, mype: e.nombre, sector: e.sector || "", correoEmp: e.correo || "", telEmp: e.tel || "", empresario: "" }));
  DB.mypes.forEach(x => { if (x.ruc) catalogo.set(x.ruc, { ...(catalogo.get(x.ruc) || {}), ruc: x.ruc, mype: x.mype, sector: x.sector || catalogo.get(x.ruc)?.sector || "", correoEmp: x.correoEmp || catalogo.get(x.ruc)?.correoEmp || "", telEmp: x.telEmp || catalogo.get(x.ruc)?.telEmp || "", empresario: x.empresario || "" }); });
  const lista = [...catalogo.values()].sort((a, b) => (a.mype || "").localeCompare(b.mype || ""));
  const ov = modal(m ? "Editar datos de la MYPE" : "Agregar MYPE / equipo", `${m ? "" : `<label class="field full" style="margin-bottom:12px">Buscar MYPE en el listado (nombre o RUC) y se completan los datos<input id="mBuscar" list="mLista" placeholder="Escribe para buscar…" autocomplete="off"><datalist id="mLista">${lista.map(e => `<option value="${esc(e.mype)} - ${esc(e.ruc)}"></option>`).join("")}</datalist></label>`}<div class="grid">
    <label class="field">Ciclo<select name="ciclo" required><option value="">- Elige -</option>${["II", "IV", "VI"].map(c => `<option ${(m?.ciclo || secObj()?.ciclo) === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
    <label class="field">Asesoría<select name="asesoria">${ASES.map(a => `<option ${m?.asesoria === a ? "selected" : ""}>${a}</option>`).join("")}</select></label>
    <label class="field">Carrera<select name="carrera" data-car><option value="">- Elige -</option>${cars.map(c => `<option ${m?.carrera === c ? "selected" : ""}>${esc(c)}</option>`).join("")}<option value="__otra">+ Otra carrera…</option></select></label>
    <label class="field" id="carOtra" hidden>Nueva carrera<input name="carreraOtra" placeholder="Escribe la carrera"></label>
    ${inp("RUC", "ruc", m?.ruc, "inputmode=numeric maxlength=11 required")}
    ${inp("Denominación de la MYPE", "mype", m?.mype, "required full")}${inp("Representante / empresario", "empresario", m?.empresario)}
    ${inp("Correo del empresario", "correoEmp", m?.correoEmp, "type=email")}${inp("Teléfono del empresario", "telEmp", m?.telEmp)}
    ${inp("Sector", "sector", m?.sector)}
    <label class="field full">Observación / comentario<textarea name="obs" rows="2">${esc(m?.obs)}</textarea></label></div>
    ${m ? "" : `<p class="sub" style="margin:10px 0 0">Después de guardar, pulsa «Agregar datos» para elegir a los estudiantes (paso 3) y cargar el mejor trabajo (paso 4).</p>`}`,
  async fd => {
    const o = {}; ["ciclo", "asesoria", "carrera", "ruc", "mype", "empresario", "correoEmp", "telEmp", "sector", "obs"].forEach(k => o[k] = (fd.get(k) || "").trim());
    o.mype = tc(o.mype); o.empresario = tc(o.empresario);
    if (fd.get("carrera") === "__otra") o.carrera = (fd.get("carreraOtra") || "").trim();
    o.link = m?.link || ""; o.integ = m?.integ || [];
    await call("efsrt_save_mype", { p_m: m ? { id: m.id, sec: m.sec, ...o } : { sec: base.sec, ...o } });
    toast("Guardado"); await reload();
  });
  ov.addEventListener("input", e => {
    if (e.target.id !== "mBuscar") return;
    const v = e.target.value, ruc = (v.match(/(\d{8,11})\s*$/) || [])[1], e0 = ruc && catalogo.get(ruc);
    if (!e0 || !v.includes(" - ")) return;
    const set = (n, x) => { const el = $(`[name="${n}"]`, ov); if (el && x) el.value = x; };
    set("ruc", e0.ruc); set("mype", tc(e0.mype || "")); set("empresario", tc(e0.empresario || "")); set("correoEmp", e0.correoEmp); set("telEmp", e0.telEmp); set("sector", e0.sector);
    toast("Datos completados");
  });
  ov.onchange = e => { if (e.target.matches("[data-car]")) $("#carOtra", ov).hidden = e.target.value !== "__otra"; };
}

boot();

// Elegir los mejores estudiantes (varios) y/o el mejor grupo de una sección
async function elegirMejores(secId) {
  let est;
  try { est = await call("efsrt_estudiantes", { p_sec: secId }); } catch (e) { return fail(e); }
  const ex = DB.extra[secId] || {}, chosen = new Map((ex.estSel || []).map(x => [x.codigo, x.nombre]));
  const grupos = DB.mypes.filter(m => m.sec === secId);
  const ov = modal("Elegir mejores estudiantes", `
    <p class="note" style="background:var(--lime-soft);border:1.5px solid var(--ink);border-radius:14px;padding:8px 12px;margin:0 0 12px;color:var(--ink)">Marca a los mejores estudiantes de tu sección (puedes marcar varios). Si el mejor trabajo es de un equipo, elige también el grupo.</p>
    <label class="field">Buscar estudiante<input type="search" id="eq" placeholder="Escribe una letra o nombre…" autocomplete="off"></label>
    <div class="pick" id="elist" style="max-height:320px;margin-top:8px"></div>
    <p class="sub" id="ecount" style="margin:8px 0"></p>
    <div style="margin:0 0 10px"><button type="button" class="btn sm" id="eadd">+ Agregar estudiante que no está en la lista</button>
      <div id="eform" hidden class="grid" style="margin-top:10px;background:var(--lime-soft);border:1.5px solid var(--ink);border-radius:14px;padding:12px">
        <label class="field full">Apellidos y nombres<input id="en" placeholder="Ej. Perez Rojas Ana Maria"></label>
        <label class="field">DNI<input id="ed" inputmode="numeric" maxlength="12"></label><label class="field">Teléfono<input id="et" inputmode="tel"></label>
        <label class="field full">Correo<input id="ec" type="email"></label>
        <div class="field full"><span><button type="button" class="btn sm primary" id="esave">Agregar y marcar como mejor</button></span></div></div></div>
    <label class="field" ${grupos.length > 1 ? "" : "hidden"}>Mejor grupo (equipo o MYPE)<select name="grupo"><option value="">- Ninguno -</option>${grupos.map(g => `<option value="${esc(g.mype)}" ${ex.grupo === g.mype ? "selected" : ""}>${esc(g.mype)}${(g.integ || []).length ? " (" + esc(g.integ.map(i => i.nombre).join(", ")) + ")" : ""}</option>`).join("")}</select></label>
    ${grupos.length === 1 ? `<p class="sub" style="margin:6px 0 0">Equipo / MYPE de la sección: <b>${esc(grupos[0].mype)}</b> (se registra automáticamente).</p>` : ""}`,
  async fd => {
    await call("efsrt_save_mejores", { p_sec: secId, p_est: [...chosen].map(([codigo, nombre]) => ({ codigo, nombre })), p_grupo: grupos.length === 1 ? (chosen.size ? grupos[0].mype : "") : (fd.get("grupo") || ""), p_trab: null });
    toast("Guardado"); await reload();
  });
  const paint = () => {
    const q = norm($("#eq", ov).value), f = est.filter(e => !q || norm(e.nombre).includes(q));
    $("#elist", ov).innerHTML = f.map(e => `<label class="pickrow"><input type="checkbox" data-c="${esc(e.codigo)}" ${chosen.has(e.codigo) ? "checked" : ""}>
      <span><b>${esc(tc(e.nombre))}</b>${e.dni || e.correo ? `<small style="display:block;color:var(--muted)">${esc([e.dni, e.correo].filter(Boolean).join(" - "))}</small>` : ""}</span><button type="button" class="btn sm ghost" data-ee="${esc(e.codigo)}">Editar</button></label>`).join("") || `<span class="sub" style="margin:6px">Sin resultados</span>`;
    $("#ecount", ov).textContent = `${chosen.size} elegido(s) de ${est.length} estudiantes`;
  };
  let editing = null;
  ov.oninput = e => { if (e.target.id === "eq") paint(); };
  ov.addEventListener("click", async e => {
    if (e.target.id === "eadd") { editing = null; ["#en", "#ed", "#et", "#ec"].forEach(s => $(s, ov).value = ""); $("#esave", ov).textContent = "Agregar y marcar como mejor"; $("#eform", ov).hidden = !$("#eform", ov).hidden; }
    const eb = e.target.closest("[data-ee]");
    if (eb) { e.preventDefault(); const r = est.find(x => x.codigo === eb.dataset.ee); editing = r.codigo;
      $("#en", ov).value = r.nombre; $("#ed", ov).value = r.dni || ""; $("#et", ov).value = r.tel || ""; $("#ec", ov).value = r.correo || "";
      $("#esave", ov).textContent = "Guardar datos del estudiante"; $("#eform", ov).hidden = false; $("#eform", ov).scrollIntoView({ block: "nearest" }); }
    if (e.target.id === "esave") {
      const nombre = tc($("#en", ov).value);
      if (nombre.length < 3) return toast("Escribe los apellidos y nombres.");
      e.target.disabled = true;
      try {
        const dni = $("#ed", ov).value.replace(/\D/g, ""), tel = $("#et", ov).value.trim(), correo = $("#ec", ov).value.trim().toLowerCase();
        if (editing) {
          await call("efsrt_upd_estudiante", { p_sec: secId, p_codigo: editing, p_nombre: nombre, p_dni: dni, p_tel: tel, p_correo: correo });
          const r = est.find(x => x.codigo === editing); Object.assign(r, { nombre, dni, tel, correo: correo || (/^\d{8}$/.test(dni) ? dni + "@certus.edu.pe" : "") });
          if (chosen.has(editing)) chosen.set(editing, nombre); editing = null; toast("Datos guardados");
        } else {
          const codigo = await call("efsrt_add_estudiante", { p_sec: secId, p_nombre: nombre, p_dni: dni, p_tel: tel, p_correo: correo });
          est.unshift({ codigo, nombre, dni, tel, correo }); chosen.set(codigo, nombre); toast("Estudiante agregado");
        }
        ["#en", "#ed", "#et", "#ec"].forEach(s => $(s, ov).value = ""); $("#eform", ov).hidden = true; paint();
      } catch (x) { fail(x); }
      e.target.disabled = false;
    }
  });
  ov.onchange = e => {
    const c = e.target.closest("input[data-c]"); if (!c) return;
    const r = est.find(x => x.codigo === c.dataset.c);
    c.checked ? chosen.set(r.codigo, r.nombre) : chosen.delete(r.codigo);
    $("#ecount", ov).textContent = `${chosen.size} elegido(s) de ${est.length} estudiantes`;
  };
  paint();
}

async function delDoc(d) {
  const ss = getSecs().filter(s => s.doc === d.key);
  if (DB.mypes.some(m => m.doc === d.key)) return toast(ERR.tiene_mypes);
  if (!confirm(`¿Eliminar a ${d.name}?${ss.length ? ` También se eliminarán sus ${ss.length} sección(es).` : ""}\nEsta acción no se puede deshacer.`)) return;
  try { await call("efsrt_del_doc", { p_key: d.key }); S.sel.delete(d.key); toast("Docente eliminado"); await reload(); } catch (e) { fail(e); }
}

// botón "Estudiantes" (lista de la sección, para ver/elegir mejores) - funciona en cualquier vista
document.addEventListener("click", e => {
  const b = e.target.closest("[data-est]"); if (!b) return;
  e.stopPropagation(); e.preventDefault(); elegirMejores(b.dataset.est);
}, true);

// ---------- Modo guiado (opcional): te dice qué hacer en cada paso y resalta dónde ----------
let GUIA = localStorage.getItem("efsrt_guia") === "1";
const GUIA_SALTO = new Set(), GUIA_VISTO = { k: "" };
let guiaDestino = null, guiaTimer;
function guiaPasos() {
  const ex = Object.values(DB.extra || {}), hayM = DB.mypes.length > 0;
  const trab = ex.some(x => trabajoUrl(x)) || DB.mypes.some(m => safeUrl(m.link)), est = ex.some(x => (x.estSel || []).length);
  if (DB.role === "admin") return [
    { id: "doc", t: "Elegir docente", ok: hayM || S.sel.size > 0, tab: "docs", sel: "#q", d: "Busca al docente (NRC, nombre, apellido o sección) y marca su casilla. Puedes marcar varios a la vez." },
    { id: "mype", t: "Asignar MYPE", ok: hayM, tab: "docs", sel: "#asg", d: "Pulsa «Asignar MYPE». Primero eliges la asesoría; luego escribes para filtrar y marcas la(s) MYPE. Sus datos son editables." },
    { id: "est", t: "Elegir estudiantes", ok: est, tab: "regs", sel: "[data-datos]", d: "En «Agregar datos» pulsa «Elegir / agregar estudiantes» y marca a los mejores. Si falta alguno, agrégalo ahí mismo." },
    { id: "trab", t: "Adjuntar el mejor trabajo", ok: trab, tab: "regs", sel: "[data-datos]", d: "Pulsa «Agregar datos» en la MYPE. Ahí eliges a los estudiantes (paso 3) y adjuntas el mejor trabajo (paso 4): sube el archivo O pega el enlace público de Drive." },
    { id: "fin", t: "Sincronizar con las hojas", ok: false, tab: "regs", sel: "#e5", d: "Pulsa «Sincronizar con las hojas de Google». ¡Con esto terminaste el recorrido!" }];
  const d = docByKey(DB.me) || {};
  return [
    { id: "datos", t: "Revisa tus datos", ok: !!(d.correo && d.tel), sel: "#mf", d: "Confirma que tu correo y teléfono estén correctos y pulsa «Guardar mis datos»." },
    { id: "mype", t: "Agrega tu MYPE", ok: hayM, sel: "[data-add]", d: "En tu sección pulsa «+ Agregar MYPE» y completa los datos de la empresa y del equipo." },
    { id: "est", t: "Elige a los mejores estudiantes", ok: est, sel: "[data-mej]", d: "Pulsa «Elegir / agregar estudiantes» y marca a los mejores estudiantes. Si falta alguno, agrégalo ahí mismo." },
    { id: "trab", t: "Adjunta el mejor trabajo", ok: trab, sel: "[data-datos]", d: "Pulsa «Agregar datos» (o baja al paso 4): sube el archivo (PDF o Word) O pega el enlace público de Drive. Solo hay un mejor trabajo por sección." },
    { id: "fin", t: "¡Listo!", ok: false, sel: "", d: "Tu información está completa. Puedes volver cuando quieras para cambiar algo." }];
}
function guiaActualizar() {
  document.querySelectorAll(".guia-foco").forEach(e => e.classList.remove("guia-foco"));
  let tip = $("#guia-tip");
  if (!GUIA || !token || !$(".topbar")) { tip?.remove(); guiaDestino = null; return; }
  const pasos = guiaPasos(), i0 = pasos.findIndex(p => !p.ok && !GUIA_SALTO.has(p.id)), i = i0 < 0 ? pasos.length - 1 : i0, p = pasos[i];
  const ov = document.querySelector(".ov"), tit = ov ? (ov.querySelector("h2")?.textContent || "") : "";
  let texto = p.d; guiaDestino = null;
  if (ov) {
    texto = /Asignar MYPE/.test(tit) ? "Elige la asesoría, escribe para filtrar y marca la(s) MYPE. Corrige sus datos si hace falta y pulsa «Guardar»."
      : /Elegir mejores/.test(tit) ? "Marca a los mejores estudiantes. Si falta alguno, usa «+ Agregar estudiante». Luego pulsa «Guardar»."
      : /MYPE/.test(tit) ? "Completa los datos. Para el mejor trabajo elige UNA forma: archivo o enlace público de Drive. Luego pulsa «Guardar»."
      : "Completa los datos y pulsa «Guardar».";
  } else if (p.tab && DB.role === "admin" && S.tab !== p.tab) {
    guiaDestino = document.querySelector(`[data-tab="${p.tab}"]`); texto = `Ve a la pestaña «${p.tab === "docs" ? "Docentes" : "Registros"}». ` + p.d;
  } else if (p.sel) guiaDestino = document.querySelector(p.sel);
  if (!tip) { tip = document.createElement("div"); tip.id = "guia-tip"; document.body.appendChild(tip); }
  const html = `<div class="gt-h">🧭 Paso ${i + 1} de ${pasos.length}: <b>${esc(p.t)}</b></div><div>${esc(texto)}</div>
    <div class="gt-a">${p.id === "fin" ? "" : `<button type="button" data-gskip="${p.id}">Saltar paso</button>`}<button type="button" data-gx>Cerrar guía</button></div>`;
  if (tip.dataset.h !== html) { tip.innerHTML = html; tip.dataset.h = html; }
  if (guiaDestino) guiaDestino.classList.add("guia-foco");
  tip.classList.toggle("gt-top", !guiaDestino);
  const clave = p.id + "|" + S.tab + "|" + !!ov;
  if (guiaDestino && GUIA_VISTO.k !== clave) { GUIA_VISTO.k = clave; guiaDestino.scrollIntoView({ block: "center", behavior: "smooth" }); }
  guiaPosicionar();
}
function guiaPosicionar() {
  const tip = $("#guia-tip"); if (!tip || !guiaDestino || tip.classList.contains("gt-top")) { if (tip) { tip.style.left = tip.style.top = ""; } return; }
  const r = guiaDestino.getBoundingClientRect(), h = tip.offsetHeight, w = Math.min(320, innerWidth - 16);
  const abajo = r.bottom + h + 20 < innerHeight || r.top < h + 20;
  tip.style.width = w + "px";
  tip.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
  tip.style.top = Math.max(8, abajo ? r.bottom + 14 : r.top - h - 14) + "px";
  tip.classList.toggle("gt-abajo", abajo);
}
function guiaToggle(on) {
  GUIA = on; localStorage.setItem("efsrt_guia", on ? "1" : "0"); GUIA_SALTO.clear(); GUIA_VISTO.k = "";
  const b = $("#guiaBtn"); if (b) b.classList.toggle("on", GUIA);
  guiaActualizar();
}
document.addEventListener("click", e => {
  const g = e.target.closest("#guiaBtn"), x = e.target.closest("[data-gx]"), s = e.target.closest("[data-gskip]");
  if (g) guiaToggle(!GUIA); else if (x) guiaToggle(false); else if (s) { GUIA_SALTO.add(s.dataset.gskip); guiaActualizar(); }
});
new MutationObserver(m => {
  if (m.every(x => (x.target.closest && x.target.closest("#guia-tip")) || x.target.id === "guia-tip" || [...x.addedNodes, ...x.removedNodes].every(n => n.id === "guia-tip"))) return;
  clearTimeout(guiaTimer); guiaTimer = setTimeout(() => { const b = $("#guiaBtn"); if (b) b.classList.toggle("on", GUIA); guiaActualizar(); }, 180);
}).observe(document.body, { childList: true, subtree: true });
addEventListener("scroll", guiaPosicionar, { passive: true }); addEventListener("resize", guiaPosicionar);

// ---------- Compartir: código QR y enlace ----------
function compartir() {
  const url = location.origin + location.pathname;
  const copiar = async () => {
    try { await navigator.clipboard.writeText(url); toast("Enlace copiado"); }
    catch { const t = document.createElement("textarea"); t.value = url; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); toast("Enlace copiado"); }
  };
  const ov = modal("Compartir la aplicación", `<div style="text-align:center">
      <img alt="Código QR" width="220" height="220" style="border:2px solid var(--ink);border-radius:14px;padding:8px;background:#fff" src="https://api.qrserver.com/v1/create-qr-code/?size=440x440&margin=0&data=${encodeURIComponent(url)}">
      <p class="note" style="margin:10px 0 6px">Escanea el código con el celular o comparte el enlace.</p>
      <input readonly value="${esc(url)}" onfocus="this.select()" style="width:100%;text-align:center">
      ${navigator.share ? `<p style="margin:10px 0 0"><button type="button" class="btn sm" id="qrShare">Compartir por otra app…</button></p>` : ""}</div>`,
    async () => { await copiar(); return false; }, "Copiar enlace");
  const sh = ov.querySelector("#qrShare");
  if (sh) sh.onclick = () => navigator.share({ title: "Control EFSRT", url }).catch(() => {});
  ov.querySelector("[data-x]").textContent = "Cerrar";
}
document.addEventListener("click", e => { if (e.target.closest("#qrBtn")) compartir(); });

// ---------- Orden de trabajo: 1 Docente - 2 MYPE - 3 Estudiantes - 4 Mejor trabajo (con semáforo por MYPE) ----------
const DRIVE_CARPETA = "https://drive.google.com/drive/folders/19ub_2x60bkBK6uwB3tDb0v_VumCy92B_";
function estadoSec(secId) {
  const ex = DB.extra[secId] || {};
  const mype = DB.mypes.some(m => m.sec === secId), est = (ex.estSel || []).length > 0, trab = !!trabajoActual(secId);
  const falta = [];
  if (!mype) falta.push("Paso 2: agregar la MYPE");
  if (!est) falta.push("Paso 3: elegir los estudiantes");
  if (!trab) falta.push("Paso 4: adjuntar el mejor trabajo");
  const k = !mype ? "" : (est && trab) ? "g" : (!est && !trab) ? "r" : "y";
  return { mype, est, trab, falta, k, txt: k === "g" ? "REGISTRADO" : k === "y" ? "EN PROCESO" : k === "r" ? "PENDIENTE" : "" };
}
const ledHtml = secId => { const e = estadoSec(secId); return e.k ? `<span class="led ${e.k}" title="${esc(e.falta.join(" - ") || "Todo registrado")}"><i></i>${e.txt}</span>` : ""; };
// avisa si se intenta un paso sin haber hecho los anteriores (devuelve true si debe detenerse)
function bloquea(secId, paso) {
  const e = estadoSec(secId);
  const m = !e.mype ? "Primero agrega la MYPE (paso 2)." : (paso >= 4 && !e.est) ? "Primero elige a los estudiantes (paso 3)." : "";
  if (m) { alert(m); return true; }
  return false;
}
const estudiantesTags = secId => ((DB.extra[secId] || {}).estSel || []).map(x => `<span class="tag ok">${esc(tc(x.nombre))} <button type="button" class="xq" data-qest="${esc(secId)}|${esc(x.codigo)}" title="Quitar este estudiante">×</button></span>`).join("") || `<span>Aún no elegiste estudiantes.</span>`;
function trabajoBloque(secId) {
  const url = trabajoActual(secId), ex = DB.extra[secId] || {};
  return `<div class="meta">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(ex.nombre || "Ver trabajo")} ↗</a><span>${ex.tipo === "archivo" ? "Archivo" : "Enlace"}</span>` : `<span>Aún no hay trabajo adjunto.</span>`}</div>
    <form data-trab="${esc(secId)}" class="grid" style="margin-top:8px">
      <label class="field full">Cómo quieres adjuntarlo (solo uno por sección)<select name="tipo" data-ttipo><option value="archivo">Subir archivo (PDF o Word, máx. 15 MB)${CONFIG.driveUrl ? " - se guarda en el Drive" : ""}</option><option value="link">Enlace de Google Drive (debe ser público)</option></select></label>
      <label class="field full" data-tfile><input type="file" name="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"></label>
      <div data-tlink hidden style="grid-column:1/-1"><label class="field">Enlace<input type="url" name="url" placeholder="https://drive.google.com/…"></label>
        <label class="check" style="margin-top:8px;font-size:.85rem;color:var(--ink)"><input type="checkbox" name="pub"> Confirmo que el enlace es público: Compartir, "Cualquier persona con el enlace", Lector.</label></div>
      <div class="field full"><span><button class="btn sm primary">${url ? "Reemplazar trabajo" : "Guardar trabajo"}</button> ${url ? `<button type="button" class="btn sm danger" data-tdel="${esc(secId)}">Quitar trabajo</button>` : ""}</span></div></form>`;
}
async function guardarTrabajoForm(f) {
  const sec = f.dataset.trab; if (bloquea(sec, 4)) return false;
  const tipo = f.elements.tipo.value;
  if (tipo === "link") {
    const u = f.elements.url.value.trim();
    if (!/^https:\/\//i.test(u)) throw new Error(ERR.enlace_invalido);
    if (!f.elements.pub.checked) throw new Error("Confirma que el enlace es público.");
    if (trabajoActual(sec) && trabajoActual(sec) !== u) await borrarArchivo(sec, trabajoActual(sec));
    await call("efsrt_save_trabajo", { p_sec: sec, p_tipo: "link", p_ref: u, p_nombre: "Enlace del trabajo" });
  } else {
    const file = f.elements.file.files[0]; if (!file) throw new Error("Elige un archivo.");
    const ext = (file.name.split(".").pop() || "").toLowerCase(), so = getSecs().find(x => x.id === sec), mp = DB.mypes.find(x => x.sec === sec);
    const nm = nombreArchivo("", so, mp?.asesoria || "", mp?.mype, docByKey(so?.doc)?.name, ext);
    const r = await subirArchivo(file, sec, nm, trabajoActual(sec));
    await call("efsrt_save_trabajo", { p_sec: sec, p_tipo: "link", p_ref: r.url, p_nombre: r.nombre });
  }
  toast("Trabajo guardado"); return true;
}
async function quitarEstudiante(secId, codigo) {
  const ex = DB.extra[secId] || {}, est = (ex.estSel || []).filter(x => x.codigo !== codigo).map(x => ({ codigo: x.codigo, nombre: x.nombre }));
  await call("efsrt_save_mejores", { p_sec: secId, p_est: est, p_grupo: est.length ? (ex.grupo || "") : "", p_trab: null });
}

// "Agregar datos" de una MYPE: (opcional) editar datos, paso 3 estudiantes y paso 4 mejor trabajo
function datosMype(mid) {
  if (!DB.mypes.find(x => x.id === mid)) return;
  const adm = DB.role === "admin";
  const ov = document.createElement("div"); ov.className = "ov";
  ov.innerHTML = `<div class="modal"><div id="dm"></div></div>`;
  document.body.appendChild(ov);
  const cerrar = () => { ov.remove(); document.removeEventListener("efsrt-recargado", pintar); };
  function pintar() {
    if (!ov.isConnected) return document.removeEventListener("efsrt-recargado", pintar);
    const m = DB.mypes.find(x => x.id === mid); if (!m) return cerrar();
    const s = getSecs().find(x => x.id === m.sec) || {}, d = docByKey(m.doc) || {}, e = estadoSec(m.sec);
    ov.querySelector("#dm").innerHTML = `<div class="row" style="margin:0 0 6px"><h2 style="margin:0">Agregar datos</h2>${ledHtml(m.sec)}</div>
      <p class="sub" style="margin:0 0 10px"><b>${esc(m.mype)}</b> - RUC ${esc(m.ruc)} - ${esc(d.name || "")} - NRC ${esc(s.nrc || "")} - ${esc(s.seccion || "")}</p>
      ${e.falta.length ? `<div class="warnbox">Falta: ${esc(e.falta.join(" - "))}</div>` : `<div class="okbox">Todo registrado.</div>`}
      <details class="opc"><summary>Editar datos (opcional)</summary><div class="chips" style="margin-top:8px"><button type="button" class="btn sm" data-acc="mype">Editar datos de la MYPE</button>${adm && d.key ? `<button type="button" class="btn sm" data-acc="doc">Editar datos del docente</button>` : ""}</div></details>
      <div class="paso"><div class="ph"><span class="n">3</span><b>Estudiantes</b></div><div class="meta">${estudiantesTags(m.sec)}</div>
        <p style="margin:8px 0 0"><button type="button" class="btn sm primary" data-acc="est">Elegir / agregar estudiantes</button></p></div>
      <div class="paso ${e.est ? "" : "bloq"}"><div class="ph"><span class="n">4</span><b>Mejor trabajo</b></div>${trabajoBloque(m.sec)}</div>
      <div class="acts"><button type="button" class="btn" data-x>Cerrar</button></div>`;
  }
  ov.onmousedown = e => { if (e.target === ov) cerrar(); };
  ov.addEventListener("click", e => {
    if (e.target.closest("[data-x]")) return cerrar();
    const a = e.target.closest("[data-acc]"); if (!a) return;
    const m = DB.mypes.find(x => x.id === mid); if (!m) return;
    if (a.dataset.acc === "est") { if (!bloquea(m.sec, 3)) elegirMejores(m.sec); }
    if (a.dataset.acc === "mype") { cerrar(); mypeForm(m, null); }
    if (a.dataset.acc === "doc") { const d = docByKey(m.doc); if (d) { cerrar(); editDoc(d); } }
  });
  document.addEventListener("efsrt-recargado", pintar);
  pintar();
}

// acciones comunes (tarjetas del docente, Registros y el cuadro "Agregar datos")
document.addEventListener("change", e => {
  const s = e.target.closest("[data-ttipo]"); if (!s) return;
  const f = s.closest("form"), l = s.value === "link"; f.querySelector("[data-tfile]").hidden = l; f.querySelector("[data-tlink]").hidden = !l;
});
document.addEventListener("submit", async e => {
  const f = e.target.closest("form[data-trab]"); if (!f) return;
  e.preventDefault(); const btn = e.submitter; if (btn) btn.disabled = true;
  try { if ((await guardarTrabajoForm(f)) !== false) await reload(); } catch (x) { fail(x); }
  if (btn) btn.disabled = false;
}, true);
document.addEventListener("click", async e => {
  const q = e.target.closest("[data-qest]");
  if (q) { const [sec, cod] = q.dataset.qest.split("|"); if (!confirm("¿Quitar a este estudiante de los mejores?")) return;
    try { await quitarEstudiante(sec, cod); toast("Estudiante quitado"); await reload(); } catch (x) { fail(x); } return; }
  const t = e.target.closest("[data-tdel]");
  if (t) { if (!confirm("¿Quitar el trabajo adjunto? También se borra del Drive.")) return;
    try { await borrarArchivo(t.dataset.tdel, trabajoActual(t.dataset.tdel)); await call("efsrt_save_trabajo", { p_sec: t.dataset.tdel, p_tipo: "quitar" }); toast("Trabajo quitado"); await reload(); } catch (x) { fail(x); } return; }
  const d = e.target.closest("[data-datos]"); if (d) datosMype(d.dataset.datos);
});
