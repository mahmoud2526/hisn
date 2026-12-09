// Moderation panel (served at /admin behind Cloudflare Access). Plain JS; user text is only ever set
// with textContent, never innerHTML.
export const ADMIN_PAGE = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>حصن · لوحة المشرفين</title>
<style>
:root{--bg:#F4ECDD;--card:#FBF6EC;--line:#E2D3BC;--ink:#3B2416;--muted:#6E5644;--brand:#5E3A1F;--teal:#2F7F7A;--red:#A11D12;--amber:#FBE9C0}
@media (prefers-color-scheme:dark){:root{--bg:#1E1612;--card:#2A201A;--line:#4A3A2E;--ink:#F4ECDD;--muted:#C9B49A;--brand:#E9D7BC;--amber:#3A2E12}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font-family:system-ui,'Segoe UI',Tahoma,sans-serif;font-size:15px}
header{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--line);background:var(--card);position:sticky;top:0}
header h1{margin:0;font-size:18px;color:var(--brand);flex:1}
nav{display:flex;gap:6px;flex-wrap:wrap;padding:10px 16px}
nav button{min-height:38px;padding:0 14px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--ink);font:inherit;cursor:pointer}
nav button[aria-pressed=true]{background:var(--brand);color:var(--card);border-color:var(--brand)}
main{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:12px;padding:0 16px 24px}
@media (max-width:820px){main{grid-template-columns:1fr}}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px}
.list{display:flex;flex-direction:column;gap:6px}
.row{display:flex;flex-direction:column;gap:4px;text-align:right;padding:10px;border-radius:12px;border:1px solid var(--line);background:transparent;color:inherit;font:inherit;cursor:pointer}
.row[aria-current=true]{outline:2px solid var(--teal)}
.meta{font-size:12px;color:var(--muted)}
.pill{display:inline-block;padding:1px 8px;border-radius:999px;background:var(--amber);font-size:12px;margin-inline-end:4px}
.ctx{display:flex;flex-direction:column;gap:6px;margin:8px 0}
.msg{padding:8px 10px;border-radius:10px;border:1px solid var(--line)}
.msg.t{border:2px solid var(--red)}
.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.actions button,form button{min-height:40px;padding:0 14px;border-radius:10px;border:0;background:var(--teal);color:#fff;font:inherit;cursor:pointer}
.actions button.warn{background:var(--red)}
textarea,input{width:100%;min-height:40px;padding:8px;border-radius:10px;border:1px solid var(--line);background:transparent;color:inherit;font:inherit}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:6px;border-bottom:1px solid var(--line);text-align:right}
.empty{color:var(--muted);padding:16px;text-align:center}
#toast{position:fixed;bottom:16px;inset-inline-start:16px;background:var(--brand);color:var(--card);padding:10px 14px;border-radius:10px;display:none}
</style>
</head>
<body>
<header><h1>حصن · لوحة المشرفين</h1><span id="who" class="meta"></span></header>
<nav id="tabs"></nav>
<main><section class="card"><div id="list" class="list"></div></section><section class="card" id="detail"><p class="empty">اختار بلاغ من القايمة.</p></section></main>
<div id="toast" role="status"></div>
<script>
const REASONS={insult:'شتيمة أو إساءة',sexual:'محتوى جنسي',spam:'إزعاج',contact:'طلب تواصل برّه حصن',threat:'تهديد',impersonation:'انتحال',other:'أخرى'};
const SIGNALS={shared_device:'كذا حساب من نفس الجهاز',new_accounts_cluster:'حسابات اتعملت في نفس الساعة',burst:'بلاغات كتير في دقيقتين',mostly_unverified:'أغلب المبلّغين حسابات جديدة'};
const ACTIONS={no_warning:'من غير إنذار',remove:'امسحها من غير إنذار',warn:'إنذار',restore_name:'رجّع الاسم',force_rename:'لازم يغيّر الاسم'};
let me=null,tab='queue',current=null;
const $=(t,a={},...kids)=>{const e=document.createElement(t);for(const k in a){if(k==='on')e.addEventListener('click',a[k]);else if(k==='text')e.textContent=a[k];else e.setAttribute(k,a[k]);}kids.forEach(c=>c&&e.append(c));return e;};
const api=async(p,o={})=>{const r=await fetch('/admin/api/'+p,Object.assign({headers:{'content-type':'application/json'}},o));const j=await r.json();if(!r.ok)throw new Error(j.error||r.status);return j;};
const toast=t=>{const e=document.getElementById('toast');e.textContent=t;e.style.display='block';setTimeout(()=>e.style.display='none',2500);};
const when=t=>t?new Date(t).toLocaleString('ar-EG'):'';
function tabs(){const n=document.getElementById('tabs');n.replaceChildren();const T=[['queue','البلاغات'],['below','تحت الحد'],['appeals','الاعتراضات']];if(me.role==='admin')T.push(['mods','المشرفين'],['log','السجل']);T.forEach(([k,l])=>n.append($('button',{'aria-pressed':String(tab===k),on:()=>{tab=k;current=null;tabs();load();},text:l})));}
async function load(){const L=document.getElementById('list');L.replaceChildren($('p',{class:'empty',text:'بيحمّل…'}));document.getElementById('detail').replaceChildren($('p',{class:'empty',text:tab==='queue'||tab==='below'?'اختار بلاغ من القايمة.':''}));
try{
if(tab==='queue'||tab==='below'){const {cases}=await api('queue'+(tab==='below'?'?below=1':''));L.replaceChildren();if(!cases.length)L.append($('p',{class:'empty',text:'مفيش بلاغات.'}));
cases.forEach(c=>L.append($('button',{class:'row','aria-current':String(current===c.id),on:()=>{current=c.id;load2(c.id);}},$('strong',{text:(c.urgent?'⚑ عاجل · ':'')+(c.type==='name'?'اسم: ':'رسالة: ')+c.preview}),$('span',{class:'meta',text:c.reporters+' مبلّغ · '+c.devices+' جهاز · وزن '+c.weight.toFixed(1)+' · '+when(c.openedAt)}),$('span',{},...c.reasons.map(r=>$('span',{class:'pill',text:(REASONS[r.reason]||r.reason)+' '+r.n})),...c.signals.map(s=>$('span',{class:'pill',text:'⚠ '+(SIGNALS[s]||s)}))))));}
else if(tab==='appeals'){const {appeals}=await api('appeals');L.replaceChildren();if(!appeals.length)L.append($('p',{class:'empty',text:'مفيش اعتراضات.'}));
appeals.forEach(a=>L.append($('div',{class:'row'},$('strong',{text:({warning:'اعتراض على إنذار',ban:'اعتراض على حظر',name:'اعتراض على تغيير الاسم'})[a.kind]+' · '+a.user}),$('span',{text:a.text}),$('span',{class:'meta',text:when(a.at)}),$('div',{class:'actions'},$('button',{on:()=>decideAppeal(a.id,true),text:'قبول'}),$('button',{class:'warn',on:()=>decideAppeal(a.id,false),text:'رفض'})))));}
else if(tab==='mods'){const {moderators}=await api('moderators');L.replaceChildren();const f=$('form',{},$('label',{text:'إضافة مشرف بالإيميل'}),$('input',{type:'email',name:'email',required:'',dir:'ltr'}),$('button',{type:'submit',text:'إضافة'}));f.addEventListener('submit',async e=>{e.preventDefault();try{await api('moderators',{method:'POST',body:JSON.stringify({email:f.email.value})});toast('اتضاف');load();}catch(x){toast('خطأ: '+x.message);}});L.append(f);
moderators.forEach(m=>L.append($('div',{class:'row'},$('strong',{dir:'ltr',text:m.email}),$('span',{class:'meta',text:(m.role==='admin'?'أدمن':'مشرف')+' · أضافه '+(m.added_by||'')}),m.email!==me.email?$('div',{class:'actions'},$('button',{class:'warn',on:async()=>{try{await api('moderators/'+encodeURIComponent(m.email),{method:'DELETE'});toast('اتشال');load();}catch(x){toast('خطأ: '+x.message);}},text:'شيل'})):null)));}
else if(tab==='log'){const {log}=await api('log');L.replaceChildren();const t=$('table',{},$('tr',{},$('th',{text:'الوقت'}),$('th',{text:'مين'}),$('th',{text:'إيه'}),$('th',{text:'على'})));log.forEach(r=>t.append($('tr',{},$('td',{text:when(r.created_at)}),$('td',{dir:'ltr',text:r.actor}),$('td',{text:r.action+(r.note?' · '+r.note:'')}),$('td',{text:(r.target_type||'')+' '+(r.target_id??'')+(r.case_id?' · بلاغ '+r.case_id:'')}))));L.append(t);}
}catch(x){L.replaceChildren($('p',{class:'empty',text:'خطأ: '+x.message}));}}
async function load2(id){const D=document.getElementById('detail');D.replaceChildren($('p',{class:'empty',text:'بيحمّل…'}));
try{const c=await api('case/'+id);D.replaceChildren();
D.append($('h2',{text:(c.type==='name'?'بلاغ على اسم':'بلاغ على رسالة')+' #'+c.id}));
D.append($('p',{class:'meta',text:c.reporters+' مبلّغ · '+c.devices+' جهاز · وزن '+c.weight.toFixed(1)+(c.urgent?' · عاجل (بلاغ خطير)':'')+(c.removed?' · اتمسحت عند الكل':' · لسه ظاهرة عند الباقي')}));
if(c.signals.length)D.append($('p',{},...c.signals.map(s=>$('span',{class:'pill',text:'⚠ '+(SIGNALS[s]||s)}))));
D.append($('p',{},...c.reasons.map(r=>$('span',{class:'pill',text:(REASONS[r.reason]||r.reason)+' '+r.n}))));
if(c.snapshot){if(c.type==='name')D.append($('div',{class:'msg t',text:c.snapshot.name}));else{const x=$('div',{class:'ctx'});(c.snapshot.context||[]).forEach(m=>x.append($('div',{class:'msg'+(m.target?' t':'')},$('div',{class:'meta',text:m.who+' · '+when(m.at)}),$('div',{text:m.text}))));D.append(x);}}
else D.append($('p',{class:'meta',text:'النص اتمسح (صاحبه مسح حسابه).'}));
if(c.author)D.append($('p',{class:'meta',text:'الكاتب: '+c.author.id+' · '+c.author.name+' · إنذارات: '+c.author.warnings+' · حظر قبل كده: '+c.author.bans+' مرة · رسايل اتمسحت: '+c.author.removedMessages+(c.author.bannedUntil&&c.author.bannedUntil>Date.now()?' · محظور لحد '+when(c.author.bannedUntil):'')}));
if(c.actions.length){const note=$('textarea',{placeholder:'ملاحظة داخلية (اختياري، مش بتظهر للمستخدم)'});D.append(note);
if(c.type==='message')D.append($('p',{class:'meta',text:'الرسالة ممسوحة في كل الأحوال. القرار: إنذار ولا لأ. الإنذار التاني = حظر من الكلام (7 أيام أول مرة، وبيزيد).'}));
D.append($('div',{class:'actions'},...c.actions.map(a=>$('button',{class:a==='warn'?'warn':'',on:async()=>{try{const r=await api('case/'+c.id+'/decide',{method:'POST',body:JSON.stringify({action:a,note:note.value})});toast(r.ban?'إنذار تاني: اتحظر من الكلام':'اتسجل القرار');current=null;load();}catch(x){toast('خطأ: '+x.message);}},text:ACTIONS[a]}))));}
else D.append($('p',{class:'meta',text:'اتقرر: '+(ACTIONS[c.decision]||c.decision)+' · '+(c.decidedBy||'')}));
if(me.role==='admin'&&c.author)D.append($('div',{class:'actions'},$('button',{class:'warn',on:()=>userAct(c.author.id,'ban'),text:'حظر يدوي'}),$('button',{on:()=>userAct(c.author.id,'lift_ban'),text:'فك الحظر'})));
}catch(x){D.replaceChildren($('p',{class:'empty',text:'خطأ: '+x.message}));}}
async function decideAppeal(id,accept){try{await api('appeal/'+id+'/decide',{method:'POST',body:JSON.stringify({accept})});toast(accept?'اتقبل':'اترفض');load();}catch(x){toast('خطأ: '+x.message);}}
async function userAct(u,action){try{await api('user/'+u,{method:'POST',body:JSON.stringify({action})});toast('تم');if(current)load2(current);}catch(x){toast('خطأ: '+x.message);}}
(async()=>{try{me=await api('me');document.getElementById('who').textContent=me.email+' · '+(me.role==='admin'?'أدمن':'مشرف');tabs();load();}catch(x){document.getElementById('list').replaceChildren($('p',{class:'empty',text:'مش مسموح: '+x.message}));}})();
</script>
</body>
</html>`;
