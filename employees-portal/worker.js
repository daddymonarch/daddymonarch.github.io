const ITER=100000;
const enc=new TextEncoder();
function b64(buf){let s='';const a=new Uint8Array(buf);for(const c of a)s+=String.fromCharCode(c);return btoa(s)}
function unb64(s){const bin=atob(s);const a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);return a}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function sha(s){return b64(await crypto.subtle.digest('SHA-256',enc.encode(s)))}
async function hashPw(pw,saltB64,iter){const key=await crypto.subtle.importKey('raw',enc.encode(pw),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:unb64(saltB64),iterations:iter},key,256);return b64(bits)}
function eq(a,b){if(a.length!==b.length)return false;let x=0;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0}
async function ensure(db){await db.batch([db.prepare("CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT,email TEXT UNIQUE NOT NULL,pass_hash TEXT NOT NULL,salt TEXT NOT NULL,iterations INTEGER NOT NULL,role TEXT NOT NULL DEFAULT 'employee',disabled INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL)"),db.prepare('CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL,expires_at INTEGER NOT NULL)'),db.prepare('CREATE TABLE IF NOT EXISTS attempts(email TEXT NOT NULL,ip TEXT NOT NULL,at INTEGER NOT NULL)')])}
function page(title,body,status=200,extra={}){const html='<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>'+esc(title)+' | DaddyMonarch Employees</title><style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;margin:0}main{max-width:900px;margin:0 auto;padding:2.5rem 1.25rem}h1{color:#fbbf24}.card{background:#1e293b;border-radius:16px;padding:1.5rem;margin:1rem 0}label{display:block;margin:.8rem 0 .3rem}input,select{width:100%;box-sizing:border-box;padding:.7rem;border-radius:8px;border:1px solid #475569;background:#0f172a;color:#fff}button{background:#f59e0b;color:#111;border:0;padding:.6rem 1rem;border-radius:8px;font-weight:700;cursor:pointer;margin:.4rem .2rem .4rem 0}button.danger{background:#dc2626;color:#fff}a{color:#fbbf24}.err{background:#7f1d1d;padding:.8rem;border-radius:8px}.ok{background:#14532d;padding:.8rem;border-radius:8px}table{width:100%;border-collapse:collapse}td,th{padding:.5rem;border-bottom:1px solid #334155;text-align:left;vertical-align:top}.small{font-size:.9em;color:#94a3b8}details{margin:.4rem 0}</style></head><body><main>'+body+'</main></body></html>';return new Response(html,{status,headers:{'content-type':'text/html;charset=UTF-8','cache-control':'no-store','x-content-type-options':'nosniff','x-frame-options':'DENY','referrer-policy':'no-referrer',...extra}})}
function redir(to,extra={}){return new Response(null,{status:303,headers:{location:to,'cache-control':'no-store',...extra}})}
function cookieVal(req,name){const c=req.headers.get('cookie')||'';for(const p of c.split(';')){const i=p.indexOf('=');if(i>0&&p.slice(0,i).trim()===name)return p.slice(i+1).trim()}return ''}
async function currentUser(req,env){const tok=cookieVal(req,'session');if(!tok)return null;const row=await env.DB.prepare('SELECT u.id,u.email,u.role,u.disabled,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?').bind(await sha(tok)).first();if(!row||row.disabled||row.expires_at<Date.now())return null;row._tok=tok;return row}
async function makeSession(env,userId){const tok=b64(crypto.getRandomValues(new Uint8Array(32)).buffer).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await sha(tok),userId,Date.now()+7*864e5).run();return 'session='+tok+'; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800'}
async function csrf(user){return (await sha(user._tok+'csrf')).slice(0,32)}
function originOk(req){const s=req.headers.get('sec-fetch-site');if(s==='same-origin'||s==='none')return true;const o=req.headers.get('origin');if(!o||o==='null')return true;try{return new URL(o).host===new URL(req.url).host}catch{return true}}
async function createUser(env,email,pw,role){const salt=b64(crypto.getRandomValues(new Uint8Array(16)).buffer);const hash=await hashPw(pw,salt,ITER);await env.DB.prepare('INSERT INTO users(email,pass_hash,salt,iterations,role,created_at) VALUES(?,?,?,?,?,?)').bind(email,hash,salt,ITER,role,Date.now()).run()}
function loginForm(msg='',err=false){return page('Employee Login','<h1>DaddyMonarch Employees</h1><div class="card"><h2>Sign in</h2>'+(msg?'<p class="'+(err?'err':'ok')+'">'+esc(msg)+'</p>':'')+'<form method="post" action="/login"><label>Email<input type="email" name="email" autocomplete="username" required></label><label>Password<input type="password" name="password" autocomplete="current-password" required></label><button>Sign in</button></form><p class="small">Employees only. Accounts are created by the administrator.</p></div>')}
const EMAIL=/^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export default{async fetch(req,env){
 if(!env.DB)return page('Setup needed','<h1>Setup needed</h1><p>Database binding DB is missing.</p>',500);
 await ensure(env.DB);
 const url=new URL(req.url);const path=url.pathname;
 const adminCount=(await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").first()).n;
 if(path==='/admin/setup'){
  if(adminCount>0)return redir('/login');
  if(req.method==='GET')return page('Admin Setup','<h1>Admin setup</h1><div class="card"><p>James: create the administrator account. This page closes permanently once the admin exists. Passwords are stored only as a salted PBKDF2 hash.</p><form method="post" action="/admin/setup"><label>Admin email<input type="email" name="email" autocomplete="username" required></label><label>Password (12+ characters)<input type="password" name="password" autocomplete="new-password" minlength="12" required></label><label>Confirm password<input type="password" name="confirm" autocomplete="new-password" minlength="12" required></label><button>Create admin account</button></form></div>');
  if(req.method==='POST'){
   if(!originOk(req))return page('Error','<p class="err">Bad origin.</p>',403);
   const f=await req.formData();const email=String(f.get('email')||'').trim().toLowerCase();const pw=String(f.get('password')||'');
   if(!EMAIL.test(email)||pw.length<12||pw!==String(f.get('confirm')||''))return page('Admin Setup','<h1>Admin setup</h1><p class="err">Check the email and use matching passwords of 12+ characters.</p><p><a href="/admin/setup">Try again</a></p>',400);
   if((await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").first()).n>0)return redir('/login');
   try{await createUser(env,email,pw,'admin')}catch(e){return page('Error','<p class="err">That email already exists.</p>',409)}
   const u=await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
   return redir('/admin',{'set-cookie':await makeSession(env,u.id)});
  }
 }
 if(path==='/login'){
  if(adminCount===0)return redir('/admin/setup');
  if(req.method==='GET'){const u=await currentUser(req,env);return u?redir('/'):loginForm(url.searchParams.get('msg')||'')}
  if(req.method==='POST'){
   if(!originOk(req))return loginForm('Bad origin.',true);
   const f=await req.formData();const email=String(f.get('email')||'').trim().toLowerCase();const pw=String(f.get('password')||'');
   const ip=req.headers.get('cf-connecting-ip')||'unknown';
   const att=(await env.DB.prepare('SELECT COUNT(*) AS n FROM attempts WHERE email=? AND ip=? AND at>?').bind(email,ip,Date.now()-900000).first()).n;
   if(att>=10)return page('Too many attempts','<h1>Too many attempts</h1><p class="err">Wait 15 minutes and try again.</p>',429);
   const u=await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
   let ok=false;
   if(u&&!u.disabled)ok=eq(await hashPw(pw,u.salt,u.iterations),u.pass_hash);else await hashPw(pw,b64(new Uint8Array(16).buffer),ITER);
   if(!ok){await env.DB.prepare('INSERT INTO attempts(email,ip,at) VALUES(?,?,?)').bind(email,ip,Date.now()).run();return loginForm('Invalid email or password.',true)}
   await env.DB.prepare('DELETE FROM attempts WHERE email=?').bind(email).run();
   return redir(u.role==='admin'?'/admin':'/',{'set-cookie':await makeSession(env,u.id)});
  }
 }
 if(path==='/logout'&&req.method==='POST'){const tok=cookieVal(req,'session');if(tok)await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha(tok)).run();return redir('/login',{'set-cookie':'session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0'})}
 const user=await currentUser(req,env);
 if(!user)return redir(adminCount===0?'/admin/setup':'/login');
 if(path==='/')return page('Employee Portal','<h1>Employee Portal</h1><div class="card"><p>Signed in as <strong>'+esc(user.email)+'</strong> ('+esc(user.role)+').</p><p><a href="https://daddymonarch.com/team.html">Team</a> &middot; <a href="https://daddymonarch.com/jobs.html">Jobs</a> &middot; <a href="https://daddymonarch.com/contact.html">Contact</a></p>'+(user.role==='admin'?'<p><a href="/admin">Admin panel: add, edit, or remove employees</a></p>':'')+'<form method="post" action="/logout"><button>Sign out</button></form></div>');
 if(path.startsWith('/admin')){
  if(user.role!=='admin')return page('Forbidden','<h1>Forbidden</h1><p class="err">Admins only.</p>',403);
  const tok=await csrf(user);
  if(path==='/admin'&&req.method==='GET'){
   const rows=(await env.DB.prepare('SELECT id,email,role,disabled FROM users ORDER BY role,email').all()).results;
   let trs='';for(const r of rows){const self=r.id===user.id;trs+='<tr><td>'+esc(r.email)+(self?' (you)':'')+'</td><td>'+esc(r.role)+'</td><td>'+(r.disabled?'Disabled':'Active')+'</td><td>'
    +'<details><summary>Edit</summary><form method="post" action="/admin/edit"><input type="hidden" name="csrf" value="'+tok+'"><input type="hidden" name="id" value="'+r.id+'"><label>Email<input type="email" name="email" value="'+esc(r.email)+'" required></label><label>Role<select name="role"><option value="employee"'+(r.role==='employee'?' selected':'')+'>Employee</option><option value="admin"'+(r.role==='admin'?' selected':'')+'>Admin</option></select></label><button>Save changes</button></form></details>'
    +(self?'':('<form method="post" action="/admin/toggle"><input type="hidden" name="csrf" value="'+tok+'"><input type="hidden" name="id" value="'+r.id+'"><button>'+(r.disabled?'Enable':'Disable')+'</button></form>'
    +'<details><summary>Reset password</summary><form method="post" action="/admin/reset"><input type="hidden" name="csrf" value="'+tok+'"><input type="hidden" name="id" value="'+r.id+'"><label>New password<input type="password" name="password" minlength="12" required></label><button>Reset password</button></form></details>'
    +'<form method="post" action="/admin/delete" onsubmit="return confirm(\'Remove this employee permanently?\')"><input type="hidden" name="csrf" value="'+tok+'"><input type="hidden" name="id" value="'+r.id+'"><button class="danger">Remove employee</button></form>'))
    +'</td></tr>'}
   const msg=url.searchParams.get('msg')||'';
   return page('Admin','<h1>Admin panel</h1>'+(msg?'<p class="ok">'+esc(msg)+'</p>':'')+'<div class="card"><h2>Add employee</h2><form method="post" action="/admin/employees"><input type="hidden" name="csrf" value="'+tok+'"><label>Employee email<input type="email" name="email" required></label><label>Temporary password (12+ characters)<input type="password" name="password" autocomplete="new-password" minlength="12" required></label><label>Role<select name="role"><option value="employee">Employee</option><option value="admin">Admin</option></select></label><button>Add employee</button></form><p class="small">Give the employee this password securely. It is stored only as a salted PBKDF2 hash.</p></div><div class="card"><h2>Employees</h2><p class="small">Edit email/role, disable, reset password, or remove an employee.</p><table><tr><th>Email</th><th>Role</th><th>Status</th><th>Actions</th></tr>'+trs+'</table></div><p><a href="/">Portal home</a></p><form method="post" action="/logout"><button>Sign out</button></form>');
  }
  if(req.method==='POST'){
   if(!originOk(req))return page('Error','<p class="err">Bad origin.</p>',403);
   const f=await req.formData();
   if(!eq(String(f.get('csrf')||''),tok))return page('Error','<p class="err">Bad CSRF token.</p>',403);
   if(path==='/admin/employees'){
    const email=String(f.get('email')||'').trim().toLowerCase();const pw=String(f.get('password')||'');const role=f.get('role')==='admin'?'admin':'employee';
    if(!EMAIL.test(email)||pw.length<12)return redir('/admin?msg='+encodeURIComponent('Check email and use a 12+ character password.'));
    try{await createUser(env,email,pw,role)}catch(e){return redir('/admin?msg='+encodeURIComponent('That email already exists.'))}
    return redir('/admin?msg='+encodeURIComponent('Employee added: '+email));
   }
   const id=parseInt(String(f.get('id')||'0'),10);
   if(path==='/admin/edit'&&id){
    const email=String(f.get('email')||'').trim().toLowerCase();const role=f.get('role')==='admin'?'admin':'employee';
    if(!EMAIL.test(email))return redir('/admin?msg='+encodeURIComponent('Check the email address.'));
    if(id===user.id&&role!=='admin')return redir('/admin?msg='+encodeURIComponent('You cannot demote yourself.'));
    const target=await env.DB.prepare('SELECT role FROM users WHERE id=?').bind(id).first();
    if(target&&target.role==='admin'&&role!=='admin'&&adminCount<=1)return redir('/admin?msg='+encodeURIComponent('Cannot demote the last admin.'));
    try{await env.DB.prepare('UPDATE users SET email=?,role=? WHERE id=?').bind(email,role,id).run()}catch(e){return redir('/admin?msg='+encodeURIComponent('That email already exists.'))}
    if(id!==user.id)await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();
    return redir('/admin?msg='+encodeURIComponent('Employee updated: '+email));
   }
   if(path==='/admin/delete'&&id){
    if(id===user.id)return redir('/admin?msg='+encodeURIComponent('You cannot remove yourself.'));
    const target=await env.DB.prepare('SELECT email,role FROM users WHERE id=?').bind(id).first();
    if(!target)return redir('/admin?msg='+encodeURIComponent('Employee not found.'));
    if(target.role==='admin'&&adminCount<=1)return redir('/admin?msg='+encodeURIComponent('Cannot remove the last admin.'));
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();
    await env.DB.prepare('DELETE FROM users WHERE id=?').bind(id).run();
    return redir('/admin?msg='+encodeURIComponent('Employee removed: '+target.email));
   }
   if(path==='/admin/toggle'&&id&&id!==user.id){await env.DB.prepare('UPDATE users SET disabled=1-disabled WHERE id=?').bind(id).run();await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();return redir('/admin?msg='+encodeURIComponent('User updated.'))}
   if(path==='/admin/reset'&&id){
    const pw=String(f.get('password')||'');if(pw.length<12)return redir('/admin?msg='+encodeURIComponent('Use a 12+ character password.'));
    const salt=b64(crypto.getRandomValues(new Uint8Array(16)).buffer);const hash=await hashPw(pw,salt,ITER);
    await env.DB.prepare('UPDATE users SET pass_hash=?,salt=?,iterations=? WHERE id=?').bind(hash,salt,ITER,id).run();
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();
    return redir('/admin?msg='+encodeURIComponent('Password reset.'));
   }
  }
 }
 return page('Not found','<h1>Not found</h1>',404);
}};
