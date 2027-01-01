// CrownPlay Mobile pure logic — no DOM, unit-tested in Node.
export const API_BASE = "https://crownplay-store.monarchsmaze.workers.dev";
// Web OAuth client (same one the Chrome extension uses). Public ID, not a secret.
// Google Cloud: add authorized JavaScript origins for wherever this PWA is hosted.
export const GOOGLE_CLIENT_ID = "632461473580-edjcfo1a388eivsmf418otgp4fhlllm3.apps.googleusercontent.com";

export function decodeJwt(token) {
  try {
    const p = String(token || "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(p.padEnd(Math.ceil(p.length / 4) * 4, "=")));
  } catch { return null; }
}
export function tokenFresh(claims, nowMs = Date.now()) {
  return !!claims && claims.exp * 1000 > nowMs + 60_000;
}
/** Accepted friends first: online, then unread, then most recent message, then name. */
export function sortFriends(friends, threadsBySub = new Map()) {
  return [...(friends || [])].sort((a, b) => {
    const ta = threadsBySub.get(a.sub), tb = threadsBySub.get(b.sub);
    return (Number(!!b.online) - Number(!!a.online))
      || ((tb?.unread || 0) - (ta?.unread || 0))
      || String(tb?.last?.createdAt || "").localeCompare(String(ta?.last?.createdAt || ""))
      || String(a.name || "").localeCompare(String(b.name || ""));
  });
}
export function threadsMap(threads) {
  return new Map((threads || []).map(t => [t.sub, t]));
}
export function totalUnread(threads) {
  return (threads || []).reduce((n, t) => n + (t.unread || 0), 0);
}
/** Groups: unread first, then most recent message, then name. Same groups as desktop. */
export function sortGroups(groups) {
  return [...(groups || [])].sort((a, b) =>
    ((b.unread || 0) - (a.unread || 0))
    || String(b.last?.createdAt || b.createdAt || "").localeCompare(String(a.last?.createdAt || a.createdAt || ""))
    || String(a.name || "").localeCompare(String(b.name || "")));
}
export function totalGroupUnread(groups) {
  return (groups || []).reduce((n, g) => n + (g.unread || 0), 0);
}
/** Accepted friends the owner can still add (server: owner-only, owner's friends only). */
export function eligibleToAdd(friends, group) {
  const inGroup = new Set((group?.members || []).map(m => m.sub));
  return (friends || []).filter(f => f.status === "accepted" && !inGroup.has(f.sub));
}
export function groupMemberNames(group, meSub, youLabel = "You") {
  return (group?.members || []).map(m => m.sub === meSub ? youLabel : (m.name || "Player")).join(", ");
}
export function initials(name) {
  const parts = String(name || "Player").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "P") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}
export function fmtTime(iso, nowMs = Date.now(), lang = "en") {
  const t = Date.parse(iso || ""); if (!t) return "";
  const d = new Date(t), now = new Date(nowMs);
  const sameDay = d.toDateString() === now.toDateString();
  const yesterday = new Date(nowMs - 86400_000).toDateString() === d.toDateString();
  const time = d.toLocaleTimeString(lang === "es" ? "es" : "en-US", { hour: "numeric", minute: "2-digit" });
  if (sameDay) return time;
  if (yesterday) return (lang === "es" ? "Ayer " : "Yesterday ") + time;
  return d.toLocaleDateString(lang === "es" ? "es" : "en-US", { month: "short", day: "numeric" }) + " " + time;
}
export function preview(body, max = 60) {
  const s = String(body || "").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}
export const STRINGS = {
  en: { friends: "Friends", online: "Online", offline: "Offline", signIn: "Sign in with Google — same account as CrownPlay on PC.",
    noFriends: "No friends yet. Add one with their friend code.", addFriend: "Add friend", friendCode: "Friend code",
    yourCode: "Your friend code", copy: "Copy", copied: "Copied", requests: "Requests", wants: "wants to be friends",
    accept: "Accept", decline: "Decline", sent: "Request sent", message: "Message…", send: "Send",
    noMessages: "No messages yet. Say hi.", signOut: "Sign out", presence: "Who sees you online",
    pub: "Public", friendsOnly: "Friends only", appearOffline: "Appear offline", install: "Install app",
    search: "Search friends", sessionExpired: "Session expired — sign in again.", loading: "Loading…",
    chatOnly: "Friends and chat only. Games stay on PC for now.", back: "Back", retry: "Retry",
    iosInstall: "On iPhone: Share → Add to Home Screen.", you: "You",
    searchPlayers: "Search players by username", add: "Add", friendsAlready: "Friends",
    noPlayers: "No players match. Check the spelling, or use their friend code.",
    inviteLink: "Invite link", shareInvite: "Share invite link", inviteHint: "Anyone with the link becomes your friend. Expires in 7 days.",
    pasteInvite: "Paste an invite link", redeem: "Use invite", inviteAccepted: "You're friends now.",
    searching: "Searching…", encrypted: "Encrypted", notEncrypted: "not encrypted", cantDecrypt: "Encrypted for another device — open it there.", keyChanged: "⚠ This friend's device keys changed. If they didn't get a new device, be careful.",
    groups: "Groups", noGroups: "No groups yet. Create one below.", createGroup: "Create group", groupName: "Group name",
    pickFriends: "Add friends", members: "members", addToGroup: "Add", leaveGroup: "Leave group", remove: "Remove",
    owner: "owner", ownerOnlyAdd: "Only the group owner can add people.", groupNotEncrypted: "Group chat is not end-to-end encrypted.",
    groupsUnavailable: "Groups couldn't load. Try again in a bit.", noOneToAdd: "All your friends are already in this group.",
    needFriendFirst: "Add a friend first — groups are made of your friends." },
  es: { friends: "Amigos", online: "En línea", offline: "Desconectado", signIn: "Inicia sesión con Google — la misma cuenta que CrownPlay en PC.",
    noFriends: "Aún no tienes amigos. Agrega uno con su código.", addFriend: "Agregar amigo", friendCode: "Código de amigo",
    yourCode: "Tu código de amigo", copy: "Copiar", copied: "Copiado", requests: "Solicitudes", wants: "quiere ser tu amigo",
    accept: "Aceptar", decline: "Rechazar", sent: "Solicitud enviada", message: "Mensaje…", send: "Enviar",
    noMessages: "Aún no hay mensajes. Saluda.", signOut: "Cerrar sesión", presence: "Quién te ve en línea",
    pub: "Público", friendsOnly: "Solo amigos", appearOffline: "Aparecer desconectado", install: "Instalar app",
    search: "Buscar amigos", sessionExpired: "Sesión vencida — inicia sesión otra vez.", loading: "Cargando…",
    chatOnly: "Solo amigos y chat. Los juegos siguen en PC por ahora.", back: "Atrás", retry: "Reintentar",
    iosInstall: "En iPhone: Compartir → Agregar a pantalla de inicio.", you: "Tú",
    searchPlayers: "Buscar jugadores por nombre", add: "Agregar", friendsAlready: "Amigos",
    noPlayers: "Ningún jugador coincide. Revisa el nombre o usa su código.",
    inviteLink: "Enlace de invitación", shareInvite: "Compartir enlace", inviteHint: "Quien tenga el enlace será tu amigo. Vence en 7 días.",
    pasteInvite: "Pega un enlace de invitación", redeem: "Usar invitación", inviteAccepted: "Ya son amigos.",
    searching: "Buscando…", encrypted: "Cifrado", notEncrypted: "sin cifrar", cantDecrypt: "Cifrado para otro dispositivo: ábrelo ahí.", keyChanged: "⚠ Las claves de este amigo cambiaron. Si no tiene un dispositivo nuevo, ten cuidado.",
    groups: "Grupos", noGroups: "Aún no tienes grupos. Crea uno abajo.", createGroup: "Crear grupo", groupName: "Nombre del grupo",
    pickFriends: "Agregar amigos", members: "miembros", addToGroup: "Agregar", leaveGroup: "Salir del grupo", remove: "Quitar",
    owner: "dueño", ownerOnlyAdd: "Solo el dueño del grupo puede agregar personas.", groupNotEncrypted: "El chat de grupo no tiene cifrado de extremo a extremo.",
    groupsUnavailable: "No se pudieron cargar los grupos. Inténtalo en un rato.", noOneToAdd: "Todos tus amigos ya están en este grupo.",
    needFriendFirst: "Agrega un amigo primero: los grupos se forman con tus amigos." },
};

export function inviteTokenFromUrl(raw) {
  try {
    const u = new URL(raw, "https://daddymonarch.com/");
    const t = u.searchParams.get("invite") || "";
    if (/^[A-Za-z0-9_-]{20,64}$/.test(t)) return t;
    const m = u.pathname.match(/\/invite\/([A-Za-z0-9_-]{20,64})\/?$/);
    return m ? m[1] : "";
  } catch {
    const m = String(raw || "").trim().match(/(?:invite[=/])?([A-Za-z0-9_-]{20,64})\/?$/);
    return m ? m[1] : "";
  }
}
export const MOBILE_URL = "https://daddymonarch.com/crownplay-mobile/";
