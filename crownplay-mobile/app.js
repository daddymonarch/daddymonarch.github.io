import { ensureDeviceKey, encryptMessage, decryptMessage } from "./crypto.js";
import { API_BASE, GOOGLE_CLIENT_ID, STRINGS, decodeJwt, tokenFresh, sortFriends,
  threadsMap, totalUnread, initials, fmtTime, preview, inviteTokenFromUrl, MOBILE_URL } from "./logic.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let lang = localStorage.getItem("cp-lang") || (navigator.language?.startsWith("es") ? "es" : "en");
const t = () => STRINGS[lang];
let token = localStorage.getItem("cp-token") || "";
let me = null, friends = [], threads = [], privacy = null;
let current = null; // friend in open chat
let deviceKey = null, friendKeys = [], myKeys = [], keyWarning = "";
const keyStorage = { get: async () => JSON.parse(localStorage.getItem("cp-device-key") || "null"),
  set: async (o) => localStorage.setItem("cp-device-key", JSON.stringify(o)) };
async function setupEncryption() {
  deviceKey = await ensureDeviceKey(keyStorage, "Phone");
  await api("/keys", { method: "POST", body: { deviceId: deviceKey.deviceId, label: deviceKey.label, publicKey: deviceKey.publicKey } });
}
let timers = [];

function sessionClaims() { const c = decodeJwt(token); return tokenFresh(c) ? c : null; }
function show(view) {
  for (const v of ["signin", "friends", "chat"]) $(`#${v}-view`).hidden = v !== view;
}
async function api(path, opts = {}) {
  const r = await fetch(API_BASE + path, { ...opts,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) { signOut(t().sessionExpired); throw new Error(t().sessionExpired); }
  if (!r.ok) throw new Error(data.error || `CrownPlay server ${r.status}`);
  return data;
}
const heartbeat = () => { if (!document.hidden && sessionClaims()) api("/presence/heartbeat", { method: "POST", body: { source: "mobile" } }).catch(() => {}); };

function applyLang() {
  document.documentElement.lang = lang;
  $("#lang-btn").textContent = lang === "es" ? "EN" : "ES";
  $("#subtitle").textContent = lang === "es" ? "Amigos y chat" : "Friends & Chat";
  $("#signin-text").textContent = t().signIn;
  $("#chat-only").textContent = t().chatOnly;
  $("#ios-install").textContent = /iphone|ipad/i.test(navigator.userAgent) ? t().iosInstall : "";
  $("#search").placeholder = t().search;
  $("#add-label").textContent = t().addFriend;
  $("#add-code").placeholder = t().friendCode;
  $("#add-btn").textContent = t().addFriend;
  $("#presence-label").textContent = t().presence;
  const sel = $("#presence");
  sel.options[0].textContent = t().pub; sel.options[1].textContent = t().friendsOnly; sel.options[2].textContent = t().appearOffline;
  $("#signout-btn").textContent = t().signOut;
  $("#draft").placeholder = t().message;
  $("#send-btn").textContent = t().send;
  $("#install-btn").textContent = t().install;
  $("#search-players-label").textContent = t().searchPlayers;
  $("#search-players").placeholder = t().searchPlayers;
  $("#invite-label").textContent = t().inviteLink;
  $("#invite-hint").textContent = t().inviteHint;
  $("#share-invite").textContent = t().shareInvite;
  $("#redeem-input").placeholder = t().pasteInvite;
  $("#redeem-btn").textContent = t().redeem;
  if (me) renderFriends();
}
$("#lang-btn").onclick = () => { lang = lang === "es" ? "en" : "es"; localStorage.setItem("cp-lang", lang); applyLang(); };

// ---- Google sign-in (GIS). Token lasts ~1h; re-sign-in after expiry. ----
function initGoogle() {
  if (!window.google?.accounts?.id) { setTimeout(initGoogle, 300); return; }
  google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, auto_select: true,
    callback: (resp) => {
      if (!resp.credential) return;
      token = resp.credential; localStorage.setItem("cp-token", token);
      $("#signin-error").textContent = ""; start();
    } });
  google.accounts.id.renderButton($("#google-btn"),
    { theme: "filled_black", size: "large", shape: "pill", text: "signin_with", width: 280 });
  if (!sessionClaims()) google.accounts.id.prompt();
}
function signOut(msg = "") {
  token = ""; me = null; current = null;
  localStorage.removeItem("cp-token");
  timers.forEach(clearInterval); timers = [];
  window.google?.accounts?.id?.disableAutoSelect();
  $("#signin-error").textContent = msg;
  show("signin");
}
$("#signout-btn").onclick = () => signOut();

// ---- Friends ----
async function refresh() {
  const [fr, th] = await Promise.all([api("/friends"), api("/messages/threads").catch(() => ({ threads: [] }))]);
  me = fr.me; friends = fr.friends || []; privacy = fr.privacy; threads = th.threads || [];
  const unread = totalUnread(threads);
  $("#unread-badge").hidden = !unread;
  $("#unread-badge").textContent = unread > 99 ? "99+" : String(unread);
  if (navigator.setAppBadge) (unread ? navigator.setAppBadge(unread) : navigator.clearAppBadge?.()).catch?.(() => {});
  if (current) { const f = friends.find(x => x.sub === current.sub); if (f) { current = f; renderChatHead(); } }
  renderFriends();
}
function avatar(f) {
  return f.avatarUrl ? `<img class="avatar" src="${esc(f.avatarUrl)}" alt="">`
    : `<span class="avatar">${esc(initials(f.name))}</span>`;
}
function renderFriends() {
  if (!me) return;
  $("#me-card").innerHTML = `<div class="friend-row static">${avatar(me)}
    <div class="grow"><strong>${esc(me.name)}${me.pro ? " 👑" : ""}</strong>
    <div class="sub"><span class="dot ${me.online ? "on" : ""}"></span> ${me.online ? t().online : t().offline}</div></div></div>
    <div class="row sub"><span>${t().yourCode}: <strong class="code">${esc(me.friendCode || "")}</strong></span>
    <button id="copy-code" class="ghost" type="button">${t().copy}</button></div>`;
  $("#copy-code").onclick = async (e) => {
    try { await navigator.clipboard.writeText(me.friendCode || ""); e.target.textContent = t().copied; } catch {}
  };
  if (privacy) $("#presence").value = privacy.presenceVisibility || "friends";
  const incoming = friends.filter(f => f.status === "incoming");
  const outgoing = friends.filter(f => f.status === "outgoing");
  $("#requests").innerHTML =
    (incoming.length ? `<h2>${t().requests}</h2>` + incoming.map(f => `
      <div class="card friend-row">${avatar(f)}<div class="grow"><strong>${esc(f.name)}</strong>
      <div class="sub">${t().wants}</div></div>
      <button class="accept" data-sub="${esc(f.sub)}">${t().accept}</button>
      <button class="ghost decline" data-sub="${esc(f.sub)}">${t().decline}</button></div>`).join("") : "")
    + outgoing.map(f => `<div class="card friend-row">${avatar(f)}<div class="grow">
      <strong>${esc(f.name)}</strong><div class="sub">${t().sent}</div></div></div>`).join("");
  document.querySelectorAll(".accept").forEach(b => b.onclick = () => friendAction(b.dataset.sub, "accept"));
  document.querySelectorAll(".decline").forEach(b => b.onclick = () => friendAction(b.dataset.sub, "decline"));

  const q = $("#search").value.trim().toLowerCase();
  const bySub = threadsMap(threads);
  const accepted = sortFriends(friends.filter(f => f.status === "accepted" &&
    (!q || f.name.toLowerCase().includes(q))), bySub);
  $("#friends-list").innerHTML = accepted.length ? accepted.map(f => {
    const th = bySub.get(f.sub);
    return `<button class="friend-row card" data-sub="${esc(f.sub)}">${avatar(f)}
      <div class="grow"><strong>${esc(f.name)}${f.pro ? " 👑" : ""}</strong>
      <div class="sub"><span class="dot ${f.online ? "on" : ""}"></span> ${f.online ? t().online : t().offline}${
        th?.last ? ` · ${th.last.encrypted ? "🔒 " + t().encrypted : esc(preview((th.last.fromMe ? t().you + ": " : "") + th.last.body))}` : ""}</div></div>
      ${th?.last ? `<span class="sub time">${esc(fmtTime(th.last.createdAt, Date.now(), lang))}</span>` : ""}
      ${th?.unread ? `<span class="badge">${th.unread}</span>` : ""}</button>`;
  }).join("") : `<div class="card sub">${t().noFriends}</div>`;
  document.querySelectorAll("#friends-list .friend-row").forEach(b =>
    b.onclick = () => openChat(friends.find(f => f.sub === b.dataset.sub)));
}
$("#search").oninput = renderFriends;
async function friendAction(sub, action) {
  try { await api(`/friends/${encodeURIComponent(sub)}/${action}`, { method: "POST", body: {} }); await refresh(); }
  catch (e) { $("#add-status").textContent = e.message; }
}
$("#add-form").onsubmit = async (e) => {
  e.preventDefault();
  const code = $("#add-code").value.trim(); if (!code) return;
  try {
    const r = await api("/friends", { method: "POST", body: { code } });
    $("#add-code").value = "";
    $("#add-status").textContent = r.status === "accepted" ? "✓" : t().sent;
    await refresh();
  } catch (err) { $("#add-status").textContent = err.message; }
};

// ---- Search players, invite links ----
let searchTimer = null;
$("#search-players").oninput = (e) => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  if (q.length < 2) { $("#search-results").innerHTML = ""; return; }
  $("#search-results").innerHTML = `<p class="sub">${t().searching}</p>`;
  searchTimer = setTimeout(async () => {
    try {
      const { players } = await api(`/friends/search?q=${encodeURIComponent(q)}`);
      $("#search-results").innerHTML = players.length ? players.map(f => `
        <div class="friend-row search-row">${avatar(f)}
        <div class="grow"><strong>${esc(f.name)}${f.pro ? " 👑" : ""}</strong>
        <div class="sub"><span class="dot ${f.online ? "on" : ""}"></span> ${f.online ? t().online : t().offline}</div></div>
        ${f.status === "accepted" ? `<span class="sub">${t().friendsAlready}</span>`
          : f.status === "outgoing" ? `<span class="sub">${t().sent}</span>`
          : f.status === "incoming" ? `<button class="accept-search" data-sub="${esc(f.sub)}">${t().accept}</button>`
          : `<button class="add-search" data-sub="${esc(f.sub)}">${t().add}</button>`}
        </div>`).join("") : `<p class="sub">${t().noPlayers}</p>`;
      document.querySelectorAll(".add-search").forEach(b => b.onclick = async () => {
        try { await api("/friends", { method: "POST", body: { sub: b.dataset.sub } });
          b.outerHTML = `<span class="sub">${t().sent}</span>`; await refresh(); }
        catch (err) { $("#add-status").textContent = err.message; }
      });
      document.querySelectorAll(".accept-search").forEach(b => b.onclick = () => friendAction(b.dataset.sub, "accept"));
    } catch (err) { $("#search-results").innerHTML = `<p class="err">${esc(err.message)}</p>`; }
  }, 350);
};
$("#share-invite").onclick = async () => {
  try {
    const inv = await api("/friends/invite", { method: "POST", body: { days: 7, maxUses: 25 } });
    const link = `${MOBILE_URL}?invite=${encodeURIComponent(inv.token)}`;
    if (navigator.share) await navigator.share({ title: "CrownPlay", text: link, url: link });
    else { await navigator.clipboard.writeText(link); $("#add-status").textContent = t().copied; }
  } catch (err) { if (err.name !== "AbortError") $("#add-status").textContent = err.message; }
};
async function redeemInvite(raw) {
  const token = inviteTokenFromUrl(raw);
  if (!token) throw new Error(t().pasteInvite);
  const r = await api("/friends/invite/redeem", { method: "POST", body: { token } });
  $("#add-status").textContent = t().inviteAccepted;
  await refresh();
  return r;
}
$("#redeem-form").onsubmit = async (e) => {
  e.preventDefault();
  try { await redeemInvite($("#redeem-input").value); $("#redeem-input").value = ""; }
  catch (err) { $("#add-status").textContent = err.message; }
};

$("#presence").onchange = async (e) => {
  try { privacy = await api("/friends/privacy", { method: "POST", body: { presenceVisibility: e.target.value } }); heartbeat(); await refresh(); }
  catch (err) { $("#add-status").textContent = err.message; }
};

// ---- Chat ----
function renderChatHead() {
  $("#chat-name").textContent = current.name + (current.pro ? " 👑" : "");
  $("#chat-dot").className = "dot" + (current.online ? " on" : "");
  $("#chat-state").textContent = (current.online ? t().online : t().offline) + (friendKeys.length ? " · 🔒 " + t().encrypted : " · " + t().notEncrypted) + (keyWarning ? " " + keyWarning : "");
}
async function loadMessages(scroll = true) {
  if (!current) return;
  const { messages } = await api(`/messages/${encodeURIComponent(current.sub)}?limit=100`);
  const box = $("#msgs");
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  const senderKeys = new Map([...friendKeys, ...myKeys].map(k => [k.deviceId, k.publicKey]));
  const rendered = [];
  for (const m of messages || []) {
    let body = m.body, label = m.encrypted ? "🔒" : t().notEncrypted;
    if (m.encrypted) {
      try { body = await decryptMessage(m, deviceKey, senderKeys.get(m.envelope.senderDevice)) ?? t().cantDecrypt; }
      catch { body = t().cantDecrypt; }
    }
    rendered.push(`<div class="msg ${m.fromMe ? "me" : "them"}">${esc(body)}
      <span class="msg-time">${label} · ${esc(fmtTime(m.createdAt, Date.now(), lang))}</span></div>`);
  }
  box.innerHTML = rendered.length ? rendered.join("") : `<p class="sub center">${t().noMessages}</p>`;
  if (scroll || nearBottom) box.scrollTop = box.scrollHeight;
}
async function openChat(friend) {
  if (!friend) return;
  current = friend; friendKeys = []; myKeys = []; keyWarning = ""; renderChatHead(); show("chat");
  try {
    const [fk, mk] = await Promise.all([api(`/keys/${encodeURIComponent(friend.sub)}`),
      api(`/keys/${encodeURIComponent(me.sub)}`)]);
    friendKeys = fk.keys || []; myKeys = mk.keys || [];
    const pinNow = friendKeys.map(k => k.deviceId + ":" + k.publicKey).sort().join("|");
    const pins = JSON.parse(localStorage.getItem("cp-key-pins") || "{}");
    if (pins[friend.sub] && pins[friend.sub] !== pinNow) keyWarning = t().keyChanged;
    pins[friend.sub] = pinNow; localStorage.setItem("cp-key-pins", JSON.stringify(pins));
    renderChatHead();
  } catch {}
  $("#chat-error").textContent = "";
  try { await loadMessages(); refresh().catch(() => {}); }
  catch (e) { $("#chat-error").textContent = e.message; }
  $("#draft").focus();
}
$("#back-btn").onclick = () => { current = null; show("friends"); refresh().catch(() => {}); };
$("#send-form").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("#draft").value.trim(); if (!text || !current) return;
  $("#draft").value = "";
  try {
    if (friendKeys.length && deviceKey) {
      const envelope = await encryptMessage(text, deviceKey, [...friendKeys, ...myKeys]);
      await api(`/messages/${encodeURIComponent(current.sub)}`, { method: "POST", body: { envelope } });
    } else {
      await api(`/messages/${encodeURIComponent(current.sub)}`, { method: "POST", body: { body: text } });
    }
    await loadMessages();
  }
  catch (err) { $("#chat-error").textContent = err.message; $("#draft").value = text; }
};

// ---- Install prompt ----
let installEvent = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); installEvent = e; $("#install-btn").hidden = false;
});
$("#install-btn").onclick = async () => { if (installEvent) { installEvent.prompt(); installEvent = null; $("#install-btn").hidden = true; } };

// ---- Boot ----
async function start() {
  if (!sessionClaims()) { show("signin"); return; }
  show("friends");
  $("#friends-list").innerHTML = `<div class="card sub">${t().loading}</div>`;
  try { await refresh(); setupEncryption().catch(() => {});
    const pendingInvite = sessionStorage.getItem("cp-invite");
    if (pendingInvite) { sessionStorage.removeItem("cp-invite");
      redeemInvite(pendingInvite).catch(err => { $("#add-status").textContent = err.message; }); }
  } catch (e) { if (sessionClaims()) $("#friends-list").innerHTML = `<div class="card err">${esc(e.message)}</div>`; }
  heartbeat();
  timers.forEach(clearInterval);
  timers = [
    setInterval(heartbeat, 45_000),
    setInterval(() => { if (!document.hidden && sessionClaims()) refresh().catch(() => {}); }, 20_000),
    setInterval(() => { if (!document.hidden && current) loadMessages(false).catch(() => {}); }, 5_000),
  ];
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && sessionClaims()) { heartbeat(); refresh().catch(() => {}); } });
const inviteParam = inviteTokenFromUrl(location.href);
if (inviteParam) { sessionStorage.setItem("cp-invite", inviteParam);
  history.replaceState(null, "", location.pathname); }
applyLang();
initGoogle();
start();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
