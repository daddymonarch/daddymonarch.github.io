import { ensureDeviceKey, encryptMessage, decryptMessage } from "./crypto.js";
import { API_BASE, GOOGLE_CLIENT_ID, STRINGS, decodeJwt, tokenFresh, sortFriends,
  threadsMap, totalUnread, initials, fmtTime, preview, inviteTokenFromUrl, MOBILE_URL,
  sortGroups, totalGroupUnread, eligibleToAdd, groupMemberNames } from "./logic.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let lang = localStorage.getItem("cp-lang") || (navigator.language?.startsWith("es") ? "es" : "en");
const t = () => STRINGS[lang];
// Persistent CrownPlay session (90-day, rotating) — Google token used once to mint it.
let sess = JSON.parse(localStorage.getItem("cp-session") || "null");
let token = sess?.sessionToken || "";
function saveSession(s){ sess=s; token=s?.sessionToken||"";
  if(s) localStorage.setItem("cp-session",JSON.stringify(s)); else localStorage.removeItem("cp-session");
  localStorage.removeItem("cp-token"); }
async function exchangeSession(googleToken){
  const r=await fetch(API_BASE+"/auth/session",{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${googleToken}`},body:JSON.stringify({device:"phone"})});
  const d=await r.json().catch(()=>({})); if(!r.ok||!d.sessionToken) throw new Error(d.error||"Sign-in failed.");
  saveSession(d); }
async function rotateSession(){ if(!sess) return false;
  try{ const r=await fetch(API_BASE+"/auth/refresh",{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${token}`},body:"{}"});
    const d=await r.json().catch(()=>({})); if(r.ok&&d.sessionToken){ saveSession(d); return true; } }catch{}
  return false; }
let me = null, friends = [], threads = [], privacy = null;
let groups = [], groupsError = false;
let current = null; // friend in open chat
let currentGroup = null; // group in open group chat
let deviceKey = null, friendKeys = [], myKeys = [], keyWarning = "";
const keyStorage = { get: async () => JSON.parse(localStorage.getItem("cp-device-key") || "null"),
  set: async (o) => localStorage.setItem("cp-device-key", JSON.stringify(o)) };
async function setupEncryption() {
  deviceKey = await ensureDeviceKey(keyStorage, "Phone");
  await api("/keys", { method: "POST", body: { deviceId: deviceKey.deviceId, label: deviceKey.label, publicKey: deviceKey.publicKey } });
}
let timers = [];

function sessionClaims() { return sess && Date.parse(sess.expiresAt) > Date.now() ? sess : null; }
function show(view) {
  for (const v of ["signin", "friends", "chat", "group"]) $(`#${v}-view`).hidden = v !== view;
}
async function api(path, opts = {}) {
  const r = await fetch(API_BASE + path, { ...opts,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !opts._retried && await rotateSession()) return api(path,{...opts,_retried:true});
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
  $("#groups-heading").textContent = t().groups;
  $("#create-group-label").textContent = t().createGroup;
  $("#group-name").placeholder = t().groupName;
  $("#pick-friends-label").textContent = t().pickFriends;
  $("#create-group-btn").textContent = t().createGroup;
  $("#group-draft").placeholder = t().message;
  $("#group-send-btn").textContent = t().send;
  $("#group-leave-btn").textContent = t().leaveGroup;
  $("#group-encryption").textContent = "⚠ " + t().groupNotEncrypted;
  if (me) renderFriends();
  if (currentGroup) renderGroupHead();
}
$("#lang-btn").onclick = () => { lang = lang === "es" ? "en" : "es"; localStorage.setItem("cp-lang", lang); applyLang(); };

// ---- Google sign-in (GIS) once -> 90-day CrownPlay session, rotated before expiry. ----
function initGoogle() {
  if (!window.google?.accounts?.id) { setTimeout(initGoogle, 300); return; }
  google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, auto_select: true,
    callback: async (resp) => {
      if (!resp.credential) return;
      try { await exchangeSession(resp.credential); $("#signin-error").textContent = ""; start(); }
      catch(e){ $("#signin-error").textContent = e.message; }
    } });
  google.accounts.id.renderButton($("#google-btn"),
    { theme: "filled_black", size: "large", shape: "pill", text: "signin_with", width: 280 });
  if (!sessionClaims()) google.accounts.id.prompt();
}
function signOut(msg = "") {
  if (token) fetch(API_BASE+"/auth/logout",{method:"POST",headers:{authorization:`Bearer ${token}`}}).catch(()=>{});
  saveSession(null); me = null; current = null; currentGroup = null; groups = [];
  timers.forEach(clearInterval); timers = [];
  window.google?.accounts?.id?.disableAutoSelect();
  $("#signin-error").textContent = msg;
  show("signin");
}
$("#signout-btn").onclick = () => signOut();

// ---- Friends ----
async function refresh() {
  const [fr, th, gr] = await Promise.all([api("/friends"), api("/messages/threads").catch(() => ({ threads: [] })),
    api("/groups").then(d => ({ groups: d.groups || [], error: false })).catch(() => ({ groups: null, error: true }))]);
  me = fr.me; friends = fr.friends || []; privacy = fr.privacy; threads = th.threads || [];
  if (gr.groups) { groups = gr.groups; groupsError = false; } else groupsError = true;
  const unread = totalUnread(threads) + totalGroupUnread(groups);
  $("#unread-badge").hidden = !unread;
  $("#unread-badge").textContent = unread > 99 ? "99+" : String(unread);
  if (navigator.setAppBadge) (unread ? navigator.setAppBadge(unread) : navigator.clearAppBadge?.()).catch?.(() => {});
  if (current) { const f = friends.find(x => x.sub === current.sub); if (f) { current = f; renderChatHead(); } }
  if (currentGroup) { const g = groups.find(x => x.id === currentGroup.id); if (g) { currentGroup = g; renderGroupHead(); } }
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
  renderGroups();
}
function renderGroups() {
  const list = sortGroups(groups);
  $("#groups-list").innerHTML = groupsError && !list.length
    ? `<div class="card sub">${t().groupsUnavailable}</div>`
    : list.length ? list.map(g => {
      const senderName = g.last ? (g.members.find(m => m.sub === g.last.sender)?.name || "") : "";
      const lastText = g.last ? preview((g.last.sender === me.sub ? t().you : senderName) + ": " + g.last.body) : "";
      return `<button class="friend-row card" data-group="${esc(g.id)}">
        <span class="avatar">${esc(initials(g.name))}</span>
        <div class="grow"><strong>${esc(g.name)}</strong>
        <div class="sub">${g.members.length} ${t().members}${lastText ? " · " + esc(lastText) : ""}</div></div>
        ${g.last ? `<span class="sub time">${esc(fmtTime(g.last.createdAt, Date.now(), lang))}</span>` : ""}
        ${g.unread ? `<span class="badge">${g.unread}</span>` : ""}</button>`;
    }).join("") : `<div class="card sub">${t().noGroups}</div>`;
  document.querySelectorAll("#groups-list [data-group]").forEach(b =>
    b.onclick = () => openGroup(groups.find(g => g.id === b.dataset.group)));
  const accepted = friends.filter(f => f.status === "accepted");
  const checked = new Set([...document.querySelectorAll("#group-pick input:checked")].map(i => i.value));
  $("#group-pick").innerHTML = accepted.length ? accepted.map(f => `
    <label class="pick-row"><input type="checkbox" value="${esc(f.sub)}"${checked.has(f.sub) ? " checked" : ""}>
    ${avatar(f)}<span class="grow"><strong>${esc(f.name)}${f.pro ? " 👑" : ""}</strong></span></label>`).join("")
    : `<p class="sub">${t().needFriendFirst}</p>`;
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
  current = friend; currentGroup = null; friendKeys = []; myKeys = []; keyWarning = ""; renderChatHead(); show("chat");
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

// ---- Group chat (same groups as desktop; NOT end-to-end encrypted) ----
$("#create-group-form").onsubmit = async (e) => {
  e.preventDefault();
  const name = $("#group-name").value.trim(); if (!name) return;
  const members = [...document.querySelectorAll("#group-pick input:checked")].map(i => i.value);
  try {
    const r = await api("/groups", { method: "POST", body: { name, members } });
    $("#group-name").value = ""; $("#group-status").textContent = "";
    await refresh();
    openGroup(groups.find(g => g.id === r.group.id) || r.group);
  } catch (err) { $("#group-status").textContent = err.message; }
};
function renderGroupHead() {
  if (!currentGroup) return;
  $("#group-name-head").textContent = currentGroup.name;
  $("#group-members").textContent = `${currentGroup.members.length} ${t().members} · ${groupMemberNames(currentGroup, me?.sub, t().you)}`;
  $("#group-encryption").textContent = "⚠ " + t().groupNotEncrypted;
  const isOwner = currentGroup.ownerSub === me?.sub;
  $("#group-leave-btn").hidden = isOwner;
  $("#group-member-list").innerHTML = currentGroup.members.map(m => `
    <div class="member-row">${avatar(m)}<div class="grow"><strong>${esc(m.sub === me?.sub ? t().you : m.name)}${m.pro ? " 👑" : ""}</strong>
    <div class="sub">${m.role === "owner" ? t().owner : ""}</div></div>
    ${isOwner && m.sub !== me?.sub ? `<button class="ghost remove-member" data-sub="${esc(m.sub)}" type="button">${t().remove}</button>` : ""}</div>`).join("");
  document.querySelectorAll(".remove-member").forEach(b => b.onclick = async () => {
    try { await api(`/groups/${encodeURIComponent(currentGroup.id)}/members/${encodeURIComponent(b.dataset.sub)}`, { method: "DELETE" });
      await refresh(); } catch (err) { $("#group-error").textContent = err.message; }
  });
  if (!isOwner) { $("#group-add").innerHTML = `<p class="sub">${t().ownerOnlyAdd}</p>`; return; }
  const eligible = eligibleToAdd(friends, currentGroup);
  $("#group-add").innerHTML = eligible.length ? `
    <label for="group-add-select">${t().pickFriends}</label>
    <div class="row"><select id="group-add-select">${eligible.map(f =>
      `<option value="${esc(f.sub)}">${esc(f.name)}</option>`).join("")}</select>
    <button id="group-add-btn" type="button">${t().addToGroup}</button></div>`
    : `<p class="sub">${t().noOneToAdd}</p>`;
  const addBtn = $("#group-add-btn");
  if (addBtn) addBtn.onclick = async () => {
    try { await api(`/groups/${encodeURIComponent(currentGroup.id)}/members`,
      { method: "POST", body: { sub: $("#group-add-select").value } });
      await refresh(); } catch (err) { $("#group-error").textContent = err.message; }
  };
}
async function loadGroupMessages(scroll = true) {
  if (!currentGroup) return;
  const d = await api(`/groups/${encodeURIComponent(currentGroup.id)}/messages?limit=100`);
  if (d.group) { currentGroup = d.group; renderGroupHead(); }
  const box = $("#group-msgs");
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  const messages = d.messages || [];
  box.innerHTML = messages.length ? messages.map(m => `
    <div class="msg ${m.fromMe ? "me" : "them"}">${m.fromMe ? "" : `<span class="sender">${esc(m.name || "Player")}</span>`}${esc(m.body)}
    <span class="msg-time">${t().notEncrypted} · ${esc(fmtTime(m.createdAt, Date.now(), lang))}</span></div>`).join("")
    : `<p class="sub center">${t().noMessages}</p>`;
  if (scroll || nearBottom) box.scrollTop = box.scrollHeight;
}
async function openGroup(group) {
  if (!group) return;
  currentGroup = group; current = null; renderGroupHead(); show("group");
  $("#group-error").textContent = "";
  try { await loadGroupMessages(); refresh().catch(() => {}); }
  catch (e) { $("#group-error").textContent = e.message; }
  $("#group-draft").focus();
}
$("#group-back-btn").onclick = () => { currentGroup = null; show("friends"); refresh().catch(() => {}); };
$("#group-send-form").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("#group-draft").value.trim(); if (!text || !currentGroup) return;
  $("#group-draft").value = "";
  try {
    await api(`/groups/${encodeURIComponent(currentGroup.id)}/messages`, { method: "POST", body: { body: text } });
    await loadGroupMessages();
  } catch (err) { $("#group-error").textContent = err.message; $("#group-draft").value = text; }
};
$("#group-leave-btn").onclick = async () => {
  if (!currentGroup || !me) return;
  try {
    await api(`/groups/${encodeURIComponent(currentGroup.id)}/members/${encodeURIComponent(me.sub)}`, { method: "DELETE" });
    currentGroup = null; show("friends"); await refresh();
  } catch (err) { $("#group-error").textContent = err.message; }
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
  if (Date.parse(sess.expiresAt) - Date.now() < 45*86400_000) rotateSession();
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
    setInterval(() => { if (!document.hidden && current) loadMessages(false).catch(() => {});
      if (!document.hidden && currentGroup) loadGroupMessages(false).catch(() => {}); }, 5_000),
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
