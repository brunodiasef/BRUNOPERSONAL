/* ============================================================
   ALUNOS DE PERSONAL (controle semanal)
   Mesma lógica da antiga página "Alunos semanais":
   grade de segunda a sexta, quem treinou, falta paga, pagamentos
   (uma aula, a semana ou outro valor), troca de dia/horário só na
   semana, total esperado e recebido, e mensalistas como pagos.

   Dados em ptManagerData/personal (só o personal lê e grava):
     alunos/{id}   = {nome, valor, mensalista, ativo, horarios:{seg:{h, v?}}}
     semanas/{seg} = {inicio, treinos:{dia:{id:valor|false}},
                      faltas:{dia:{id:valor|false}},
                      mudancas:{id:{diaDaGrade:{para, h} | {para:"cancelada", h:"", antes}}},
                      adicionadas:{id:{dia:{h}}},        (só nesta semana, botão "+ Adicionar aluno")
                      grade:{id:{dia:{h, v?}}},          (só nas semanas de festas, ver PP_FESTAS)
                      pagamentos:{pid:{aluno, valor, tipo, dia, data, em, apagado?}}}
   Cada toque grava só o pedaço que mudou (PATCH), para dois aparelhos
   abertos ao mesmo tempo não apagarem o que o outro marcou.
   ============================================================ */
let showPersonal = false;
const PP = { tab:'dia', week:null, day:null, filter:'', pending:0, lastWriteAt:0 };
const PP_DIAS = [['seg','Seg','Segunda'],['ter','Ter','Terça'],['qua','Qua','Quarta'],['qui','Qui','Quinta'],['sex','Sex','Sexta']];
const PP_NOMES = { seg:['Seg','Segunda'], ter:['Ter','Terça'], qua:['Qua','Quarta'], qui:['Qui','Quinta'], sex:['Sex','Sexta'], sab:['Sáb','Sábado'], dom:['Dom','Domingo'] };
const PP_MES = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
const PP_MIN_WEEK = '2026-11-30'; // os registros começam na semana de 30/11/2026
const PP_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

const ppEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ppNum = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const ppPad = n => String(n).padStart(2,'0');
const ppYmd = d => d.getFullYear()+'-'+ppPad(d.getMonth()+1)+'-'+ppPad(d.getDate());
const ppParse = s => { const p = String(s).split('-').map(Number); return new Date(p[0], p[1]-1, p[2]); };
const ppMonday = d => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay()+6)%7)); return x; };
const ppAdd = (d,n) => { const x = new Date(d); x.setDate(x.getDate()+n); return x; };
const ppFmtD = d => d.getDate()+' '+PP_MES[d.getMonth()];
const ppCurWeek = () => ppYmd(ppMonday(new Date()));
const ppTodayKey = () => { const g = new Date().getDay(); return g>=1 && g<=5 ? PP_DIAS[g-1][0] : 'sex'; };
const ppDayIdx = k => PP_DIAS.findIndex(x=>x[0]===k);
const ppDName = k => (PP_NOMES[k]||['',''])[1];
const ppDAb = k => (PP_NOMES[k]||['',''])[0];
function ppWeekLabel(id){ const m = ppParse(id), s = ppAdd(m,4); return m.getMonth()===s.getMonth() ? m.getDate()+' a '+ppFmtD(s) : ppFmtD(m)+' a '+ppFmtD(s); }

/* ---------- dados ---------- */
function ppData(){
  if(!DATA.personal || typeof DATA.personal!=='object') DATA.personal = {};
  const p = DATA.personal;
  if(!p.alunos || typeof p.alunos!=='object') p.alunos = {};
  if(!p.semanas || typeof p.semanas!=='object') p.semanas = {};
  return p;
}
function ppAluno(id){ const a = ppData().alunos[id]; return a ? Object.assign({}, a, {id}) : null; }
function ppTodos(){ return Object.entries(ppData().alunos).map(([id,a])=>Object.assign({}, a, {id})); }
function ppAtivos(){ return ppTodos().filter(a=>a.ativo!==false).sort((a,b)=>String(a.nome).localeCompare(String(b.nome),'pt-BR')); }
function ppWk(id){ const w = ppData().semanas[id] || {}; return { id, treinos:w.treinos||{}, faltas:w.faltas||{}, mudancas:w.mudancas||{}, pagamentos:w.pagamentos||{}, grade:w.grade||null, adicionadas:w.adicionadas||{} }; }
const ppIsMens = a => !!(a && a.mensalista);

/* Semanas de festas: usam a grade guardada na própria semana (semanas/{id}/grade/{aluno}/{dia}:{h,v?}).
   Fora delas vale o horário do cadastro. A partir de 4/1/2027 volta a grade normal. */
const PP_FESTAS = {
  '2026-12-21': {nome:'Semana do Natal', dias:['seg','ter','qua','qui'], ate:{qui:'17:00'}},
  '2026-12-28': {nome:'Semana do Ano Novo', dias:['seg','ter','qua'], ate:{}}
};
const ppFesta = wid => PP_FESTAS[wid] || null;
const ppAberto = (wid,d) => ppDayIdx(d)>=0 && (!ppFesta(wid) || ppFesta(wid).dias.includes(d));
const ppLimite = (wid,d) => { const f = ppFesta(wid); return (f && f.ate && f.ate[d]) || ''; };
const ppDentro = (wid,d,h) => { if(!ppAberto(wid,d)) return false; const l = ppLimite(wid,d); return !l || !h || h<l; };
const ppDiasAbertos = wid => PP_DIAS.filter(([k])=>ppAberto(wid,k));
/* horário base da semana: grade de festas ou cadastro */
function ppHB(a, wid){
  if(!a) return {};
  if(!ppFesta(wid)) return a.horarios || {};
  const g = (ppData().semanas[wid] || {}).grade, x = g && g[a.id], o = {};
  if(x) for(const k in x) if(x[k]) o[k] = x[k];
  return o;
}
/* + aulas adicionadas só nesta semana (semanas/{id}/adicionadas/{aluno}/{dia}:{h}) */
function ppHG(a, wid){
  const b = ppHB(a, wid), ad = (ppData().semanas[wid] || {}).adicionadas, x = ad && a && ad[a.id];
  if(!x) return b;
  const o = Object.assign({}, b);
  for(const k in x) if(x[k] && !o[k]) o[k] = {h:x[k].h||'', add:true};
  return o;
}
function ppGrade(a, d, wid){ const g = ppHG(a, wid || PP.week); return g[d] || null; }
function ppPrice(a, d, wid){ if(ppIsMens(a)) return 0; const h = ppGrade(a,d,wid); return h && h.v!=null && h.v!=='' ? ppNum(h.v) : ppNum(a.valor); }
const ppTrained = (w,d,id) => typeof (w.treinos[d] && w.treinos[d][id]) === 'number';
/* falta paga: cobra o dia, mas não conta como treino */
const ppFaltou = (w,d,id) => !ppTrained(w,d,id) && typeof (w.faltas[d] && w.faltas[d][id]) === 'number';
/* troca da semana; para:"cancelada" = tirado do horário só nesta semana (× na aba Dia) */
function ppMove(w,id,f){ const m = w.mudancas[id] && w.mudancas[id][f]; return m && m.para ? m : null; }
const ppSemCobranca = (a, wid) => !ppIsMens(a) && ppNum(a.valor)===0 && PP_DIAS.every(([d])=>!ppGrade(a,d,wid) || ppPrice(a,d,wid)===0);

/* aulas que acontecem no dia d desta semana, já com as trocas; o treino fica guardado no dia original da grade (from) */
function ppSlotsOn(d, w){
  const out = [];
  for(const a of ppAtivos()){
    for(const [f] of PP_DIAS){
      const g = ppGrade(a,f,w.id); if(!g) continue;
      const m = ppMove(w,a.id,f); const to = m ? m.para : f; if(to!==d) continue;
      const h = (m && m.h) || g.h || '';
      if(!ppDentro(w.id,to,h)) continue;
      out.push({a, from:f, h, fromOther:to!==f, timeChanged:!!m && h!==(g.h||''), added:!!g.add});
    }
  }
  return out.sort((x,y)=>String(x.h).localeCompare(String(y.h)) || String(x.a.nome).localeCompare(String(y.a.nome),'pt-BR'));
}
function ppAwayFrom(d, w){ return ppAtivos().filter(a=>ppGrade(a,d,w.id)).map(a=>({a, m:ppMove(w,a.id,d)})).filter(x=>x.m && x.m.para!==d); }
function ppMovesText(a, w){
  const hg = ppHG(a, w.id);
  return PP_DIAS.filter(([f])=>hg[f] && ppMove(w,a.id,f)).map(([f,ab])=>{ const m = ppMove(w,a.id,f); return ppDayIdx(m.para)>=0 ? ab+' → '+ppDAb(m.para)+' '+(m.h||hg[f].h||'') : ab+' fora nesta semana'; }).join(' · ');
}
function ppCalc(a, id){
  const w = ppWk(id); let previsto=0, aulasGrade=0, devido=0, feitas=0, pago=0, faltasPagas=0, valFaltas=0; const pays=[];
  for(const [d] of PP_DIAS){
    const g = ppGrade(a,d,id);
    if(g){ const m = ppMove(w,a.id,d), to = m ? m.para : d, hh = (m && m.h) || g.h || ''; if(ppDentro(id,to,hh)){ aulasGrade++; previsto += ppPrice(a,d,id); } }
    const v = w.treinos[d] && w.treinos[d][a.id];
    if(typeof v==='number'){ feitas++; devido += ppIsMens(a) ? 0 : v; } // mensalista: já pago no mês
    else if(ppFaltou(w,d,a.id)){ const fv = ppIsMens(a) ? 0 : ppNum(w.faltas[d][a.id]); faltasPagas++; valFaltas += fv; devido += fv; }
  }
  for(const [pid,p] of Object.entries(w.pagamentos)){ if(p && p.aluno===a.id && !p.apagado){ pago += ppNum(p.valor); pays.push(Object.assign({pid}, p)); } }
  pays.sort((x,y)=>String(x.em||'').localeCompare(String(y.em||'')));
  return {previsto, aulasGrade, devido, feitas, pago, pays, faltasPagas, valFaltas, saldo:pago-devido};
}
function ppBefore(a, id){ let s = 0; for(const k of Object.keys(ppData().semanas)){ if(k<id) s += ppCalc(a,k).saldo; } return s; }
function ppTotais(id){
  let esp=0, rec=0, aulas=0, valAulas=0, falta=0, dev=0;
  for(const a of ppAtivos()){ const c = ppCalc(a,id); esp+=c.previsto; rec+=c.pago; aulas+=c.feitas; dev+=c.devido; valAulas+=c.devido-c.valFaltas; const t = ppBefore(a,id)+c.saldo; if(t<-0.005) falta += -t; }
  return {esp, rec, aulas, valAulas, falta, dev};
}

/* ---------- abrir a tela ---------- */
function openPersonal(){
  showPersonal = true; showGeneralSchedule = false; showReserveList = false; showWeeklyList = false; selectedStudentId = null;
  if(!PP.week){ PP.week = ppCurWeek(); PP.day = ppTodayKey(); }
  render(); window.scrollTo(0,0);
}

/* ---------- render ---------- */
function renderPersonal(){
  ppEnsureUi();
  const cur = ppCurWeek();
  if(!PP.week) PP.week = cur;
  if(!PP.day || ppDayIdx(PP.day)<0) PP.day = ppTodayKey();
  if(!ppAberto(PP.week, PP.day)) PP.day = (ppDiasAbertos(PP.week)[0] || PP_DIAS[0])[0];
  const t = ppTotais(PP.week);
  const fe = ppFesta(PP.week);
  const longe = Math.abs(ppParse(PP.week)-ppParse(cur)) > 8*864e5;
  let quando = PP.week===cur ? 'Esta semana' : PP.week<cur ? 'Semana passada' : 'Próxima semana';
  if(longe) quando = PP.week<cur ? 'Semana anterior' : 'Semana futura';
  if(fe) quando = fe.nome + (PP.week===cur ? ' · esta semana' : '') + ' · grade de festas';
  const atMin = ppYmd(ppAdd(ppParse(PP.week),-7)) < PP_MIN_WEEK;
  const tabs = [['dia','Dia'],['grade','Grade completa'],['alunos','Alunos'],['hist','Histórico']];
  let h = `
    <div class="pp">
      <div class="pp-head">
        <div><div class="section-title" style="margin-bottom:4px;">Controle semanal</div><h2 class="pp-title">Alunos de personal</h2></div>
        <div class="pp-week" role="group" aria-label="Semana">
          <button class="pp-wbtn" data-pp="semana" data-n="-1" aria-label="Semana anterior" ${atMin?'disabled':''}>‹</button>
          <div class="pp-wlbl">${ppEsc(ppWeekLabel(PP.week))}<small>${ppEsc(quando)}</small></div>
          <button class="pp-wbtn" data-pp="semana" data-n="1" aria-label="Próxima semana">›</button>
          ${PP.week!==cur ? `<button class="pp-ghost" data-pp="hoje">Ir para esta semana</button>` : ''}
        </div>
      </div>
      <div class="cards-row pp-tiles">
        <div class="score-card accent-blue"><div class="lbl">Esperado na semana</div><div class="val">${money(t.esp)}</div></div>
        <div class="score-card accent-green"><div class="lbl">Recebido na semana</div><div class="val">${money(t.rec)}</div></div>
        <div class="score-card"><div class="lbl">Aulas dadas</div><div class="val">${t.aulas}<small class="pp-valsub">${money(t.valAulas)}</small></div></div>
        <div class="score-card ${t.falta>0.005?'accent-amber':''}"><div class="lbl">Falta receber</div><div class="val">${money(t.falta)}</div></div>
      </div>
      <div class="tabs" role="tablist">${tabs.map(([k,l])=>`<button class="tab-btn ${PP.tab===k?'active':''}" role="tab" aria-selected="${PP.tab===k}" data-pp="aba" data-tab="${k}">${l}</button>`).join('')}</div>`;
  if(!ppTodos().length && PP.tab!=='hist'){
    h += `<div class="empty-state" style="padding:40px 20px;"><h2>Nenhum aluno de personal ainda</h2><p>Cadastre o primeiro aluno para montar a grade da semana.</p><button class="btn btn-primary" style="width:auto;padding:12px 22px;margin-top:10px;" data-pp="novo">+ Novo aluno de personal</button></div>`;
  } else {
    h += ({dia:ppRenderDia, grade:ppRenderGrade, alunos:ppRenderAlunos, hist:ppRenderHist})[PP.tab]();
  }
  return h + '</div>';
}

function ppRow(a, d, w, e){
  const on = ppTrained(w,d,a.id), fal = !on && ppFaltou(w,d,a.id), p = ppPrice(a,d,w.id), mens = ppIsMens(a), free = ppSemCobranca(a, w.id);
  const fe = !!ppFesta(w.id), added = !!(e && e.added);
  /* nas semanas de festas a troca aparece como horário normal */
  const tag = added ? `<span class="pp-blue">adicionado nesta semana</span> · ` : fe ? '' : e && e.fromOther ? `<span class="pp-blue">veio de ${ppEsc(ppDName(e.from))}</span> · ` : e && e.timeChanged ? `<span class="pp-blue">horário trocado</span> · ` : '';
  const c = ppCalc(a, PP.week), tot = ppBefore(a, PP.week) + c.saldo;
  const st = mens ? `<span class="pp-ok">mensalista · pago</span>` : free ? `<span>sem cobrança</span>`
    : tot < -0.005 ? `<span class="pp-warn">falta ${money(-tot)}</span>` : c.pago > 0 ? `<span class="pp-ok">pagou ${money(c.pago)}</span>` : `<span>em dia</span>`;
  const valor = mens ? '' : money(on ? ppNum(w.treinos[d][a.id]) : fal ? ppNum(w.faltas[d][a.id]) : p) + ' · ';
  const estado = on ? 'treinou' : fal ? 'falta paga' : 'não marcado';
  return `<div class="pp-row">
    <button class="pp-chk ${on?'on':fal?'fal':''}" data-pp="treino" data-id="${ppEsc(a.id)}" data-d="${d}" aria-label="${ppEsc(a.nome)}: ${estado}. Toque para mudar." title="Treinou, falta paga ou não marcado">${PP_CHECK}<span class="pp-f" aria-hidden="true">F</span></button>
    <div class="pp-who"><b>${ppEsc(a.nome)}${mens?' <span class="pp-m" title="Mensalista">M</span>':''}</b><small>${tag}${fal?'<span class="pp-warn">falta paga</span> · ':''}${valor}${st}</small></div>
    ${e ? `<button class="pp-mv" data-pp="mover" data-id="${ppEsc(a.id)}" data-from="${e.from}" aria-label="Trocar dia ou horário de ${ppEsc(a.nome)}" title="Trocar dia ou horário só nesta semana">⇄</button>` : ''}
    ${e && (fe || added) ? `<button class="pp-mv pp-x" data-pp="tirar" data-id="${ppEsc(a.id)}" data-from="${e.from}" aria-label="Tirar ${ppEsc(a.nome)} deste horário nesta semana" title="Tirar deste horário só nesta semana">×</button>` : ''}
    ${mens || free ? '' : `<button class="pp-pay" data-pp="pagar" data-id="${ppEsc(a.id)}" aria-label="Registrar pagamento de ${ppEsc(a.nome)}">Pagar</button>`}
  </div>`;
}

function ppRenderDia(){
  const w = ppWk(PP.week), mon = ppParse(PP.week), cur = ppCurWeek(), hoje = ppTodayKey(), g = new Date().getDay();
  const fe = !!ppFesta(PP.week), abertos = ppDiasAbertos(PP.week);
  let h = `<div class="pp-days" role="tablist" aria-label="Dia da semana" style="grid-template-columns:repeat(${abertos.length},minmax(0,1fr))">`;
  abertos.forEach(([k,ab])=>{
    const i = ppDayIdx(k), n = ppSlotsOn(k,w).length;
    const isT = PP.week===cur && k===hoje && g>=1 && g<=5;
    h += `<button data-pp="dia" data-d="${k}" class="${k===PP.day?'on':''}${isT?' today':''}" role="tab" aria-selected="${k===PP.day}"><b>${ab}</b><small>${ppAdd(mon,i).getDate()}${n?' · '+n:''}</small></button>`;
  });
  h += '</div>';
  if(fe){
    const lims = abertos.filter(([k])=>ppLimite(PP.week,k)).map(([k,ab])=>ab+' só até '+ppLimite(PP.week,k).replace(':00','h'));
    const fech = PP_DIAS.filter(([k])=>!ppAberto(PP.week,k)).map(x=>x[1]);
    h += `<p class="pp-legend pp-festa">${ppEsc(['Grade de festas', lims.join(' · '), fech.length ? 'sem aula: '+fech.join(', ') : ''].filter(Boolean).join(' · '))}</p>`;
  }
  const d = PP.day, di = ppDayIdx(d), lim = ppLimite(PP.week, d);
  const sched = ppSlotsOn(d,w);
  const inGrade = a => { const gg = ppGrade(a,d,w.id); return !!gg && (!!ppMove(w,a.id,d) || ppDentro(w.id,d,gg.h||'')); };
  const extras = ppAtivos().filter(a=>!inGrade(a) && (ppTrained(w,d,a.id) || ppFaltou(w,d,a.id)));
  const done = sched.filter(e=>ppTrained(w,e.from,e.a.id)).length + extras.filter(a=>ppTrained(w,d,a.id)).length;
  h += `<div class="pp-dayhead"><div><h3>${PP_DIAS[di][2]}, ${ppEsc(ppFmtD(ppAdd(mon,di)))}${lim?' · até '+ppEsc(lim.replace(':00','h')):''}</h3><span class="pp-sub">${done} de ${sched.length+extras.length} treinaram</span></div><div class="pp-dayacts"><button class="pp-ghost" data-pp="add">+ Adicionar aluno</button>${sched.length?'<button class="pp-ghost" data-pp="todos">Marcar todos como treinou</button>':''}</div></div>
    <p class="pp-legend">Toque no quadrado: <b class="pp-ok">verde</b> = treinou · <b class="pp-warn">F</b> = falta paga (cobra o dia, não conta treino) · toque de novo para desmarcar.${fe?' × tira o aluno do horário só nesta semana.':''}</p>`;
  if(!sched.length && !extras.length) h += '<p class="pp-empty">Ninguém na grade neste dia.</p>';
  let last = null;
  for(const e of sched){
    const hr = e.h || 'Sem horário';
    if(hr!==last){ if(last!==null) h += '</div>'; h += `<div class="pp-slot"><h4>${ppEsc(hr)}</h4>`; last = hr; }
    h += ppRow(e.a, e.from, w, e);
  }
  if(last!==null) h += '</div>';
  if(extras.length){ h += '<div class="pp-slot"><h4>Aula extra</h4>' + extras.map(a=>ppRow(a,d,w,null)).join('') + '</div>'; }
  const away = ppAwayFrom(d,w);
  if(away.length){
    h += `<div class="pp-slot"><h4>${fe?'Fora deste dia nesta semana':'Trocaram para outro dia'}</h4>` + away.map(x=>{
      const tirado = ppDayIdx(x.m.para)<0;
      return `<div class="pp-row away"><div class="pp-who"><b>${ppEsc(x.a.nome)}</b><small>${tirado ? 'tirado deste horário nesta semana' : 'aula passou para '+ppEsc(ppDName(x.m.para))+(x.m.h?' às '+ppEsc(x.m.h):'')}</small></div><button class="pp-ghost" data-pp="desfazermv" data-id="${ppEsc(x.a.id)}" data-from="${d}">${fe||tirado?'Voltar':'Desfazer troca'}</button></div>`;
    }).join('') + '</div>';
  }
  const here = new Set(sched.map(e=>e.a.id));
  const others = ppAtivos().filter(a=>!inGrade(a) && !here.has(a.id) && !ppTrained(w,d,a.id) && !ppFaltou(w,d,a.id));
  if(others.length){
    h += `<div class="pp-extra"><label class="field-label" for="pp-exsel" style="width:100%;margin:0;">Aula fora da grade neste dia</label><select class="input" id="pp-exsel"><option value="">Escolha o aluno…</option>${others.map(a=>`<option value="${ppEsc(a.id)}">${ppEsc(a.nome)}</option>`).join('')}</select><button class="pp-ghost" data-pp="extra">Adicionar</button></div>`;
  }
  return h;
}

function ppRenderGrade(){
  const w = ppWk(PP.week), mon = ppParse(PP.week), fe = !!ppFesta(PP.week), cols = ppDiasAbertos(PP.week);
  const cells = {}, hrs = new Set();
  cols.forEach(([k])=>{ for(const e of ppSlotsOn(k,w)){ const hr = e.h || 'Sem horário'; hrs.add(hr); const c = cells[k] = cells[k] || {}; (c[hr] = c[hr] || []).push(e); } });
  const rows = [...hrs].sort((a,b)=>a==='Sem horário'?1:b==='Sem horário'?-1:a.localeCompare(b));
  let h = `<p class="pp-legend">${fe?'<b class="pp-festa">Grade de festas.</b> ':''}<b class="pp-ok">✓ treinou</b> · <b class="pp-warn">F falta paga</b>${fe?'':' · <b class="pp-blue">⇄ aula trocada nesta semana</b>'} · M = mensalista · + = adicionado nesta semana. Toque no dia para marcar.</p>
    <div class="pp-tools" style="margin:10px 0 0;"><button class="pp-ghost" data-pp="add">+ Adicionar aluno</button></div>`;
  if(!rows.length) return h + '<p class="pp-empty">Ninguém na grade nesta semana.</p>';
  h += `<div class="pp-grid"><table><thead><tr><th class="pp-hcol"><span class="pp-sr">Horário</span></th>${cols.map(([k,ab])=>`<th><button data-pp="godia" data-d="${k}">${ab}<small>${ppAdd(mon,ppDayIdx(k)).getDate()}</small></button></th>`).join('')}</tr></thead><tbody>`;
  for(const r of rows){
    h += `<tr><th scope="row" class="pp-h">${ppEsc(r)}</th>` + cols.map(([k])=>{
      const list = (cells[k] && cells[k][r]) || [];
      if(!list.length) return '<td class="vz"></td>';
      return '<td>' + list.map(e=>{
        const cl = ppTrained(w,e.from,e.a.id) ? 'ok' : ppFaltou(w,e.from,e.a.id) ? 'fal' : !fe && (e.fromOther||e.timeChanged) ? 'mv' : '';
        const sim = cl==='ok' ? '<span class="pp-sim" aria-label="treinou">✓</span>' : cl==='fal' ? '<span class="pp-sim" aria-label="falta paga">F</span>' : cl==='mv' ? '<span class="pp-sim" aria-label="aula trocada">⇄</span>' : '';
        return `<span class="pp-n ${cl}">${sim}${ppEsc(e.a.nome)}${ppIsMens(e.a)?' <small>M</small>':''}${e.added?' <small title="adicionado nesta semana">+</small>':''}</span>`;
      }).join('') + '</td>';
    }).join('') + '</tr>';
  }
  return h + '</tbody></table></div>';
}

function ppStatus(saldo){
  if(Math.abs(saldo)<0.005) return ['zero','Em dia'];
  return saldo<0 ? ['owe','Falta '+money(-saldo)] : ['cr','Adiantado '+money(saldo)];
}
function ppCard(a, archived){
  const w = ppWk(PP.week), c = ppCalc(a, PP.week), prev = ppBefore(a, PP.week), tot = prev + c.saldo, [cls,txt] = ppStatus(tot);
  const mens = ppIsMens(a), free = mens || ppSemCobranca(a, PP.week);
  const hg = ppHG(a, PP.week);
  const dias = PP_DIAS.filter(([k])=>hg[k] && ppAberto(PP.week,k)).map(([k,ab])=>ab+' '+(hg[k].h||'')+(hg[k].v!=null && hg[k].v!=='' ? ' ('+money(hg[k].v)+')' : '')).join(' · ');
  const pct = c.previsto>0 ? Math.min(100, Math.round(c.pago/c.previsto*100)) : 0;
  const mv = ppMovesText(a, w);
  const selo = mens ? '<span class="pp-st ok">Mensalista · pago</span>' : free ? '<span class="pp-st zero">Sem cobrança</span>' : `<span class="pp-st ${cls}">${ppEsc(txt)}</span>`;
  return `<article class="pp-card">
    <header><div><h3>${ppEsc(a.nome)}</h3><p class="pp-meta">${mens?'Mensalista':money(a.valor)+' a aula'}${dias?' · '+ppEsc(dias):''}</p>${mv?`<p class="pp-meta pp-blue">Nesta semana: ${ppEsc(mv)}</p>`:''}</div>${selo}</header>
    <div class="pp-nums"><div><span>Treinou</span><b>${c.feitas} de ${c.aulasGrade}</b></div><div><span>Devido</span><b>${money(c.devido)}</b></div><div><span>Pago</span><b>${money(c.pago)}</b></div><div><span>Semana cheia</span><b>${money(c.previsto)}</b></div></div>
    ${c.faltasPagas ? `<p class="pp-meta pp-warn">${c.faltasPagas} ${c.faltasPagas===1?'falta paga':'faltas pagas'} na semana (${money(c.valFaltas)} no devido)</p>` : ''}
    ${free ? '' : `<div class="pp-prog" role="img" aria-label="Pagou ${pct}% da semana cheia"><i style="width:${pct}%"></i></div>`}
    ${c.pays.length ? '<ul class="pp-pays">' + c.pays.map(p=>`<li>${money(p.valor)} · ${p.tipo==='semana'?'semana':p.tipo==='aula'?'aula':'valor'} · ${ppEsc(ppDAb(p.dia))}<button data-pp="rmpay" data-pid="${ppEsc(p.pid)}" aria-label="Apagar pagamento de ${money(p.valor)}">×</button></li>`).join('') + '</ul>' : ''}
    ${!mens && Math.abs(prev)>0.005 ? `<p class="pp-prev ${prev>0?'cr':''}">Semanas anteriores: ${prev<0?'falta '+money(-prev):'adiantado '+money(prev)}</p>` : ''}
    <div class="pp-acts">${archived ? `<button class="pp-ghost" data-pp="reativar" data-id="${ppEsc(a.id)}">Reativar</button>` : (free ? '' : `<button class="pp-pay" data-pp="pagar" data-id="${ppEsc(a.id)}">Registrar pagamento</button>`) + `<button class="pp-ghost" data-pp="editar" data-id="${ppEsc(a.id)}">Editar</button>`}</div>
  </article>`;
}
function ppCardsHtml(){
  const q = PP.filter.trim().toLowerCase();
  const tot = a => ppBefore(a, PP.week) + ppCalc(a, PP.week).saldo;
  const list = ppAtivos().filter(a=>!q || String(a.nome).toLowerCase().includes(q))
    .sort((a,b)=>(tot(a)<-0.005?0:1)-(tot(b)<-0.005?0:1) || String(a.nome).localeCompare(String(b.nome),'pt-BR'));
  const arch = ppTodos().filter(a=>a.ativo===false).sort((a,b)=>String(a.nome).localeCompare(String(b.nome),'pt-BR'));
  let h = '<div class="pp-cards">' + (list.map(a=>ppCard(a,false)).join('') || '<p class="pp-empty">Nenhum aluno encontrado.</p>') + '</div>';
  if(arch.length) h += `<details class="pp-arch"><summary>Arquivados (${arch.length})</summary><div class="pp-cards">${arch.map(a=>ppCard(a,true)).join('')}</div></details>`;
  return h;
}
function ppRenderAlunos(){
  return `<div class="pp-tools"><input type="search" class="input" id="pp-busca" placeholder="Buscar aluno" value="${ppEsc(PP.filter)}" aria-label="Buscar aluno"><button class="pp-pay" data-pp="novo">+ Novo aluno</button></div><div id="pp-cardsbox">${ppCardsHtml()}</div>`;
}
function ppRenderHist(){
  const cur = ppCurWeek();
  const ids = [...new Set([...Object.keys(ppData().semanas), cur])].filter(k=>k>=PP_MIN_WEEK).sort().reverse();
  return '<div class="pp-hist">' + ids.map(id=>{
    const t = ppTotais(id);
    return `<button data-pp="irsemana" data-w="${ppEsc(id)}" class="${id===PP.week?'cur':''}"><div><b>${ppEsc(ppWeekLabel(id))}</b><span>${id===cur?'Esta semana':ppParse(id).getFullYear()}</span></div><div><span>Aulas</span><b>${t.aulas}</b></div><div><span>Devido</span><b>${money(t.dev)}</b></div><div><span>Recebido</span><b>${money(t.rec)}</b></div></button>`;
  }).join('') + '</div>';
}

/* ---------- gravação ---------- */
let ppQueue = Promise.resolve();
function ppApply(path, val){
  const parts = path.split('/'); let o = ppData();
  for(let i=0;i<parts.length-1;i++){ if(!o[parts[i]] || typeof o[parts[i]]!=='object') o[parts[i]] = {}; o = o[parts[i]]; }
  const k = parts[parts.length-1];
  if(val===null || val===undefined) delete o[k]; else o[k] = JSON.parse(JSON.stringify(val));
}
// base: caminho dentro de personal (ex.: "semanas/2026-12-14"); updates: {"treinos/seg/diego": 70}
function ppWrite(base, updates, msg, undo){
  if(!dbConfigured()){ ppToast('Sem conexão com o banco agora.'); return Promise.resolve(); }
  Object.entries(updates).forEach(([k,v])=>ppApply(base+'/'+k, v));
  PP.pending++; PP.lastWriteAt = Date.now();
  render();
  ppQueue = ppQueue.then(async ()=>{
    const res = await fetchWithTimeout(await dbUrl(`${STORAGE_KEY}/personal/${base}`), {
      method:'PATCH', headers:{'Content-Type':'application/json'}, body: JSON.stringify(updates)
    }, 20000);
    if(!res.ok) throw new Error('HTTP '+res.status);
    if(msg) ppToast(msg, undo);
  }).catch(err=>{
    console.error('Erro ao salvar (personal)', err);
    lastSavedSnapshot = ''; // na próxima atualização volta o que está de fato no banco
    ppToast('Não consegui salvar. Confira a internet e tente de novo.');
  }).finally(()=>{ PP.pending--; PP.lastWriteAt = Date.now(); });
  return ppQueue;
}
function ppWeekWrite(wid, updates, msg, undo){ return ppWrite('semanas/'+wid, Object.assign({inicio:wid}, updates), msg, undo); }
// a atualização automática do app não troca os dados enquanto há gravação ou janela aberta aqui
function ppSkipPoll(startedAt){
  if(PP.pending>0) return true;
  if(startedAt && PP.lastWriteAt>=startedAt) return true;
  if(document.querySelector('dialog.pp-dlg[open]')) return true;
  const ae = document.activeElement;
  return !!(ae && (ae.id==='pp-busca' || ae.id==='pp-exsel'));
}

/* ---------- aviso com "Desfazer" ---------- */
let ppTTimer = null, ppTUndo = null;
function ppToast(msg, undo){
  ppEnsureUi();
  document.getElementById('pp-toast-t').textContent = msg;
  ppTUndo = undo || null;
  document.getElementById('pp-toast-u').hidden = !undo;
  document.getElementById('pp-toast').hidden = false;
  clearTimeout(ppTTimer);
  ppTTimer = setTimeout(()=>{ document.getElementById('pp-toast').hidden = true; ppTUndo = null; }, 6000);
}

/* ---------- janelas (ficam fora do #app, que é redesenhado a cada mudança) ---------- */
let ppUiReady = false;
function ppEnsureUi(){
  if(ppUiReady) return; ppUiReady = true;
  document.head.insertAdjacentHTML('beforeend', `<style>${PP_CSS}</style>`);
  document.body.insertAdjacentHTML('beforeend', `
  <dialog class="pp-dlg" id="pp-dpay" aria-labelledby="pp-payt"><form method="dialog" id="pp-fpay">
    <h3 id="pp-payt">Pagamento</h3><p class="modal-sub" id="pp-pays"></p>
    <fieldset class="pp-opts" id="pp-payopts"><legend class="pp-sr">Quanto pagou</legend></fieldset>
    <label class="field-label" for="pp-paydia" style="margin-top:14px;">Dia do pagamento</label>
    <select class="input" id="pp-paydia"></select>
    <div class="modal-actions"><button type="button" class="btn btn-secondary" data-ppclose>Cancelar</button><button class="btn btn-primary" type="submit">Salvar pagamento</button></div>
  </form></dialog>
  <dialog class="pp-dlg" id="pp-ded" aria-labelledby="pp-edt"><form method="dialog" id="pp-fed">
    <h3 id="pp-edt">Aluno</h3><p class="modal-sub">Só para o controle semanal. Não cria login no app.</p>
    <label class="field-label" for="pp-ednome">Nome</label><input class="input" type="text" id="pp-ednome" required autocomplete="off">
    <label class="field-label" for="pp-edvalor">Valor por aula (R$)</label><input class="input" type="number" id="pp-edvalor" min="0" step="1" inputmode="decimal" required>
    <label class="pp-opt" style="margin-bottom:16px;"><input type="checkbox" id="pp-edmens"><b>Mensalista (já pagou, não cobra aqui)</b></label>
    <span class="field-label">Dias e horários (valor do dia só se for diferente)</span>
    <p class="pp-legend pp-festa" id="pp-ednota" hidden style="margin:0 0 8px;"></p>
    <div id="pp-eddias"></div>
    <div class="modal-actions" style="margin-top:16px;"><button type="button" class="btn btn-danger" id="pp-edarch">Arquivar</button><button type="button" class="btn btn-secondary" data-ppclose>Cancelar</button><button class="btn btn-primary" type="submit">Salvar</button></div>
  </form></dialog>
  <dialog class="pp-dlg" id="pp-dmv" aria-labelledby="pp-mvt"><form method="dialog" id="pp-fmv">
    <h3 id="pp-mvt">Trocar aula</h3><p class="modal-sub" id="pp-mvs"></p>
    <label class="field-label" for="pp-mvdia">Vai treinar em</label><select class="input" id="pp-mvdia"></select>
    <label class="field-label" for="pp-mvh">Horário</label><input class="input" type="time" id="pp-mvh">
    <p class="modal-sub" style="margin:0 0 14px;">Vale só para esta semana. A grade fixa e o valor da aula não mudam.</p>
    <div class="modal-actions"><button type="button" class="btn btn-danger" id="pp-mvreset">Voltar ao normal</button><button type="button" class="btn btn-secondary" data-ppclose>Cancelar</button><button class="btn btn-primary" type="submit">Salvar troca</button></div>
  </form></dialog>
  <dialog class="pp-dlg" id="pp-dadd" aria-labelledby="pp-addt"><form method="dialog" id="pp-fadd">
    <h3 id="pp-addt">Adicionar aluno</h3>
    <p class="modal-sub">Vale só para esta semana. O cadastro e o horário fixo não mudam. A lista traz todos os alunos ativos que ainda não têm aula nesse dia, inclusive quem foi tirado com ×.</p>
    <label class="field-label" for="pp-adddia">Dia</label><select class="input" id="pp-adddia"></select>
    <label class="field-label" for="pp-addal">Aluno</label><select class="input" id="pp-addal"></select>
    <label class="field-label" for="pp-addh">Horário</label><input class="input" type="time" id="pp-addh" required>
    <p class="modal-sub" id="pp-addinfo" style="margin:0 0 14px;"></p>
    <div class="modal-actions"><button type="button" class="btn btn-secondary" data-ppclose>Cancelar</button><button class="btn btn-primary" type="submit">Adicionar</button></div>
  </form></dialog>
  <div class="pp-toast" id="pp-toast" role="status" aria-live="polite" hidden><span id="pp-toast-t"></span><button type="button" id="pp-toast-u" hidden>Desfazer</button></div>`);

  document.querySelectorAll('[data-ppclose]').forEach(b=>b.addEventListener('click', ()=>b.closest('dialog').close()));
  document.querySelectorAll('dialog.pp-dlg').forEach(d=>d.addEventListener('click', e=>{ if(e.target===d) d.close(); }));
  document.getElementById('pp-toast-u').addEventListener('click', ()=>{ const u = ppTUndo; ppTUndo = null; document.getElementById('pp-toast').hidden = true; if(u) u(); });

  /* pagamento */
  document.getElementById('pp-fpay').addEventListener('submit', e=>{
    e.preventDefault();
    const t = document.querySelector('input[name=pp-pt]:checked').value, o = document.getElementById('pp-payopts').dataset;
    const valor = t==='aula' ? ppNum(o.aula) : t==='semana' ? ppNum(o.semana) : ppNum(document.getElementById('pp-payoutro').value);
    if(!(valor>0)){ document.getElementById('pp-payoutro').focus(); return; }
    const dia = document.getElementById('pp-paydia').value, wid = PP.week, aluno = ppPayFor;
    const pid = 'p'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
    const p = {aluno, valor, tipo:t, dia, data:ppYmd(ppAdd(ppParse(wid), dia==='sab' ? 5 : ppDayIdx(dia))), em:new Date().toISOString()};
    document.getElementById('pp-dpay').close();
    ppWeekWrite(wid, {['pagamentos/'+pid]:p}, 'Pagamento de '+money(valor)+' salvo.', ()=>ppWeekWrite(wid, {['pagamentos/'+pid+'/apagado']:true}, 'Pagamento desfeito.'));
  });

  /* troca de dia/horário */
  document.getElementById('pp-fmv').addEventListener('submit', e=>{
    e.preventDefault(); if(!ppMvFor) return;
    const {id, f} = ppMvFor, a = ppAluno(id), wid = PP.week;
    const para = document.getElementById('pp-mvdia').value, h = document.getElementById('pp-mvh').value;
    const g = ppGrade(a,f,wid) || {};
    const val = (para===f && h===(g.h||'')) ? null : {para, h};
    if(val && !ppDentro(wid,para,h)){ ppToast('Nesse dia a aula vai só até '+ppLimite(wid,para)+'. Escolha um horário antes.'); return; }
    document.getElementById('pp-dmv').close();
    ppWeekWrite(wid, {[`mudancas/${id}/${f}`]:val}, val ? `${a.nome}: aula de ${ppDName(f)} passou para ${ppDName(para)}${h?' às '+h:''}.` : 'Aula de volta ao horário normal.');
  });
  document.getElementById('pp-mvreset').addEventListener('click', ()=>{
    if(!ppMvFor) return; const {id, f} = ppMvFor, wid = PP.week;
    document.getElementById('pp-dmv').close();
    ppWeekWrite(wid, {[`mudancas/${id}/${f}`]:null}, 'Aula de volta ao horário normal.');
  });

  /* cadastro do aluno */
  document.getElementById('pp-eddias').addEventListener('input', e=>{
    const k = e.target.dataset.h || e.target.dataset.v;
    if(k && e.target.value!=='') document.querySelector(`#pp-eddias [data-k="${k}"]`).checked = true;
  });
  document.getElementById('pp-fed').addEventListener('submit', e=>{
    e.preventDefault();
    const nome = document.getElementById('pp-ednome').value.trim(); if(!nome) return;
    const old = ppEdId ? (ppData().alunos[ppEdId] || {}) : {};
    const wid = PP.week, fe = ppFesta(wid);
    const horarios = {};
    if(!fe && old.horarios && old.horarios.sab) horarios.sab = old.horarios.sab; // não apaga dados antigos de sábado
    PP_DIAS.forEach(([k])=>{
      if(document.querySelector(`#pp-eddias [data-k="${k}"]`).checked){
        const h = document.querySelector(`#pp-eddias [data-h="${k}"]`).value, v = document.querySelector(`#pp-eddias [data-v="${k}"]`).value;
        horarios[k] = v==='' ? {h} : {h, v:ppNum(v)};
      }
    });
    let id = ppEdId;
    if(!id){ id = ppSlug(nome); let i = 2; const base = id; while(ppData().alunos[id]) id = base+'-'+i++; }
    const novo = Object.assign({}, old, {nome, valor:ppNum(document.getElementById('pp-edvalor').value), mensalista:document.getElementById('pp-edmens').checked, horarios: fe ? (old.horarios||{}) : horarios, ativo: old.ativo===false ? false : true});
    document.getElementById('pp-ded').close();
    if(fe){
      /* semana de festas: os dias e horários vão só para a grade desta semana; o horário normal não muda */
      const gh = {}; PP_DIAS.forEach(([k])=>{ gh[k] = horarios[k] || null; });
      ppWrite('alunos', {[id]:novo}).then(()=>ppWeekWrite(wid, {['grade/'+id]:gh}, nome+' salvo na '+fe.nome+'.'));
    } else ppWrite('alunos', {[id]:novo}, nome+' salvo.');
  });
  document.getElementById('pp-edarch').addEventListener('click', ()=>{
    const b = document.getElementById('pp-edarch');
    if(!b.dataset.sure){ b.dataset.sure = '1'; b.textContent = 'Toque de novo para arquivar'; return; }
    const id = ppEdId, a = ppAluno(id);
    document.getElementById('pp-ded').close();
    if(a) ppWrite('alunos/'+id, {ativo:false}, a.nome+' arquivado. O histórico fica guardado.', ()=>ppWrite('alunos/'+id, {ativo:true}, a.nome+' reativado.'));
  });

  /* adicionar aluno num dia/horário só nesta semana */
  document.getElementById('pp-adddia').addEventListener('change', ppAddOpts);
  document.getElementById('pp-addal').addEventListener('change', ppAddInfo);
  document.getElementById('pp-fadd').addEventListener('submit', e=>{
    e.preventDefault();
    const id = document.getElementById('pp-addal').value, d = document.getElementById('pp-adddia').value, h = document.getElementById('pp-addh').value;
    const a = ppAluno(id), wid = PP.week;
    if(!a) return;
    if(!h){ document.getElementById('pp-addh').focus(); return; }
    if(!ppLivreNoDia(a,d)){ ppToast(a.nome+' já tem aula nesse dia.'); return; }
    if(!ppDentro(wid,d,h)){ ppToast('Nesse dia a aula vai só até '+ppLimite(wid,d)+'. Escolha um horário antes.'); return; }
    document.getElementById('pp-dadd').close();
    const g = ppGrade(a,d,wid), msg = `${a.nome} entrou em ${ppDName(d)} às ${h} nesta semana.`;
    if(g && !g.add){ // já tinha esse dia na grade (foi tirado com × ou estava fora do horário): volta pela troca
      const old = (ppWk(wid).mudancas[id] || {})[d] || null;
      ppWeekWrite(wid, {[`mudancas/${id}/${d}`]:{para:d, h}}, msg, ()=>ppWeekWrite(wid, {[`mudancas/${id}/${d}`]:old}));
    } else {
      ppWeekWrite(wid, {[`adicionadas/${id}/${d}`]:{h}}, msg, ()=>ppWeekWrite(wid, {[`adicionadas/${id}/${d}`]:null}));
    }
  });
}
/* pode entrar no dia quem não tem aula nele nesta semana: sem horário no dia, tirado com × ou fora do limite do dia.
   Quem trocou a aula deste dia para outro dia fica de fora (o treino fica guardado neste dia). */
function ppLivreNoDia(a, d){
  const w = ppWk(PP.week);
  if(ppSlotsOn(d,w).some(e=>e.a.id===a.id)) return false;
  const m = ppMove(w,a.id,d);
  return !(ppGrade(a,d,w.id) && m && m.para!=='cancelada' && m.para!==d);
}
function ppAddOpts(){
  const d = document.getElementById('pp-adddia').value, sel = document.getElementById('pp-addal'), cur = sel.value;
  const list = ppAtivos().filter(a=>ppLivreNoDia(a,d));
  sel.innerHTML = list.length ? list.map(a=>`<option value="${ppEsc(a.id)}"${a.id===cur?' selected':''}>${ppEsc(a.nome)}</option>`).join('') : '<option value="">Todos já têm aula neste dia</option>';
  ppAddInfo();
}
function ppAddInfo(){
  const a = ppAluno(document.getElementById('pp-addal').value);
  document.getElementById('pp-addinfo').textContent = !a ? '' : ppIsMens(a) ? 'Mensalista: já está pago, não entra no esperado.' : 'Conta no esperado da semana: '+money(ppNum(a.valor))+' (valor da aula).';
}
function ppOpenAdd(){
  const wid = PP.week;
  document.getElementById('pp-adddia').innerHTML = ppDiasAbertos(wid).map(([k,,n])=>`<option value="${k}"${k===PP.day?' selected':''}>${n}, ${ppEsc(ppFmtD(ppAdd(ppParse(wid),ppDayIdx(k))))}${ppLimite(wid,k)?' (até '+ppLimite(wid,k)+')':''}</option>`).join('');
  document.getElementById('pp-addal').innerHTML = '';
  document.getElementById('pp-addh').value = '';
  ppAddOpts();
  document.getElementById('pp-dadd').showModal();
}
const ppSlug = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40) || 'aluno';
/* dias para escolher: só os dias com aula na semana; o pagamento aceita também o sábado */
function ppDayOptions(sel, wid, comSabado){
  const dias = ppDiasAbertos(wid).concat(comSabado ? [['sab','Sáb','Sábado']] : []);
  return dias.map(([k,,n])=>`<option value="${k}"${k===sel?' selected':''}>${n}, ${ppEsc(ppFmtD(ppAdd(ppParse(wid),k==='sab'?5:ppDayIdx(k))))}</option>`).join('');
}

let ppPayFor = null;
function ppOpenPay(id){
  const a = ppAluno(id); if(!a) return; ppPayFor = id;
  const c = ppCalc(a, PP.week), aula = ppPrice(a, PP.day), falta = Math.max(0, c.previsto - c.pago), semana = falta || c.previsto;
  document.getElementById('pp-payt').textContent = a.nome;
  document.getElementById('pp-pays').textContent = 'Semana de '+ppWeekLabel(PP.week)+' · já pagou '+money(c.pago)+' de '+money(c.previsto);
  const box = document.getElementById('pp-payopts');
  box.innerHTML = `<legend class="pp-sr">Quanto pagou</legend>
    <label class="pp-opt"><input type="radio" name="pp-pt" value="aula" checked><b>Uma aula</b><span class="pp-amt">${money(aula)}</span></label>
    <label class="pp-opt"><input type="radio" name="pp-pt" value="semana"><b>${falta && falta<c.previsto ? 'O que falta da semana' : `A semana (${c.aulasGrade} aula${c.aulasGrade===1?'':'s'})`}</b><span class="pp-amt">${money(semana)}</span></label>
    <label class="pp-opt"><input type="radio" name="pp-pt" value="outro"><b>Outro valor</b><input type="number" class="input" id="pp-payoutro" min="0" step="1" inputmode="decimal" placeholder="R$" aria-label="Outro valor em reais"></label>`;
  box.dataset.aula = aula; box.dataset.semana = semana;
  document.getElementById('pp-payoutro').addEventListener('focus', ()=>{ document.querySelector('input[name=pp-pt][value=outro]').checked = true; });
  document.getElementById('pp-paydia').innerHTML = ppDayOptions(PP.day, PP.week, true);
  document.getElementById('pp-dpay').showModal();
}
let ppMvFor = null;
function ppOpenMv(id, f){
  const a = ppAluno(id); if(!a || !ppGrade(a,f)) return; ppMvFor = {id, f};
  const m = ppMove(ppWk(PP.week), id, f), g = ppGrade(a,f);
  document.getElementById('pp-mvt').textContent = a.nome;
  document.getElementById('pp-mvs').textContent = 'Aula da grade: '+ppDName(f)+(g.h?' às '+g.h:'')+' · '+money(ppPrice(a,f));
  document.getElementById('pp-mvdia').innerHTML = ppDayOptions(m && ppDayIdx(m.para)>=0 ? m.para : f, PP.week);
  document.getElementById('pp-mvh').value = (m && m.h) || g.h || '';
  document.getElementById('pp-mvreset').hidden = !m;
  document.getElementById('pp-dmv').showModal();
}
let ppEdId = null;
function ppOpenEd(id){
  ppEdId = id || null;
  const a0 = id ? ppAluno(id) : {nome:'', valor:70, horarios:{}};
  const a = Object.assign({}, a0, {horarios: id ? ppHB(a0, PP.week) : {}});
  const fe = ppFesta(PP.week), nota = document.getElementById('pp-ednota');
  nota.hidden = !fe; nota.textContent = fe ? 'Os dias e horários abaixo valem só para a '+fe.nome+'. O horário normal não muda.' : '';
  document.getElementById('pp-edt').textContent = id ? 'Editar aluno' : 'Novo aluno de personal';
  document.getElementById('pp-ednome').value = a.nome || '';
  document.getElementById('pp-edvalor').value = a.valor ?? '';
  document.getElementById('pp-edmens').checked = ppIsMens(a);
  const b = document.getElementById('pp-edarch'); b.hidden = !id; b.textContent = 'Arquivar'; b.dataset.sure = '';
  document.getElementById('pp-eddias').innerHTML = PP_DIAS.map(([k,,n])=>{
    const h = a.horarios[k] || null;
    return `<div class="pp-drow"><label><input type="checkbox" data-k="${k}"${h?' checked':''}>${n.slice(0,3)}</label><input class="input" type="time" data-h="${k}" value="${ppEsc(h&&h.h||'')}" aria-label="Horário na ${n}"><input class="input" type="number" data-v="${k}" min="0" step="1" inputmode="decimal" placeholder="Valor padrão" value="${ppEsc(h&&h.v!=null?h.v:'')}" aria-label="Valor na ${n}"></div>`;
  }).join('');
  document.getElementById('pp-ded').showModal();
}

/* ---------- toques ---------- */
document.addEventListener('click', e=>{
  const t = e.target.closest('[data-pp]'); if(!t) return;
  const act = t.dataset.pp, id = t.dataset.id;
  if(act==='aba'){ PP.tab = t.dataset.tab; render(); }
  else if(act==='semana'){ const n = ppYmd(ppAdd(ppParse(PP.week), 7*Number(t.dataset.n))); if(n<PP_MIN_WEEK) return; PP.week = n; render(); }
  else if(act==='hoje'){ PP.week = ppCurWeek(); PP.day = ppTodayKey(); render(); }
  else if(act==='dia'){ PP.day = t.dataset.d; render(); }
  else if(act==='godia'){ PP.day = t.dataset.d; PP.tab = 'dia'; render(); window.scrollTo(0,0); }
  else if(act==='irsemana'){ PP.week = t.dataset.w; PP.tab = 'dia'; render(); window.scrollTo(0,0); }
  else if(act==='treino'){
    const a = ppAluno(id), d = t.dataset.d, wid = PP.week, w = ppWk(wid), p = ppPrice(a,d);
    if(ppTrained(w,d,id)){ // treinou -> falta paga
      const tv = ppNum(w.treinos[d][id]);
      ppWeekWrite(wid, {[`treinos/${d}/${id}`]:false, [`faltas/${d}/${id}`]:tv}, `${a.nome}: falta paga, cobra ${money(tv)} sem contar treino.`, ()=>ppWeekWrite(wid, {[`treinos/${d}/${id}`]:tv, [`faltas/${d}/${id}`]:false}));
    } else if(ppFaltou(w,d,id)){ // falta paga -> desmarcado
      const fv = ppNum(w.faltas[d][id]);
      ppWeekWrite(wid, {[`faltas/${d}/${id}`]:false}, `${a.nome}: desmarcado.`, ()=>ppWeekWrite(wid, {[`faltas/${d}/${id}`]:fv}));
    } else { // nada -> treinou
      ppWeekWrite(wid, {[`treinos/${d}/${id}`]:p});
    }
  }
  else if(act==='todos'){
    const wid = PP.week, w = ppWk(wid);
    const miss = ppSlotsOn(PP.day, w).filter(e=>!ppTrained(w,e.from,e.a.id) && !ppFaltou(w,e.from,e.a.id));
    if(!miss.length){ ppToast('Todos já estão marcados.'); return; }
    const up = {}, un = {};
    miss.forEach(e=>{ up[`treinos/${e.from}/${e.a.id}`] = ppPrice(e.a, e.from); un[`treinos/${e.from}/${e.a.id}`] = false; });
    ppWeekWrite(wid, up, `${miss.length} ${miss.length===1?'aluno marcado':'alunos marcados'} como treinou.`, ()=>ppWeekWrite(wid, un));
  }
  else if(act==='extra'){ const v = document.getElementById('pp-exsel').value; if(!v) return; const a = ppAluno(v); ppWeekWrite(PP.week, {[`treinos/${PP.day}/${v}`]: ppIsMens(a) ? 0 : ppNum(a.valor)}, `${a.nome}: aula extra marcada.`); }
  else if(act==='mover') ppOpenMv(id, t.dataset.from);
  else if(act==='desfazermv'){ // "Voltar": desfaz a troca ou o ×; se o × tirou um horário trocado, volta a troca de antes
    const wid = PP.week, f = t.dataset.from, m = ppMove(ppWk(wid), id, f);
    const back = m && m.para==='cancelada' && m.antes && m.antes.para ? m.antes : null;
    ppWeekWrite(wid, {[`mudancas/${id}/${f}`]:back}, m && m.para==='cancelada' ? 'Aluno de volta ao horário.' : 'Troca desfeita.', m ? ()=>ppWeekWrite(wid, {[`mudancas/${id}/${f}`]:m}) : null);
  }
  else if(act==='add') ppOpenAdd();
  else if(act==='tirar'){
    const a = ppAluno(id), wid = PP.week, f = t.dataset.from, g = ppGrade(a,f,wid); if(!a || !g) return;
    if(g.add){ // adicionado só nesta semana: sai da lista
      ppWeekWrite(wid, {[`adicionadas/${id}/${f}`]:null, [`mudancas/${id}/${f}`]:null}, `${a.nome} saiu de ${ppDName(f)} nesta semana.`, ()=>ppWeekWrite(wid, {[`adicionadas/${id}/${f}`]:{h:g.h||''}}));
    } else {
      const old = (ppWk(wid).mudancas[id] || {})[f] || null;
      ppWeekWrite(wid, {[`mudancas/${id}/${f}`]:{para:'cancelada', h:'', antes:old}}, `${a.nome} saiu deste horário nesta semana.`, ()=>ppWeekWrite(wid, {[`mudancas/${id}/${f}`]:old}));
    }
  }
  else if(act==='pagar') ppOpenPay(id);
  else if(act==='rmpay'){ const pid = t.dataset.pid, wid = PP.week; ppWeekWrite(wid, {[`pagamentos/${pid}/apagado`]:true}, 'Pagamento apagado.', ()=>ppWeekWrite(wid, {[`pagamentos/${pid}/apagado`]:false})); }
  else if(act==='editar') ppOpenEd(id);
  else if(act==='novo') ppOpenEd(null);
  else if(act==='reativar'){ const a = ppAluno(id); ppWrite('alunos/'+id, {ativo:true}, a.nome+' reativado.'); }
});
document.addEventListener('input', e=>{
  if(e.target.id!=='pp-busca') return;
  PP.filter = e.target.value;
  const box = document.getElementById('pp-cardsbox'); if(box) box.innerHTML = ppCardsHtml();
});

const PP_CSS = `
.pp-head{display:flex;align-items:flex-end;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-bottom:16px;}
.pp-title{font-size:26px;line-height:1.1;}
.pp-week{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.pp-wbtn{width:44px;height:44px;border-radius:var(--radius-md);background:var(--surface-2);color:var(--text);font-size:22px;line-height:1;border:1.5px solid var(--border);}
.pp-wbtn:hover:not(:disabled){background:var(--surface-3);}
.pp-wbtn:disabled{opacity:.35;cursor:default;}
.pp-wlbl{min-width:120px;text-align:center;font-family:'Oswald',sans-serif;font-size:19px;line-height:1.1;text-transform:uppercase;letter-spacing:.02em;}
.pp-wlbl small{display:block;font-family:'Barlow',sans-serif;font-size:12px;color:var(--text-soft);text-transform:none;letter-spacing:0;margin-top:2px;}
.pp-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:18px;}
.pp-tiles .score-card{min-width:0;padding:14px 16px;}
.pp-tiles .score-card .val{font-size:26px;white-space:nowrap;}
@media(max-width:1100px){.pp-tiles{grid-template-columns:repeat(2,minmax(0,1fr));}}
@media(max-width:600px){
  .pp-head{margin-bottom:10px;gap:8px;}
  .pp-title{font-size:22px;}
  .pp-tiles{gap:8px;margin-bottom:12px;}
  .pp-tiles .score-card{padding:9px 12px;border-radius:var(--radius-md);}
  .pp-tiles .score-card .lbl{font-size:10.5px;}
  .pp-tiles .score-card .val{font-size:20px;margin-top:2px;}
  .pp-valsub{font-size:12px;margin-left:6px;}
}
.pp-ghost{min-height:44px;padding:0 16px;border-radius:var(--radius-sm);background:var(--surface-2);border:1.5px solid var(--border);color:var(--text);font-weight:600;font-size:13.5px;}
.pp-ghost:hover{background:var(--surface-3);}
.pp-days{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-bottom:6px;}
.pp-days button{min-height:56px;border-radius:var(--radius-md);background:var(--surface);border:1.5px solid var(--border);color:var(--text);padding:6px 2px;line-height:1.2;}
.pp-days button b{display:block;font-size:15px;}
.pp-days button small{color:var(--text-soft);font-size:11.5px;}
.pp-days button.on{background:var(--blue-dim);border-color:var(--blue);}
.pp-days button.today b::after{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--amber);margin-left:5px;vertical-align:middle;}
.pp-dayhead{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:16px 0 4px;}
.pp-dayhead h3{font-size:20px;}
.pp-sub{font-size:13px;color:var(--text-soft);}
.pp-legend{font-size:12.5px;color:var(--text-soft);margin:6px 0 0;line-height:1.5;}
.pp-ok{color:var(--green);}.pp-warn{color:var(--amber);}.pp-blue{color:#9DB0FF;}
.pp-slot{margin-top:16px;}
.pp-slot>h4{font-family:'Oswald',sans-serif;font-size:14px;color:#9DB0FF;margin:0 0 8px;letter-spacing:.04em;}
.pp-row{display:flex;align-items:center;gap:12px;background:var(--surface);border:1.5px solid var(--border);border-radius:var(--radius-md);padding:8px 10px;margin-bottom:6px;}
.pp-row.away{border-style:dashed;opacity:.8;}
.pp-chk{width:44px;height:44px;flex:none;border-radius:var(--radius-sm);border:2px solid var(--surface-3);background:var(--surface-2);display:grid;place-items:center;color:#06140C;padding:0;}
.pp-chk svg{width:22px;height:22px;opacity:0;}
.pp-chk .pp-f{display:none;font-weight:700;font-size:16px;color:#2A1C00;}
.pp-chk.on{background:var(--green);border-color:var(--green);}
.pp-chk.on svg{opacity:1;}
.pp-chk.fal{background:var(--amber);border-color:var(--amber);}
.pp-chk.fal svg{display:none;}
.pp-chk.fal .pp-f{display:block;}
.pp-who{flex:1;min-width:0;}
.pp-who b{display:block;font-weight:600;font-size:15px;}
.pp-who small{color:var(--text-soft);font-size:13px;}
.pp-m{display:inline-block;font-size:10.5px;font-weight:700;color:var(--green);background:var(--green-dim);border-radius:6px;padding:1px 6px;vertical-align:2px;}
.pp-mv{width:44px;height:44px;flex:none;border-radius:var(--radius-sm);background:var(--surface-2);border:1.5px solid var(--border);color:var(--text-soft);font-size:18px;}
.pp-mv:hover{color:var(--text);background:var(--surface-3);}
.pp-x{font-size:22px;}
.pp-x:hover{color:var(--red);}
.pp-festa{color:#9DB0FF;}
.pp-dayacts{display:flex;gap:8px;flex-wrap:wrap;}
.pp-pay{min-height:44px;padding:0 16px;border-radius:var(--radius-sm);background:#3651e0;color:#fff;font-weight:600;font-size:14px;flex:none;}
.pp-pay:hover{background:#2b44c4;}
dialog.pp-dlg .btn-primary{background:#3651e0;}
dialog.pp-dlg .btn-primary:hover{background:#2b44c4;}
.pp-empty{color:var(--text-soft);text-align:center;padding:28px 0;}
.pp-extra{display:flex;gap:8px;margin-top:18px;flex-wrap:wrap;align-items:center;}
.pp-extra .input{flex:1;min-width:180px;margin:0;}
.pp-grid{overflow-x:auto;-webkit-overflow-scrolling:touch;}
.pp-grid table{min-width:560px;border-collapse:separate;border-spacing:4px;table-layout:fixed;}
.pp-grid th,.pp-grid td{border:0;padding:0;}
.pp-grid .pp-hcol{width:56px;}
.pp-grid thead button{width:100%;min-height:44px;border-radius:var(--radius-sm);background:var(--surface-2);border:1.5px solid var(--border);color:var(--text);font-weight:600;font-size:13px;line-height:1.15;}
.pp-grid thead button small{display:block;color:var(--text-soft);font-size:11px;font-weight:500;}
.pp-grid thead button:hover{border-color:var(--blue);}
.pp-grid td{background:var(--surface);border:1.5px solid var(--border);border-radius:var(--radius-sm);padding:6px 7px;vertical-align:top;font-size:12.5px;line-height:1.35;}
.pp-grid td.vz{background:transparent;border-style:dashed;border-color:var(--border-soft);}
.pp-grid .pp-h{color:var(--text-soft);font-weight:600;font-size:13px;text-align:left;padding:6px 2px;vertical-align:top;text-transform:none;letter-spacing:0;white-space:nowrap;}
.pp-n{display:block;font-weight:600;overflow-wrap:anywhere;}
.pp-n.ok{color:var(--green);}.pp-n.fal{color:var(--amber);}.pp-n.mv{color:#9DB0FF;}
.pp-n small{color:var(--text-soft);font-weight:500;font-size:11px;}
.pp-sim{display:inline-block;width:1.1em;font-weight:700;}
.pp-valsub{font-family:'Barlow',sans-serif;font-size:13px;color:var(--text-soft);font-weight:600;margin-left:8px;letter-spacing:0;}
.pp-tools{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;}
.pp-tools .input{flex:1;min-width:160px;margin:0;}
.pp-cards{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));}
.pp-card{background:var(--surface);border:1.5px solid var(--border);border-radius:var(--radius-lg);padding:16px;}
.pp-card header{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;}
.pp-card h3{font-size:19px;}
.pp-meta{color:var(--text-soft);font-size:13px;margin:3px 0 0;}
.pp-st{font-size:12.5px;font-weight:700;padding:4px 10px;border-radius:999px;white-space:nowrap;}
.pp-st.ok{background:var(--green-dim);color:var(--green);}.pp-st.owe{background:var(--amber-dim);color:var(--amber);}.pp-st.cr{background:var(--blue-dim);color:#9DB0FF;}.pp-st.zero{background:var(--surface-2);color:var(--text-soft);}
.pp-nums{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:6px;margin:12px 0 10px;}
.pp-nums div{background:var(--surface-2);border-radius:var(--radius-sm);padding:7px 9px;min-width:0;}
.pp-nums span{display:block;color:var(--text-soft);font-size:11.5px;white-space:nowrap;}
.pp-nums b{font-size:14.5px;white-space:nowrap;}
.pp-prog{height:6px;background:var(--surface-2);border-radius:99px;overflow:hidden;}
.pp-prog i{display:block;height:100%;background:var(--green);}
.pp-pays{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 0;padding:0;list-style:none;}
.pp-pays li{display:flex;align-items:center;gap:2px;background:var(--surface-2);border:1px solid var(--border);border-radius:999px;padding:0 0 0 10px;font-size:13px;}
.pp-pays li button{width:36px;height:36px;background:transparent;color:var(--text-soft);border-radius:50%;font-size:17px;}
.pp-pays li button:hover{color:var(--red);}
.pp-prev{font-size:13px;margin:8px 0 0;color:var(--amber);}.pp-prev.cr{color:#9DB0FF;}
.pp-acts{display:flex;gap:8px;margin-top:12px;}
.pp-acts .pp-pay{flex:1;}
.pp-arch{margin-top:18px;color:var(--text-soft);}
.pp-arch summary{cursor:pointer;padding:10px 0;min-height:44px;}
.pp-hist{display:grid;gap:8px;}
.pp-hist button{display:grid;grid-template-columns:minmax(0,1.4fr) repeat(3,minmax(0,1fr));gap:8px;align-items:center;text-align:left;background:var(--surface);border:1.5px solid var(--border);border-radius:var(--radius-md);padding:12px 14px;min-height:56px;color:var(--text);}
.pp-hist button:hover{border-color:var(--blue);}
.pp-hist button.cur{border-color:var(--blue);background:var(--blue-dim);}
.pp-hist span{display:block;color:var(--text-soft);font-size:11.5px;}
.pp-hist b{font-size:15px;}
.pp-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;}
dialog.pp-dlg{background:var(--surface);color:var(--text);border:1.5px solid var(--border);border-radius:var(--radius-lg);padding:22px;width:min(480px,calc(100vw - 24px));max-height:calc(100vh - 24px);box-shadow:var(--shadow-lg);}
dialog.pp-dlg::backdrop{background:rgba(5,6,9,.65);}
dialog.pp-dlg h3{font-size:20px;margin-bottom:4px;}
.pp-opts{border:0;padding:0;margin:0;display:grid;gap:8px;}
.pp-opt{display:flex;align-items:center;gap:10px;border:1.5px solid var(--border);border-radius:var(--radius-sm);padding:8px 12px;background:var(--surface-2);min-height:52px;cursor:pointer;}
.pp-opt input[type=radio],.pp-opt input[type=checkbox]{width:20px;height:20px;accent-color:var(--blue);flex:none;}
.pp-opt b{flex:1;font-weight:600;font-size:14px;}
.pp-amt{font-weight:700;}
.pp-opt .input{width:120px;flex:none;margin:0;padding:9px 10px;}
.pp-drow{display:grid;grid-template-columns:74px minmax(0,1fr) minmax(0,1fr);gap:8px;align-items:center;margin-bottom:6px;}
.pp-drow label{display:flex;align-items:center;gap:6px;font-weight:600;font-size:14px;}
.pp-drow input[type=checkbox]{width:20px;height:20px;accent-color:var(--blue);}
.pp-drow .input{margin:0;padding:9px 10px;}
.pp-toast{position:fixed;left:50%;bottom:calc(20px + env(safe-area-inset-bottom));transform:translateX(-50%);background:var(--surface-3);border:1.5px solid var(--border);border-radius:var(--radius-md);padding:8px 8px 8px 16px;display:flex;gap:10px;align-items:center;box-shadow:var(--shadow-lg);z-index:60;max-width:calc(100vw - 24px);font-size:14px;}
.pp-toast[hidden]{display:none;}
.pp-toast button{background:transparent;color:#9DB0FF;font-weight:700;min-height:40px;padding:0 10px;font-size:14px;}
.pp button:focus-visible,.pp-dlg button:focus-visible,.pp-toast button:focus-visible{outline:2px solid var(--blue);outline-offset:2px;}
@media(max-width:600px){
  .pp-row{gap:6px;padding:8px;}
  .pp-mv{width:38px;}
  .pp-dayacts{width:100%;}
  .pp-dayacts .pp-ghost{flex:1;padding:0 10px;}
  .pp-pay{padding:0 12px;}

  .pp-hist button{grid-template-columns:minmax(0,1fr) minmax(0,1fr);}
  .pp-days button small{font-size:10.5px;}
  .pp-cards{grid-template-columns:1fr;}
}
@media(prefers-reduced-motion:reduce){.pp *{transition:none!important;}}
`;
