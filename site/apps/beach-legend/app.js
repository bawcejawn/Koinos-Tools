// Operation Beach Legend: a home workout app. Everything stays on this phone (localStorage); it never uses a wallet or a node.
const $=i=>document.getElementById(i),KEY='beachlegend',p2=n=>String(n).padStart(2,'0');
// each move: name, default amount, unit, step size, uses weight, muscle, how-to, [easier, standard, harder]
const mk=(n,d,u,st,w,m,how,v)=>({n,d,u,st,w,m,how,v});
const M={
squat:mk('Squats',10,'reps',1,1,'Legs','Feet shoulder width. Sit back, then stand tall.',['Sit down onto a chair and stand up.','Lower until your thighs are about level.','Pause 2 seconds at the bottom, or hold a loaded backpack.']),
bridge:mk('Glute bridges',12,'reps',1,0,'Glutes and hamstrings','On your back, knees bent. Push through your heels and lift your hips.',['Lift only halfway.','Squeeze for 1 second at the top.','Hold the top for 3 seconds each time.']),
calf:mk('Calf raises',15,'reps',1,0,'Calves','Rise onto your toes, pause, then lower slowly.',['Hold a wall with both hands.','One hand lightly on a wall.','One leg at a time, holding a wall.']),
push:mk('Push-ups',8,'reps',1,0,'Chest','Body straight. Lower your chest, then push away.',['Hands on a wall.','Knees on the floor.','Full push-up on your toes.']),
row:mk('Backpack rows',10,'reps each side',1,1,'Back','Lean on a chair. Pull the bag to your waist, back flat.',['Use an empty bag.','Use a bag with a few books.','Lower the bag slowly for 3 seconds.']),
press:mk('Overhead press',10,'reps',1,1,'Shoulders','Start at your shoulders. Press up without arching your back.',['Sit in a chair, light weight.','Stand tall, belly tight.','Lower slowly for 3 seconds.']),
curl:mk('Bicep curls',10,'reps',1,1,'Biceps','Keep elbows at your sides. Lift slowly, lower slowly.',['One arm at a time, light weight.','Both arms together.','Lower slowly for 3 seconds.']),
tri:mk('Close-hand push-ups',8,'reps',1,0,'Triceps','Hands close together, elbows tucked in.',['Hands on a wall.','Hands on a sturdy counter.','On the floor, knees down.']),
bug:mk('Dead bugs',10,'reps each side',1,0,'Core','On your back. Lower the opposite arm and leg, then switch.',['Move only your legs, tapping a heel down.','Move the opposite arm and leg together.','Straighten the leg and go very slowly.']),
plank:mk('Plank',20,'seconds',5,0,'Core','On your forearms, body straight, belly tight. Keep breathing.',['Knees on the floor.','On your toes.','On your toes, lifting one foot at a time.']),
cardio:mk('Brisk cardio',20,'minutes',5,0,'Heart','Walk, bike, swim or dance. You should be able to talk but not sing.',['Comfortable walk.','Brisk walk.','Add hills or short fast bursts.']),
play:mk('Play time',30,'minutes',5,0,'Heart','Anything fun that gets you moving.',['Take it gentle.','Keep it lively.','Go all out.'])};
const WU=[['March in place','Swing your arms and breathe.','cardio'],['Arm circles','Big and slow. Switch direction halfway.','arms'],['Step jacks','Step side to side, arms up and down.','play'],['Easy squats','Small and smooth.','squat'],['March again','A little faster now.','cardio']];
const CD=[['Calf stretch','One foot back, heel down. Switch halfway.','lean'],['Thigh stretch','Hold a wall, heel toward your bottom. Switch halfway.','quad'],['Chest stretch','Hands behind you, chest proud.','chest'],['Forward fold','Soft knees. Let everything hang.','fold']];
// stick figures: h = head, l = lines [start pose, end pose, class], w = weight
const LEG='100,80 102,104 98,130 110,130',TOR='100,40 100,80',HD=[100,26];
const P={
squat:{h:[HD,[108,54]],l:[[TOR,'102,66 80,98'],[LEG,'80,98 108,104 98,130 110,130'],['100,46 112,58 124,62','102,70 122,72 140,72']]},
bridge:{h:[[40,122]],l:[['54,124 100,124','54,124 102,98'],['100,124 128,96 136,130 148,130','102,98 132,94 136,130 148,130'],['56,126 80,129 96,129']]},
calf:{h:[HD,[100,16]],l:[['142,10 142,130',0,'prop'],[TOR,'100,30 100,70'],[LEG,'100,70 102,94 99,119 110,130'],['100,46 118,56 138,50','100,36 118,48 138,46']]},
push:{h:[[150,66],[155,103]],l:[['138,72 92,92','142,108 94,116'],['92,92 60,108 30,126 34,130','94,116 62,122 30,127 34,130'],['136,74 138,100 140,130','140,108 118,104 140,130']]},
row:{h:[[140,54]],l:[['132,130 132,106 168,106 168,130',0,'prop'],['126,64 136,84 142,104',0,'far'],['128,62 82,72'],['82,72 88,102 80,130 92,130'],['122,66 118,86 114,106','122,66 98,60 104,82']],w:[[114,114],[104,90]]},
press:{h:[HD],l:[[TOR],[LEG],['100,46 112,62 116,40','100,46 112,26 114,2']],w:[[118,36],[116,-2]]},
curl:{h:[HD],l:[[TOR],[LEG],['100,46 100,66 106,86','100,46 100,66 118,52']],w:[[108,90],[121,48]]},
tri:{h:[[116,40],[136,52]],l:[['152,10 152,130',0,'prop'],['108,52 84,86','126,62 92,92'],['84,86 66,110 50,130 60,130','92,92 70,112 50,130 60,130'],['106,56 128,62 148,64','124,66 116,86 148,68']]},
plank:{h:[[151,92],[151,90]],l:[['138,98 92,104','138,96 92,102'],['92,104 60,114 30,126 34,130','92,102 60,113 30,126 34,130'],['136,100 136,129 154,129','136,98 136,129 154,129']]},
bug:{h:[[40,120]],l:[['62,122 64,100 64,82',0,'far'],['100,124 102,94 126,94',0,'far'],['54,124 100,124'],['100,124 100,96 124,98','100,124 128,116 156,124'],['60,122 58,102 58,84','60,122 40,104 20,106']]},
cardio:{h:[HD],l:[['100,80 96,106 78,126 84,130','100,80 112,102 120,128 130,128','far'],['100,46 112,60 124,54','100,46 88,62 94,78','far'],[TOR],['100,80 112,102 120,128 130,128','100,80 96,106 78,126 84,130'],['100,46 88,62 94,78','100,46 112,60 124,54']]},
play:{h:[HD],l:[[TOR],['100,80 96,105 94,130','100,80 84,104 72,130'],['100,80 104,105 106,130','100,80 116,104 128,130'],['100,46 90,62 88,78','100,46 82,34 72,14'],['100,46 110,62 112,78','100,46 118,34 128,14']]},
arms:{h:[HD],l:[[TOR],['100,80 96,105 94,130'],['100,80 104,105 106,130'],['100,46 82,46 64,46','100,46 84,34 70,20'],['100,46 118,46 136,46','100,46 116,34 130,20']]},
lean:{h:[[112,32]],l:[['150,10 150,130',0,'prop'],['108,46 94,84'],['94,84 116,102 112,130 124,130'],['94,84 74,106 54,130 66,130'],['108,52 128,56 146,48']]},
quad:{h:[HD],l:[['142,10 142,130',0,'prop'],[TOR],[LEG],['100,80 100,106 76,98'],['100,46 86,68 78,96'],['100,46 120,56 138,48',0,'far']]},
chest:{h:[[102,24]],l:[['100,40 98,80'],['98,80 102,104 98,130 110,130'],['100,46 82,60 72,80','100,46 80,56 64,70']]},
fold:{h:[[128,104]],l:[['88,76 118,92'],['88,76 96,104 94,130 106,130'],['116,92 118,108 114,124']]}};
const still=matchMedia('(prefers-reduced-motion:reduce)').matches;
const an=(a,x,y)=>still||y==null||x==y?'':`<animate attributeName="${a}" values="${x};${x};${y};${y};${x}" keyTimes="0;.1;.45;.6;1" dur="2.6s" repeatCount="indefinite"/>`;
const ci=(c,r,k)=>`<circle class="${k}" r="${r}" cx="${c[0][0]}" cy="${c[0][1]}">${c[1]?an('cx',c[0][0],c[1][0])+an('cy',c[0][1],c[1][1]):''}</circle>`;
const pic=(k,t)=>{const p=P[k];return `<svg class="pic" viewBox="0 -14 200 152" role="img" aria-label="Picture of ${t}"><polyline class="prop" points="10,135 190,135"/>${p.l.map(l=>`<polyline class="${l[2]||''}" points="${l[0]}">${l[1]?an('points',l[0],l[1]):''}</polyline>`).join('')}${ci(p.h,12,'hd')}${p.w?ci(p.w,9,'wt'):''}</svg>`};
const D=[['Royal Rest','Rest is where you get stronger. Enjoy it.',[]],
['Legs of Thunder','Stairs will fear you.',['squat','bridge','calf','plank','bug']],
['Outrun Last Year','Loudest playlist you own. Go.',['cardio']],
['Arms of Atlantis','Aquaman is taking notes.',['push','row','press','curl','tri','plank']],
['Victory Lap','Dance in the kitchen like nobody\'s watching.',['cardio']],
['The Boss Fight','Every strength move. You\'ve got this.',['squat','push','bridge','row','press','curl','tri','calf','bug','plank']],
['Play Day','If it\'s fun and you\'re moving, it counts.',['play']]];
const LINES=['You showed up. That\'s the hard part.','Small steps, big change.','You are stronger than you think.','Progress, not perfection.','Future you is already proud.','One move at a time.','Your body can do amazing things.','Today counts, however it goes.','Strong looks good on you.','Keep going. It\'s working.','You deserve to feel great.','Every rep is a promise kept.'];
const CH=['You\'ve got this!','Strong and steady.','Look at you go!','Breathe. You\'re doing great.','One more, legend.','That\'s the way!','Proud of you already.'];
const Q=['squat','push','plank'],W=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const iso=d=>d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate()),at=s=>{const[a,b,c]=s.split('-');return new Date(+a,b-1,+c,12)},add=(d,n)=>{d=new Date(d);d.setDate(d.getDate()+n);return d},now=()=>at(iso(new Date()));
const cleanSet=x=>{const lv={};for(const k in M)if([0,1,2].includes(x?.lv?.[k]))lv[k]=x.lv[k];return{time:/^(0[5-9]|1\d|2[01])$/.test(x?.time)?x.time:'07',lv,u:+x?.u||0}};
const cleanDay=v=>{const l={};for(const k in M){const e=v?.l?.[k];if(e&&+e.r>0)l[k]={r:+e.r,w:+e.w||0}}return{t:Array.isArray(v?.t)?v.t.filter(k=>k in M):[],done:!!v?.done,quick:!!v?.quick,l,u:+v?.u||0}};
let S={days:{},set:cleanSet()};
try{const x=JSON.parse(localStorage.getItem(KEY));if(x&&x.days){for(const k in x.days)if(/^\d{4}-\d\d-\d\d$/.test(k))S.days[k]=cleanDay(x.days[k]);S.set=cleanSet(x.set)}}catch{}
let G=null;try{const g=JSON.parse(localStorage.getItem(KEY+'-go'));if(g&&g.s==iso(now())&&g.i>0)G=g}catch{}
let sel=iso(now()),seen=sel,month=now();
const local=()=>{try{localStorage.setItem(KEY,JSON.stringify(S))}catch{}},keepG=()=>{try{G?localStorage.setItem(KEY+'-go',JSON.stringify(G)):localStorage.removeItem(KEY+'-go')}catch{}};
const day=s=>S.days[s]||cleanDay();
const save=(s,d)=>{d.u=Date.now();S.days[s]=d;local();draw()};
const setting=(k,v)=>{S.set[k]=v;S.set.u=Date.now();local();draw()};
const dones=()=>Object.keys(S.days).filter(k=>S.days[k].done).sort();
const weekNo=s=>{const f=dones()[0];return f&&f<s?Math.floor(Math.round((at(s)-at(f))/864e5)/7)+1:1};
const rounds=(s,q)=>{const w=at(s).getDay();return q?1:w==5?2:w==1||w==3?(weekNo(s)>2?3:2):1};
const list=(s,q)=>q?Q:D[at(s).getDay()][2];
const sunday=d=>add(d,-d.getDay()),lvl=k=>S.set.lv[k]??1;
const logs=k=>Object.keys(S.days).filter(s=>S.days[s].l[k]).sort();
const before=(s,k)=>{const p=logs(k).filter(x=>x<s).pop();return p&&S.days[p].l[k]};
const val=(s,k)=>day(s).l[k]||before(s,k)||{r:M[k].d,w:0};
const say=(k,v)=>v.r+' '+M[k].u+(v.w?', '+v.w+' lb':'');
function streak(){let n=0,miss=0,d=now();if(!day(iso(d)).done)d=add(d,-1);for(let i=0;i<2000;i++,d=add(d,-1)){if(day(iso(d)).done){n++;miss=0}else if(d.getDay()){if(++miss>1)break}}return n}
const segs=k=>['Easier','Standard','Harder'].map((n,i)=>`<button data-lv="${i}" data-k="${k}" aria-pressed="${lvl(k)==i}">${n}</button>`).join('');
function steps(s,q){const a=[],L=list(s,q),R=rounds(s,q),str=at(s).getDay()%2;
(q||!str?WU.slice(0,1):WU).forEach(x=>a.push({x,c:60,g:'Warm-up'}));
for(let r=1;r<=R;r++){L.forEach(k=>a.push({k,r,R}));if(r<R)a.push({x:['Rest','Sip some water. Next round is coming.',null],c:45,g:'Rest'})}
if(!q)CD.forEach(x=>a.push({x,c:30,g:'Cool-down'}));return a}
function draw(){
const d=day(sel),dt=at(sel),w=dt.getDay(),L=list(sel,d.quick),r=rounds(sel,d.quick),today=iso(now()),all=dones(),future=sel>today,rest=!L.length;
const open=[...document.querySelectorAll('#moves details[open]')].map(x=>x.dataset.k);
$('dname').textContent=d.quick?'The 5-Minute Save':D[w][0];
const mins=d.quick?5:w%2?Math.ceil((7+L.length*r)/5)*5:L.length?val(sel,L[0]).r+3:0;
$('dinfo').textContent=(d.quick?'Still counts. Still a legend.':D[w][1])+(rest?'':` About ${mins} minutes.`)+(future?' This one is coming up.':'');
$('week').innerHTML=W.map((n,i)=>{const s=iso(add(sunday(dt),i));return `<button data-d="${s}" aria-pressed="${s==sel}" class="${day(s).done?'done':''}" aria-label="${n} ${at(s).getDate()}${day(s).done?', done':''}"><span>${n}</span><b>${at(s).getDate()}</b></button>`}).join('');
$('moves').innerHTML=L.map(k=>{const m=M[k];return `<li><input type="checkbox" id="m-${k}" data-k="${k}" ${d.t.includes(k)?'checked':''} ${future?'disabled':''}><div><label for="m-${k}">${m.n} <b>${say(k,val(sel,k))}</b></label><details data-k="${k}" ${open.includes(k)?'open':''}><summary>${m.m}: show me how</summary>${pic(k,m.n)}<p>${m.how} ${m.v[lvl(k)]}</p><div class="seg">${segs(k)}</div></details></div></li>`}).join('');
for(const x of ['start','quick','finish','safe'])$(x).hidden=rest||future;
$('start').textContent=G&&G.s==sel?'Keep going':d.done?'Do it again':'Start workout';
$('finish').textContent=d.done?'Done! Tap to undo':'Already did it? Mark complete';
$('quick').textContent=d.quick?'Switch to the full workout':'Rough day? Do 5 minutes';
const f=d.done||rest?1:d.t.filter(k=>L.includes(k)).length/L.length;
$('sun').style.transform=`translateY(${-f*50}px)`;
$('cheer').textContent=d.done?'Workout complete. Be proud!':LINES[Math.round(dt/864e5)%LINES.length];
$('days').innerHTML=[1,2,3,4,5,6,0].map(i=>`<div class="day"><strong>${W[i]}</strong><div><h3>${D[i][0]}</h3>${D[i][2].map(k=>M[k].n).join(', ')||D[i][1]}</div></div>`).join('');
const wk=W.map((_,i)=>iso(add(sunday(now()),i))).filter(s=>day(s).done),hit=wk.flatMap(s=>[...new Set(list(s,day(s).quick).map(k=>M[k].m))]);
$('mus').innerHTML=['Legs','Glutes and hamstrings','Calves','Chest','Back','Shoulders','Biceps','Triceps','Core'].map(m=>{const n=hit.filter(x=>x==m).length;return `<div class="mus"><span>${m}</span><div class="bar" role="img" aria-label="${Math.min(n,2)} of 2">${[1,2].map(i=>`<i class="${n>=i?'on':''}"></i>`).join('')}</div></div>`}).join('');
$('s-week').textContent=wk.length+'/6';$('s-streak').textContent=streak();$('s-all').textContent=all.length;
$('wmsg').textContent=!all.length?'Your first win is waiting for you.':all.length==1?'First win done. You started!':all.length<12?`${all.length} workouts done. You're building something.`:`${all.length} workouts done. Look how far you've come.`;
$('strong').innerHTML=Object.keys(M).map(k=>{const g=logs(k);if(!g.length)return '';const a=S.days[g[0]].l[k],b=S.days[g[g.length-1]].l[k];return `<div><span>${M[k].n}</span><b>${g.length>1?`${say(k,a)} to ${say(k,b)}`:say(k,b)}</b></div>`}).join('')||'<p class="soft">Tap Start on a workout and your reps and weights will show up here.</p>';
$('time').value=S.set.time;$('ics').href=`./remind/${S.set.time}.ics`;
$('mon').textContent=month.toLocaleDateString('en-US',{month:'long',year:'numeric'});
const a=new Date(month.getFullYear(),month.getMonth(),1,12),len=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
$('cal').innerHTML=W.map(x=>`<span class="soft">${x}</span>`).join('')+'<span></span>'.repeat(a.getDay())+Array.from({length:len},(_,i)=>{const s=iso(add(a,i));return `<button data-d="${s}" class="${day(s).done?'done':''} ${s==today?'now':''}" ${s>today?'disabled':''}>${i+1}</button>`}).join('');
}
// guided workout
let end=0,tick=0;
const fmt=n=>Math.floor(n/60)+':'+p2(n%60),stop=()=>{clearInterval(tick);tick=0};
function run(sec,auto){stop();end=Date.now()+sec*1e3;const f=()=>{const l=Math.max(0,Math.ceil((end-Date.now())/1e3));$('clk').textContent=l?fmt(l):'Nice!';if(!l){stop();if(auto)next();else{$('tim').hidden=true;$('gcheer').textContent='You did it! Tap Done.'}}};tick=setInterval(f,250);f()}
function amounts(){const k=steps(G.s,G.q)[G.i].k,m=M[k],v=val(G.s,k),p=before(G.s,k);
$('amt').textContent=say(k,v);$('ghow').textContent=m.how+' '+m.v[lvl(k)];$('glv').innerHTML=segs(k);
const st=(f,t,x)=>`<div class="stp"><span>${t}</span><button data-f="${f}" data-n="-1" aria-label="Less ${t}">&minus;</button><b>${x}</b><button data-f="${f}" data-n="1" aria-label="More ${t}">+</button></div>`;
$('glog').innerHTML=`<div class="stack">${st('r',m.u[0].toUpperCase()+m.u.slice(1),v.r)}${m.w?st('w','Weight (lb)',v.w):''}</div>${p?`<p class="soft">Last time: ${say(k,p)}</p>`:''}`;
if(!tick&&/sec|min/.test(m.u))$('clk').textContent=fmt(v.r*(m.u=='minutes'?60:1))}
function show1(){stop();const a=steps(G.s,G.q),x=a[G.i],fin=!x,timed=x?.k&&/sec|min/.test(M[x.k].u);keepG();
$('prog').firstElementChild.style.width=G.i/a.length*100+'%';
$('back').style.visibility=G.i&&!fin?'visible':'hidden';$('close').textContent=fin?'Close':'Save and exit';
$('glv').hidden=$('glog').hidden=!x?.k;$('clk').hidden=!(timed||x?.c);$('tim').hidden=!timed;$('tim').textContent='Start timer';
$('gcheer').textContent=CH[G.i%CH.length];
if(fin){const s=G.s,n=dones().includes(s)?dones().length:dones().length+1;$('gpos').textContent='';$('gname').textContent='You did it!';$('amt').textContent=n==1?'First workout done. You started!':n+' workouts done. Keep shining.';$('gpic').innerHTML=pic('play','a happy jump');$('ghow').textContent='Drink some water, take a breath and be proud. You kept a promise to yourself today.';$('gcheer').textContent='';$('nextb').textContent='Finish';G=null;keepG();const d={...day(s)};d.t=[...list(s,d.quick)];d.done=true;save(s,d)}
else if(x.k){$('gpos').textContent=x.R>1?`Round ${x.r} of ${x.R}`:'Main workout';$('gname').textContent=M[x.k].n;$('gpic').innerHTML=pic(x.k,M[x.k].n);$('nextb').textContent='Done, next';amounts()}
else{$('gpos').textContent=x.g;$('gname').textContent=x.x[0];$('amt').textContent='';$('ghow').textContent=x.x[1];$('gpic').innerHTML=x.x[2]?pic(x.x[2],x.x[0]):'';$('nextb').textContent='Skip';run(x.c,true)}
$('go').scrollTop=0;$('gname').focus({preventScroll:true})}
function next(){if(!G){shut();return}const x=steps(G.s,G.q)[G.i];if(x?.k){const d={...day(G.s)};d.l={...d.l,[x.k]:val(G.s,x.k)};if(x.r==x.R)d.t=[...new Set([...d.t,x.k])];save(G.s,d)}G.i++;show1()}
function shut(){stop();$('go').hidden=true;document.body.style.overflow='';draw();$('start').focus({preventScroll:true})}
$('start').onclick=()=>{if(!G||G.s!=sel)G={s:sel,i:0,q:day(sel).quick};$('go').hidden=false;document.body.style.overflow='hidden';show1()};
$('nextb').onclick=next;$('close').onclick=shut;$('back').onclick=()=>{if(G&&G.i){G.i--;show1()}};
$('tim').onclick=()=>{const k=steps(G.s,G.q)[G.i].k;run(val(G.s,k).r*(M[k].u=='minutes'?60:1));$('tim').textContent='Restart timer'};
$('glog').onclick=e=>{const b=e.target.closest('[data-f]');if(!b||!G)return;const k=steps(G.s,G.q)[G.i].k,v={...val(G.s,k)},f=b.dataset.f,st=f=='w'?5:M[k].st;v[f]=Math.min(500,Math.max(f=='w'?0:st,v[f]+b.dataset.n*st));const d={...day(G.s)};d.l={...d.l,[k]:v};save(G.s,d);amounts();document.querySelector(`#glog [data-f="${f}"][data-n="${b.dataset.n}"]`).focus()};
const level=e=>{const b=e.target.closest('[data-lv]');if(!b)return false;const box=b.closest('#go')?'#glv':'#moves';setting('lv',{...S.set.lv,[b.dataset.k]:+b.dataset.lv});if(box=='#glv')amounts();document.querySelector(`${box} [data-k="${b.dataset.k}"][data-lv="${b.dataset.lv}"]`)?.focus({preventScroll:true})};
$('glv').onclick=level;$('moves').onclick=level;
const show=v=>{for(const x of ['today','plan','wins','remind']){$('v-'+x).hidden=x!=v;$('t-'+x).setAttribute('aria-selected',x==v)}};
document.querySelector('nav').onclick=e=>{const b=e.target.closest('[data-v]');if(b)show(b.dataset.v)};
const pick=e=>{const b=e.target.closest('[data-d]');if(b){sel=b.dataset.d;draw();show('today')}};$('week').onclick=pick;$('cal').onclick=pick;
$('moves').onchange=e=>{const k=e.target.dataset.k;if(!k)return;const d={...day(sel)};d.t=e.target.checked?[...new Set([...d.t,k])]:d.t.filter(x=>x!=k);d.done=list(sel,d.quick).every(x=>d.t.includes(x));save(sel,d);$('m-'+k)?.focus({preventScroll:true})};
$('finish').onclick=()=>{const d={...day(sel)};d.done=!d.done;d.t=d.done?[...list(sel,d.quick)]:[];save(sel,d)};
$('quick').onclick=()=>{const d={...day(sel)};d.quick=!d.quick;d.done=list(sel,d.quick).every(x=>d.t.includes(x));if(G&&G.s==sel){G=null;keepG()}save(sel,d)};
$('time').onchange=e=>e.target.value&&setting('time',e.target.value);
$('prev').onclick=()=>{month=new Date(month.getFullYear(),month.getMonth()-1,1,12);draw()};$('next').onclick=()=>{month=new Date(month.getFullYear(),month.getMonth()+1,1,12);draw()};
draw();
setInterval(()=>{const t=iso(now());if(t!=seen){if(sel==seen&&$('go').hidden)sel=t;seen=t;draw()}},3e4);
// the app on your phone
const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true,apple=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
let ask=null;
$('get').hidden=standalone;$('get-apple').hidden=!apple;$('get-other').hidden=apple;
addEventListener('beforeinstallprompt',e=>{e.preventDefault();ask=e;$('install').hidden=false});
$('install').onclick=async()=>{if(!ask)return;const a=ask;ask=null;$('install').hidden=true;await a.prompt()};
$('share').onclick=async()=>{const url=new URL('./',location.href).href;try{if(navigator.share)await navigator.share({title:'Operation Beach Legend',text:'My workout app. Want to do it with me?',url});else{await navigator.clipboard.writeText(url);$('shared').textContent='Link copied. Paste it in a message.'}}catch(e){if(e?.name!=='AbortError')$('shared').textContent='Send your friend this link: '+url}};
navigator.storage?.persist?.().catch(()=>{});
if('serviceWorker' in navigator&&(!navigator.webdriver||globalThis.__beachLegendSwTest))navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(()=>{});
