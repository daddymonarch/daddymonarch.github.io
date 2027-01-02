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

export const STRIPE_TEMPLATES={standard_40_60:{label:'Standard 40/60',upfront:{title:'Upfront payment (40%)',footer:'Terms: 40% upfront to begin work, 60% balance due on delivery/acceptance. Work is scheduled once this upfront invoice is paid.'},balance:{title:'Balance payment (60%)',footer:'Terms: 40% upfront (already invoiced), 60% balance due on delivery/acceptance. Thank you for your business.'}}};

export function stripeMode(env){const key=String((env&&env.STRIPE_SECRET_KEY)||'').trim();if(!key)return{configured:false,mode:'unconfigured',liveEnabled:false};const mode=/^(sk|rk)_test_/.test(key)?'test':/^(sk|rk)_live_/.test(key)?'live':'invalid';return{configured:mode!=='invalid',mode,liveEnabled:String((env&&env.STRIPE_LIVE_ENABLED)||'')==='true'};}

function requireStripe(env){const info=stripeMode(env);if(info.mode==='unconfigured')throw new Error('Stripe is not configured yet: James needs to add the STRIPE_SECRET_KEY secret in Cloudflare (test key first).');if(info.mode==='invalid')throw new Error('STRIPE_SECRET_KEY is not a recognised Stripe secret/restricted key.');if(info.mode==='live'&&!info.liveEnabled)throw new Error('A live Stripe key is present but live invoicing is disabled. James must set STRIPE_LIVE_ENABLED=true in Cloudflare before any real invoice can be created or sent.');return info;}

async function stripeApi(env,method,path,params,idempotencyKey){const body=new URLSearchParams();for(const[k,v]of Object.entries(params||{})){if(v!==undefined&&v!==null&&v!=='')body.set(k,String(v));}const res=await fetch('https://api.stripe.com'+path,{method,headers:{Authorization:'Bearer '+String(env.STRIPE_SECRET_KEY).trim(),'Content-Type':'application/x-www-form-urlencoded',...(idempotencyKey?{'Idempotency-Key':idempotencyKey}:{})},body:method==='GET'?undefined:body.toString()});const data=await res.json().catch(()=>({}));if(!res.ok)throw new Error((data&&data.error&&data.error.message)||('Stripe API error '+res.status));return data;}

export function phaseAmounts(inv){const total=Math.max(0,Math.round(Number(inv.total_cents??inv.amount_cents)||0));const pct=Math.min(100,Math.max(0,Number(inv.upfront_pct)||40));const upfront=Math.round(total*pct/100);return{total,pct,upfront,balance:total-upfront};}

// Create a DRAFT Stripe invoice for one phase. Never sends or charges.
export async function createStripeDraft(env,inv,phase,templateKey){const info=requireStripe(env);if(phase!=='upfront'&&phase!=='balance')throw new Error('Unknown invoice phase.');const template=STRIPE_TEMPLATES[templateKey]||STRIPE_TEMPLATES.standard_40_60;const amounts=phaseAmounts(inv);const amount=phase==='upfront'?amounts.upfront:amounts.balance;if(!inv.client_email)throw new Error('This portal invoice has no client email; add one before creating a Stripe invoice.');if(amount<=0)throw new Error('The '+phase+' amount is $0, so there is nothing to invoice.');const idem=['portal',inv.id,phase,info.mode,amount].join('-');const found=await stripeApi(env,'GET','/v1/customers?limit=1&email='+encodeURIComponent(inv.client_email));let customer=found&&found.data&&found.data[0];if(!customer)customer=await stripeApi(env,'POST','/v1/customers',{email:inv.client_email,name:inv.client_name||undefined,'metadata[portal_invoice_id]':inv.id},idem+'-customer');const label=template[phase].title+((inv.project||inv.title)?' - '+(inv.project||inv.title):'');await stripeApi(env,'POST','/v1/invoiceitems',{customer:customer.id,amount,currency:'usd',description:label,'metadata[portal_invoice_id]':inv.id,'metadata[phase]':phase},idem+'-item');const dueDays=inv.due_at&&inv.due_at>Date.now()?Math.max(1,Math.ceil((inv.due_at-Date.now())/86400000)):7;const invoice=await stripeApi(env,'POST','/v1/invoices',{customer:customer.id,collection_method:'send_invoice',days_until_due:dueDays,auto_advance:'false',pending_invoice_items_behavior:'include',description:label,footer:template[phase].footer,'custom_fields[0][name]':'Terms','custom_fields[0][value]':amounts.pct+'% upfront / '+(100-amounts.pct)+'% on delivery','metadata[portal_invoice_id]':inv.id,'metadata[phase]':phase,'metadata[template]':templateKey||'standard_40_60','metadata[mode]':info.mode},idem+'-invoice');return{mode:info.mode,customerId:customer.id,invoice,amount};}

// Send an existing draft. Caller enforces confirmation / James approval.
export async function sendStripeInvoice(env,stripeInvoiceId){const info=requireStripe(env);const invoice=await stripeApi(env,'POST','/v1/invoices/'+encodeURIComponent(stripeInvoiceId)+'/send',{});return{mode:info.mode,invoice};}
