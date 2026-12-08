/* BSE Module 3 Secure Assessment v2. No answer keys in browser code.
   Timing, assigned questions, authorized resets and grades live in Supabase. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const PREVIEW = Boolean(window.BSE_PREVIEW_MODE);
const cfg=window.BSE_CONFIG||{};
const QUIZ_ID='module3-b2', TOTAL=46, AUTO_TOTAL=42;
const sectionMeta={
 1:{title:'Match words and definitions',points:8,instruction:'Choose the letter that matches each vocabulary item.'},
 2:{title:'Complete the sentences',points:12,instruction:'Use each word in the bank once. Type only the missing word.'},
 3:{title:'Choose the correct word or phrase',points:8,instruction:'Choose the option that best completes the sentence.'},
 4:{title:'Use the correct verb form',points:8,instruction:'Use each verb from the bank once. Change the form where necessary.'},
 5:{title:'Complete academic collocations',points:6,instruction:'Type only the missing word to complete each academic expression.'},
 6:{title:'Paraphrase the sentences',points:4,instruction:'Rewrite each sentence using the target expression in bold. Your teacher will award 0, 0.5, or 1 point.'}
};
const banks={
 2:['initiative','relevant','transparent','substantially','consideration','precipitation','consensus','livelihood','malnutrition','sustainable','neglect','innovation'],
 4:['integrate','evolve','graze','flourish','roam','speculate','breed','center on']
};
let sb=null,user=null,profile=null,questions=[],answers={},definitions=[],teacherResults=[],activeReview=null;
let currentIndex=0, deadlineMs=0,clockOffsetMs=0, timerId=null, saveDebounce=null;
let saveChain=Promise.resolve(), notificationTimer=null, syncing=false, recovering=false, finishing=false, timedOut=false;
let previewStarted=false, testState='not_started', optionOrder={};
let scheduleCanStart=false, availabilityRefreshTimer=null;

function esc(v){return String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
function rich(v){return esc(v).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>');}
function show(view){['loading','setup','auth','student','teacher'].forEach(x=>$(x+'-view').hidden=x!==view);$('account').hidden=PREVIEW||!user;}
function toast(msg,bad=false){const t=$('toast');t.textContent=msg;t.hidden=false;t.style.background=bad?'#963b36':'';clearTimeout(notificationTimer);notificationTimer=setTimeout(()=>{t.hidden=true;t.style.background='';},6000);}
function stopTimer(){if(timerId){clearInterval(timerId);timerId=null;}clearTimeout(saveDebounce);if(availabilityRefreshTimer){clearTimeout(availabilityRefreshTimer);availabilityRefreshTimer=null;}}
function setTab(tab){$('tab-login').classList.toggle('active',tab==='login');$('tab-signup').classList.toggle('active',tab==='signup');$('tab-login').setAttribute('aria-selected',String(tab==='login'));$('tab-signup').setAttribute('aria-selected',String(tab==='signup'));$('login-form').hidden=tab!=='login';$('signup-form').hidden=tab!=='signup';$('recovery-form').hidden=true;}
function percent(n){return Math.round(n/TOTAL*100);}
function updateProgress(){const n=questions.filter(q=>String(answers[q.id]||'').trim()).length;$('progress-label').textContent=`${n} of ${TOTAL} answered`;$('progress-pct').textContent=percent(n)+'%';$('progress-fill').style.width=percent(n)+'%';}
function shuffle(arr){const a=[...arr];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
function prepareOptionOrders(){optionOrder={};questions.forEach(q=>{if(q.type==='choice')optionOrder[q.id]=shuffle(q.options||[]);});}
function qControl(q){const val=String(answers[q.id]??'');
 if(q.type==='match')return `<select class="answer-select" data-question="${esc(q.id)}" aria-label="Matching answer"><option value="">Choose a letter</option>${definitions.map(x=>`<option value="${esc(x.code)}" ${x.code===val?'selected':''}>${esc(x.code)}</option>`).join('')}</select>`;
 if(q.type==='choice')return `<div class="choice-row">${(optionOrder[q.id]||q.options||[]).map(v=>`<label class="choice-item"><input type="radio" name="${esc(q.id)}" data-question="${esc(q.id)}" value="${esc(v)}" ${v===val?'checked':''}><span>${esc(v)}</span></label>`).join('')}</div>`;
 if(q.type==='rewrite')return `<textarea class="answer-textarea" rows="4" data-question="${esc(q.id)}" maxlength="2000" aria-label="Your paraphrase" placeholder="Write your complete sentence here…">${esc(val)}</textarea>`;
 return `<input class="answer-input" data-question="${esc(q.id)}" type="text" autocomplete="off" spellcheck="false" maxlength="200" value="${esc(val)}" placeholder="Type your answer">`;
}
function renderCurrent(){if(!questions.length)return;
 const q=questions[currentIndex],m=sectionMeta[q.section];let extra='';
 if(q.section===1){extra=`<div class="definition-bank"><strong>Definitions</strong><div class="definitions-grid">${definitions.map(d=>`<div><b>${esc(d.code)}.</b><span>${esc(d.text)}</span></div>`).join('')}</div></div>`;}
 if(banks[q.section])extra=`<div class="wordbank"><strong>Word bank:</strong> ${banks[q.section].map(esc).join(' · ')}</div>`;
 $('questions-container').innerHTML=`<section class="section-card question-single"><div class="section-header"><div class="part-tag">PART ${q.section} · ${m.points} POINTS</div><h2>${esc(m.title)}</h2><p>${esc(m.instruction)}</p></div>${extra}<div class="question-list"><div class="question-row"><span class="num">${currentIndex+1}</span><div class="question-content"><p>${rich(q.prompt)}</p>${qControl(q)}</div></div></div></section>`;
 $('question-position').textContent=`Question ${currentIndex+1} of ${TOTAL}`;
 $('prev-question').disabled=currentIndex===0;
 $('next-question').hidden=currentIndex===TOTAL-1;
 $('submit-test').hidden=currentIndex!==TOTAL-1;
 updateProgress();
}
function updateAnswer(e){const el=e.target.closest('[data-question]');if(!el||testState!=='in_progress')return;answers[el.dataset.question]=el.value;updateProgress();if(!PREVIEW){clearTimeout(saveDebounce);saveDebounce=setTimeout(()=>{saveNow().catch(()=>{});},700);}}
function saveNow(){if(PREVIEW||testState!=='in_progress')return Promise.resolve();
 clearTimeout(saveDebounce);
 const snapshot={...answers};
 saveChain=saveChain.catch(()=>{}).then(async()=>{
  if(testState!=='in_progress')return;
  const {data,error}=await sb.rpc('bse_save_progress_m3',{p_answers:snapshot});
  if(error){toast('Could not save answers: '+error.message,true);throw error;}
  if(data?.deadline_at){deadlineMs=Date.parse(data.deadline_at);clockOffsetMs=Date.parse(data.server_now)-Date.now();}
  if(data?.state==='expired' || data?.state==='pending_review' || data?.state==='graded'){
    timedOut=true;await loadStudent();
  }
 });
 return saveChain;
}
async function move(delta){if(testState!=='in_progress')return;try{await saveNow();}catch(e){return;}if(testState!=='in_progress')return;currentIndex=Math.min(TOTAL-1,Math.max(0,currentIndex+delta));renderCurrent();$('questions-container').scrollIntoView({behavior:'smooth',block:'start'});}
function displayTimer(){if(testState!=='in_progress')return;
 const seconds=Math.max(0,Math.ceil((deadlineMs-(Date.now()+clockOffsetMs))/1000));
 $('countdown').textContent=`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
 $('quiz-area').querySelector('.timer-strip').classList.toggle('urgent',seconds<300);
 if(seconds===0 && !timedOut){timedOut=true;expireAttempt();}
}
function startTimer(deadline,serverNow){stopTimer();deadlineMs=Date.parse(deadline);clockOffsetMs=Date.parse(serverNow)-Date.now();timedOut=false;displayTimer();timerId=setInterval(displayTimer,1000);}
async function expireAttempt(){stopTimer();if(PREVIEW){testState='pending_review';$('quiz-area').hidden=true;$('student-result').hidden=false;$('student-result').innerHTML='<div class="result-card"><h2>Preview time is up</h2><p>In the live test, your saved answers are finalized by the server. This preview does not record grades.</p></div>';return;}
 toast('Checking the test deadline…');
 const {data,error}=await sb.rpc('bse_get_state_m3');
 if(error){toast('Could not verify the deadline: '+error.message,true);timedOut=false;timerId=setInterval(displayTimer,10000);return;}
 if(data?.state==='in_progress'){showActive(data);toast('Your teacher updated your time allowance.');return;}
 if(data)resultView(data);else await loadStudent();
}
function resultView(s){stopTimer();testState=s.state;show('student');$('start-screen').hidden=true;$('quiz-area').hidden=true;$('student-result').hidden=false;
 const graded=s.state==='graded',score=graded?s.final_score:s.objective_score,denom=graded?TOTAL:AUTO_TOTAL;
 $('student-result').innerHTML=`<div class="result-card"><div class="eyebrow">TEST SUBMITTED</div><h2>${graded?'Your final grade is ready':'Your answers were recorded'}</h2><p>${graded?'Your teacher has marked the paraphrasing section.':'The four paraphrasing answers are waiting for teacher review.'}</p><div class="score-big">${esc(score)}<span style="font-size:22px;color:#647c82"> / ${denom}</span></div><p><span class="status-pill ${graded?'complete':''}">${graded?'Final · '+(score/TOTAL*100).toFixed(1)+'%':'Objective score · awaiting review'}</span></p><p class="muted">Submitted: ${esc(new Date(s.submitted_at).toLocaleString())}</p><p class="muted">Correct answers remain hidden until your teacher releases the assessment.</p><button id="refresh-my-score" class="button button-outline" type="button">Refresh my grade</button></div>`;
 $('refresh-my-score').addEventListener('click',loadStudent);
}
function showPendingApproval(){stopTimer();show('student');$('start-screen').hidden=true;$('quiz-area').hidden=true;$('student-result').hidden=false;$('student-result').innerHTML='<div class="result-card"><div class="eyebrow">ACCOUNT PENDING APPROVAL</div><h2>Thanks for signing up!</h2><p>Your teacher needs to approve this account before you can begin the assessment. Please use the same email address you registered with.</p><button id="retry-approval" class="button button-outline" type="button">Check approval status</button></div>';$('retry-approval').addEventListener('click',loadStudent);}
function updateBeginButton(){
 $('begin-test').disabled=!(scheduleCanStart&&$('honesty-check').checked);
}
function showStart(s){
 stopTimer();testState='not_started';show('student');
 $('student-result').hidden=true;$('quiz-area').hidden=true;$('start-screen').hidden=false;
 $('allowed-time').textContent=String(s.time_limit_minutes||50);
 $('honesty-check').checked=false;
 scheduleCanStart=PREVIEW||s.can_start===true;
 const status=$('test-window-status');
 const check=$('check-availability');
 if(PREVIEW){status.textContent='Preview only: the live Module 3 test opens December 15, 2026, 12:00 PM–10:00 PM New York time.';check.hidden=true;}
 else if(s.opens_at&&s.closes_at&&s.server_now){
   const opens=Date.parse(s.opens_at),closes=Date.parse(s.closes_at),now=Date.parse(s.server_now);
   const format=ms=>new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(ms);
   const windowText=`Module 3 opens ${format(opens)} and closes to new starts ${format(closes)}. If you start before closing, you get your full ${s.time_limit_minutes||50} minutes.`;
   if(now<opens)status.textContent=`Not open yet. ${windowText}`;
   else if(now>=closes)status.textContent=`The window for new attempts has closed. ${windowText}`;
   else status.textContent=`The test is open. ${windowText}`;
   check.hidden=scheduleCanStart;
   // Keep the screen current when a student leaves it open across noon or 10 PM.
   const nextChange=now<opens?opens:now<closes?closes:null;
   if(nextChange!==null&&Number.isFinite(nextChange-now)){
     availabilityRefreshTimer=setTimeout(()=>{if(testState==='not_started'&&user)loadStudent();},Math.max(1000,nextChange-now+700));
   }
 }else{status.textContent='Could not verify the test opening time. Please check availability again.';check.hidden=false;}
 updateBeginButton();
}

function showActive(s){testState='in_progress';questions=s.questions||[];answers=s.answers||{};definitions=s.definitions||[];
 if(questions.length!==TOTAL || definitions.length!==8){show('setup');toast('The test could not load. Contact your teacher.',true);return;}
 prepareOptionOrders();show('student');$('start-screen').hidden=true;$('student-result').hidden=true;$('quiz-area').hidden=false;
 // On reload, return to the first unanswered question.
 let idx=questions.findIndex(q=>!String(answers[q.id]||'').trim());currentIndex=idx===-1?0:idx;
 renderCurrent();startTimer(s.deadline_at,s.server_now);
}
async function loadStudent(){stopTimer();show('loading');
 const {data,error}=await sb.rpc('bse_get_state_m3');
 if(error){toast(error.message,true);show('auth');return;}
 if(data.state==='not_approved')showPendingApproval();
 else if(data.state==='not_started')showStart(data);
 else if(data.state==='in_progress')showActive(data);
 else resultView(data);
}
async function beginTest(){if(!$('honesty-check').checked)return;const b=$('begin-test');b.disabled=true;b.textContent='Starting…';
 try{
  if(PREVIEW){previewStarted=true;const q=window.BSE_PREVIEW_QUESTIONS||[];const def=window.BSE_PREVIEW_DEFINITIONS||[];
    showActive({state:'in_progress',questions:q,answers:{},definitions:def,deadline_at:new Date(Date.now()+50*60000).toISOString(),server_now:new Date().toISOString()});return;}
  const {data,error}=await sb.rpc('bse_start_quiz_m3',{p_honesty_accepted:true});if(error)throw error;
  if(data.state==='in_progress')showActive(data);else await loadStudent();
 }catch(e){toast(e.message,true);b.disabled=false;b.textContent='Begin test →';}
}
async function submitQuiz(e){e?.preventDefault();if(finishing||testState!=='in_progress')return;
 const missing=questions.filter(q=>!String(answers[q.id]||'').trim()).length;
 if(!window.confirm(missing?`Submit now with ${missing} unanswered question(s)? You cannot change your answers or retake the test.`:'Submit your test now? You cannot change your answers or retake the test.'))return;
 finishing=true;$('submit-test').disabled=true;$('finish-early').disabled=true;
 if(PREVIEW){stopTimer();testState='pending_review';$('quiz-area').hidden=true;$('student-result').hidden=false;$('student-result').innerHTML='<div class="result-card"><h2>Preview complete</h2><p>This preview demonstrates the test. No grade or student account has been recorded.</p></div>';finishing=false;return;}
 try{clearTimeout(saveDebounce);await saveNow();
  const {data,error}=await sb.rpc('bse_submit_quiz_m3',{p_answers:answers});if(error)throw error;
  resultView(data);toast('Your test has been submitted.');
 }catch(e){toast(e.message,true);}finally{finishing=false;$('submit-test').disabled=false;$('finish-early').disabled=false;}
}

async function loadTeacher(){stopTimer();show('loading');
 const {data,error}=await sb.rpc('bse_teacher_results_m3');if(error){toast(error.message,true);show('auth');return;}
 teacherResults=data||[];renderTeacher();show('teacher');}
function renderTeacher(){
 const submitted=teacherResults.filter(x=>x.status==='pending_review'||x.status==='graded');
 const reviewed=submitted.filter(x=>x.status==='graded');
 const pending=submitted.length-reviewed.length, active=teacherResults.filter(x=>x.status==='in_progress').length;
 const avg=reviewed.length?(100*reviewed.reduce((a,x)=>a+x.final_score,0)/(reviewed.length*TOTAL)).toFixed(1):null;
 $('teacher-stats').innerHTML=`<div class="stat-box"><div class="stat-value">${submitted.length}</div><div class="stat-label">Submitted</div></div><div class="stat-box"><div class="stat-value">${active}</div><div class="stat-label">In progress</div></div><div class="stat-box"><div class="stat-value">${pending}</div><div class="stat-label">Writing reviews needed</div></div><div class="stat-box"><div class="stat-value">${avg===null?'—':avg+'%'}</div><div class="stat-label">Average final grade</div></div>`;
 if(!teacherResults.length){$('teacher-results').innerHTML='<div class="empty">No student accounts yet.</div>';return;}
 $('teacher-results').innerHTML=`<div class="table-wrap"><table><thead><tr><th>Student</th><th>Status</th><th>Deadline / submitted</th><th>Score</th><th>Time allowance</th><th>Actions</th></tr></thead><tbody>${teacherResults.map((x,i)=>{
 const status=x.approved?x.status.replace('_',' '):'awaiting approval', score=x.final_score!=null?`${x.final_score}/46`:x.objective_score!=null?`${x.objective_score}/42`:'—';
 return `<tr><td><strong class="student-name">${esc(x.student)}</strong><br><span class="role-status">${esc(x.email)}</span></td><td><span class="status-pill ${x.status==='graded'?'complete':''}">${esc(status)}</span></td><td class="time-cell">${x.submitted_at?esc(new Date(x.submitted_at).toLocaleString()):x.deadline_at?esc(new Date(x.deadline_at).toLocaleString()):'Not started'}</td><td>${esc(score)}</td><td><div class="teacher-actions"><input type="number" data-limit="${i}" min="10" max="180" aria-label="Time limit for ${esc(x.student)}" value="${esc(x.time_override||50)}"><span class="muted">min</span><button type="button" class="button button-outline" data-time="${i}">Set</button></div></td><td><div class="teacher-actions">${!x.approved?`<button class="button button-primary" type="button" data-approve="${i}">Approve</button>`:''}${x.status==='pending_review'||x.status==='graded'?`<button class="button button-outline" type="button" data-review="${i}">Review</button>`:''}${x.id?`<button class="button button-ghost" type="button" data-reset="${i}">Reset</button>`:''}</div></td></tr>`;}).join('')}</tbody></table></div><p class="fine-print">Allowances can be set before students start. Changing time for an active attempt recalculates its deadline from the original start; it does not restart the clock. Resets erase an attempt and must be authorized by the teacher.</p>`;
}
function openReview(i){const item=teacherResults[i];if(!item||!item.id)return;activeReview=item;
 const writing=(item.responses||[]).filter(r=>r.type==='rewrite').sort((a,b)=>a.position-b.position);
 if(writing.length!==4){toast('This submission does not have four paraphrases.',true);return;}
 const panel=$('review-panel');panel.hidden=false;
 panel.innerHTML=`<div class="review-header"><div><div class="eyebrow">WRITING REVIEW</div><h2>${esc(item.student)}</h2><p class="muted">Objective score: ${item.objective_score}/42 · Mark each paraphrase 0, 0.5, or 1.</p></div><button id="close-review" class="button button-ghost" type="button">Close ✕</button></div>
 ${writing.map(r=>`<div class="review-item"><strong>${esc(r.position)}. ${rich(r.prompt)}</strong><div class="review-answer">${esc(r.response||'(No response)')}</div><div class="stack"><label>Points</label><select data-grade="${esc(r.question_id)}"><option value="">Choose score</option><option value="0" ${r.teacher_points!=null&&Number(r.teacher_points)===0?'selected':''}>0 / 1</option><option value="0.5" ${r.teacher_points!=null&&Number(r.teacher_points)===0.5?'selected':''}>0.5 / 1</option><option value="1" ${r.teacher_points!=null&&Number(r.teacher_points)===1?'selected':''}>1 / 1</option></select><label>Feedback (optional)</label><textarea data-feedback="${esc(r.question_id)}" maxlength="1000">${esc(r.feedback||'')}</textarea></div></div>`).join('')}
 <button id="save-review" type="button" class="button button-primary">Save final grade</button><details style="margin-top:25px"><summary style="cursor:pointer;font-weight:700">Show the 42 automatically marked responses</summary><div class="table-wrap"><table><thead><tr><th>Item</th><th>Student answer</th><th>Mark</th></tr></thead><tbody>${(item.responses||[]).filter(r=>r.type!=='rewrite').map(r=>`<tr><td>${esc(r.section)}.${esc(r.position)} · ${esc(r.prompt)}</td><td>${esc(r.response||'—')}</td><td>${r.auto_correct?'✓':'✕'}</td></tr>`).join('')}</tbody></table></div></details>`;
 $('close-review').addEventListener('click',()=>{panel.hidden=true;activeReview=null;});
 $('save-review').addEventListener('click',saveReview);
 panel.scrollIntoView({behavior:'smooth',block:'start'});
}
async function saveReview(){if(!activeReview)return;
 const marks={};for(const r of activeReview.responses.filter(x=>x.type==='rewrite')){
  const val=$('review-panel').querySelector(`[data-grade="${r.question_id}"]`).value;
  if(val===''){toast('Please mark all four paraphrases.',true);return;}
  marks[r.question_id]={score:Number(val),feedback:$('review-panel').querySelector(`[data-feedback="${r.question_id}"]`).value.trim()};
 }
 const b=$('save-review');b.disabled=true;
 const {error}=await sb.rpc('bse_grade_writing_m3',{p_attempt_id:activeReview.id,p_marks:marks});
 if(error){b.disabled=false;toast(error.message,true);return;}
 activeReview=null;$('review-panel').hidden=true;toast('Final grade saved.');await loadTeacher();
}
async function setTime(index){const x=teacherResults[index],input=document.querySelector(`[data-limit="${index}"]`),minutes=Number(input.value);
 if(!Number.isInteger(minutes)||minutes<10||minutes>180){toast('Choose a limit between 10 and 180 minutes.',true);return;}
 const {data,error}=await sb.rpc('bse_teacher_set_time_m3',{p_user_id:x.user_id,p_minutes:minutes});
 if(error)toast(error.message,true);else if(data?.updated===false){toast('This attempt has expired. Ask the student to contact you for an authorized reset.',true);await loadTeacher();}else{toast(`${x.student}: ${minutes}-minute allowance saved.`);await loadTeacher();}
}
async function approveStudent(index){const x=teacherResults[index];if(!window.confirm(`Approve ${x.student} (${x.email}) to access the Module 3 test?`))return;const {error}=await sb.rpc('bse_teacher_approve_student',{p_user_id:x.user_id});if(error)toast(error.message,true);else{toast(`${x.student} approved.`);await loadTeacher();}}
async function resetAttempt(index){const x=teacherResults[index];if(!x.id)return;
 if(!window.confirm(`Reset ${x.student}'s assessment? This permanently deletes all answers and scores from the current attempt and permits a new attempt.`))return;
 const {error}=await sb.rpc('bse_teacher_reset_attempt_m3',{p_attempt_id:x.id});
 if(error)toast(error.message,true);else{toast('Attempt reset. The student can start again.');await loadTeacher();}
}
function downloadCsv(){if(!teacherResults.length){toast('No students to export yet.');return;}
 const rows=[['Student','Email','Status','Started','Deadline','Submitted','Limit (min)','Objective /42','Writing /4','Final /46','Percentage']];
 teacherResults.forEach(x=>rows.push([x.student,x.email,x.status,x.started_at||'',x.deadline_at||'',x.submitted_at||'',x.time_limit_minutes||x.time_override||50,x.objective_score??'',x.status==='graded'?x.manual_score:'',x.final_score??'',x.final_score==null?'':(x.final_score/TOTAL*100).toFixed(1)+'%']));
 const csv=rows.map(row=>row.map(v=>{let t=String(v??'');if(/^[=+\-@]/.test(t))t="'"+t;return '"'+t.replace(/"/g,'""')+'"';}).join(',')).join('\r\n');
 const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download='BSE_Module3_Grade_Report.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function syncAuth(){if(PREVIEW||!sb||syncing||recovering)return;syncing=true;
 try{const {data:{user:newUser},error}=await sb.auth.getUser();if(error||!newUser){user=null;profile=null;show('auth');return;}
 user=newUser;const {data:prof,error:pe}=await sb.from('bse_profiles').select('id,full_name,email,role').eq('id',newUser.id).maybeSingle();
 if(pe)throw pe;profile=prof||{full_name:newUser.email,email:newUser.email,role:'student'};$('account-name').textContent=profile.full_name;
 if(profile.role==='teacher')await loadTeacher();else await loadStudent();
 }catch(e){show('auth');toast(e.message,true);}finally{syncing=false;}
}
async function signIn(e){e.preventDefault();const b=$('login-form').querySelector('[type="submit"]');b.disabled=true;
 try{const {error}=await sb.auth.signInWithPassword({email:$('login-email').value.trim(),password:$('login-password').value});if(error)throw error;await syncAuth();}
 catch(e){toast(e.message,true);}finally{b.disabled=false;}
}
async function signUp(e){e.preventDefault();const name=$('signup-name').value.trim();if(name.length<3){toast('Enter your full name.',true);return;}
 const b=$('signup-form').querySelector('[type="submit"]');b.disabled=true;
 try{const {data,error}=await sb.auth.signUp({email:$('signup-email').value.trim(),password:$('signup-password').value,options:{data:{full_name:name},emailRedirectTo:location.href.split('#')[0].split('?')[0]}});if(error)throw error;
 if(data.session)await syncAuth();else{toast('Please confirm your email, then sign in.');setTab('login');}
 }catch(e){toast(e.message,true);}finally{b.disabled=false;}
}
async function forgotPassword(){const email=$('login-email').value.trim()||prompt('Enter the email linked to your account:');if(!email)return;const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:location.href.split('#')[0].split('?')[0]});toast(error?error.message:'If your email is registered, you will receive a reset link.',Boolean(error));}
async function resetPassword(e){e.preventDefault();const {error}=await sb.auth.updateUser({password:$('recovery-password').value});if(error){toast(error.message,true);return;}recovering=false;toast('Password updated.');await syncAuth();}
async function bootstrap(){
 $('tab-login').addEventListener('click',()=>setTab('login'));
 $('tab-signup').addEventListener('click',()=>setTab('signup'));
 $('login-form').addEventListener('submit',signIn);
 $('signup-form').addEventListener('submit',signUp);
 $('recovery-form').addEventListener('submit',resetPassword);
 $('forgot-password').addEventListener('click',forgotPassword);
 $('logout').addEventListener('click',async()=>{stopTimer();if(sb)await sb.auth.signOut();user=null;profile=null;show('auth');});
 $('honesty-check').addEventListener('change',updateBeginButton);
 $('check-availability').addEventListener('click',loadStudent);
 $('begin-test').addEventListener('click',beginTest);
 $('quiz-form').addEventListener('input',updateAnswer);
 $('quiz-form').addEventListener('change',updateAnswer);
 $('quiz-form').addEventListener('submit',submitQuiz);
 $('prev-question').addEventListener('click',()=>move(-1));
 $('next-question').addEventListener('click',()=>move(1));
 $('finish-early').addEventListener('click',submitQuiz);
 $('teacher-results').addEventListener('click',e=>{const b=e.target.closest('[data-review],[data-time],[data-reset],[data-approve]');if(!b)return;if(b.hasAttribute('data-review'))openReview(Number(b.dataset.review));else if(b.hasAttribute('data-time'))setTime(Number(b.dataset.time));else if(b.hasAttribute('data-approve'))approveStudent(Number(b.dataset.approve));else resetAttempt(Number(b.dataset.reset));});
 $('export-csv').addEventListener('click',downloadCsv);
 if(PREVIEW){user=null;showStart({time_limit_minutes:50,can_start:true});const banner=document.createElement('div');banner.className='preview-banner';banner.textContent='DEMO ONLY — no login or grades are recorded here. The live server enforces the time limit.';$('student-view').insertBefore(banner,$('start-screen'));return;}
 if(!cfg.url||cfg.url.includes('YOUR_')||!cfg.publishableKey||cfg.publishableKey.includes('YOUR_')){show('setup');return;}
 if(!window.supabase?.createClient){show('setup');toast('Supabase client could not load.',true);return;}
 sb=window.supabase.createClient(cfg.url,cfg.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 sb.auth.onAuthStateChange((event,session)=>{
  if(event==='PASSWORD_RECOVERY'){recovering=true;setTimeout(()=>{show('auth');$('login-form').hidden=true;$('signup-form').hidden=true;$('recovery-form').hidden=false;},0);}
  else if(event==='SIGNED_OUT'){setTimeout(()=>{stopTimer();user=null;profile=null;show('auth');},0);}
  else if(event==='SIGNED_IN'&&session?.user)setTimeout(()=>{if(!syncing&&!user)syncAuth();},0);
 });
 await syncAuth();
}
document.addEventListener('DOMContentLoaded',bootstrap);
})();
