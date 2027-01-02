// Stripe invoicing for the admin portal.
// SECRET HANDLING (James): the Stripe key is read ONLY from the Cloudflare
// Worker secret STRIPE_SECRET_KEY. Never store it in this repo, D1, the
// browser, or logs. James enters it himself:
//   npx wrangler secret put STRIPE_SECRET_KEY
// or Cloudflare dashboard, Workers, daddymonarch-portal, Settings,
// Variables and Secrets. Prefer a RESTRICTED key (Customers + Invoices write).
// SAFETY: test keys are the default. A LIVE key is refused unless James also
// sets STRIPE_LIVE_ENABLED=true, so no real charge can happen without him.
// Creating always makes a DRAFT; sending is a separate explicit admin action.
// Amounts are computed server-side from the portal invoice.

export const STRIPE_TEMPLATES={standard_40_60:{label:'Standard 40/60',upfront:{title:'Upfront payment (40%)',footer:'Terms: 40% upfront to begin work, 60% balance due on delivery/acceptance. Work is scheduled once this upfront invoice is paid.'},balance:{title:'Balance payment (60%)',footer:'Terms: 40% upfront (already invoiced), 60% balance due on delivery/acceptance. Thank you for your business.'}},no_split:{label:'no split',no_split:{title:'no split payment (100%)',footer:'Terms: no split — 100% due on this invoice.'}}};

export function stripeMode(env){const key=String((env&&env.STRIPE_SECRET_KEY)||'').trim();if(!key)return{configured:false,mode:'unconfigured',liveEnabled:false};const mode=/^(sk|rk)_test_/.test(key)?'test':/^(sk|rk)_live_/.test(key)?'live':'invalid';return{configured:mode!=='invalid',mode,liveEnabled:String((env&&env.STRIPE_LIVE_ENABLED)||'')==='true'};}

function requireStripe(env){const info=stripeMode(env);if(info.mode==='unconfigured')throw new Error('Stripe is not configured yet: James needs to add the STRIPE_SECRET_KEY secret in Cloudflare (test key first).');if(info.mode==='invalid')throw new Error('STRIPE_SECRET_KEY is not a recognised Stripe secret/restricted key.');if(info.mode==='live'&&!info.liveEnabled)throw new Error('A live Stripe key is present but live invoicing is disabled. James must set STRIPE_LIVE_ENABLED=true in Cloudflare before any real invoice can be created or sent.');return info;}

async function stripeApi(env,method,path,params,idempotencyKey){const body=new URLSearchParams();for(const[k,v]of Object.entries(params||{})){if(v!==undefined&&v!==null&&v!=='')body.set(k,String(v));}const res=await fetch('https://api.stripe.com'+path,{method,headers:{Authorization:'Bearer '+String(env.STRIPE_SECRET_KEY).trim(),'Content-Type':'application/x-www-form-urlencoded',...(idempotencyKey?{'Idempotency-Key':idempotencyKey}:{})},body:method==='GET'?undefined:body.toString()});const data=await res.json().catch(()=>({}));if(!res.ok)throw new Error((data&&data.error&&data.error.message)||('Stripe API error '+res.status));return data;}

export function phaseAmounts(inv){const total=Math.max(0,Math.round(Number(inv.total_cents??inv.amount_cents)||0));const pct=Math.min(100,Math.max(0,Number(inv.upfront_pct)||40));const upfront=Math.round(total*pct/100);return{total,pct,upfront,balance:total-upfront,no_split:total};}

// Create a DRAFT Stripe invoice for one phase. Never sends or charges.
export async function createStripeDraft(env,inv,phase,templateKey){const info=requireStripe(env);if(phase!=='upfront'&&phase!=='balance'&&phase!=='no_split')throw new Error('Unknown invoice phase.');const template=phase==='no_split'?(STRIPE_TEMPLATES[templateKey]&&STRIPE_TEMPLATES[templateKey].no_split?STRIPE_TEMPLATES[templateKey]:STRIPE_TEMPLATES.no_split):(STRIPE_TEMPLATES[templateKey]||STRIPE_TEMPLATES.standard_40_60);const amounts=phaseAmounts(inv);const amount=amounts[phase];if(!inv.client_email)throw new Error('This portal invoice has no client email; add one before creating a Stripe invoice.');if(amount<=0)throw new Error('The '+phase+' amount is $0, so there is nothing to invoice.');const idem=['portal',inv.id,phase,info.mode,amount].join('-');const found=await stripeApi(env,'GET','/v1/customers?limit=1&email='+encodeURIComponent(inv.client_email));let customer=found&&found.data&&found.data[0];if(!customer)customer=await stripeApi(env,'POST','/v1/customers',{email:inv.client_email,name:inv.client_name||undefined,'metadata[portal_invoice_id]':inv.id},idem+'-customer');const label=template[phase].title+((inv.project||inv.title)?' - '+(inv.project||inv.title):'');await stripeApi(env,'POST','/v1/invoiceitems',{customer:customer.id,amount,currency:'usd',description:label,'metadata[portal_invoice_id]':inv.id,'metadata[phase]':phase},idem+'-item');const dueDays=inv.due_at&&inv.due_at>Date.now()?Math.max(1,Math.ceil((inv.due_at-Date.now())/86400000)):7;const invoice=await stripeApi(env,'POST','/v1/invoices',{customer:customer.id,collection_method:'send_invoice',days_until_due:dueDays,auto_advance:'false',pending_invoice_items_behavior:'include',description:label,footer:template[phase].footer,'custom_fields[0][name]':'Terms','custom_fields[0][value]':phase==='no_split'?'no split (100%)':amounts.pct+'% upfront / '+(100-amounts.pct)+'% on delivery','metadata[portal_invoice_id]':inv.id,'metadata[phase]':phase,'metadata[template]':templateKey||(phase==='no_split'?'no_split':'standard_40_60'),'metadata[mode]':info.mode},idem+'-invoice');return{mode:info.mode,customerId:customer.id,invoice,amount};}

// Send an existing draft. Caller enforces confirmation / James approval.
export async function sendStripeInvoice(env,stripeInvoiceId){const info=requireStripe(env);const invoice=await stripeApi(env,'POST','/v1/invoices/'+encodeURIComponent(stripeInvoiceId)+'/send',{});return{mode:info.mode,invoice};}

// Admin POST handler for /admin/invoices/stripe-create and stripe-send.
// go(path,message,isError) and money(cents) are supplied by worker.js.
export async function handleStripeRoute(env,path,form,now,go,money){
 const id=Number(form.get('id')),phase=String(form.get('phase')||'');
 try{
  if(path==='/admin/invoices/stripe-create'){
   const inv=await env.DB.prepare('SELECT * FROM invoices WHERE id=?').bind(id).first();
   if(!inv)throw new Error('Invoice not found.');
   const mode=stripeMode(env).mode;
   const existing=await env.DB.prepare('SELECT * FROM stripe_invoices WHERE portal_invoice_id=? AND phase=? AND mode=?').bind(id,phase,mode).first();
   const conflict=phase==='no_split'?await env.DB.prepare("SELECT phase FROM stripe_invoices WHERE portal_invoice_id=? AND mode=? AND phase IN ('upfront','balance') LIMIT 1").bind(id,mode).first():await env.DB.prepare("SELECT phase FROM stripe_invoices WHERE portal_invoice_id=? AND mode=? AND phase='no_split' LIMIT 1").bind(id,mode).first();if(conflict)throw new Error(phase==='no_split'?'A 40/60 Stripe draft already exists for this invoice; no split would double-bill it.':'A no split Stripe draft already exists for this invoice; the 40/60 split would double-bill it.');if(existing)throw new Error('A Stripe '+mode+' '+(phase==='no_split'?'no split':phase)+' invoice already exists ('+existing.stripe_invoice_id+', '+existing.status+'). Not creating a duplicate.');
   const r=await createStripeDraft(env,inv,phase,String(form.get('template')||'standard_40_60'));
   await env.DB.prepare('INSERT INTO stripe_invoices(portal_invoice_id,phase,mode,stripe_customer_id,stripe_invoice_id,hosted_url,status,amount_cents,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(id,phase,r.mode,r.customerId,r.invoice.id,r.invoice.hosted_invoice_url||null,r.invoice.status||'draft',r.amount,now).run();
   return go('/admin/invoices','Stripe '+r.mode+' DRAFT created for '+(phase==='no_split'?'no split':phase)+' ('+money(r.amount)+'). Review below, then send when ready. No charge made.');
  }
  if(path==='/admin/invoices/stripe-send'){
   if(form.get('confirm')!=='yes')throw new Error('Tick the confirmation box to send.');
   const info=stripeMode(env);
   if(info.mode==='live'&&form.get('james_approved')!=='yes')throw new Error('Live send blocked: James must approve this send.');
   const rec=await env.DB.prepare('SELECT * FROM stripe_invoices WHERE portal_invoice_id=? AND phase=? AND mode=?').bind(id,phase,info.mode).first();
   if(!rec)throw new Error('No Stripe '+info.mode+' draft found for this phase. Create the draft first (check the key mode matches).');
   if(rec.sent_at)throw new Error('This Stripe invoice was already sent.');
   const r=await sendStripeInvoice(env,rec.stripe_invoice_id);
   await env.DB.prepare('UPDATE stripe_invoices SET status=?,hosted_url=?,sent_at=? WHERE portal_invoice_id=? AND phase=? AND mode=?').bind(r.invoice.status||'open',r.invoice.hosted_invoice_url||rec.hosted_url,now,id,phase,info.mode).run();
   await env.DB.prepare('UPDATE invoices SET status=?,updated_at=? WHERE id=?').bind(phase==='balance'?'balance_due':'sent',now,id).run();
   return go('/admin/invoices','Stripe '+info.mode+' '+(phase==='no_split'?'no split':phase)+' invoice sent.');
  }
  return go('/admin/invoices','Unknown Stripe action.',true);
 }catch(e){return go('/admin/invoices','Stripe failed: '+e.message,true);}
}

// Admin panel HTML. esc(), money() and csrfField(token) come from worker.js.
export async function stripeCardHtml(env,token,esc,money,csrfField){
 const info=stripeMode(env);
 const recs=(await env.DB.prepare('SELECT * FROM stripe_invoices ORDER BY created_at DESC').all()).results;
 const invs=(await env.DB.prepare('SELECT * FROM invoices ORDER BY id DESC LIMIT 50').all()).results;
 const phaseBtn=(inv,ph,amt)=>{const rec=recs.find(r=>r.portal_invoice_id===inv.id&&r.phase===ph&&r.mode===info.mode);const conflict=ph==='no_split'?recs.find(r=>r.portal_invoice_id===inv.id&&r.mode===info.mode&&(r.phase==='upfront'||r.phase==='balance')):recs.find(r=>r.portal_invoice_id===inv.id&&r.mode===info.mode&&r.phase==='no_split');if(!rec&&conflict)return'';let h='<div><strong>'+(ph==='no_split'?'no split':ph)+'</strong> '+money(amt)+' ';
  if(rec){h+='<span class="muted">'+esc(rec.mode)+' '+esc(rec.status)+' '+esc(rec.stripe_invoice_id)+'</span> '+(rec.hosted_url?'<a href="'+esc(rec.hosted_url)+'" target="_blank" rel="noopener">hosted invoice</a> ':'');
   if(!rec.sent_at)h+='<form method="post" action="/admin/invoices/stripe-send" style="display:inline">'+csrfField(token)+'<input type="hidden" name="id" value="'+inv.id+'"><input type="hidden" name="phase" value="'+ph+'"><label><input type="checkbox" name="confirm" value="yes" required> confirm send</label>'+(info.mode==='live'?'<label><input type="checkbox" name="james_approved" value="yes" required> James approved live send</label>':'')+'<button>Send via Stripe</button></form>';
   else h+='<span class="muted">sent</span>';
  }else{h+='<form method="post" action="/admin/invoices/stripe-create" style="display:inline">'+csrfField(token)+'<input type="hidden" name="id" value="'+inv.id+'"><input type="hidden" name="phase" value="'+ph+'"><input type="hidden" name="template" value="'+(ph==='no_split'?'no_split':'standard_40_60')+'"><button>Create Stripe draft</button></form>';}
  return h+'</div>';};
 const row=inv=>{const a=phaseAmounts(inv);return '<div style="border-top:1px solid #ddd;padding:8px 0"><strong>#'+inv.id+' '+esc(inv.client_name||'')+'</strong> '+esc(inv.project||'')+' <span class="muted">'+esc(inv.client_email||'no email')+' total '+money(a.total)+' ('+a.pct+'/'+(100-a.pct)+')</span>'+phaseBtn(inv,'upfront',a.upfront)+phaseBtn(inv,'balance',a.balance)+phaseBtn(inv,'no_split',a.no_split)+'</div>';};
 const head=info.mode==='unconfigured'?'<p><strong>Not configured.</strong> James: add a Stripe test secret/restricted key as the Cloudflare Worker secret STRIPE_SECRET_KEY (never in this repo or browser), then reload. Drafts are created first; sending is separate. Live keys stay blocked until James sets STRIPE_LIVE_ENABLED=true.</p>':info.mode==='invalid'?'<p><strong>Invalid Stripe key format.</strong> James should replace the STRIPE_SECRET_KEY secret in Cloudflare.</p>':'<p>Mode: <strong>'+esc(info.mode)+'</strong>'+(info.mode==='live'?(info.liveEnabled?' (live enabled by James)':' (live BLOCKED until James sets STRIPE_LIVE_ENABLED=true)'):' (test mode, no real charges)')+'. Create a draft for upfront, balance, or no split, review it, then send.</p>';
 return '<div class="card"><h2>Stripe invoicing (40/60 or no split)</h2>'+head+(invs.length?invs.map(row).join(''):'<p class="muted">No portal invoices yet.</p>')+'</div>';
}
