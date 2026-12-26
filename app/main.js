const {app,BrowserWindow,ipcMain,dialog,Menu,shell,nativeTheme,safeStorage}=require('electron');
const path=require('path'),fs=require('fs');
// 데이터 위치: exe 옆에 data 폴더가 있으면(바탕화면 폴더판) 그대로, 설치판은 [문서\Y-MATH시간표 데이터]
const EXEDIR=app.isPackaged?path.dirname(process.execPath):path.join(__dirname,'..');
const ROOT=process.env.YMT_ROOT||(fs.existsSync(path.join(EXEDIR,'data'))||fs.existsSync(path.join(EXEDIR,'portable.txt'))?EXEDIR:path.join(app.getPath('documents'),'Y-MATH시간표 데이터'));
const DATA=path.join(ROOT,'data'),BAK=path.join(DATA,'backup'),OUT=path.join(ROOT,'PDF');
const FILE=path.join(DATA,'timetable.json');
for(const d of [DATA,BAK,OUT])fs.mkdirSync(d,{recursive:true});
app.setName('Y-MATH 시간표');
/* 4.03.3 점검용: 여러 줄로 같이 돌릴 때 줄마다 따로 쓰는 설정 폴더(창 하나만 잠금·localStorage가 서로 안 섞이게) */
if(process.env.YMT_UDATA){try{fs.mkdirSync(process.env.YMT_UDATA,{recursive:true});app.setPath('userData',process.env.YMT_UDATA)}catch(e){}}
// 창은 하나만: 이미 켜져 있으면 새로 켜지 않고 기존 창을 앞으로
if(!process.env.YMT_MULTI&&!app.requestSingleInstanceLock()){app.quit();process.exit(0)}
app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.show();win.focus()}});
let win,zoom=0,lastBak=0;
function stamp(){const d=new Date(),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`}
/* 4.03.3 자동 백업(30분마다 · 날짜로 시작하는 이름)과 이름 붙인 백업(수정전·업데이트전 …)을 따로 셈
   — 예전엔 한데 세어서 이름 붙인 백업이 60개를 채우면 새 자동 백업이 만들어지자마자 지워졌음.
   자동 60개 · 이름 붙인 것은 이 판부터 생긴 것만 최근 30개(그 전에 있던 파일은 안 지움: backup\.keep에 적힌 때 이전 것) */
const isAutoBak=f=>/^timetable_\d{4}-\d{2}-\d{2}_\d{4}\.json$/.test(f);
/* 4.05.0 M20 백업 보관 규칙
   · 자동: 최근 2일은 모두 · 30일까지는 하루 1개(그날 마지막) · 180일까지는 한 주 1개 · 그보다 오래된 것은 지움
   · 수정전: 최근 30개 (수정 들어갈 때마다 하나씩 생겨서 따로 셈)
   · 그 밖에 이름 붙은 것(충돌_상대본·내수정_버림·연동전·관리자전환전·연결끊김_수정중·색변경전…): 90일 안은 모두 + 그 밖은 최근 60개
   · 이름 붙은 것은 backup\.keep 이전 것은 안 지움(4.03.3과 같음) */
const bakAge=f=>{const m=f.match(/(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})\.json$/);return m?new Date(+m[1],m[2]-1,+m[3],+m[4],+m[5]).getTime():0};
function bakPlan(all,now,k0,mt){const del=new Set();const D=864e5;
  const au=all.filter(isAutoBak).map(f=>({f,t:bakAge(f)})).sort((a,b)=>b.t-a.t);const seen=new Set();
  au.forEach(x=>{const age=now-x.t;if(age<=2*D)return;if(age>180*D){del.add(x.f);return}
    const d=new Date(x.t);let key;if(age<=30*D)key='d'+d.getFullYear()+'-'+d.getMonth()+'-'+d.getDate();else{const w=Math.floor((x.t-new Date(1970,0,5).getTime())/(7*D));key='w'+w}
    if(seen.has(key))del.add(x.f);else seen.add(key)});
  const nm=all.filter(f=>!isAutoBak(f)).map(f=>({f,m:mt(f)})).filter(x=>x.m>k0);
  const ed=nm.filter(x=>/^timetable_수정전_/.test(x.f)).sort((a,b)=>b.m-a.m);ed.slice(30).forEach(x=>del.add(x.f));
  const imp=nm.filter(x=>!/^timetable_수정전_/.test(x.f)).sort((a,b)=>b.m-a.m);imp.forEach((x,i)=>{if(i>=60&&now-x.m>90*D)del.add(x.f)});
  return del}
function bakPrune(){try{const all=fs.readdirSync(BAK).filter(f=>f.startsWith('timetable_')&&f.endsWith('.json'));
  const kf=path.join(BAK,'.keep');let k0=0;try{k0=+fs.readFileSync(kf,'utf8')||0}catch(e){}if(!k0){k0=Date.now();fs.writeFileSync(kf,String(k0))}
  const mt=f=>{try{return fs.statSync(path.join(BAK,f)).mtimeMs}catch(e){return 0}};
  bakPlan(all,Date.now(),k0,mt).forEach(f=>{try{fs.unlinkSync(path.join(BAK,f))}catch(e){}})}catch(err){logErr('backup-prune',err)}}
function backup(){
  if(!fs.existsSync(FILE)||Date.now()-lastBak<30*60*1000)return;
  try{lastBak=Date.now();fs.copyFileSync(FILE,path.join(BAK,`timetable_${stamp()}.json`))}catch(err){lastBak=0;logErr('backup',err)}
  bakPrune();
}
/* 4.03.3 오류 기록: 조용히 삼키던 오류를 data\error.log 한 파일에(화면엔 아무것도 안 띄움) · 300KB 넘으면 앞 절반 버림 · 학생 자료는 안 적음(메시지 300자·위치 3줄) */
const ERRLOG=path.join(DATA,'error.log');let errN=0;
function logErr(tag,err,extra){try{if(++errN>400)return;const m=String(err&&err.message||err||'').replace(/\s+/g,' ').slice(0,300);const st=String(err&&err.stack||'').split('\n').slice(1,4).map(x=>x.trim().replace(/\(.*[\\/](app|resources)[\\/]/,'(')).join(' | ').slice(0,400);
  let ver='';try{ver=app.getVersion()}catch(e){}
  fs.appendFileSync(ERRLOG,`${new Date().toISOString()} [${String(tag).slice(0,40)}] ${m}${extra?' · '+String(extra).slice(0,120):''}${st?'\n    '+st:''}\n`,'utf8');
  const z=fs.statSync(ERRLOG).size;if(z>300*1024){const t=fs.readFileSync(ERRLOG,'utf8');fs.writeFileSync(ERRLOG,t.slice(t.indexOf('\n',t.length>>1)+1),'utf8')}}catch(e){}}
process.on('uncaughtException',e=>logErr('main',e));process.on('unhandledRejection',e=>logErr('main-promise',e));
ipcMain.on('logErr',(e,tag,msg,stack)=>logErr('화면:'+String(tag||''),{message:msg,stack:'\n'+String(stack||'')}));
/* 4.04.0 결근 서류 PDF: [열기] = 임시 폴더에 풀어 기본 PDF 프로그램으로(끌 때·켤 때 지움) · [저장] = 자리 고르기 */
const LVTMP=path.join(require('os').tmpdir(),'ymt-lv');const lvTmpClean=()=>{try{fs.rmSync(LVTMP,{recursive:true,force:true})}catch(e){}};lvTmpClean();app.on('will-quit',lvTmpClean);
/* 4.16.0 열람 전용 PC(원장님용 · role 'viewer'): 전 지점 자료를 받아 보기만 — 올리기·잠금·요청 처리·Y-Note 내보내기·폰 화면 올리기를 여기서 통째로 막음 */
const RO_MSG='열람 전용 PC라 저장할 수 없어요';
function isRO(){try{const c=mob&&mob.sync;return !!(c&&c.on&&c.role==='viewer')}catch(e){return false}}
const RO_BLOCK={obAck:()=>({ok:false}),obSet:()=>({err:RO_MSG}),obKeys:()=>({ok:false,err:RO_MSG}),obPull:()=>({ok:true,off:true,list:[]}),syncPush:()=>({ok:false,ro:1,err:RO_MSG,shas:{},conflicts:[]}),sharedPush:()=>({ok:false,ro:1,err:RO_MSG}),syncLock:()=>({ok:false,ro:1,err:RO_MSG}),syncDelete:()=>({ok:false,ro:1,err:RO_MSG}),saveDraft:()=>false,rqComment:()=>({ok:false,err:RO_MSG}),rqClose:()=>({ok:false,err:RO_MSG}),ynSetup:()=>({ok:false,ro:1,err:RO_MSG}),ywExport:()=>({ok:false,ro:1,err:RO_MSG}),ywImport:()=>({ok:false,ro:1,err:RO_MSG})};
/* 4.32.51 Y-Work로 옮긴 뒤 옛 PC 프로그램 잠그기(부원장님 12-22 「오늘 합칠 거」): 프로그램 관리자 PC가 나스 동기화\moved.json(관리자 키로 암호화)에 '잠금'을 적으면 모든 PC가 보기만
   올리기 · 공유 자료 쓰기 · 수정 잠금 · 지점 지우기 · 폰 요청 처리 · 온라인 상담 받기 · 내보내기 파일을 여기서 통째로 막음(화면이 놓쳐도 여기서 걸림 · 쓰기 직전에 나스를 다시 읽음)
   한 번 본 잠금은 이 PC에 기억(mob.sync.moved) → 나스가 안 열리거나 파일이 없어져도 풀리지 않음 · 풀기는 관리자 PC의 [잠금 풀기](더 새 시각의 '풀림' 기록)로만
   [Y-Work로 전체 보내기](ywImport) · 받기 · 잠금 풀어 주기 · 업데이트 올리기 · 설정은 그대로 됨 */
const MV_MSG='시간표를 Y-Work로 옮겨서 이 프로그램에서는 저장할 수 없어요 · Y-Work에서 고쳐 주세요';
function isMV(){try{const c=mob&&mob.sync;return !!(c&&c.on&&c.moved&&c.moved.on)}catch(e){return false}}
const MV_BLOCK={syncPush:()=>({ok:false,ro:1,moved:1,err:MV_MSG,shas:{},conflicts:[]}),sharedPush:()=>({ok:false,ro:1,moved:1,err:MV_MSG}),syncLock:()=>({ok:false,ro:1,moved:1,err:MV_MSG}),syncDelete:()=>({ok:false,ro:1,moved:1,err:MV_MSG}),
  rqComment:()=>({ok:false,moved:1,err:MV_MSG}),rqClose:()=>({ok:false,moved:1,err:MV_MSG}),obAck:()=>({ok:false,moved:1}),obPull:()=>({ok:true,off:true,list:[]}),ywExport:()=>({ok:false,ro:1,moved:1,err:MV_MSG})};
const MV_FRESH={syncPush:1,sharedPush:1,syncLock:1,syncDelete:1}; /* 이 넷은 하기 직전에 나스의 잠금 기록을 꼭 다시 읽음(방금 잠근 것을 아직 모르는 PC가 올리지 못하게) */
{const h0=ipcMain.handle.bind(ipcMain);ipcMain.handle=(ch,fn)=>h0(ch,async(e,...a)=>{if(RO_BLOCK[ch]&&isRO())return RO_BLOCK[ch]();
  if(MV_BLOCK[ch]){if(MV_FRESH[ch])try{await mvRefresh(true)}catch(err){}if(isMV())return MV_BLOCK[ch]()}return fn(e,...a)})}
ipcMain.handle('lvPdf',async(e,o)=>{try{const buf=Buffer.from(String((o&&o.b64)||''),'base64');if(buf.length<5||buf.slice(0,4).toString('latin1')!=='%PDF')return {ok:false,err:'PDF 파일이 아니에요'};if(buf.length>8*1024*1024)return {ok:false,err:'파일이 너무 커요'};
  const nm=(String((o&&o.name)||'결근서류.pdf').replace(/[\\/:*?"<>|]+/g,'_').slice(0,80).replace(/\.pdf$/i,'')||'결근서류')+'.pdf';
  if(o&&o.save){const r=await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender),{defaultPath:nm,filters:[{name:'PDF',extensions:['pdf']}]});if(r.canceled||!r.filePath)return {ok:false,cancel:true};fs.writeFileSync(r.filePath,buf);return {ok:true,path:r.filePath}}
  if(process.env.YMT_NOOPEN)return {ok:true,test:true,len:buf.length,name:nm};fs.mkdirSync(LVTMP,{recursive:true});const fp=path.join(LVTMP,nm);fs.writeFileSync(fp,buf);const er=await shell.openPath(fp);return er?{ok:false,err:'PDF를 열 프로그램이 없어요 · [저장]으로 받아 주세요'}:{ok:true}}catch(err){logErr('lvPdf',err);return {ok:false,err:String(err.message||err)}}});
ipcMain.handle('errLogOpen',()=>{if(!fs.existsSync(ERRLOG))return {ok:false};shell.openPath(ERRLOG);return {ok:true}});
ipcMain.handle('errLogInfo',()=>{try{const st=fs.statSync(ERRLOG);const t=fs.readFileSync(ERRLOG,'utf8');return {n:(t.match(/^\d{4}-/gm)||[]).length,at:st.mtimeMs}}catch(e){return {n:0,at:0}}});
/* 적용 기록은 history.json에 따로 — timetable.json·draft.json에 들어 있던 옛 기록은 처음 읽을 때 옮김 (파일이 작아져 저장·동기화가 가벼움) */
const HISTF=path.join(DATA,'history.json');
function histRead(){try{const a=JSON.parse(fs.readFileSync(HISTF,'utf8'));return Array.isArray(a)?a:[]}catch(e){return []}}
function stripHist(txt,file){if(!txt||txt.indexOf('"history"')<0)return txt;let d;try{d=JSON.parse(txt)}catch(e){return txt}if(!Array.isArray(d.history))return txt;
  if(file===FILE&&d.history.length){const cur=histRead();const ids=new Set(cur.map(h=>h&&h.id));d.history.forEach(h=>{if(h&&h.id&&!ids.has(h.id))cur.push(h)});cur.sort((a,b)=>String(b.at||'').localeCompare(String(a.at||'')));if(cur.length>200)cur.length=200;wr(HISTF,JSON.stringify(cur))}
  delete d.history;const out=JSON.stringify(d);try{if(file)wr(file,out)}catch(e){}return out}
/* 4.05.0 H10 저장 파일이 깨졌으면(비었거나 JSON이 아니거나 지점 목록이 없음) 처음 데이터로 덮지 않음:
   깨진 파일은 backup\깨진파일_시각.json 으로 옮겨 두고, 멀쩡한 가장 최근 백업을 골라 화면에 물어봄 · 고르기 전까지 저장 막음(LOADBAD) */
let LOADBAD=false,PUSHBUSY=false;ipcMain.on('pushBusy',(e,v)=>{PUSHBUSY=!!v});const okDB=t=>{try{const d=JSON.parse(t);return !!(d&&Array.isArray(d.branches)&&d.branches.length)}catch(e){return false}};
function bakGood(){try{return fs.readdirSync(BAK).filter(f=>f.startsWith('timetable_')&&f.endsWith('.json')).map(f=>{let m=0;try{m=fs.statSync(path.join(BAK,f)).mtimeMs}catch(e){}return {f,m}}).sort((a,b)=>b.m-a.m)}catch(e){return []}}
ipcMain.handle('load',()=>{if(!fs.existsSync(FILE))return null;const t=fs.readFileSync(FILE,'utf8');if(okDB(t))return stripHist(t,FILE);
  LOADBAD=true;logErr('load-broken',new Error('저장 파일을 읽지 못함 '+t.length+'자'));return {bad:true,len:t.length}});
ipcMain.handle('loadBadInfo',()=>{for(const x of bakGood().slice(0,200)){try{const t=fs.readFileSync(path.join(BAK,x.f),'utf8');if(okDB(t))return {ok:true,f:x.f,at:x.m}}catch(e){}}return {ok:false}});
ipcMain.handle('loadBadFix',(e,o)=>{try{const keep=path.join(BAK,`깨진파일_${stamp()}.json`);try{fs.copyFileSync(FILE,keep)}catch(err){}
  if(o&&o.f){const src=path.join(BAK,path.basename(String(o.f)));const t=fs.readFileSync(src,'utf8');if(!okDB(t))return {ok:false,err:'그 백업도 읽을 수 없어요'};LOADBAD=false;safeWrite(FILE,t);return {ok:true,txt:stripHist(t,FILE)}}
  if(o&&o.fresh){LOADBAD=false;return {ok:true,fresh:true}}return {ok:false}}catch(err){logErr('loadBadFix',err);return {ok:false,err:String(err.message||err)}}});
ipcMain.handle('bakOpen',()=>{shell.openPath(BAK);return true});
ipcMain.handle('histLoad',()=>histRead());
ipcMain.handle('histSave',(e,txt)=>{wr(HISTF,txt);return true});
/* 4.05.0 H10 안전하게 쓰기: 임시 파일에 쓰고 디스크까지 내린 뒤(fsync) 이름 바꾸기 · 백신이 잡아 EPERM/EBUSY면 잠깐 쉬었다 다시(5번) · 그래도 안 되면 덮어쓰기 */
function safeWrite(f,txt){const tmp=f+'.tmp';const fd=fs.openSync(tmp,'w');try{fs.writeSync(fd,txt,null,'utf8');fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
  for(let i=0;i<5;i++){try{fs.renameSync(tmp,f);return}catch(err){if(!/EPERM|EBUSY|EACCES/.test(err.code||'')||i===4){try{fs.copyFileSync(tmp,f);fs.unlinkSync(tmp);logErr('save-rename',err);return}catch(e2){throw err}}const t=Date.now()+60*(i+1);while(Date.now()<t){}}}}
ipcMain.handle('save',(e,txt,o)=>{if(LOADBAD)return false;backup();if(!(o&&o.quiet))setTimeout(()=>{try{nasLater()}catch(err){}},0);safeWrite(FILE,txt);return true});
/* 4.27.2 여러 PDF 따로 저장(강사별·반별): 모두 만든 뒤 → 폴더 고르기 → 그 안에 새 폴더로 한꺼번에 */
let PDF_PARTS=[];const pdfSafe=n=>String(n||'PDF').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,120)||'PDF';
ipcMain.handle('pdfPartsClear',()=>{PDF_PARTS=[];return true});
ipcMain.handle('pdfPart',async(e,o)=>{let buf;try{win.setBackgroundColor('#ffffff');buf=await win.webContents.printToPDF({landscape:!!o.landscape,pageSize:o.pageSize||'A4',printBackground:true,margins:{marginType:'custom',top:0.25,bottom:0.25,left:0.25,right:0.25}})}finally{win.setBackgroundColor('#17243F')}
  PDF_PARTS.push({name:pdfSafe(o.name),buf});return PDF_PARTS.length});
ipcMain.handle('pdfPartsSave',async(e,o)=>{const L=PDF_PARTS;PDF_PARTS=[];if(!L.length)return {saved:false};
  try{e.sender.send('pdfPhase','save')}catch(_){}await new Promise(r=>setTimeout(r,120));
  const r=await dialog.showOpenDialog(win,{title:`PDF ${L.length}개를 넣을 곳 고르기`,defaultPath:OUT,buttonLabel:'여기에 저장',properties:['openDirectory','createDirectory']});
  if(r.canceled||!r.filePaths||!r.filePaths[0])return {saved:false};
  const base=pdfSafe(o&&o.folder);let dir=path.join(r.filePaths[0],base);for(let i=2;fs.existsSync(dir);i++)dir=path.join(r.filePaths[0],`${base} (${i})`);
  await fs.promises.mkdir(dir,{recursive:true});const used=new Set();
  for(const x of L){let n=x.name,k=2;while(used.has(n.toLowerCase()))n=`${x.name} (${k++})`;used.add(n.toLowerCase());await fs.promises.writeFile(path.join(dir,n+'.pdf'),x.buf)}
  try{e.sender.send('pdfPhase','open')}catch(_){}shell.openPath(dir);return {saved:true,path:dir,n:L.length}});
ipcMain.handle('pdf',async(e,o)=>{
  /* 4.26.4 만들고 나서 저장할 곳 고르기(부원장님) · 화면엔 만드는 중 안내(renderer ybPdf) */
  /* 4.20.0 PDF 바깥 여백이 창 바탕색(남색)으로 찍히던 것: 찍는 동안만 흰 바탕 */
  const t0=Date.now();
  let buf;try{win.setBackgroundColor('#ffffff');buf=await win.webContents.printToPDF({landscape:!!o.landscape,pageSize:o.pageSize||'A4',printBackground:true,margins:{marginType:'custom',top:0.25,bottom:0.25,left:0.25,right:0.25}})}finally{win.setBackgroundColor('#17243F')}
  /* 4.27.1 만드는 중 안내가 잠깐은 보이게 한 뒤 → 안내 닫고 → 저장 창 */const w0=900-(Date.now()-t0);if(w0>0)await new Promise(r=>setTimeout(r,w0));
  try{e.sender.send('pdfPhase','save')}catch(_){}await new Promise(r=>setTimeout(r,120));
  const r=await dialog.showSaveDialog(win,{title:'PDF 저장',defaultPath:path.join(OUT,(o.name||'시간표')+'.pdf'),filters:[{name:'PDF',extensions:['pdf']}]});
  if(r.canceled||!r.filePath)return {saved:false};
  await fs.promises.writeFile(r.filePath,buf);try{e.sender.send('pdfPhase','open')}catch(_){}shell.openPath(r.filePath);return {saved:true,path:r.filePath};
});
/* 4.00.0 블로그용 시간표 이미지: 숨은 창에 그려서 PNG(2배) · 저장(여러 장이면 폴더) · 복사 */
async function blogShot(html){const {nativeImage}=require('electron');const tmp=path.join(app.getPath('temp'),'ymt_blog_'+Date.now()+'_'+Math.random().toString(36).slice(2,7)+'.html');
  const FB=require('url').pathToFileURL(path.join(__dirname,'fonts')).href+'/';fs.writeFileSync(tmp,String(html).split('__FB__').join(FB),'utf8');
  const w=new BrowserWindow({show:false,width:1080,height:1200,useContentSize:true,enableLargerThanScreen:true,frame:false,backgroundColor:'#ffffff',webPreferences:{offscreen:true,javascript:true,zoomFactor:1}});
  try{await w.loadFile(tmp);await w.webContents.executeJavaScript('document.fonts.ready.then(()=>new Promise(r=>setTimeout(r,120)))');
    const h=Math.ceil(await w.webContents.executeJavaScript("(document.querySelector('.w')||document.body).getBoundingClientRect().height"));
    w.webContents.setZoomFactor(2);w.setContentSize(2160,h*2);await new Promise(r=>setTimeout(r,350));
    let img=await w.webContents.capturePage({x:0,y:0,width:2160,height:h*2});const sz=img.getSize();if(sz.width>2160)img=img.resize({width:2160});return img}
  finally{try{w.destroy()}catch(e){}try{fs.unlinkSync(tmp)}catch(e){}}}
ipcMain.handle('blogPng',async(e,o)=>{try{const pages=(o&&o.pages||[]).slice(0,12);if(!pages.length)return {ok:false,err:'고른 반이 없어요'};
    const imgs=[];for(const pg of pages)imgs.push({name:String(pg.name||'시간표').replace(/[\\/:*?"<>|]/g,'').slice(0,60)||'시간표',img:await blogShot(pg.html)});
    if(o.copy){const {clipboard}=require('electron');clipboard.writeImage(imgs[0].img);return {ok:true,copied:true}}
    let dir=o.to&&process.env.YMT_ROOT?o.to:'';const paths=[];
    if(!dir&&imgs.length===1){const r=await dialog.showSaveDialog(win,{title:'시간표 이미지 저장',defaultPath:path.join(app.getPath('desktop'),imgs[0].name+'.png'),filters:[{name:'PNG 그림',extensions:['png']}]});if(r.canceled||!r.filePath)return {ok:false};fs.writeFileSync(r.filePath,imgs[0].img.toPNG());paths.push(r.filePath)}
    else{if(!dir){const r=await dialog.showOpenDialog(win,{title:`시간표 이미지 ${imgs.length}장 저장할 폴더`,defaultPath:app.getPath('desktop'),properties:['openDirectory','createDirectory']});if(r.canceled||!r.filePaths[0])return {ok:false};dir=r.filePaths[0]}
      for(const x of imgs){let f=path.join(dir,x.name+'.png'),k=2;while(fs.existsSync(f)&&!o.to)f=path.join(dir,`${x.name} (${k++}).png`);fs.writeFileSync(f,x.img.toPNG());paths.push(f)}}
    if(!o.to)shell.showItemInFolder(paths[0]);return {ok:true,paths}}catch(err){return {ok:false,err:String(err&&err.message||err).slice(0,120)}}});
ipcMain.handle('exportFile',async(e,o)=>{
  const r=await dialog.showSaveDialog(win,{title:'백업 저장',defaultPath:path.join(ROOT,o.name),filters:[{name:'JSON',extensions:['json']}]});
  if(r.canceled||!r.filePath)return {saved:false};fs.writeFileSync(r.filePath,o.text,'utf8');return {saved:true,path:r.filePath};
});
const DRAFT=path.join(DATA,'draft.json');
ipcMain.handle('saveDraft',(e,txt)=>{safeWrite(DRAFT,txt);return true});
ipcMain.handle('loadDraft',()=>fs.existsSync(DRAFT)?stripHist(fs.readFileSync(DRAFT,'utf8'),DRAFT):null);
ipcMain.handle('clearDraft',()=>{if(fs.existsSync(DRAFT))fs.unlinkSync(DRAFT);return true});
/* 4.25.2 백업에서 시간표 되살리기 — 자동 백업 목록 · 한 파일의 지점별 시간표(읽기만) */
ipcMain.handle('bkList',()=>{try{return fs.readdirSync(BAK).filter(n=>/^timetable_.*\.json$/.test(n)).map(n=>{const st=fs.statSync(path.join(BAK,n));return {n,t:st.mtimeMs,s:st.size}}).sort((a,b)=>b.t-a.t).slice(0,150)}catch(e){return []}});
ipcMain.handle('bkRead',(e,n)=>{n=String(n||'');if(!/^timetable_[^\\/:]*\.json$/.test(n)||n.includes('..'))return {ok:false,err:'파일 이름이 이상해요'};try{const d=JSON.parse(fs.readFileSync(path.join(BAK,n),'utf8'));if(!Array.isArray(d.branches))return {ok:false,err:'시간표 백업 파일이 아니에요'};return {ok:true,branches:d.branches.map(b=>({id:b.id,name:b.name,sync:b._sync||null,current:b.current,versions:b.versions||[]}))}}catch(err){return {ok:false,err:'읽지 못했어요: '+err.message}}});
ipcMain.handle('backupNamed',(e,txt,label)=>{fs.writeFileSync(path.join(BAK,`timetable_${label||'백업'}_${stamp()}.json`),txt,'utf8');return true});
// 창 닫기·새로고침 직전 마지막 저장 (동기)
ipcMain.on('saveSync',(e,txt,isDraft)=>{try{const f=isDraft?DRAFT:FILE;if(!isDraft&&LOADBAD){e.returnValue=false;return}if(!isDraft){backup();setTimeout(()=>{try{nasLater()}catch(err){}},0)}safeWrite(f,txt);e.returnValue=true}catch(err){e.returnValue=false}});

/* ================= 폰으로 보기: 같은 와이파이 안에서 보기 전용 웹 화면 =================
   PC가 작은 웹서버가 됨. 폰은 http://PC주소:포트 로 접속 → mobile.html → view.json(PIN 확인).
   view.json은 [적용]된 시간표(timetable.json)만 씀 (수정 중 초안은 안 나감).
   나중에 인터넷 서버로 옮길 때도 mobile.html + view.json 구조 그대로 쓰면 됨. */
const http=require('http'),os=require('os');
const MOB=path.join(DATA,'mobile.json');
let mob={on:false,pin:'',port:8787},srv=null,srvErr='';
try{mob=Object.assign(mob,JSON.parse(fs.readFileSync(MOB,'utf8')))}catch(e){}
function lanIPs(){const out=[];Object.values(os.networkInterfaces()).forEach(a=>(a||[]).forEach(i=>{if(i.family==='IPv4'&&!i.internal&&!/^169\.254/.test(i.address))out.push(i.address)}));return out}
/* ===== 연락처: 선생님마다 '연락처 코드'로 따로 잠금 — 그 선생님 반(지금 시간표·특강) 학생 것만, 코드를 아는 선생님 폰에서만 풀림 =====
   (폰용 파일 전체는 선생님용 번호로 한 번 더 잠김) · 같은 내용이면 같은 암호문을 다시 써서 '내용 같으면 안 올림'이 그대로 동작 */
const CT_IT=200000,CTK={},CTC={};
function ctKey(code,br,tid){const salt=crypto.createHash('sha256').update('ymath-ct\0'+br+'\0'+tid).digest().subarray(0,16);const k=code+'|'+salt.toString('hex');
  return CTK[k]||(CTK[k]=crypto.pbkdf2Sync(String(code),salt,CT_IT,32,'sha256'))}
// 그 선생님 반·특강 학생의 연락처(학생·보호자). withEmpty면 번호 없는 담당 학생도 {}로 넣음(= 담당이지만 번호 없음)
function ctPlain(b,v,t,withEmpty){const digits=x=>String(x||'').replace(/\D/g,'');const ids=new Set();(v.classes||[]).forEach(c=>((c.members||{})[t.id]||[]).forEach(id=>ids.add(id)));(b.specials||[]).filter(x=>x.t===t.id).forEach(x=>(x.members||[]).forEach(id=>ids.add(id)));
  const m={};(b.students||[]).forEach(st=>{if(!ids.has(st.id)||st.status==='퇴원')return; /* 4.06.0 L9 퇴원생은 반 명단에 남아 있어도 번호 안 보냄 */const ph=digits(st.ph),pa=(st.pa||[]).filter(x=>digits(x.n)).map(x=>({l:String(x.l||'학부모').slice(0,10),n:digits(x.n)}));if(ph||pa.length)m[st.id]={...(ph?{p:ph}:{}),...(pa.length?{a:pa}:{})};else if(withEmpty)m[st.id]={}});return m}
function ctPack(b,v){const out={};
  (b.teachers||[]).forEach(t=>{if(!t.ck)return;const m=ctPlain(b,v,t,false);
    const pt=JSON.stringify(m);const ck=b.id+'|'+t.id+'|'+t.ck;const h=crypto.createHash('sha256').update(pt).digest('hex');
    if(CTC[ck]&&CTC[ck].h===h){out[t.id]=CTC[ck].o;return}
    const iv=crypto.randomBytes(12);const c=crypto.createCipheriv('aes-256-gcm',ctKey(t.ck,b.id,t.id),iv);const ct=Buffer.concat([c.update(Buffer.from(pt,'utf8')),c.final(),c.getAuthTag()]);
    const o={it:CT_IT,iv:iv.toString('base64'),ct:ct.toString('base64'),n:Object.keys(m).length};CTC[ck]={h,o};out[t.id]=o});
  return out}
/* ===== 강사용 v2: 선생님마다 개인 코드로 로그인 — 이름이 있는 지점만 열림 =====
   지점마다 새 열쇠로 따로 잠그고, 선생님(이름)마다 '열쇠 묶음'(볼 수 있는 지점 열쇠 + 담당 학생 연락처)을 개인 코드로 잠금.
   개인 코드 → PBKDF2(소금은 저장소마다 고정 → 폰은 한 번 만든 키를 계속 씀) → HMAC으로 묶음 번호(id)와 잠금 열쇠.
   같은 이름 = 같은 선생님(여러 지점에 있으면 그 지점들 모두). '모든 지점 보기'(t.all, 관리자만 켬)면 전 지점. */
const LG_IT=300000,LGK={};
function lgSalt(){return crypto.createHash('sha256').update('ymath-login-v1\0'+String((mob.ghOwner||'')+'/'+(mob.ghRepo||'')).toLowerCase()).digest().subarray(0,16)}
function lgKey(code,salt){const k=code+'|'+salt.toString('hex');if(!LGK[k]){LGK[k]=new Promise((res,rej)=>crypto.pbkdf2(Buffer.from(String(code),'utf8'),salt,LG_IT,32,'sha256',(e,d)=>e?rej(e):res(d)));LGK[k].catch(()=>{delete LGK[k]})}return LGK[k]}
const lgH=(k,s)=>crypto.createHmac('sha256',k).update(s).digest();
function lgSeal(key,obj){const iv=crypto.randomBytes(12);const c=crypto.createCipheriv('aes-256-gcm',key,iv);const ct=Buffer.concat([c.update(Buffer.from(JSON.stringify(obj),'utf8')),c.final(),c.getAuthTag()]);return {iv:iv.toString('base64'),ct:ct.toString('base64')}}
async function encV2(v,extra){let db;try{db=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch(e){db={branches:[]}}
  const salt=lgSalt();const nm=x=>String(x||'').replace(/\s+/g,'');const kc=crypto.randomBytes(32),kb={},br={};
  v.branches.forEach(b=>{const k=crypto.randomBytes(32);kb[b.id]=k;const o=Object.assign({},b);delete o.ct;br[b.id]=lgSeal(k,o)});
  const com=lgSeal(kc,Object.assign({at:v.at},extra||{}));
  const ppl={};(db.branches||[]).filter(b=>kb[b.id]).forEach(b=>{const ver=(b.versions||[]).find(x=>x.id===b.current)||(b.versions||[])[0]||{classes:[],sessions:[]};
    (b.teachers||[]).forEach(t=>{const k=nm(t.name);if(k)(ppl[k]=ppl[k]||[]).push({b,t,ver})})});
  const ctAll=b=>{const digits=x=>String(x||'').replace(/\D/g,'');const m={};(b.students||[]).filter(st=>st.status!=='퇴원').forEach(st=>{const ph=digits(st.ph),pa=(st.pa||[]).filter(x=>digits(x.n)).map(x=>({l:String(x.l||'학부모').slice(0,10),n:digits(x.n)}));m[st.id]=ph||pa.length?{...(ph?{p:ph}:{}),...(pa.length?{a:pa}:{})}:{}});return m};
  /* 3.77.0 자체시험 점수 · 4.32.55부터 내신도 같은 묶음 '@gs' 칸에(부원장님 12-24 · 볼 수 있는 사람은 자체시험과 똑같음) — 사람마다 묶음에: 선생님은 담당 학생만 · 지점장은 그 지점 전체 · 행정은 소속 지점 · 관리자 전부 · 다른 지점은 안 보냄
     학생마다 최근 6회 [시험 이름, 날짜, 점수, 만점, 기준 점수, 풀이완료, 발송완료] */
  const exG=s=>(s&&s.tg)||(s&&s.grade)||'',exS=s=>s&&s.tg&&s.tsc!=null?s.tsc:(s&&s.school)||''; /* 3.92.0 선행 학생: 자체시험 학년·학교 */
  const exIn=(s,g,sch)=>[[exG(s),exS(s)]].concat(s&&s.tg&&s.tgb?[[s.grade||'',s.school||'']]:[]).some(([g0,sc])=>g0===g&&(!sch||sch.includes(nsch0(sc)))); /* 3.94.1 두 줄(선행반 + 원래 학년) */
  /* 3.96.0 면제: 점수 칸 '-'(r.x) 또는 첫 수업일(s.from) 전에 있던 회차는 안 친 걸로 안 셈 */
  const exDue=(x,i)=>{const t=x.L[i];if(t&&t.date)return t.date;if(!x.s0)return '';const add=n=>{const d=new Date(x.s0+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};if(x.pw){let c=0;for(let w=0;w<x.pw.length;w++){c+=x.pw[w];if(i<c)return add(7*w)}return ''}if(x.iv){let cnt=0;for(let k=0;k<600;k++){if((x.sk||[]).includes(k))continue;if(cnt===i)return add(x.iv*k);cnt++}}return ''};
  const exX=(x,i,s,r)=>(r&&r.na&&r.sc==null&&!r.x)?2:!!(r&&r.x)||(!(r&&r.sc!=null)&&!!(s&&s.from)&&(d=>!!d&&d<s.from)(exDue(x,i)));
  const clsSet=(b,names)=>{const v=(b.versions||[]).find(x=>x.id===b.current)||{classes:[]};const S0=new Set();(v.classes||[]).forEach(c=>{if(names.includes(c.name))Object.values(c.members||{}).flat().forEach(i=>S0.add(i))});return S0}; /* 3.95.0 반 지정 시험 */
  const exInX=(b,s,x,g)=>x.cls&&x.cls.length?clsSet(b,x.cls).has(s.id):exIn(s,g,x.sch);
  const nsch0=v=>String(v||'').trim().replace(/\s+/g,'').replace('여자고등학교','여고').replace('여자중학교','여중').replace('고등학교','고').replace('중학교','중').replace('초등학교','초');
  const tsAll=b=>{const G=db.grades||{};const T=Object.values(G.tests||{}).filter(t=>t&&!t.del&&t.br===b.id);const m={};const live=new Set((b.students||[]).filter(st=>st.status!=='퇴원').map(st=>st.id));
    /* 3.79.9 [7] = 지난 회 대비(같은 학년·같은 정기시험 묶음의 바로 전 회 · 단독 시험끼리는 바로 전 단독 시험 · 만점 다르면 100점 환산) — PC 자체시험 표와 같은 규칙 */
    T.sort((a,z)=>String(a.date||'').localeCompare(String(z.date||''))||String(a.ser||'').localeCompare(String(z.ser||''))||((a.no||0)-(z.no||0))||String(a.name||'').localeCompare(String(z.name||'')));const last={};
    T.forEach(t=>{const R=(G.tres||{})[t.id]||{};const gk=(t.grade||'')+'|'+(t.ser||'');const lk=last[gk]=last[gk]||{};const mx=t.max||100;const nm=t.ser&&t.sn&&!String(t.name||'').startsWith(t.sn)?`${t.sn} · ${t.name||''}`:String(t.name||'');
      Object.entries(R).forEach(([sid,r])=>{if(!r||(r.sc==null&&!r.d&&!r.s))return;const v=r.sc!=null&&r.re!=null?r.re:r.sc; /* 3.97.0 재시험 우선 */const p=lk[sid];const dl=r.sc!=null&&p?(p.mx===mx?Math.round((v-p.sc)*10)/10:Math.round((v/mx-p.sc/p.mx)*1000)/10):null;if(r.sc!=null)lk[sid]={sc:v,mx};
        if(!live.has(sid))return;(m[sid]=m[sid]||[]).push([nm,String(t.date||''),v==null?null:v,mx,t.cut||0,r.d?1:0,r.s?1:0,dl,...(r.sc!=null&&r.re!=null?[r.sc]:[])])})});
    Object.keys(m).forEach(sid=>{m[sid]=m[sid].sort((a,z)=>z[1].localeCompare(a[1])).slice(0,6)});
    /* 3.80.1 정기시험 묶음(학생 학년의 묶음마다) — '~학생id' 칸에 [이름, 친 회 수, 밀린 회 수(목표 없으면 null), 전체 회 수, 기준(100점 환산·없으면 null), [[회차, 100점 환산 점수]…]] · 같은 사람 범위(tsOf가 그 학생 것만 같이 넘김) */
    const td=(()=>{const d=new Date();return Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())})();const day=x=>{const p=String(x||'').split('-').map(Number);return p.length===3?Date.UTC(p[0],p[1]-1,p[2]):null};
    const SR={};T.filter(t=>t.ser).forEach(t=>{const x=SR[t.ser]=SR[t.ser]||{name:t.sn||'정기시험',grade:t.grade||'',iv:0,s0:'',L:[]};x.L.push(t);if(t.sn)x.name=t.sn;if(t.iv!=null)x.iv=t.iv;if(t.s0)x.s0=t.s0;if(t.sk)x.sk=t.sk;if(t.sch&&t.sch.length)x.sch=t.sch;if(t.cls&&t.cls.length)x.cls=t.cls;if(t.pw&&t.pw.length)x.pw=t.pw});
    const nsch=v=>String(v||'').trim().replace(/\s+/g,'').replace('여자고등학교','여고').replace('여자중학교','여중').replace('고등학교','고').replace('중학교','중').replace('초등학교','초'); /* 3.88.0 학교별 묶음 */
    Object.values(SR).forEach(x=>{x.L.sort((a,z)=>(a.no||0)-(z.no||0));if(!x.s0)x.s0=(x.L.find(t=>t.date)||{}).date||'';const l=x.L[x.L.length-1]||{};const cut=l.cut!=null&&l.cut!==''?Math.round(l.cut/(l.max||100)*1000)/10:null;
      const s0=day(x.s0);const due=x.pw&&s0!=null?(td<s0?0:Math.min(x.L.length,x.pw.slice(0,Math.floor((td-s0)/864e5/7)+1).reduce((a,n)=>a+n,0))):x.iv&&s0!=null?(td<s0?0:(sl=>Math.max(0,Math.min(x.L.length,sl-(x.sk||[]).filter(k=>k<sl).length)))(Math.floor((td-s0)/864e5/x.iv)+1)):null; /* 3.87.6 쉬는 주 빼기 */
      (b.students||[]).filter(st=>st.status!=='퇴원'&&exInX(b,st,x,x.grade)).forEach(st=>{const pts=[];let nx=0,na=0;x.L.forEach((t,i)=>{const r=((G.tres||{})[t.id]||{})[st.id];if(r&&r.sc!=null)pts.push([t.no||0,Math.round((r.re!=null?r.re:r.sc)/(t.max||100)*1000)/10]);else{const q=exX(x,i,st,r);if(q===2)na++;else if(q)nx++}}); /* 4.31.13 미응시(2)는 친 회 수에 안 넣고 밀림에서만 뺌 */
        if(!pts.length&&!due)return;(m['~'+st.id]=m['~'+st.id]||[]).push([x.name,pts.length+nx,due==null?null:Math.max(0,due-pts.length-nx-na),x.L.length,cut,pts])})});
    /* 4.32.55 내신(학교 시험): '@gs' = {학생id:{'연도|학기|중간/기말|과목':{exp,fin,gr}}} — Y-Work 서버가 주는 b.gsm 과 같은 모양 · 퇴원생 빼고 · 점수 세 가지만(적은 때 · 다른 칸은 안 보냄) · 열쇠 묶음 안이라 코드 없이는 못 읽음 */
    const gs={};live.forEach(sid=>{const o={};Object.entries((G.rec||{})[sid]||{}).forEach(([k,r])=>{if(!r||(r.exp==null&&r.fin==null&&r.gr==null))return;const v={};['exp','fin','gr'].forEach(f=>{if(r[f]!=null)v[f]=r[f]});o[k]=v});if(Object.keys(o).length)gs[sid]=o});if(Object.keys(gs).length)m['@gs']=gs;
    return m};
  /* 3.89.0 폰 [시험] 탭: 지점의 정기시험 묶음 · 학생마다 친 회차 점수 · 이번 주까지 칠 회 수(due)·지난주까지(dp) — 같은 지점 사람에게만(다른 지점 X) · my = 이 사람 담당 학생 */
  const tbPack=(b,my)=>{const G=db.grades||{};const T=Object.values(G.tests||{}).filter(t=>t&&!t.del&&t.br===b.id&&t.ser);if(!T.length)return null;
    const td=(()=>{const d=new Date();return Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())})();const day=x=>{const p=String(x||'').split('-').map(Number);return p.length===3?Date.UTC(p[0],p[1]-1,p[2]):null};
    const nsch=v=>String(v||'').trim().replace(/\s+/g,'').replace('여자고등학교','여고').replace('여자중학교','여중').replace('고등학교','고').replace('중학교','중').replace('초등학교','초');
    const SR={};T.forEach(t=>{const x=SR[t.ser]=SR[t.ser]||{id:t.ser,n:t.sn||'정기시험',g:t.grade||'',iv:0,s0:'',L:[]};x.L.push(t);if(t.sn)x.n=t.sn;if(t.iv!=null)x.iv=t.iv;if(t.s0)x.s0=t.s0;if(t.sk)x.sk=t.sk;if(t.sch&&t.sch.length)x.sch=t.sch;if(t.cls&&t.cls.length)x.cls=t.cls;if(t.pw&&t.pw.length)x.pw=t.pw});
    const dueAt=(x,at)=>{const s0=day(x.s0);if(s0==null||!(x.iv||x.pw))return null;if(at<s0)return 0;const dd=(at-s0)/864e5;if(x.pw)return Math.min(x.L.length,x.pw.slice(0,Math.floor(dd/7)+1).reduce((a,n)=>a+n,0));const sl=Math.floor(dd/x.iv)+1;return Math.max(0,Math.min(x.L.length,sl-(x.sk||[]).filter(k=>k<sl).length))};
    const v=(b.versions||[]).find(x=>x.id===b.current)||{classes:[]};const cls={};(v.classes||[]).forEach(c=>Object.values(c.members||{}).flat().forEach(sid=>{(cls[sid]=cls[sid]||new Set()).add(c.name)}));
    const live=(b.students||[]).filter(s=>s.status!=='퇴원'&&s.status!=='입학예정');const st={},R={},S=[];
    Object.values(SR).forEach(x=>{x.L.sort((a,z)=>(a.no||0)-(z.no||0));if(!x.s0)x.s0=(x.L.find(t=>t.date)||{}).date||'';const l=x.L[x.L.length-1]||{};
      const who=live.filter(s=>exInX(b,s,x,x.g));if(!who.length)return;const rr=R[x.id]={};
      who.forEach(s=>{st[s.id]=st[s.id]||[s.name,s.grade||'',nsch(s.school),[...(cls[s.id]||[])].join(', ')];const a=[];x.L.forEach((t,i)=>{const r=((G.tres||{})[t.id]||{})[s.id];const xx=exX(x,i,s,r);if(r&&(r.sc!=null||r.d||r.s)||xx)a.push([i,r&&r.sc!=null?r.sc:null,r&&r.d?1:0,r&&r.s?1:0,...(xx||(r&&r.sc!=null&&r.re!=null)?[xx?1:0]:[]),...(r&&r.sc!=null&&r.re!=null?[r.re]:[])])});if(a.length)rr[s.id]=a});
      S.push({id:x.id,n:x.n,g:x.g,...(x.sch?{sch:x.sch}:{}),...(x.cls?{cls:x.cls}:{}),mx:l.max||100,...(l.cut!=null&&l.cut!==''?{cut:l.cut}:{}),...(x.pw?{pw:x.pw}:x.iv?{iv:x.iv}:{}),s0:x.s0||'',due:dueAt(x,td),dp:dueAt(x,td-7*864e5),L:x.L.map(t=>[t.name||'',t.date||'',t.max||100]),who:who.map(s=>s.id)})});
    return S.length?{S,st,R,my:(my||[]).filter(id=>st[id])}:null};
  const tsOf=(b,ids)=>{const A=tsAll(b);const o={};ids.forEach(id=>{if(A[id])o[id]=A[id];if(A['~'+id])o['~'+id]=A['~'+id]});return o};
  /* 4.06.0 M3: 입학 취소한 문의는 취소 후 30일만 · 보호자·학생 번호는 빼고 */
  const cxOk=q=>{if(!q.cancelAt)return false;const t=Date.parse(q.cancelAt+'T00:00:00');return t&&Date.now()-t<=30*864e5};
  const inqPack=b=>(b.inq||[]).filter(q=>q.st==='open'||(q.st==='cancel'&&cxOk(q))).map(q=>({id:q.id,name:q.name,school:q.school||'',grade:q.grade||'',ph:q.st==='cancel'?'':(q.ph||''),pa:q.st==='cancel'?[]:(q.pa||[]).map(x=>({l:x.l||'',n:x.n||'',...(x.nm?{nm:x.nm}:{})})),want:q.want||'',reg:q.reg||'',src:q.src||'',...(q.from?{from:q.from}:{}),...(q.onl&&!q.onl.seen&&q.st==='open'?{nw:1}:{}),...(q.tr&&q.tr.d?{tr:{d:q.tr.d,c:(q.tr.c||[]).slice()}}:{}),...(q.vs&&q.vs.d?{vs:{d:q.vs.d,tm:q.vs.tm||''}}:{}),st:q.st,cancelAt:q.cancelAt||'',notes:(q.notes||[]).map(n=>({id:n.id,at:n.at||'',by:n.by||'',tx:n.tx||''}))}));
  /* 4.29.1 청강(체험): 문의 중인 학생의 청강일(오늘 이후) · tids 주면 그 선생님 반만(이름·학교·학년·반만 — 연락처·메모 안 감) · null이면 전부 */
  const trPack=(b,tids)=>{const td=exTd();const L=[];const one=(id,q)=>{if(!q.tr||!q.tr.d||q.tr.d<td)return;const c=(q.tr.c||[]).map(String).filter(x=>!tids||tids.includes(x.split('|')[1]));if(tids&&!c.length)return;L.push({q:id,n:q.name,s:q.school||'',g:q.grade||'',d:q.tr.d,c})};(b.inq||[]).forEach(q=>{if(q.st==='open')one(q.id,q)});(b.students||[]).forEach(s=>{if(s.status==='예정')one('s:'+s.id,s)}); /* 4.29.3 입학 예정 학생도 */return L.sort((a,z)=>a.d.localeCompare(z.d))};
  /* 4.29.2 방문상담: 문의 중인 학생의 방문상담 날짜·시간(오늘 이후) — 지점장·행정·관리자만 · 이름·학교·학년·시간만 */
  const vsPack=b=>{const td=exTd();const ok=q=>q.vs&&q.vs.d&&q.vs.d>=td;return (b.inq||[]).filter(q=>q.st==='open'&&ok(q)).map(q=>({q:q.id,n:q.name,s:q.school||'',g:q.grade||'',d:q.vs.d,tm:q.vs.tm||''})).concat((b.students||[]).filter(s=>s.status==='예정'&&ok(s)).map(s=>({q:'s:'+s.id,n:s.name,s:s.school||'',g:s.grade||'',d:s.vs.d,tm:s.vs.tm||''}))).sort((a,z)=>(a.d+a.tm).localeCompare(z.d+z.tm))};
  const mgPack=b=>{const c=b.cns||{};return {inq:inqPack(b),
    out:(b.students||[]).filter(st=>st.status==='퇴원').map(st=>({id:st.id,name:st.name,school:st.school||'',grade:st.grade||'',out:st.out||''})),
    cns:{per:c.per||0,kper:c.kper||0,exam:!!c.exam,start:c.start||'',hold:Object.fromEntries(Object.entries(c.hold||{}).map(([k,v])=>[k,{why:(v&&v.why)||'',at:(v&&v.at)||''}]))},
    exam:exPack(db,b).exam}};
  /* 전체 업무(지점장·행정·관리자 폰 보기용): 안 끝난 일 + 끝난 지 14일 안 된 일 */
  const tkA=(()=>{const td=new Date(Date.now()-14*864e5).toISOString().slice(0,10);const nm0=x=>String(x||'').replace(/\s+/g,'').replace(/T$/,'');
    return Object.values(((db.tasks||{}).list)||{}).filter(t=>t&&!t.del&&(!t.done||String(t.doneAt||'')>=td)).map(t=>({id:t.id,k:t.kind||'기타',g:t.grade||'',s:t.school||'',t:t.title||'',j:t.subj||'',w:String(t.who||'').split(',').map(nm0).filter(Boolean).join(','),n:t.n||0,a:t.ans?1:0,...(t.pub?{p:1}:{}),d:t.due||'',m:t.memo||'',...(t.fr?{f:t.fr,fa:t.frAt||'',ms:t.msg||'',ak:Object.keys(t.ack||{}).map(nm0).join(',')}:{}),...tkEaP(t),...(t.done?{x:1,xd:String(t.doneAt||'').slice(0,10),xb:t.doneBy||''}:{})}))})();
  const tkH=crypto.createHash('sha256').update(JSON.stringify(tkA)).digest('hex');
  const u=[],sig=[];
  for(const rs of Object.values(ppl)){const codes=[...new Set(rs.map(r=>String(r.t.ck||'')).filter(c=>/^\d{6}$/.test(c)))];if(!codes.length)continue;
    const all=rs.some(r=>(r.b.mgr||[]).includes(r.t.id));const bids=all?v.branches.map(b=>b.id):[...new Set(rs.map(r=>r.b.id))]; /* 다른 지점: 지점장만(폰에서 전체 시간표만 · 참고용) · 선생님은 이름 있는 지점만 */
    const ct={};rs.forEach(r=>{ct[r.b.id]=Object.assign(ct[r.b.id]||{},ctPlain(r.b,r.ver,r.t,true))});
    const ts={};rs.forEach(r=>{if(!ts[r.b.id])ts[r.b.id]=tsAll(r.b)}); /* 3.89.2 자체시험: 같은 지점 학생 전체(다른 지점은 안 감) */
    const mk={};rs.forEach(r=>{if((r.b.mgr||[]).includes(r.t.id)&&r.b.mgk)mk[r.b.id]=r.b.mgk});const mq={};Object.keys(mk).forEach(id=>{const mb=rs.find(r=>r.b.id===id).b;ct[id]=Object.assign({},ctAll(mb),ct[id]||{});ts[id]=tsAll(mb);mq[id]=mgPack(mb)}); /* 지점장: 그 지점 학생 연락처 전체 */
    const lv={};{const cut=new Date(Date.now()-90*864e5).toISOString().slice(0,10);rs.forEach(r=>{const L=(r.b.lv||[]).filter(x=>x&&x.t===r.t.id&&String(x.until||x.from||'')>=cut).map(x=>({iss:x.iss||0,from:x.from,until:x.until||x.from,why:x.why||'',st:x.st==='no'?'no':'ok',np:x.np||0}));if(L.length)lv[r.b.id]=(lv[r.b.id]||[]).concat(L)})} /* 3.86.0 내 결근 신청 결과(90일) */
    const tb={};rs.forEach(r=>{if(tb[r.b.id])return;const my=rs.filter(q=>q.b.id===r.b.id).flatMap(q=>Object.keys(ctPlain(q.b,q.ver,q.t,true)));const x=tbPack(r.b,my);if(x)tb[r.b.id]=x}); /* 3.89.0 [시험] 탭: 자기 지점만 */
    const trT={},vsT={};rs.forEach(r=>{if(trT[r.b.id])return;const T=rs.filter(q=>q.b.id===r.b.id).map(q=>q.t.id);const full=T.some(id=>(r.b.mgr||[]).includes(id));const L=trPack(r.b,full?null:T);if(L.length)trT[r.b.id]=L;if(full){const V=vsPack(r.b);if(V.length)vsT[r.b.id]=V}}); /* 4.29.1 청강: 지점장은 그 지점 전부 · 선생님은 자기 반만 */
    const P={kc:kc.toString('base64'),kb:Object.fromEntries(bids.map(id=>[id,kb[id].toString('base64')])),me:rs.map(r=>({br:r.b.id,t:r.t.id})),nm:rs[0].t.name,all:all?1:0,ct,ts,...(Object.keys(trT).length?{tr:trT}:{}),...(Object.keys(vsT).length?{vs:vsT}:{}),...(Object.keys(tb).length?{tb}:{}),...(Object.keys(lv).length?{lv}:{}),...(Object.keys(mk).length?{mk,mq,tka:tkA}:{})};
    for(const c of codes){const dk=await lgKey(c,salt);u.push({id:lgH(dk,'ymath-id').subarray(0,12).toString('base64'),...lgSeal(lgH(dk,'ymath-wrap'),P)});sig.push(c+':'+bids.join('+')+':'+all+':'+crypto.createHash('sha256').update(JSON.stringify([ct,mk,mq,ts,lv,tb,trT,vsT])).digest('hex')+(Object.keys(mk).length?':'+tkH:''))}}
  /* 행정 선생님(지점마다 b.staff): 개인 코드 · 소속 지점은 학생 전체 연락처 · 다른 지점은 시간표만 · 내 수업 없음 */
  const sts=[];(db.branches||[]).filter(b=>kb[b.id]).forEach(b=>(b.staff||[]).forEach(a=>{if(/^\d{6}$/.test(String(a.ck||''))&&nm(a.name))sts.push({b,a})}));
  if(sts.length){const ctA={};(db.branches||[]).filter(b=>kb[b.id]).forEach(b=>{ctA[b.id]=ctAll(b)});const allK=Object.fromEntries(v.branches.map(b=>[b.id,kb[b.id].toString('base64')]));const ctH=crypto.createHash('sha256').update(JSON.stringify(ctA)).digest('hex');
    const byC={};for(const {b,a} of sts){const c=String(a.ck);if(!byC[c])byC[c]={b,a,sb:[]};if(!byC[c].sb.includes(b.id))byC[c].sb.push(b.id)} // 같은 사람(여러 지점·같은 코드)은 묶음 하나 · 소속은 앞 지점
    /* 행정: 소속 지점(sb)은 학생 전체 연락처 · 다른 지점은 키만(폰에서 전체 시간표만 · 참고용) */
    for(const [c,{b,a,sb}] of Object.entries(byC)){const ct=Object.fromEntries(sb.filter(id=>ctA[id]).map(id=>[id,ctA[id]]));const ts=Object.fromEntries(sb.map(id=>{const bb=(db.branches||[]).find(x=>x.id===id);return [id,bb?tsAll(bb):{}]}));const tb=Object.fromEntries(sb.map(id=>{const bb=(db.branches||[]).find(x=>x.id===id);const x=bb&&tbPack(bb,[]);return [id,x]}).filter(e=>e[1]));const P={kc:kc.toString('base64'),kb:allK,me:[],nm:a.name,role:'admin',home:b.id,sb,all:1,ct,ts,tka:tkA,...(Object.keys(tb).length?{tb}:{})};{const tr={};sb.forEach(id=>{const bb=(db.branches||[]).find(x=>x.id===id);const L=bb?trPack(bb,null):[];if(L.length)tr[id]=L});if(Object.keys(tr).length)P.tr=tr;const vs={};sb.forEach(id=>{const bb=(db.branches||[]).find(x=>x.id===id);const L=bb?vsPack(bb):[];if(L.length)vs[id]=L});if(Object.keys(vs).length)P.vs=vs}const dk=await lgKey(c,salt);
      u.push({id:lgH(dk,'ymath-id').subarray(0,12).toString('base64'),...lgSeal(lgH(dk,'ymath-wrap'),P)});sig.push('A'+c+':'+nm(a.name)+':'+sb.join('+')+':'+crypto.createHash('sha256').update(JSON.stringify([ct,ts,P.tb||null,P.tr||null,P.vs||null])).digest('hex')+':'+tkH)}}
  /* 프로그램 관리자 폰(b.own · 10자리 코드): 전 지점 · 학생 전체 연락처 · 관리용 추가 자료(ox) · 폰 요청 서명 키(ak) */
  {const ob=(db.branches||[]).find(b=>kb[b.id]&&b.own&&/^\d{10}$/.test(String(b.own.ck||''))&&b.own.ak);
    if(ob){const own=ob.own;const ctA={};(db.branches||[]).filter(b=>kb[b.id]).forEach(b=>{ctA[b.id]=ctAll(b)});
      const ox={};(db.branches||[]).filter(b=>kb[b.id]).forEach(b=>{const c=b.cns||{};
        ox[b.id]={...mgPack(b),
          mstat:Object.fromEntries(Object.keys(b.mstat||{}).sort().slice(-13).map(k=>[k,b.mstat[k]]))}});
      const mine=ppl[nm(own.nm)]||[];const P={kc:kc.toString('base64'),kb:Object.fromEntries(v.branches.map(b=>[b.id,kb[b.id].toString('base64')])),me:mine.map(r=>({br:r.b.id,t:r.t.id})),nm:own.nm||'',role:'owner',home:(mine[0]&&mine[0].b.id)||ob.id,all:1,ct:ctA,ts:Object.fromEntries((db.branches||[]).filter(b=>kb[b.id]).map(b=>[b.id,tsAll(b)])),ak:own.ak,ox,tka:tkA};{const tr={},vs={};(db.branches||[]).filter(b=>kb[b.id]).forEach(b=>{const L=trPack(b,null);if(L.length)tr[b.id]=L;const V=vsPack(b);if(V.length)vs[b.id]=V});if(Object.keys(tr).length)P.tr=tr;if(Object.keys(vs).length)P.vs=vs}{const tb={};(db.branches||[]).filter(b=>kb[b.id]).forEach(b=>{const my=mine.filter(q=>q.b.id===b.id).flatMap(q=>Object.keys(ctPlain(q.b,q.ver,q.t,true)));const x=tbPack(b,my);if(x)tb[b.id]=x});if(Object.keys(tb).length)P.tb=tb}
      const dk=await lgKey(String(own.ck),salt);u.push({id:lgH(dk,'ymath-id').subarray(0,12).toString('base64'),...lgSeal(lgH(dk,'ymath-wrap'),P)});
      sig.push('O'+own.ck+':'+crypto.createHash('sha256').update(JSON.stringify([P.me,P.nm,P.home,own.ak,ctA,ox,tkA,P.ts,P.tb||null])).digest('hex'))}}
  /* 4.16.0 원장님 열람 폰(b.vw · 10자리 코드): 프로그램 관리자 폰과 같은 자료를 보되 서명 키(ak)가 없어 아무것도 못 바꿈(ro) */
  {const vb=(db.branches||[]).find(b=>kb[b.id]&&b.vw&&/^\d{10}$/.test(String(b.vw.ck||'')));
    if(vb){const vw=vb.vw;const ctA={};(db.branches||[]).filter(b=>kb[b.id]).forEach(b=>{ctA[b.id]=ctAll(b)});
      const ox={};(db.branches||[]).filter(b=>kb[b.id]).forEach(b=>{ox[b.id]={...mgPack(b),mstat:Object.fromEntries(Object.keys(b.mstat||{}).sort().slice(-13).map(k=>[k,b.mstat[k]]))}});
      const P={kc:kc.toString('base64'),kb:Object.fromEntries(v.branches.map(b=>[b.id,kb[b.id].toString('base64')])),me:[],nm:vw.nm||'원장님',role:'owner',ro:1,home:vb.id,all:1,ct:ctA,ts:Object.fromEntries((db.branches||[]).filter(b=>kb[b.id]).map(b=>[b.id,tsAll(b)])),ox,tka:tkA};{const tr={},vs={};(db.branches||[]).filter(b=>kb[b.id]).forEach(b=>{const L=trPack(b,null);if(L.length)tr[b.id]=L;const V=vsPack(b);if(V.length)vs[b.id]=V});if(Object.keys(tr).length)P.tr=tr;if(Object.keys(vs).length)P.vs=vs}
      const dk=await lgKey(String(vw.ck),salt);u.push({id:lgH(dk,'ymath-id').subarray(0,12).toString('base64'),...lgSeal(lgH(dk,'ymath-wrap'),P)});
      sig.push('V'+vw.ck+':'+crypto.createHash('sha256').update(JSON.stringify([P.nm,ctA,ox,tkA,P.ts])).digest('hex'))}}
  for(let i=u.length-1;i>0;i--){const j=crypto.randomInt(i+1);[u[i],u[j]]=[u[j],u[i]]} // 순서로 누군지 짐작 못 하게
  const o=Object.assign({},v);delete o.at;
  const h=crypto.createHash('sha256').update(JSON.stringify(o)+'\0'+JSON.stringify(extra||{})+'\0'+sig.sort().join(',')).digest('hex').slice(0,32);
  /* 4.19.4 지점별 적용 시각(평문 · 시각만) — 받는 쪽이 '이 PC 자료가 올라가 있는 것보다 오래됐는지' 보고 덮어쓰지 않게 */const sa={};(db.branches||[]).forEach(b=>{if(kb[b.id])sa[b.id]=(b._sync&&b._sync.at)||0});
  return {app:'ymath-view',enc:2,fmt:VIEW_FMT,kdf:'pbkdf2-sha256',it:LG_IT,salt:salt.toString('base64'),h,com,br,u,sa}}
/* 4.19.4 올라가 있는 view.json(j)에 이 PC(vj)보다 새로 적용된 지점이 하나라도 있으면 true → 안 올림 (켜자마자 아직 못 받은 PC·연동이 끊긴 PC가 옛 시간표로 덮던 것) */
/* 4.30.4 폰 자료 모양 번호 · 4.30.5부터는 프로그램 버전 번호 그 자체(build.py가 ENG_VER를 채움) → 손으로 올릴 일 없이
   더 새 판이 올린 view.json은 옛 판 PC가 절대 덮지 않음 (4.30.4 PC는 fmt>1이면 안 덮으니 그대로 맞물림) */
const ENG_VER='4.32.55';
const VIEW_FMT=ENG_VER.split('.').map(Number).reduce((a,x,i)=>a+x*[10000,100,1][i],0);
const viewOlder=(vj,j)=>{if(j&&(+j.fmt||0)>VIEW_FMT)return true;if(!j||!j.sa||!vj||!vj.sa)return false;return Object.keys(j.sa).some(id=>id in vj.sa&&(+j.sa[id]||0)>(+vj.sa[id]||0))};
/* 4.31.7 올라가 있는 폰 시간표에 이 PC보다 새 지점이 있어도, 그게 나스(원본)에 없는 것(나스에 못 붙은 PC가 저 혼자 고친 것)이면 이 PC가 옛것이 아님 → 막지 않고 올림
   (나스에 못 붙은 PC 하나가 폰에 올린 뒤로 정상 PC들이 폰을 못 고치던 것) · 나스에 정말 더 새 것이 있으면 예전처럼 안 올림(곧 받아서 다시 올림) */
async function viewOlderNas(vj,j){if(!viewOlder(vj,j))return false;if(j&&(+j.fmt||0)>VIEW_FMT)return true;if(!nsMode())return true;try{if(!(await nsUp()))return true}catch(e){return true}
  for(const id of Object.keys(j.sa).filter(id=>id in vj.sa&&(+j.sa[id]||0)>(+vj.sa[id]||0))){try{const b=await nsRead(path.join(nsDir('branches'),id+'.json'));if(!b)continue;const d=syDec(b);if(((d&&d._sync&&d._sync.at)||0)>(+vj.sa[id]||0))return true}catch(e){return true}}
  return false}
/* 학교 정보(db.schools)에서 지점의 중등·고등 시험 기간 — 렌더러 examPeriods와 같은 규칙 */
const exTd=()=>new Date(Date.now()+9*3600e3).toISOString().slice(0,10);const exPlus=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)};
const EX_ALIAS0={'부산중앙고':'중앙고'}; /* 화면 school.js SCH_ALIAS0와 같게 */
let EXDB=null;const exNorm=n=>{const x=String(n||'').replace(/\s+/g,'').replace('여자고등학교','여고').replace('여자중학교','여중').replace('고등학교','고').replace('중학교','중').replace('초등학교','초').replace(/여자고$/,'여고').replace(/여자중$/,'여중');if(EX_ALIAS0[x])return EX_ALIAS0[x];const L=((EXDB||{}).schools||{}).list||{};if(L[x]&&!(L[x].hide&&L[x].hide.v))return x;for(const [k,o] of Object.entries(L)){if(o&&o.base&&(o.base.alias||[]).includes(x))return k}return x};const exKind=n=>/여고$|고$/.test(n)?'고':/중$/.test(n)?'중':'';const exStuKind=s=>{const m=/^(초|중|고)/.exec(s.grade||'');return m?m[1]:exKind(exNorm(s.school))};
const EXLAB={m1:'1학기 중간',f1:'1학기 기말',m2:'2학기 중간',f2:'2학기 기말'};
/* 3.78.3: 학년별로 없는 시험 — 중3은 2학기 기말, 고3은 2학기 중간·기말. 그 학년 학생만 있는 학교의 그 시험은 폰 띠·시험 기간에 안 넣음 */
const exSkipG=(g,mk)=>{g=String(g||'');mk=String(mk||'');if(mk.length<2)return false;return (g==='중3'&&mk==='f2')||(g==='고3'&&mk[1]==='2')};
const exForG=(g,x)=>{if(!x)return false;g=String(g||'');if(exSkipG(g,x.mk))return false;if(x.g3==='only')return g==='중3';if(x.g3==='not'&&g==='중3')return false;return true};
function exSchool(db,k){const o=((db.schools||{}).list||{})[k];if(!o)return [];const out=[];const mid=exKind(k)==='중';Object.entries(o.cal||{}).forEach(([y,c])=>{const g3=mid&&c.g3&&c.g3[0]&&c.g3[1];['m1','f1','m2','f2'].forEach(mk=>{const r=c[mk];if(r&&r[0]&&r[1])out.push({ek:`${y}|${mk[1]}|${mk[0]==='m'?'중간':'기말'}`,mk,from:r[0],to:r[1],lab:EXLAB[mk],...(g3&&mk[1]==='2'?{g3:'not'}:{}),dm:Object.entries(c.dm||{}).filter(([d])=>d>=r[0]&&d<=r[1]).map(([d,t])=>({d,t}))})});
    if(g3){const r=c.g3;out.push({ek:`${y}|2|중간`,mk:'m2',g3:'only',from:r[0],to:r[1],lab:'2학기 시험(중3)',dm:Object.entries(c.dm||{}).filter(([d])=>d>=r[0]&&d<=r[1]).map(([d,t])=>({d,t}))})}});return out.sort((a,z)=>a.from.localeCompare(z.from))} /* 3.79.2 중3 2학기 시험(cal.g3) */
const exPadOf=(b,kd)=>Object.assign({a:14,z:7},((b&&b.exPad)||{})[kd]||{});const exPadP=(b,kd,p)=>{if(!p||!p.from)return p;const q=exPadOf(b,kd);return Object.assign({},p,{mf:exPlus(p.from,-q.a),mt:exPlus(p.to,q.z)})};
function exPeriods(db,b){EXDB=db;const td=exTd();const out={};if(b.examAuto===false){out.중=b.exam&&b.exam.from?{from:b.exam.from,to:b.exam.to}:null;out.고=b.examH&&b.examH.from?{from:b.examH.from,to:b.examH.to}:out.중;out.중=exPadP(b,'중',out.중);out.고=exPadP(b,'고',out.고);return out}
  ['중','고'].forEach(kd=>{const SS=(b.students||[]).filter(s=>s.status!=='퇴원'&&s.status!=='휴원'&&s.status!=='예정'&&exStuKind(s)===kd);const ks=new Set(SS.map(s=>exNorm(s.school)).filter(Boolean));const ps=[];const z=exPadOf(b,kd).z;ks.forEach(k=>exSchool(db,k).forEach(x=>{if(x.to>=exPlus(td,-z)&&SS.some(s=>exNorm(s.school)===k&&exForG(s.grade,x)))ps.push(x)}));ps.sort((a,z)=>a.from.localeCompare(z.from));
    const C=[];ps.forEach(p=>{const c=C[C.length-1];if(c&&p.from<=exPlus(c.to,7)){if(p.to>c.to)c.to=p.to;if(p.mk&&!c.mks.includes(p.mk))c.mks.push(p.mk)}else C.push({from:p.from,to:p.to,mks:p.mk?[p.mk]:[]})});const c=C.find(c=>exPlus(c.to,z)>=td)||null;out[kd]=exPadP(b,kd,c?{from:c.from,to:c.to,mks:c.mks /* 4.17.4 폰도 '그 학년엔 없는 시험' 빼게 */}:(b.exam&&b.exam.from?{from:b.exam.from,to:b.exam.to}:null))});return out}
/* 3.76.0 폰 '학교' 탭: 이 지점 학생들이 다니는 학교(중·고)의 학사일정·과목별 시험일·시험 범위·부교재·등급컷·기출 수거 — 메모와 지점별 학생 수는 안 보냄 */
function schPack(db,b){EXDB=db;const L=((db.schools||{}).list)||{};const td=exTd();const y=+td.slice(0,4);const yrs=new Set([String(y),String(y+1)].concat(+td.slice(5,7)<=2?[String(y-1)]:[]));
  const rt=r=>{if(!r||r.del||(!r.a&&!r.z&&!r.free))return '';const un=p=>(p||[]).filter(Boolean).pop()||'';let t=r.free&&!(r.a&&r.a.length)?r.free:(un(r.a)&&un(r.z)?(un(r.a)===un(r.z)?un(r.a):`${un(r.a)} ~ ${un(r.z)}`):(un(r.a)||un(r.z)||''));if(r.memo)t+=` · ${r.memo}`;if(r.free&&(r.a&&r.a.length))t+=` (${r.free})`;return t};
  const ks=[...new Set((b.students||[]).filter(s=>s.status!=='퇴원').map(s=>exNorm(s.school)).filter(k=>k&&exKind(k)))];const out=[];
  ks.forEach(k=>{const o=L[k]||{};if(o.hide&&o.hide.v)return;const base=o.base||{};const cal={};Object.entries(o.cal||{}).forEach(([yy,c])=>{if(!yrs.has(yy)||!c)return;const x={};['m1','f1','m2','f2','g3','camp','trip','sum','win','spr'].forEach(mk=>{if(c[mk]&&c[mk][0])x[mk]=c[mk]});if(c.dm&&Object.keys(c.dm).length)x.dm=c.dm;cal[yy]=x});
    const rng={},rnn={};Object.entries(o.rng||{}).forEach(([rk,r])=>{if(!yrs.has(rk.split('|')[0]))return;const t=rt(r);if(t)rng[rk]=t;if(r&&!r.del&&r.note)rnn[rk]=String(r.note).slice(0,400)}); /* 3.78.9 출제 참고사항 */
    const books={};Object.entries(o.books||{}).forEach(([x,v])=>{if(v&&v.t)books[x]=v.t});
    const cuts={};Object.entries(o.cuts||{}).forEach(([ck,v])=>{if(!yrs.has(ck.split('|')[0])||!v||!v.c)return;const c={};Object.entries(v.c).forEach(([n,x])=>{if(x!=null&&x!=='')c[n]=x});if(Object.keys(c).length)cuts[ck]=c});
    const got=[];Object.entries(o.got||{}).forEach(([gk,v])=>{if(v&&v.v&&+gk.slice(0,4)>=y-3)got.push(gk)});{const sj=new Set(got.filter(x=>x.split('|').length>4).map(x=>x.split('|').slice(0,4).join('|')));for(let i=got.length-1;i>=0;i--)if(sj.has(got[i]))got.splice(i,1)} /* 3.82.5: 과목별로 체크한 시험은 학년 하나짜리(미구분) 체크 안 보냄 */
    out.push({k,nm:base.name||k,kd:exKind(k),pub:base.pub||'',...(base.pubg&&Object.keys(base.pubg).length?{pubg:base.pubg}:{}),/* 3.81.6 교과서 학년별 */al:base.alias||[],cal,rng,...(Object.keys(rnn).length?{rnn}:{}),books,cuts,got})});
  return out}
function exPack(db,b){EXDB=db;const td=exTd();const P=exPeriods(db,b);const both=[P.중,P.고].filter(x=>x&&x.from&&x.to);const exam=both.length?{from:both.map(x=>x.mf).sort()[0],to:both.map(x=>x.mt).sort().pop()}:null; /* 폰 응원·예전 폰: 관리 기간 합친 것 */
  const ks=new Set((b.students||[]).filter(s=>s.status!=='퇴원').map(s=>exNorm(s.school)).filter(k=>k&&exKind(k)));const lim=exPlus(td,60);const exl=[],rng={};
  ks.forEach(k=>{const o=((db.schools||{}).list||{})[k]||{};const kd=exKind(k);const z=exPadOf(b,kd).z;const SS=(b.students||[]).filter(s=>s.status!=='퇴원'&&exNorm(s.school)===k);const EX=exSchool(db,k);const XS=[];[...new Set(SS.map(s=>s.grade||''))].forEach(g=>{const x=EX.find(x=>exPlus(x.to,z)>=td&&exForG(g,x));if(x&&!XS.includes(x))XS.push(x)}); /* 3.79.2: 학년마다 다음 시험(중3 따로 기간이면 두 개) */XS.forEach(x=>{if(x.from>lim)return;const nm=(o.base&&o.base.name)||k;const pp=exPadP(b,kd,{from:x.from,to:x.to});exl.push({k,nm,kd,lab:x.lab,mk:x.mk,...(x.g3?{g3:x.g3}:{}),from:x.from,to:x.to,mf:pp.mf,mt:pp.mt,al:(o.base&&o.base.alias)||[],dm:x.dm.map(d=>[d.d,d.t])});
    Object.entries(o.rng||{}).forEach(([rk,r])=>{if(!rk.startsWith(x.ek+'|')||!r||(!r.a&&!r.z&&!r.free))return;const un=p=>(p||[]).filter(Boolean).pop()||'';let t=r.free&&!(r.a&&r.a.length)?r.free:(un(r.a)&&un(r.z)?(un(r.a)===un(r.z)?un(r.a):`${un(r.a)} ~ ${un(r.z)}`):(un(r.a)||un(r.z)||''));if(r.memo)t+=` · ${r.memo}`;if(r.free&&(r.a&&r.a.length))t+=` (${r.free})`;rng[`${k}|${rk.split('|').slice(3).join('|')}`]=t})})});
  return {exam,exams:{중:P.중||null,고:P.고||null},...(exl.length?{exl,rng}:{})}}
/* 4.03.0 각자 완료(md 'e'): 끝낸 사람 이름(dn)을 폰 묶음에 같이 보냄 */
function tkEaP(t){const nm=x=>String(x||'').replace(/\s+/g,'').replace(/T$/,'');const W=String(t.who||'').split(',').map(nm).filter(Boolean);if(t.md!=='e'||W.length<2)return {};const D=t.dn||{};return {e:1,dn:W.filter(n=>D[n]||D[n+'T']).join(',')}}
function publicView(){let db;try{db=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch(e){return null}
  const at=Math.max(0,...(db.branches||[]).map(b=>(b._sync&&b._sync.at)||0))||fs.statSync(FILE).mtimeMs; // 적용 시각: 연동 중엔 모든 PC가 같은 값
  return {app:'ymath-view',at,branches:(L=>{const k=x=>{const m=/^(.*?)(\d+)\s*관/.exec(x.name||'');return m?[m[1],+m[2]]:[x.name||'',0]};const g=[];L.forEach(x=>{const p=k(x)[0];if(!g.includes(p))g.push(p)});return L.slice().sort((a,b)=>{const A=k(a),Bk=k(b);return g.indexOf(A[0])-g.indexOf(Bk[0])||A[1]-Bk[1]})})(db.branches||[]).map(b=>{const v=(b.versions||[]).find(x=>x.id===b.current)||(b.versions||[])[0]||{classes:[],sessions:[]};
    return {id:b.id,name:b.name,version:v.name||'',days:b.days,teachers:(b.teachers||[]).map(t=>({id:t.id,name:t.name,off:t.off||[]})),mgr:(b.mgr||[]).slice(),...(b.closed&&b.closed.length?{closed:b.closed.filter(x=>x&&x.s).map(x=>({s:x.s,...(x.e?{e:x.e}:{}),...(x.n?{n:x.n}:{})}))}:{}),...(b.ttm&&Object.keys(b.ttm).length?{ttm:b.ttm}:{}),...(b.lvk&&b.lvk.pub?{lvk:b.lvk.pub}:{}),
      students:(b.students||[]).filter(st=>st.status!=='퇴원').map(st=>({id:st.id,name:st.name,grade:st.grade||'',school:st.school||'',away:st.status==='휴원',...(st.from?{from:st.from}:{}),...(st.status==='예정'?{pre:1}:{}),...(st.cs?{cs:st.cs,csBy:st.csBy||''}:{}),...(st.key?{key:1}:{}),...(st.subj&&Object.keys(st.subj).length?{subj:st.subj}:{})})),
      noteLabel:b.noteLabel||'보강',notes:(b.notes||[]).filter(n=>(!n.v||n.v===v.id)&&(!n.until||n.until>=new Date(Date.now()+9*3600e3).toISOString().slice(0,10))).map(n=>({d:n.d,p:n.p,t:n.t,k:n.k||b.noteLabel||'보강',cls:n.cls||'',names:n.names||'',...(n.ttl?{ttl:String(n.ttl)}:{}),...(n.until?{cnt:n.cnt,from:n.from,until:n.until}:{})})),
      specials:(b.specials||[]).map(s=>({id:s.id,name:s.name,color:s.color,t:s.t,days:s.days||[],start:s.start,dur:s.dur,from:s.from||'',to:s.to||'',members:s.members||[]})),
      classes:(v.classes||[]).map(c=>({id:c.id,name:c.name,color:c.color,members:c.members||{}})),
      sessions:(v.sessions||[]).map(o=>({id:o.id,cls:o.cls,t:o.t,d:o.d,p:o.p,...(o.x&&o.x.length?{x:o.x}:{}),...(o.a&&o.a.length?{a:o.a}:{})})),
      ct:ctPack(b,v),
      // 정기 상담: 주기 설정 · 최근 기록(200일) · 보류 · 지정 상담(대기) — 강사용이 '상담할 학생'을 스스로 계산
      ...(b.cns&&(b.cns.per||b.cns.exam||b.cns.kper||b.cns.m4224||(b.cns.asg||[]).length)?{cns:{ /* 4.22.6 정기 꺼도 지정 상담 쓰는 지점은 보냄([상담] 탭 유지) */per:b.cns.per||0,kper:b.cns.kper||0,exam:!!b.cns.exam,start:b.cns.start||'',rec:(b.cns.recs||[]).filter(r=>r.k!=='s'&&r.at>=new Date(Date.now()-200*864e5).toISOString().slice(0,10)) /* 4.30.0 학생 상담 기록은 정기(학부모) 상담 칸에 안 셈 */.map(r=>[r.sid,r.at,r.by||'',r.ts||0]),hold:Object.keys(b.cns.hold||{}),exSk:(b.cns.exSk||[]).filter(k=>k.d>=new Date(Date.now()-864e5).toISOString().slice(0,10)).map(k=>({d:k.d,lab:k.lab,by:k.by||''})), /* 4.30.7 시험 보류 */asgD:(b.cns.asg||[]).filter(x=>x.done&&x.k==='s'&&x.ex&&x.ex.d&&x.ex.d>=new Date(Date.now()-10*864e5).toISOString().slice(0,10)).map(x=>({sid:x.sid,t:x.t||'',ex:{d:x.ex.d,lab:x.ex.lab||''},done:x.done})), /* 4.30.1 끝난 시험 확인 학생 상담(10일) — 진행 막대·체크 표시용 */
      asg:(b.cns.asg||[]).filter(x=>!x.done).map(x=>({id:x.id,sid:x.sid,t:x.t||'',note:x.note||'',by:x.by||'',at:x.at||'',...(x.k?{k:x.k}:{}),...(x.ex?{ex:{d:x.ex.d||'',lab:x.ex.lab||''}}:{}),ts:x.ts||(()=>{const m=/^g([0-9a-z]{8})/.exec(x.id||'');const v=m?parseInt(m[1],36):0;return v>1.6e12&&v<2.2e12?v:0})()})),hasg:(b.cns.asg||[]).filter(x=>x.held&&x.done&&x.done>=new Date(Date.now()-60*864e5).toISOString().slice(0,10)).map(x=>({id:x.id,sid:x.sid,t:x.t||'',d:x.done,by:x.doneBy||'',why:x.why||''}))}}:{}), /* 4.23.0 hasg: 보류로 끝낸 지정(되살리기용) */
      ...(()=>{const e=exPack(db,b);return {...(e.exam?{exam:e.exam}:{}),exams:e.exams,...(e.exl?{exl:e.exl,rng:e.rng}:{})}})(),
      ...(()=>{const s=schPack(db,b);return s.length?{schl:s}:{}})(),
      tk:(()=>{const W=new Set((b.teachers||[]).map(t=>String(t.name||'').replace(/\s+/g,'').replace(/T$/,'')));return Object.values(((db.tasks||{}).list)||{}).filter(t=>t&&!t.del&&!t.done&&String(t.who||'').split(',').some(n=>W.has(n.replace(/\s+/g,'').replace(/T$/,'')))).map(t=>({id:t.id,k:t.kind||'기타',g:t.grade||'',s:t.school||'',t:t.title||'',j:t.subj||'',w:String(t.who||'').replace(/\s+/g,'').replace(/T$/,''),n:t.n||0,a:t.ans?1:0,...(t.pub?{p:1}:{}),d:t.due||'',m:t.memo||'',...(t.fr?{f:t.fr,fa:t.frAt||'',ms:t.msg||'',ak:Object.keys(t.ack||{}).map(n=>String(n).replace(/\s+/g,'').replace(/T$/,'')).join(',')}:{}),...tkEaP(t)}))})(),
      ann:(b.ann||[]).filter(a=>!a.until||a.until>=new Date(Date.now()+9*3600e3).toISOString().slice(0,10)).map(a=>({id:a.id,tx:a.tx,until:a.until||'',at:a.at||0})),
      ex:(b.ex||[]).filter(x=>x.date>=new Date(Date.now()+9*3600e3).toISOString().slice(0,10)).map(x=>({date:x.date,sid:x.sid,kind:x.kind,t:x.t||'',p:x.p,memo:x.memo||''})),
      // 예정 시간표: 날짜가 되면 폰이 스스로 이걸로 바꿔 보여 줌 · pub이면 그 전에도 미리 보기
      /* 4.31.0 예정이 여러 개(날짜별로 차례로)면 nexts에 날짜순으로 모두 · next는 가장 가까운 것(예전 폰 화면과 맞물림) */
      ...(()=>{const m=new Map();(Array.isArray(b.scheds)?b.scheds:[]).forEach(x=>{if(x&&x.ver)m.set(x.ver,x)});if(b.sched&&b.sched.ver)m.set(b.sched.ver,b.sched);
        const L=[...m.values()].filter(x=>x.ver!==v.id&&/^\d{4}-\d{2}-\d{2}$/.test(x.from||'')&&(b.versions||[]).some(q=>q.id===x.ver)).sort((a,c)=>a.from<c.from?-1:a.from>c.from?1:0);if(!L.length)return {};
        const pk=sc=>{const nv=(b.versions||[]).find(x=>x.id===sc.ver);return {from:sc.from,pub:!!sc.pub,version:nv.name||'',classes:(nv.classes||[]).map(c=>({id:c.id,name:c.name,color:c.color,members:c.members||{}})),sessions:(nv.sessions||[]).map(o=>({cls:o.cls,t:o.t,d:o.d,p:o.p,...(o.x&&o.x.length?{x:o.x}:{}),...(o.a&&o.a.length?{a:o.a}:{})})),...(()=>{const N=(b.notes||[]).filter(n=>n.v===sc.ver).map(n=>({d:n.d,p:n.p,t:n.t,k:n.k||b.noteLabel||'보강',cls:n.cls||'',names:n.names||'',...(n.ttl?{ttl:String(n.ttl)}:{}),...(n.until?{cnt:n.cnt,from:n.from,until:n.until}:{})}));return N.length?{notes:N}:{}})()}}; /* 4.32.24 그 예정 시간표에 적은 메모 */
        const P=L.map(pk);return P.length>1?{next:P[0],nexts:P}:{next:P[0]}})()}})}}
const MANIFEST=JSON.stringify({name:'Y-MATH 시간표',short_name:'Y-MATH',start_url:'./',scope:'./',display:'standalone',background_color:'#F3F4F7',theme_color:'#17243F',icons:[{src:'icon.png?v=q7',sizes:'256x256',type:'image/png',purpose:'any'}]});
const FAIL={};
function handle(req,res){const u=new URL(req.url,'http://x');const ip=req.socket.remoteAddress||'';
  const send=(code,type,body)=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(body)};
  if(u.pathname==='/'||u.pathname==='/index.html'){try{return send(200,'text/html; charset=utf-8',fs.readFileSync(path.join(__dirname,'mobile.html')))}catch(e){return send(500,'text/plain','no page')}}
  if(/^\/fonts\/[\w.-]+\.woff2$/.test(u.pathname)){const f=path.join(__dirname,u.pathname);if(fs.existsSync(f)){res.writeHead(200,{'Content-Type':'font/woff2','Cache-Control':'max-age=86400'});return res.end(fs.readFileSync(f))}}
  if(u.pathname==='/manifest.webmanifest')return send(200,'application/manifest+json; charset=utf-8',MANIFEST);
  if(u.pathname==='/icon.png'){try{res.writeHead(200,{'Content-Type':'image/png'});return res.end(fs.readFileSync(path.join(__dirname,'icon.png')))}catch(e){}}
  if(u.pathname==='/view.json'){const f=FAIL[ip]||{n:0,until:0};if(Date.now()<f.until)return send(429,'application/json','{"err":"wait"}');
    const pin=req.headers['x-pin']||u.searchParams.get('pin')||'';
    FAIL[ip]={n:0,until:0};const v=publicView();if(!v)return send(503,'application/json','{"err":"nodata"}');encV2(v).then(x=>send(200,'application/json; charset=utf-8',JSON.stringify(x)),()=>send(500,'application/json','{"err":"enc"}'));return}
  send(404,'text/plain','not found')}
function startServer(){if(srv){try{srv.close()}catch(e){}srv=null}srvErr='';if(!mob.on)return;
  srv=http.createServer(handle);srv.on('error',e=>{srvErr=e.code==='EADDRINUSE'?`포트 ${mob.port}을(를) 다른 프로그램이 쓰고 있어요`:e.message;srv=null});
  srv.listen(mob.port,'0.0.0.0')}
function mobInfo(){return {on:mob.on,pin:mob.pin,port:mob.port,running:!!(srv&&srv.listening),err:srvErr,gh:ghInfo(),nas:{on:!!mob.nasOn,base:mob.nasBase||'',sub:mob.nasSub||'',host:mob.nasHost||'',last:NAS.last,err:NAS.err},urls:lanIPs().map(ip=>`http://${ip}:${mob.port}`)}}
ipcMain.handle('mobileGet',()=>new Promise(r=>setTimeout(()=>r(mobInfo()),150)));
ipcMain.handle('mobileSet',async(e,o)=>{mob.on=!!o.on;{const np=String(o.pin||'').trim().slice(0,32);if(np!==mob.pin&&syCfg().role!=='branch'&&syCfg().role!=='staff'){mob.pin=np;mob.pinAt=Date.now();try{await rqPublish()}catch(err){}}}const pt=+o.port;if(pt>=1024&&pt<=65535)mob.port=pt;
  fs.writeFileSync(MOB,JSON.stringify(mob),'utf8');startServer();return new Promise(r=>setTimeout(()=>r(mobInfo()),400))});

/* ================= 학원 서버(시놀로지 NAS)로 올리기 =================
   [적용]으로 timetable.json이 저장될 때마다 NAS의 웹 폴더(예: Z:\web\ymt-xxxxxxxx)에 index.html(=mobile.html)·view.json·글꼴을 복사.
   view.json은 선생님용 번호로 잠금(AES-256-GCM, 키 = PBKDF2-SHA256 20만 회) → 폰에서 번호를 넣어야 풀림. PC가 꺼져 있어도 마지막 적용본을 볼 수 있음. */
const crypto=require('crypto');
/* 다시 시작 필요 감지: 켤 때 읽은 main.js·preload.js와 지금 디스크의 파일이 다르면(자동 업데이트로 바뀜) 아직 옛 엔진으로 도는 중
   → 이 상태에선 선생님 화면(view.json)을 올리지 않고, 화면에선 [적용]·바로 저장을 막고 다시 시작하라고 안내 (예전 방식으로 덮어쓰는 사고 방지) */
const BOOT_SHA=(()=>{try{return ['main.js','preload.js'].map(f=>crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,f))).digest('hex')).join('|')}catch(e){return ''}})();
function appStale(){if(!BOOT_SHA)return false;try{return ['main.js','preload.js'].map(f=>crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,f))).digest('hex')).join('|')!==BOOT_SHA}catch(e){return false}}
const STALE_MSG='새 버전을 받았어요 · 프로그램을 다시 시작해야 선생님 화면에 올라가요';
/* 4.30.5 켠 직후 관문: 연동 PC는 켜고 나서 업데이트 확인(updCheck)을 한 번 마칠 때까지 폰 자료를 안 올림
   → 옛 판으로 켜진 PC가 업데이트 받기 전 몇 초 사이에 옛 모양으로 덮는 일 없음 · 확인이 안 되면 3분 뒤엔 그냥 엶 */
let UPD_GATE=false;const UPD_WAIT=new Set();
function updGateOpen(){if(UPD_GATE)return;UPD_GATE=true;const w=[...UPD_WAIT];UPD_WAIT.clear();if(appStale())return;w.forEach(f=>{try{Promise.resolve(f()).catch(()=>{})}catch(e){}})}
setTimeout(updGateOpen,180000);
function updGateHold(f){if(UPD_GATE)return false;let c={};try{c=syCfg()}catch(e){}if(!c.on||!c.pub){updGateOpen();return false}UPD_WAIT.add(f);return true}
const NAS={last:0,err:''};let nasT=null;
function nasDir(){return mob.nasOn&&mob.nasBase&&mob.nasSub?path.join(mob.nasBase,mob.nasSub):null}
/* 폰용 파일 암호화. 키 = PBKDF2(번호, 소금, 60만 회) — 소금은 번호에서 정해져 모든 PC·폰이 같음 → 키는 한 번만 만들어 두고 다시 씀(PC는 메모리, 폰도 캐시).
   IV는 매번 새로. 헤더 h = 시간표 내용(적용 시각 제외)의 해시 → 내용이 같으면 다시 올리지 않음(PC가 달라도) */
const VIEW_IT=600000;const KEYC={pin:null,p:null};
const viewSalt=pin=>crypto.createHash('sha256').update('ymath-view-salt-v2\0'+pin,'utf8').digest().subarray(0,16);
function viewKey(pin){if(KEYC.pin===pin&&KEYC.p)return KEYC.p;const salt=viewSalt(pin);KEYC.pin=pin;
  KEYC.p=new Promise((res,rej)=>crypto.pbkdf2(Buffer.from(pin,'utf8'),salt,VIEW_IT,32,'sha256',(e,k)=>e?rej(e):res({salt,key:k})));KEYC.p.catch(()=>{KEYC.p=null});return KEYC.p}
function viewHash(obj){const o=Object.assign({},obj);delete o.at;return crypto.createHash('sha256').update(JSON.stringify(o),'utf8').digest('hex').slice(0,32)}
async function encView(obj,pass){const {salt,key}=await viewKey(pass);const iv=crypto.randomBytes(12);
  const c=crypto.createCipheriv('aes-256-gcm',key,iv);const ct=Buffer.concat([c.update(Buffer.from(JSON.stringify(obj),'utf8')),c.final(),c.getAuthTag()]);
  return {app:'ymath-view',enc:1,kdf:'pbkdf2-sha256',it:VIEW_IT,salt:salt.toString('base64'),iv:iv.toString('base64'),ct:ct.toString('base64'),h:viewHash(obj)}}
function wr(f,data){const t=f+'.tmp';fs.writeFileSync(t,data);try{fs.renameSync(t,f)}catch(e){fs.copyFileSync(t,f);fs.unlinkSync(t)}}
async function publishNas(){if(isRO())return;const d=nasDir();if(!d)return;NAS.err='';if(appStale()){NAS.err=STALE_MSG;return}if(updGateHold(publishNas))return;
  try{if(!fs.existsSync(mob.nasBase))throw new Error('서버 폴더가 안 보여요 ('+mob.nasBase+') · Z드라이브 연결을 확인해 주세요');
    fs.mkdirSync(path.join(d,'fonts'),{recursive:true});const v=publicView();if(!v)throw new Error('시간표 파일을 읽지 못했어요');
    {const vj=await encV2(v);let old=null;try{old=JSON.parse(fs.readFileSync(path.join(d,'view.json'),'utf8'))}catch(e){}if(await viewOlderNas(vj,old)){NAS.older=true;throw new Error('이 PC 시간표가 올라가 있는 것보다 오래돼서 안 올렸어요 · 동기화로 새 시간표를 받으면 다시 올려요')}NAS.older=false;wr(path.join(d,'view.json'),JSON.stringify(vj))}
    wr(path.join(d,'index.html'),fs.readFileSync(path.join(__dirname,'mobile.html')));
    try{fs.copyFileSync(path.join(__dirname,'icon.png'),path.join(d,'icon.png'))}catch(e){}
    try{wr(path.join(d,'manifest.webmanifest'),MANIFEST)}catch(e){}
    for(const f of fs.readdirSync(path.join(__dirname,'fonts')).filter(x=>x.endsWith('.woff2'))){const to=path.join(d,'fonts',f);if(!fs.existsSync(to))fs.copyFileSync(path.join(__dirname,'fonts',f),to)}
    NAS.last=Date.now()}catch(e){NAS.err=e.message}
  try{if(win&&!win.isDestroyed())win.webContents.send('nasState',{last:NAS.last,err:NAS.err})}catch(e){}}
function nasLater(){if(nasDir()){clearTimeout(nasT);nasT=setTimeout(publishNas,2500)}if(mob.ghOn)ghSchedule(GH_IDLE)}
/* 4.10.0 폰용 시간표 몰아 올리기 (GitHub Pages 빌드 줄이기): 마지막 수정 뒤 20초 기다렸다가, 직전에 실제로 올린 지 6분이 지나야 올림
   (계속 고치는 중이어도 6분을 넘게 미루지는 않음) · 설정의 [지금 올리기]·켤 때는 바로 */
const GH_GAP=+(process.env.YMT_GH_GAP||6*60e3),GH_IDLE=+(process.env.YMT_GH_IDLE||20e3);
function ghSchedule(d){const now=Date.now();if(!GH.pend)GH.pend=now;const due=(GH.lastPut||0)+GH_GAP;const cap=GH.pend+Math.max(GH_GAP,GH_IDLE*3); /* 계속 고쳐도 이 이상은 안 미룸 */
  let t=Math.max(now+d,due);if(t>cap)t=Math.max(cap,due);clearTimeout(ghT);GH.at=t;ghT=setTimeout(()=>{GH.at=0;GH.pend=0;publishGh()},Math.max(0,t-now))}
/* ================= 인터넷(GitHub Pages)으로 올리기 =================
   저장소(예: ymath-timetable)에 index.html·view.json(암호화)·글꼴을 GitHub API로 올림 → https://아이디.github.io/저장소/
   연결 키는 윈도우 보안 저장(safeStorage)으로 암호화해서 data/mobile.json에 둠. 같은 내용이면 다시 안 올림(git blob sha 비교). */
const GH={last:0,err:'',url:'',busy:false,sha:{},skipped:false};let ghT=null;
function ghToken(){try{if(mob.ghTok&&safeStorage.isEncryptionAvailable())return safeStorage.decryptString(Buffer.from(mob.ghTok,'base64'));return mob.ghTokPlain||''}catch(e){return ''}}
function ghSetToken(t){if(!t)return;if(safeStorage.isEncryptionAvailable()){mob.ghTok=safeStorage.encryptString(t).toString('base64');delete mob.ghTokPlain}else mob.ghTokPlain=t}
async function gh(method,url,body,_re){const r=await fetch((process.env.YMT_GH_API||'https://api.github.com')+url,{method,headers:{'Authorization':'Bearer '+ghToken(),'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'ymath-timetable'},body:body?JSON.stringify(body):undefined});
  if(r.status===401&&!_re&&await tokenRefresh())return gh(method,url,body,true);
  try{const ex=r.headers.get('github-authentication-token-expiration');if(ex){const t=Date.parse(ex.replace(' UTC','Z').replace(' ','T'));if(t&&mob.ghExp!==t){mob.ghExp=t;fs.writeFileSync(MOB,JSON.stringify(mob),'utf8')}}}catch(e){}
  let j=null;try{j=await r.json()}catch(e){}return {status:r.status,j}}
/* 연결 키 자동 갱신: 원장님이 새 키를 넣으면 sync/token.json(관리자 키로 암호화)에 올려 두고,
   다른 PC는 401(만료)이 나면 공개 저장소에서 키 없이 그 파일을 읽어 새 키로 바꿈 (10분에 한 번만 시도) */
let tokTried=0;
async function tokenRefresh(){try{const c=mob.sync||{};if(!c.on||!syKey()||!mob.ghOwner||!mob.ghRepo)return false;if(Date.now()-tokTried<600000)return false;tokTried=Date.now();
    const r=await fetch((process.env.YMT_GH_API||'https://api.github.com')+`/repos/${mob.ghOwner}/${mob.ghRepo}/contents/sync/token.json`,{headers:{'Accept':'application/vnd.github.raw+json','User-Agent':'ymath-timetable'}});
    if(!r.ok)return false;const o=syDec(Buffer.from(await r.arrayBuffer()));if(!o||!o.t||o.t===ghToken())return false;ghSetToken(o.t);fs.writeFileSync(MOB,JSON.stringify(mob),'utf8');return true}catch(e){return false}}
async function tokenPublish(){try{const c=mob.sync||{};if(!c.on||c.role!=='owner'||!syKey()||!ghToken())return;if(!mob.ghOwner)await ghConnect();await ghPut('sync/token.json',syEnc({t:ghToken(),at:Date.now()}),'연결 키 갱신')}catch(e){}}
const blobSha=buf=>crypto.createHash('sha1').update(Buffer.concat([Buffer.from('blob '+buf.length+'\0'),buf])).digest('hex');
// 409/422(판 번호가 어긋남 — 다른 PC가 막 올렸거나 GitHub가 옛 번호를 알려 줌)이면 잠깐 쉬고 최신 번호로 두 번까지 다시
async function ghPut(file,buf,msg,pre){const u=`/repos/${mob.ghOwner}/${mob.ghRepo}/contents/${file}`;
  for(let k=0;;k++){const g=(k===0&&pre)?pre:await gh('GET',u+(k?`?t=${Date.now()}`:''));
    if(g.status===200&&g.j&&g.j.sha===blobSha(buf))return false;
    const p=await gh('PUT',u,{message:msg,content:buf.toString('base64'),...(g.status===200&&g.j?{sha:g.j.sha}:{})});
    if(p.status===200||p.status===201)return true;
    if((p.status===409||p.status===422)&&k<2){await new Promise(r=>setTimeout(r,1200+k*1500));continue}
    throw new Error(ghErr(p,file))}}
/* 4.10.0 여러 파일을 커밋 하나로 (git data API) · 그사이 다른 PC가 올렸으면(422) 최신 위에 다시 · 세 번까지 */
async function ghCommit(files,msg){const R=`/repos/${mob.ghOwner}/${mob.ghRepo}`,br=GH.branch||'main';const tree=[];
  for(const f of files){const b=await gh('POST',`${R}/git/blobs`,{content:f.buf.toString('base64'),encoding:'base64'});if(b.status!==201||!b.j)throw new Error(ghErr(b,f.path));tree.push({path:f.path,mode:'100644',type:'blob',sha:b.j.sha})}
  for(let k=0;;k++){const ref=await gh('GET',`${R}/git/ref/heads/${encodeURIComponent(br)}?t=${Date.now()}`);if(ref.status!==200||!ref.j||!ref.j.object)throw new Error(ghErr(ref,'가지'));const head=ref.j.object.sha;
    const cm=await gh('GET',`${R}/git/commits/${head}`);if(cm.status!==200||!cm.j)throw new Error(ghErr(cm,'커밋'));
    const t=await gh('POST',`${R}/git/trees`,{base_tree:cm.j.tree.sha,tree});if(t.status!==201||!t.j)throw new Error(ghErr(t,'tree'));
    const c=await gh('POST',`${R}/git/commits`,{message:msg,tree:t.j.sha,parents:[head]});if(c.status!==201||!c.j)throw new Error(ghErr(c,'commit'));
    const u=await gh('PATCH',`${R}/git/refs/heads/${encodeURIComponent(br)}`,{sha:c.j.sha,force:false});if(u.status===200)return true;
    if((u.status===422||u.status===409)&&k<2){await new Promise(r=>setTimeout(r,1200+k*1500));continue}throw new Error(ghErr(u,'가지 바꾸기'))}}
function ghErr(r,what){if(r.status===401)return '연결 키가 맞지 않거나 기한이 지났어요';if(r.status===403)return '연결 키에 쓰기 권한이 없어요 (Contents: Read and write)';if(r.status===404)return `저장소 ${mob.ghOwner}/${mob.ghRepo}을(를) 찾지 못했어요 · 이름과 키의 저장소 선택을 확인해 주세요`;return `GitHub 오류 ${r.status}${what?' ('+what+')':''}: ${(r.j&&r.j.message)||''}`}
async function ghConnect(){const me=await gh('GET','/user');if(me.status!==200)throw new Error(ghErr(me));mob.ghOwner=me.j.login;
  const rp=await gh('GET',`/repos/${mob.ghOwner}/${mob.ghRepo}`);if(rp.status!==200)throw new Error(ghErr(rp));
  if(rp.j.private)throw new Error('저장소가 비공개(Private)예요 · 무료 GitHub Pages는 공개(Public) 저장소만 돼요 (시간표는 암호화돼 있어서 공개여도 안전해요)');
  GH.branch=rp.j.default_branch||'main'}
async function ghPages(){const u=`/repos/${mob.ghOwner}/${mob.ghRepo}/pages`;const g=await gh('GET',u);if(g.status===200){GH.url=g.j.html_url||'';return true}
  const c=await gh('POST',u,{source:{branch:GH.branch||'main',path:'/'}});if(c.status===201||c.status===200){GH.url=(c.j&&c.j.html_url)||'';return true}
  GH.url='';GH.pagesOff=true;return false}
async function publishGh(){if(!mob.ghOn||isRO())return;if(appStale()){GH.err=STALE_MSG;try{if(win&&!win.isDestroyed())win.webContents.send('nasState',{gh:ghInfo()})}catch(e){}return}if(updGateHold(publishGh))return;if(GH.busy){GH.again=true;return}GH.busy=true;GH.again=false;GH.err='';GH.pagesOff=false;
  try{if(!ghToken())throw new Error('연결 키를 넣어 주세요');if(!mob.ghRepo)throw new Error('저장소 이름을 넣어 주세요');
    await ghConnect();await rqRefresh(true);const v=publicView();if(!v)throw new Error('시간표 파일을 읽지 못했어요');const rqv=rqView();
    const st=new Date().toISOString().slice(0,16).replace('T',' ');
    /* 4.10.0 올릴 파일을 모아 커밋 하나로(Pages 빌드 1번): 고정 파일(화면·글꼴·아이콘)은 올라가 있는 것과 다를 때만, 시간표는 내용 해시가 다를 때만 */
    const R=`/repos/${mob.ghOwner}/${mob.ghRepo}`,br=GH.branch||'main';const files=[];
    const ref=await gh('GET',`${R}/git/ref/heads/${encodeURIComponent(br)}?t=${Date.now()}`);let remote={};
    if(ref.status===200&&ref.j&&ref.j.object){const cm=await gh('GET',`${R}/git/commits/${ref.j.object.sha}`);if(cm.status===200&&cm.j&&cm.j.tree){const tr=await gh('GET',`${R}/git/trees/${cm.j.tree.sha}?recursive=1`);if(tr.status===200&&tr.j&&tr.j.tree)tr.j.tree.forEach(x=>{if(x.type==='blob')remote[x.path]=x.sha})}}
    /* 4.10.1 폰 화면·글꼴·아이콘은 관리자 PC(연동 안 쓰는 단독 PC 포함)만 올림 → 업데이트 직후 아직 껐다 켜지 않은 옛 판 PC가 옛 화면으로 덮지 않음 · 다른 PC는 시간표(view.json)만 */
    const ownPC=(()=>{const c=syCfg();return !c.on||c.role==='owner'})();
    const stat=(file,buf)=>{if(!ownPC)return;if(remote[file]!==blobSha(buf))files.push({path:file,buf});GH.sha[file]=blobSha(buf)};
    stat('index.html',fs.readFileSync(path.join(__dirname,'mobile.html')));stat('.nojekyll',Buffer.from(''));stat('manifest.webmanifest',Buffer.from(MANIFEST));stat('icon.png',fs.readFileSync(path.join(__dirname,'icon.png')));
    for(const f of ['IBMPlexSansKR-Regular.woff2','IBMPlexSansKR-SemiBold.woff2','IBMPlexSansKR-Bold.woff2','IBMPlexMono-Medium.woff2'])stat('fonts/'+f,fs.readFileSync(path.join(__dirname,'fonts',f)));
    // 시간표: 올라가 있는 파일의 내용 해시가 같으면(다른 PC가 올렸어도) 건너뜀 → 커밋·Pages 빌드 없음
    const vj=await encV2(v,rqv?{rq:rqv}:{});const vu=`${R}/contents/view.json`;const cur=await gh('GET',vu+`?t=${Date.now()}`);
    let same=false,older=false;if(cur.status===200&&cur.j&&cur.j.content){try{const j=JSON.parse(Buffer.from(String(cur.j.content).replace(/\n/g,''),'base64').toString('utf8'));same=j.enc===2&&!!j.h&&j.h===vj.h&&j.salt===vj.salt;older=!same&&await viewOlderNas(vj,j)}catch(e){}}
    GH.older=older;if(older)try{logErr('publishGh',new Error('view.json 안 올림: 이 PC 시간표가 더 오래됨'))}catch(e){}
    GH.skipped=(same||older)&&!files.length;if(!same&&!older)files.push({path:'view.json',buf:Buffer.from(JSON.stringify(vj))});
    /* 가지를 못 읽으면(새 빈 저장소 등) 예전처럼 파일마다 올림 */
    if(files.length){const msg=(same?'화면 ':'시간표 ')+st;if(ref.status===200)await ghCommit(files,msg);else for(const f of files)await ghPut(f.path,f.buf,msg,f.path==='view.json'&&cur.status===200?cur:null);GH.lastPut=Date.now()}
    await ghPages();if(!GH.url)GH.url=`https://${mob.ghOwner.toLowerCase()}.github.io/${mob.ghRepo}/`;GH.last=Date.now();
    try{await ghClean()}catch(e){try{logErr('ghClean',e)}catch(_){}}}
  catch(e){GH.err=e.message||String(e)}
  GH.busy=false;try{if(win&&!win.isDestroyed())win.webContents.send('nasState',{gh:ghInfo()})}catch(e){}
  if(GH.again){GH.again=false;ghSchedule(1500)}}
/* 4.09.0 GitHub 저장소 예전 기록 정리 (한 달에 한 번 · 관리자 PC만 · 올리기 끝난 뒤 조용히)
   지금 파일 그대로(같은 tree)로 부모 없는 새 커밋을 만들어 기본 가지를 그걸로 바꿈 → 예전 판 view.json들이 기록에서 빠짐(GitHub가 며칠 안에 치움)
   그사이 다른 PC가 올렸으면(가지가 움직였으면) 이번엔 안 하고 다음에 · 실패해도 조용히(오류 기록에만) */
async function ghClean(force){const c=syCfg();if(c.on&&c.role!=='owner')return {skip:'관리자 PC만'};if(!force&&Date.now()-(mob.ghCleanAt||0)<30*864e5)return {skip:'아직'};
  if(!mob.ghOwner||!mob.ghRepo)return {skip:'연결 안 됨'};const R=`/repos/${mob.ghOwner}/${mob.ghRepo}`;const br=GH.branch||'main';
  const ref=await gh('GET',`${R}/git/ref/heads/${encodeURIComponent(br)}`);if(ref.status!==200||!ref.j||!ref.j.object)throw new Error('가지를 못 읽음 '+ref.status);const head=ref.j.object.sha;
  const cm=await gh('GET',`${R}/git/commits/${head}`);if(cm.status!==200||!cm.j||!cm.j.tree)throw new Error('커밋을 못 읽음 '+cm.status);
  if(!(cm.j.parents||[]).length){mob.ghCleanAt=Date.now();fs.writeFileSync(MOB,JSON.stringify(mob),'utf8');return {skip:'이미 정리됨'}}
  const nc=await gh('POST',`${R}/git/commits`,{message:'예전 기록 정리 '+new Date().toISOString().slice(0,10),tree:cm.j.tree.sha,parents:[]});if(nc.status!==201||!nc.j)throw new Error('새 커밋 실패 '+nc.status);
  const ref2=await gh('GET',`${R}/git/ref/heads/${encodeURIComponent(br)}?t=${Date.now()}`);if(ref2.status!==200||ref2.j.object.sha!==head)return {skip:'그사이 다른 PC가 올림'};
  const up=await gh('PATCH',`${R}/git/refs/heads/${encodeURIComponent(br)}`,{sha:nc.j.sha,force:true});if(up.status!==200)throw new Error('가지 바꾸기 실패 '+up.status);
  mob.ghCleanAt=Date.now();fs.writeFileSync(MOB,JSON.stringify(mob),'utf8');return {ok:true}}
ipcMain.handle('ghClean',async()=>{try{if(!mob.ghOwner)await ghConnect();return await ghClean(true)}catch(e){return {ok:false,err:String(e.message||e)}}});
function ghInfo(){return {nextAt:GH.at||0,lastPut:GH.lastPut||0,cleanAt:mob.ghCleanAt||0,exp:mob.ghExp||0,on:!!mob.ghOn,repo:mob.ghRepo||'',owner:mob.ghOwner||'',hasTok:!!ghToken(),last:GH.last,err:GH.err,url:GH.url||(mob.ghOwner&&mob.ghRepo?`https://${mob.ghOwner.toLowerCase()}.github.io/${mob.ghRepo}/`:''),pagesOff:!!GH.pagesOff,busy:GH.busy}}
ipcMain.handle('ghSet',async(e,o)=>{mob.ghOn=!!o.on;if(o.repo!==undefined)mob.ghRepo=String(o.repo||'').trim().replace(/^.*\//,'');if(o.token)ghSetToken(String(o.token).trim());
  let pinCh=false;if(o.pin!==undefined){const np=String(o.pin||'').trim().slice(0,32);if(np!==mob.pin){mob.pin=np;mob.pinAt=Date.now();pinCh=true}}fs.writeFileSync(MOB,JSON.stringify(mob),'utf8');if(pinCh)await rqPublish();if(mob.ghOn)await publishGh();if(o.token)await tokenPublish();return mobInfo()});
ipcMain.handle('ghNow',async()=>{await publishGh();return mobInfo()});
ipcMain.handle('ghLater',()=>{if(mob.ghOn)ghSchedule(1500);return true});
ipcMain.handle('nasSet',(e,o)=>{if(o.pickBase!==undefined){}
  mob.nasOn=!!o.on;if(o.base!==undefined)mob.nasBase=o.base;if(o.host!==undefined)mob.nasHost=String(o.host||'').trim().replace(/^https?:\/\//,'').replace(/\/+$/,'');
  if(o.pin!==undefined)mob.pin=String(o.pin||'').trim().slice(0,32);
  if(mob.nasOn&&!mob.nasSub)mob.nasSub='ymt-'+crypto.randomBytes(5).toString('hex');
  fs.writeFileSync(MOB,JSON.stringify(mob),'utf8');if(mob.nasOn)publishNas();return mobInfo()});
ipcMain.handle('nasPick',async()=>{const r=await dialog.showOpenDialog(win,{title:'시놀로지 웹 폴더 고르기 (예: Z:\\web)',properties:['openDirectory'],defaultPath:fs.existsSync('Z:\\')?'Z:\\':undefined});return r.canceled?null:r.filePaths[0]});
ipcMain.handle('nasNow',()=>{publishNas();return mobInfo()});

/* ================= 지점 연동 (GitHub 저장소를 창고로) =================
   sync/branches/<지점id>.json = 지점 전체(강사·교시·학생·반·버전) — 관리자 키(무작위 32바이트)로 AES-256-GCM 암호화
   sync/locks/<지점id>.json = {by,dev,at} 수정 잠금 (먼저 켠 사람만 수정)
   역할: owner(프로그램 관리자, 모든 지점) / branch(지점 관리자, 자기 지점만). 지점 관리자는 관리자 코드로 연결 */
const SY={last:0,err:''};
function syCfg(){return mob.sync||(mob.sync={})}
function syKey(){const c=syCfg();try{if(c.keyEnc&&safeStorage.isEncryptionAvailable())return Buffer.from(safeStorage.decryptString(Buffer.from(c.keyEnc,'base64')),'base64');if(c.keyPlain)return Buffer.from(c.keyPlain,'base64')}catch(e){}return null}
function sySetKey(b64){const c=syCfg();if(safeStorage.isEncryptionAvailable()){c.keyEnc=safeStorage.encryptString(b64).toString('base64');delete c.keyPlain}else c.keyPlain=b64}
function syEnc(obj){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',syKey(),iv);const ct=Buffer.concat([c.update(Buffer.from(JSON.stringify(obj),'utf8')),c.final(),c.getAuthTag()]);return Buffer.from(JSON.stringify({ymt:'branch',v:1,iv:iv.toString('base64'),ct:ct.toString('base64')}))}
function syDec(buf){const j=JSON.parse(buf.toString('utf8'));const iv=Buffer.from(j.iv,'base64'),all=Buffer.from(j.ct,'base64');const d=crypto.createDecipheriv('aes-256-gcm',syKey(),iv);d.setAuthTag(all.subarray(all.length-16));return JSON.parse(Buffer.concat([d.update(all.subarray(0,all.length-16)),d.final()]).toString('utf8'))}
const syBase=()=>`/repos/${mob.ghOwner}/${mob.ghRepo}/contents/sync`;
async function syRaw(pathU,_re){const r=await fetch((process.env.YMT_GH_API||'https://api.github.com')+pathU,{headers:{'Authorization':'Bearer '+ghToken(),'Accept':'application/vnd.github.raw+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'ymath-timetable'}});
  if(r.status===401&&!_re&&await tokenRefresh())return syRaw(pathU,true);if(!r.ok)throw new Error(ghErr({status:r.status,j:null}));return Buffer.from(await r.arrayBuffer())}
async function syDir(sub){const r=await gh('GET',`${syBase()}/${sub}`);if(r.status===404)return [];if(r.status!==200)throw new Error(ghErr(r));return (r.j||[]).filter(x=>x.type==='file'&&x.name.endsWith('.json')).map(x=>({id:x.name.replace(/\.json$/,''),sha:x.sha,path:x.path}))}
function syReady(){const c=syCfg();return !!(c.on&&syKey()&&ghToken()&&mob.ghOwner&&mob.ghRepo)}
function syInfo(){const c=syCfg();return {moved:mvInfo(),nas:nsInfo(),on:!!c.on,role:c.role||'owner',branch:c.branch||'',home:c.home||'',pw:!!(c.admPw&&c.admPw.h),name:c.name||'',dev:c.dev||'',last:SY.last,err:SY.err,ready:syReady(),ghReady:!!(ghToken()&&mob.ghRepo)}}
function sySave(){fs.writeFileSync(MOB,JSON.stringify(mob),'utf8')}
/* ================= 3.87.0 나스 우선 동기화 =================
   <나스 폴더>\Y-MATH시간표\동기화\{branches,locks,shared}\*.json — GitHub에 올리는 것과 '똑같은 암호문 바이트'
   → 판 번호(git blob sha)가 양쪽이 같아서, 나스↔GitHub를 오가도 화면은 다시 받을 필요 없음
   저장·잠금·받기는 나스(빠름) · GitHub엔 뒤에서 똑같이 올림(백업·폰·나스 안 될 때) · 나스가 안 열리면 저절로 GitHub
   meta.json = 마지막으로 양쪽이 같았던 판 번호 → 2분마다 어느 쪽이 새것인지 보고 맞춤(둘 다 바뀌었으면 나스 것 + GitHub 것 백업) */
const NAS_DIR='Y-MATH시간표';
const NS={ok:null,at:0,err:'',st:{},recAt:0,recBusy:false,mq:new Map(),mBusy:false,revAt:0,rev:false,cfgAt:0};
const nsCfgPaths=()=>{const n=syCfg().nas;return n?[...new Set([n.use,n.unc,n.drv].filter(Boolean))]:[]};
/* 4.31.2 PC마다 나스 드라이브 문자가 다를 때(관리자 PC는 Z:, 원장님 PC는 Y: 등): 같은 폴더 경로를 다른 문자에서 찾음 · 이미 Y-MATH시간표\동기화가 있는 곳만(엉뚱한 드라이브에 폴더를 만들지 않게) · 찾으면 n.use에 기억 */
const nsAlts=()=>{const n=syCfg().nas;const m=n&&/^([A-Za-z]):[\\/](.*)$/.exec(n.drv||'');if(!m||process.platform!=='win32')return [];return 'ZYXWVUTSRQPONMLKJIHGFED'.split('').filter(d=>d!==m[1].toUpperCase()).map(d=>d+':\\'+m[2])};
function nsBase(){const n=syCfg().nas;return n&&n.use?n.use:''}
const nsRoot=()=>nsBase()?path.join(nsBase(),NAS_DIR):'';
const nsDir=sub=>path.join(nsRoot(),'동기화',sub);
const nsT=(p,ms=5000)=>Promise.race([p,new Promise((_,no)=>setTimeout(()=>no(new Error('나스 응답이 없어요')),ms))]);
function nsDown(e){NS.ok=false;NS.at=Date.now();NS.err=(e&&e.message)||String(e||'')}
/* 3.87.1 처음 쓰는 나스는 GitHub 것을 '전부' 옮긴 뒤에만 씀 — 반쯤 빈 나스를 받으면 없는 지점을 지운 것으로 읽힐 수 있어서 */
const nsMode=()=>{const n=syCfg().nas;return !!(n&&!n.off&&n.seeded)}; /* 3.87.2 이 PC는 나스가 원본(옮기기 끝난 나스를 한 번이라도 봤음) */
async function nsUp(){if(!(await nsUpRaw()))return false;if(NS.seeded)return true;try{const mt=await nsMetaGet();if(mt._seeded){NS.seeded=true;const n=syCfg().nas;if(n&&!n.seeded){n.seeded=Date.now();sySave()}return true}}catch(e){}if(!NS.seeding){NS.seeding=true;nsSeed().then(ok=>{if(ok)return nsMetaMark()}).catch(()=>{}).finally(()=>{NS.seeding=false})}return false}
async function nsMetaMark(){const m=await nsMetaGet();m._seeded=Date.now();await nsWrite(path.join(nsRoot(),'동기화','meta.json'),Buffer.from(JSON.stringify(m)));NS.seeded=true;const n=syCfg().nas;if(n){n.seeded=Date.now();sySave()}}
async function nsUpRaw(){if(process.env.YMT_NONAS)return false;const n=syCfg().nas;if(!n||n.off||!nsCfgPaths().length)return false;const iv=+process.env.YMT_NSUP||0;if(NS.ok!==null&&Date.now()-NS.at<(iv||(NS.ok?60000:20000)))return NS.ok;NS.at=Date.now();
  const C0=nsCfgPaths();const AL=Date.now()-(NS.altAt||0)>120000?(NS.altAt=Date.now(),nsAlts().filter(x=>!C0.includes(x))):[]; /* 4.31.5 다른 드라이브 문자 찾기는 2분에 한 번(끊긴 드라이브에서 오래 기다리지 않게) · 평소엔 20초마다 다시 붙어 봄 */
  let e1='';for(const b of [...C0,...AL]){try{await nsT(fs.promises.access(b));const r=path.join(b,NAS_DIR,'동기화');if(!C0.includes(b))await nsT(fs.promises.access(path.join(r,'branches')));for(const s of ['branches','locks','shared'])await nsT(fs.promises.mkdir(path.join(r,s),{recursive:true}));
      const t=path.join(r,'.w_'+(syCfg().dev||'x'));await nsT(fs.promises.writeFile(t,String(Date.now())));await nsT(fs.promises.unlink(t));if(n.use!==b){syLog('나스 길 바뀜',String(n.use||'없음'),'→',b);n.use=b;sySave()}NS.ok=true;NS.err='';return true}catch(e){if(C0.includes(b)&&(b===n.drv||!e1))e1=e.message}} /* 4.31.7 오류 문구는 설정된 폴더(Z: 등) 것 — 다른 문자 찾기(D: 등) 것이 덮지 않게 */
  NS.err=e1||NS.err;NS.ok=false;return false}
async function nsList(sub){const d=nsDir(sub);const names=(await nsT(fs.promises.readdir(d))).filter(n=>n.endsWith('.json'));const out=[];
  for(const n of names){const fp=path.join(d,n),k=sub+'/'+n;let st;try{st=await nsT(fs.promises.stat(fp))}catch(e){if(e.code==='ENOENT')continue;throw e}
    let c=NS.st[k];if(!c||c.m!==st.mtimeMs||c.s!==st.size){let b;try{b=await nsT(fs.promises.readFile(fp))}catch(e){if(e.code==='ENOENT')continue;throw e}c=NS.st[k]={m:st.mtimeMs,s:st.size,sha:blobSha(b)}}
    out.push({id:n.slice(0,-5),sha:c.sha,fp})}
  Object.keys(NS.st).forEach(k=>{if(k.startsWith(sub+'/')&&!names.includes(k.slice(sub.length+1)))delete NS.st[k]});return out}
async function nsRead(fp){try{return await nsT(fs.promises.readFile(fp))}catch(e){if(e.code==='ENOENT')return null;throw e}}
/* 4.11.0: 나스가 잠깐 파일을 잡고 있어서(EPERM·EBUSY) 이름 바꾸기가 튕기면 조금 쉬었다 다시 · 끝까지 안 되면 덮어쓰기 복사로 */
async function nsRen(t,fp){const W=[150,400,900];for(let i=0;;i++){try{await nsT(fs.promises.rename(t,fp));return}catch(e){if(!/EPERM|EBUSY|EACCES/.test(e&&e.code||'')||i>=W.length){if(/EPERM|EBUSY|EACCES/.test(e&&e.code||'')){try{await nsT(fs.promises.copyFile(t,fp));try{await fs.promises.unlink(t)}catch(_){}return}catch(_){}}try{await fs.promises.unlink(t)}catch(_){}throw e}await new Promise(r=>setTimeout(r,W[i]))}}}
/* 4.32.0 연동 기록(data\\sync.log): 받기·올리기·충돌·다시 쓰기를 한 줄씩 — 학생 자료는 안 적음(지점 id·판 번호·sha 앞자리·누가·언제만) · 300KB 넘으면 앞 절반 버림 */
const SYLOG=path.join(DATA,'sync.log');
function syLog(...a){try{const d=new Date(Date.now()+9*3600e3).toISOString().slice(5,19).replace('T',' ');fs.appendFileSync(SYLOG,d+' '+a.map(x=>typeof x==='string'?x:JSON.stringify(x)).join(' ').replace(/\s+/g,' ').slice(0,400)+'\n','utf8');if(Math.random()<0.02){const st=fs.statSync(SYLOG);if(st.size>300e3){const t=fs.readFileSync(SYLOG,'utf8');fs.writeFileSync(SYLOG,t.slice(t.length>>1),'utf8')}}}catch(e){}}
const syRev=d=>{const r=d&&d._sync&&d._sync.rev;return r==null?null:+r};
/* 4.32.0 올린 기록을 나스에도(동기화\\log\\<이 PC>.log · PC마다 제 파일에만 덧붙임): 어느 PC가 언제 어떤 판을 올렸는지·덮어썼는지 나중에 한곳에서 봄 · 200KB 넘으면 앞 절반 버림 · 안 되면 조용히 넘어감 */
async function nsLogPush(line){try{const d=nsDir('log');await nsT(fs.promises.mkdir(d,{recursive:true}));const fp=path.join(d,String(syCfg().dev||'x').replace(/[^\w-]/g,'')+'.log');const t=new Date(Date.now()+9*3600e3).toISOString().slice(0,19).replace('T',' ');
    await nsT(fs.promises.appendFile(fp,t+' '+String(syCfg().name||'')+' '+line.replace(/\s+/g,' ').slice(0,300)+'\n','utf8'));if(Math.random()<0.03){const st=await fs.promises.stat(fp);if(st.size>200e3){const x=await fs.promises.readFile(fp,'utf8');await fs.promises.writeFile(fp,x.slice(x.length>>1),'utf8')}}}catch(e){}}
ipcMain.on('syLog',(e,...a)=>syLog('화면',...a.slice(0,8)));
/* 4.32.12 '최신 못 받음'이 떠 있는 PC: 한 시간에 한 번 원인 기록(이 PC data\sync.log + 나스 동기화\log\<이 PC>.log) — 나스에서 그 지점 파일을 실제로 읽어 보고, 이 PC 사정(올리기 대기·잠금·아는 sha)과 함께 남김 · 학생 정보 없음 */
ipcMain.handle('syDiag',async(e,L,ex)=>{try{const t=ms=>ms?new Date(ms+9*3600e3).toISOString().slice(5,16).replace('T',' '):'-';const c=syCfg();let up=false;try{up=await nsUp()}catch(err){}
  for(const x of (L||[]).slice(0,6)){let nas='나스 안 닿음';if(up){try{const b=await nsRead(path.join(nsDir('branches'),String(x.id).replace(/[^\w-]/g,'')+'.json'));if(!b)nas='읽기 실패';else{const sha=blobSha(b).slice(0,8);try{const d=syDec(b);nas='나스 '+sha+' 판 '+(syRev(d)==null?'-':syRev(d))+' '+t((d._sync||{}).at)+' '+((d._sync||{}).by||'')}catch(err){nas='나스 '+sha+' 풀기 실패('+b.length+'바이트)'}}}catch(err){nas='읽기 오류 '+(err.code||err.message||'')}}
    const line=`${x.why==='오래 못 올림'?'오래 못 올림':'최신 못 받음'} ${x.id} · 이 PC ${t(x.at)} 판 ${x.rev==null?'-':x.rev} ${x.by||''} · 아는 ${x.known||'없음'}${x.pend?' · 올리기 대기':''}${x.held?' · 잠금 잡음':''}${x.ro?' · 못 고치는 지점':''} · 폰 ${t(x.ph)} · ${nas} · 역할 ${c.role||'-'}/${c.branch||'-'}${ex&&ex.edit?' · 수정 모드':''}${ex&&ex.err?' · 오류 '+String(ex.err).slice(0,60):''} v${ENG_VER}`;
    syLog(line);if(up)await nsLogPush(line)}return true}catch(err){return false}});
/* 4.32.0 나스에 쓴 뒤 다시 읽어 똑같은지 확인(같지 않으면 다시 씀 · 3번 해도 다르면 오류 → 올리기 대기로 남아 나중에 다시) — 나스 드라이브가 쓴 척만 하고 옛 파일을 남기던 일을 잡음 */
async function nsWrite(fp,buf){const t=fp+'.'+(syCfg().dev||'x').slice(0,8)+'.tmp';const want=blobSha(buf);
  for(let i=0;;i++){await nsT(fs.promises.writeFile(t,buf));await nsRen(t,fp);let got='';try{const b=await nsT(fs.promises.readFile(fp));got=blobSha(b)}catch(e){got='읽기 실패 '+(e&&e.code||'')}
    if(got===want)break;syLog('쓰기확인 다름',path.basename(fp),'시도',i+1,want.slice(0,8),'≠',String(got).slice(0,24));if(i>=2)throw new Error('나스에 제대로 쓰이지 않았어요('+path.basename(fp)+')');await new Promise(r=>setTimeout(r,400*(i+1)))}
  try{const st=await fs.promises.stat(fp);NS.st[path.basename(path.dirname(fp))+'/'+path.basename(fp)]={m:st.mtimeMs,s:st.size,sha:blobSha(buf)}}catch(e){}}
/* GitHub로 뒤에서 똑같이 올리기 (같은 파일은 마지막 것만) */
/* 4.10.0 GitHub 백업 사본은 끔(나스 중심 · PC마다 전체 사본과 30분 자동 백업이 있음) — Pages 빌드 줄이기 · 다시 켜려면 syCfg().ghMirror=true */
function nsMirror(sub,id,buf){if(!syCfg().ghMirror)return;NS.mq.set(sub+'/'+id,{sub,id,buf});nsMirrorRun()}
async function nsMirrorRun(){if(NS.mBusy)return;NS.mBusy=true;try{while(NS.mq.size){const [k,it]=NS.mq.entries().next().value;NS.mq.delete(k);
      try{if(!mob.ghOwner)await ghConnect();if(it.buf)await ghPut(`sync/${it.sub}/${it.id}.json`,it.buf,`${syCfg().name||'관리자'} · ${it.id} (나스)`);else{const u=`${syBase()}/${it.sub}/${it.id}.json`;const g=await gh('GET',u);if(g.status===200)await gh('DELETE',u,{message:'지우기 (나스)',sha:g.j.sha})}}catch(e){}}}finally{NS.mBusy=false}}
async function nsMetaGet(){try{const b=await nsRead(path.join(nsRoot(),'동기화','meta.json'));return b?JSON.parse(b.toString('utf8')):{}}catch(e){return {}}}
/* 처음 한 번(또는 나스를 다시 켤 때): GitHub 원본을 나스로 '전부' 옮김 → 그 뒤로 나스가 원본, GitHub는 뒤에서 받는 백업 사본(동기화 때 읽지 않음) */
/* 4.10.0 GitHub 사본은 더 이상 최신이 아니라서 거기서 옮겨 오지 않음(옛 GitHub → 나스 첫 옮기기는 이미 끝남) · 나스에 있는 파일은 절대 덮지 않음
   빈 나스면 각 PC가 평소처럼 [적용]·저장할 때 채워짐 → 여기선 '옮기기 끝' 표시만 */
async function nsSeed(){return !!(await nsUpRaw())}
function nsRevokedSoon(){if(Date.now()-NS.revAt<180000)return NS.rev;NS.revAt=Date.now();syRevoked().then(v=>{NS.rev=v}).catch(()=>{});return NS.rev}
async function nsPull(known,opt){const list=await nsList('branches');const out=[],restored=[]; /* 텅 빈 나스(옮길 것도 없던 새 저장소)는 빈 목록 — 화면은 '전부 사라짐'을 지우기로 받지 않음(3.87.1) */
  for(const f of list){if(known&&known[f.id]===f.sha)continue;const b=await nsRead(f.fp);if(!b)continue;let data=null,sha=blobSha(b);try{data=syDec(b)}catch(err){
      /* 4.32.12 깨진 나스 파일을 이 PC 사본으로 되살리는 건: 그 지점을 고칠 수 있는 PC만 · 같은 깨진 파일(같은 sha)이 10분 넘게 3번 넘게 보일 때만(나스 드라이브가 잠깐 덜 읽은 것·쓰는 중인 것으로 옛 사본을 덮지 않게) · 그 전엔 '못 풂'으로 두고 이 PC 것 그대로 */
      const cc=syCfg();const mayFix=cc.role==='owner'||(cc.role!=='viewer'&&cc.branch===f.id);const bd=(NS.bad=NS.bad||{});const k=bd[f.id];if(!k||k.sha!==sha)bd[f.id]={sha,first:Date.now(),n:1};else k.n++;const st=bd[f.id];
      if(!mayFix||st.n<3||Date.now()-st.first<(+process.env.YMT_BADMS||600e3)){syLog('나스 파일 못 풂(되살리기 보류)',f.id,sha.slice(0,8),b.length+'바이트',mayFix?st.n+'번째':'이 PC는 못 고치는 지점');out.push({id:f.id,sha,err:'풀지 못했어요(파일이 깨졌거나 아직 덜 읽힘)'});continue}
      delete bd[f.id];nsLogPush(`깨진 나스 파일 되살림 ${f.id} ${sha.slice(0,8)} ${b.length}바이트 → 이 PC 사본 v${ENG_VER}`);
      /* 깨진 나스 파일: 4.10.0 이 PC가 가진 그 지점 사본으로 되살림(GitHub 사본은 꺼서 최신이 아님) · 깨진 파일은 이 PC 백업 폴더에 */
      try{let db={branches:[]};try{db=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch(_){}const lb=(db.branches||[]).find(x=>x&&x.id===f.id);if(!lb)throw new Error('이 PC에 사본 없음');const g=syEnc(lb);data=syDec(g);try{fs.writeFileSync(path.join(BAK,`timetable_깨진나스파일_${f.id}_${stamp()}.bin`),b)}catch(_){}await nsWrite(f.fp,g);sha=blobSha(g);restored.push(f.id)}catch(e2){data=null}}
    syLog('나스에서 읽음',f.id,sha.slice(0,8),data?('판 '+(syRev(data)==null?'-':syRev(data))+' · '+((data._sync||{}).by||'')+' '+new Date(((data._sync||{}).at||0)+9*3600e3).toISOString().slice(5,16).replace('T',' ')):'못 풂','내가 아는',String((known||{})[f.id]||'없음').slice(0,8));
    out.push(data?{id:f.id,sha,data}:{id:f.id,sha,err:'풀지 못했어요(관리자 키가 다르거나 파일이 깨짐)'})}
  let locks=opt&&opt.noLocks?null:{};if(locks)for(const l of await nsList('locks')){try{const b=await nsRead(l.fp);if(b)locks[l.id]=Object.assign(JSON.parse(b.toString('utf8')),{sha:l.sha})}catch(e){}}
  return {ok:true,nas:true,present:list.map(f=>({id:f.id,sha:f.sha})),changed:out,locks,restored}}
/* 4.32.0 판 번호(_sync.rev): 올릴 때마다 나스 것보다 하나 큰 번호 · 내 자료가 딛고 선 번호(base)보다 나스가 앞서 있으면 sha가 같아 보여도 충돌(옛 자료로 새 자료를 덮지 않음) */
async function nsPush(items){const done={},conflicts=[],revs={};let werr='';
  for(const it of items){const fp=path.join(nsDir('branches'),it.id+'.json');const cur=await nsRead(fp);const sha=cur?blobSha(cur):undefined;let cd=null;if(cur){try{cd=syDec(cur)}catch(err){}}const nrev=syRev(cd);
    const ds=(it.data&&it.data._sync)||{};const base=ds.base!=null?+ds.base:(ds.rev!=null?+ds.rev:null); /* base 없는 자료 = 나스에서 받은 그대로의 판 */const stale=sha&&sha===it.sha&&nrev!=null&&base!=null&&nrev>base;
    if(sha&&(sha!==it.sha||stale)){if(!it.force){conflicts.push({id:it.id,by:(cd&&cd._sync||{}).by||'',at:(cd&&cd._sync||{}).at||0,sha,rev:stale?1:0});syLog('올리기 충돌',it.id,stale?'판 번호(나스 '+nrev+' > 내 바탕 '+base+')':'sha',String(sha).slice(0,8),'내가 아는',String(it.sha||'').slice(0,8));continue}
      try{if(cd)fs.writeFileSync(path.join(BAK,`timetable_충돌_상대본_${it.id}_${stamp()}.json`),JSON.stringify(cd),'utf8')}catch(err){}}
    let d2=it.data;if(d2&&d2._sync){const Rv=Math.max(+d2._sync.rev||0,(nrev||0)+1);const sy=Object.assign({},d2._sync,{rev:Rv});delete sy.base;d2=Object.assign({},d2,{_sync:sy});revs[it.id]=Rv}
    const b=syEnc(d2);try{await nsWrite(fp,b)}catch(err){werr=err.message;delete revs[it.id];syLog('올리기 실패',it.id,err.message);continue}done[it.id]=blobSha(b);nsMirror('branches',it.id,b);syLog('올림',it.id,'판',revs[it.id]||'-',it.force?'(덮어쓰기)':'',String(sha||'없음').slice(0,8),'→',done[it.id].slice(0,8),'곳',nsRoot());nsLogPush(`올림 ${it.id} 판 ${revs[it.id]||'-'}${it.force?' (덮어쓰기 · 나스에 있던 것: '+((cd&&cd._sync||{}).by||'?')+' 판 '+(nrev==null?'-':nrev)+')':''} ${String(sha||'없음').slice(0,8)}→${done[it.id].slice(0,8)} v${ENG_VER}`)}
  SY.last=Date.now();SY.err='';return {ok:conflicts.length===0&&!werr,conflicts,shas:done,revs,err:werr||undefined}}
/* 잠금: 없을 때만 만들기('wx') */
async function nsLock(id){const c=syCfg();const fp=path.join(nsDir('locks'),id+'.json');const body={by:c.name||(c.role==='owner'?'프로그램 관리자':'지점 관리자'),dev:c.dev,at:Date.now()};
  for(let k=0;k<2;k++){try{const h=await nsT(fs.promises.open(fp,'wx'));try{await h.writeFile(JSON.stringify(body))}finally{await h.close()}return {ok:true}}
    catch(e){if(e.code!=='EEXIST')throw e;const b=await nsRead(fp);let l=null;try{l=b&&JSON.parse(b.toString('utf8'))}catch(_){}
      if(l&&l.dev===c.dev)return {ok:true};if(l)return {ok:false,by:l.by,at:l.at};
      let st=null;try{st=await fs.promises.stat(fp)}catch(_){}if(st&&Date.now()-st.mtimeMs>15000){await fs.promises.unlink(fp).catch(()=>{});continue}return {ok:false,by:'다른 PC',at:Date.now()}}}return {ok:false,by:'다른 PC',at:Date.now()}}
async function nsUnlock(id,force){const c=syCfg();const fp=path.join(nsDir('locks'),id+'.json');const b=await nsRead(fp);if(!b)return true;let l={};try{l=JSON.parse(b.toString('utf8'))}catch(e){}
  if(l.dev&&l.dev!==c.dev&&!(force&&(c.role==='owner'||((c.role==='branch'||c.role==='staff')&&id===c.branch))))return false;await nsT(fs.promises.unlink(fp)).catch(e=>{if(e.code!=='ENOENT')throw e});return true}
/* 공유 자료: 짧은 잠금(.lk) 안에서 '판 번호 같을 때만' 쓰기 */
async function nsShLock(fp){const lk=fp+'.lk';for(let i=0;i<30;i++){try{const h=await nsT(fs.promises.open(lk,'wx'));await h.close();return lk}catch(e){if(e.code!=='EEXIST')throw e;try{const st=await fs.promises.stat(lk);if(Date.now()-st.mtimeMs>10000)await fs.promises.unlink(lk)}catch(_){}await new Promise(r=>setTimeout(r,100))}}throw new Error('공유 자료를 다른 PC가 쓰는 중이에요')}
/* 다른 PC에 나스 폴더 알려 주기: GitHub sync/nas.json(암호화) — 관리자 PC가 정하면 지점 PC가 받아서 씀 */
async function nsCfgShare(){try{const n=syCfg().nas;if(!n)return;await ghPut('sync/nas.json',syEnc({unc:n.unc||'',drv:n.drv||'',off:!!n.off,at:n.at||Date.now()}),'나스 폴더')}catch(e){}}
async function nsCfgFetch(force){if(!force&&Date.now()-NS.cfgAt<300000)return null;NS.cfgAt=Date.now();try{const o=syDec(await syRaw(`${syBase()}/nas.json`));const c=syCfg();const n=c.nas||{};if(o&&(o.at||0)>(n.at||0)){c.nas={unc:o.unc,drv:o.drv,off:!!o.off,at:o.at};NS.ok=null;NS.seeded=false;sySave()}return o||null}catch(e){return null}}
/* 드라이브 문자(Z:) → \\나스\공유 (PC마다 문자가 달라도 되게) */
function nsUNC(p){return new Promise(ok=>{const m=/^([A-Za-z]):[\\/]?(.*)$/.exec(p||'');if(!m||process.platform!=='win32')return ok('');require('child_process').execFile('net',['use'],{windowsHide:true,timeout:5000},(e,so)=>{if(e)return ok('');
  const L=String(so||'').split(/\r?\n/).find(l=>new RegExp('\\s'+m[1]+':\\s+\\\\\\\\','i').test(l));const r=L&&/(\\\\[^\s]+)/.exec(L);ok(r?path.join(r[1],m[2]||''):'')})})}
async function nsSetPath(p,off){const c=syCfg();if(!p&&!off){delete c.nas;sySave();NS.ok=null;return}const unc=p?await nsUNC(p):'';c.nas=Object.assign({},c.nas||{},p?{unc:unc||'',drv:p}:{},{off:!!off,at:Date.now()});delete c.nas.use;delete c.nas.seeded;NS.ok=null;NS.seeded=false;sySave();
  if(!off&&c.role==='owner'&&await nsUpRaw()){const mt=await nsMetaGet();delete mt._seeded;try{await nsWrite(path.join(nsRoot(),'동기화','meta.json'),Buffer.from(JSON.stringify(mt)))}catch(e){}}
  if(c.role==='owner')await nsCfgShare();if(!off)await nsUp()}
function nsInfo(){const n=syCfg().nas;return n?{path:n.drv||n.unc||'',unc:n.unc||'',use:n.use||'',off:!!n.off,ok:!!NS.ok,err:NS.ok?'':NS.err}:null}
/* 관리자 PC: 처음 한 번, 학원 나스의 기본 자리가 보이면 그걸로 */
async function nsAutoOwner(){const c=syCfg();if(c.nas||c.role!=='owner'||!c.on||process.platform!=='win32'||process.env.YMT_NONAS)return;
  for(const d of 'ZYXWVUTSRQPONMLKJIHGFED'){const p=`${d}:\\9. 강사쌤 폴더\\서성완T\\1. 프로그램`;try{await nsT(fs.promises.access(p),2000);await nsSetPath(p);return}catch(e){}}}
ipcMain.handle('nsSet',async(e,o)=>{const c=syCfg();if(c.role!=='owner')return {ok:false,err:'관리자 PC에서만 바꿀 수 있어요'};await nsSetPath(o&&o.path||'',!!(o&&o.off));return {ok:true,info:nsInfo()}});
ipcMain.handle('nsPick',async()=>{const r=await dialog.showOpenDialog(win,{title:'시간표 동기화에 쓸 나스 폴더 고르기 (그 안에 Y-MATH시간표 폴더를 만들어요)',properties:['openDirectory']});return r.canceled?null:r.filePaths[0]});
/* 3.87.2 길 고르기: 'nas'(나스) · 'gh'(아직 나스 안 씀 → 예전처럼 GitHub) · 'down'(나스가 원본인데 지금 안 열림 → GitHub로 가지 않음) */
async function nsGate(){if(await nsUp())return 'nas';return nsMode()?'down':'gh'}
const MV={at:0,st:'',busy:null};
const mvFile=()=>path.join(nsRoot(),'동기화','moved.json');
const mvInfo=()=>{const m=syCfg().moved;return m&&m.at?{on:!!m.on,at:+m.at,by:String(m.by||'')}:null};
function mvTell(){try{if(win&&!win.isDestroyed())win.webContents.send('mvState',mvInfo())}catch(e){}}
/* 나스의 잠금 기록 읽기: 파일이 바뀌었을 때만(시각 · 크기) 풀어 봄 · 이 PC가 아는 것보다 새 기록만 받아들임 · 못 읽으면(나스 끊김 · 파일 없음 · 쓰는 중) 지금 아는 대로 둠 */
function mvRefresh(force){const c=syCfg();if(!c.on||!syKey()||!nsRoot())return Promise.resolve();if(!force&&Date.now()-MV.at<3000)return Promise.resolve();if(MV.busy)return MV.busy;MV.at=Date.now();
  MV.busy=(async()=>{try{if(!(await nsUp()))return;let st;try{st=await nsT(fs.promises.stat(mvFile()),3000)}catch(e){return}
      const k=st.mtimeMs+':'+st.size;if(k===MV.st)return;let d;try{d=syDec(await nsT(fs.promises.readFile(mvFile()),3000))}catch(e){return}
      MV.st=k;if(!d||d.k!=='moved'||!(+d.at>0))return;const cur=c.moved||{};if(+d.at<=(+cur.at||0))return;
      c.moved={on:!!d.on,at:+d.at,by:String(d.by||'').slice(0,20)};sySave();syLog('Y-Work 옮김 잠금',d.on?'걸림':'풀림',c.moved.by,'v'+ENG_VER);mvTell()}catch(e){}finally{MV.busy=null}})();return MV.busy}
ipcMain.handle('mvSet',async(e,o)=>{const c=syCfg();if(!syReady()||c.role!=='owner')return {ok:false,err:'프로그램 관리자 PC에서만 할 수 있어요'};
  try{if(!nsRoot()||!(await nsUp()))return {ok:false,err:'나스에 연결되지 않아 다른 PC에 알릴 수 없어요 · 나스 폴더가 열리는지 봐 주세요'};
    await mvRefresh(true);const d={k:'moved',on:!!(o&&o.on),at:Math.max(Date.now(),(+(c.moved&&c.moved.at)||0)+1),by:String(c.name||'프로그램 관리자').slice(0,20)};
    await nsWrite(mvFile(),syEnc(d));c.moved={on:d.on,at:d.at,by:d.by};sySave();MV.st='';
    syLog('Y-Work 옮김 잠금',d.on?'걸었어요':'풀었어요',d.by,'v'+ENG_VER);nsLogPush(`Y-Work 옮김 잠금 ${d.on?'걸림':'풀림'} v${ENG_VER}`);mvTell();return {ok:true,moved:mvInfo()}}catch(err){return {ok:false,err:(err&&err.message)||String(err)}}});
const NSDOWN=()=>'나스에 연결되지 않아요'+(NS.err?' ('+NS.err+')':'')+' · 고친 건 이 PC에 두었다가 연결되면 올려요';
ipcMain.handle('syncPeek',async()=>{if(!syReady()||!(await nsUp()))return null;try{await mvRefresh()}catch(e){}try{const b=await nsList('branches');if(!b.length)return null;const l=await nsList('locks'),s=await nsList('shared');
  return {b:Object.fromEntries(b.map(x=>[x.id,x.sha])),l:l.map(x=>x.id+':'+x.sha).join(','),s:Object.fromEntries(s.map(x=>[x.id,x.sha]))}}catch(e){nsDown(e);return null}});
// 받기: 바뀐 지점만 내용까지
const LOCKC={}; // 잠금 파일 내용은 판 번호(sha)가 같으면 다시 받지 않음
ipcMain.handle('syncPull',async(e,known,opt)=>{try{await mvRefresh()}catch(_){}const r=await syncPullRaw(known,opt);try{((r&&r.changed)||[]).forEach(c=>{if(c&&c.data&&c.data._sync)delete c.data._sync.base})}catch(_){}return r}); /* 4.32.0 받은 자료엔 base(못 올린 표시)가 없어야 함 */
async function syncPullRaw(known,opt){if(!syReady())return {ok:false,err:'연동이 꺼져 있어요'};
  {const g=await nsGate();if(g==='nas'){try{if(!mob.ghOwner)ghConnect().catch(()=>{});if(nsRevokedSoon()){syWipe();return {ok:false,revoked:true,err:'프로그램 관리자가 이 PC의 연결을 끊었어요'}}nsCfgFetch();const r=await nsPull(known,opt);SY.last=Date.now();SY.err='';return r}catch(err){nsDown(err);if(nsMode()){SY.err=NSDOWN();return {ok:false,err:SY.err}}}}
    else if(g==='down'){nsCfgFetch();SY.err=NSDOWN();return {ok:false,err:SY.err}}}
  /* 4.31.1 나스 위치를 아직 모르는 PC(새로 연결·다시 설치)는 GitHub 옛 사본(나스로 옮긴 뒤로 안 바뀜)을 받지 않게:
     나스 위치를 바로 받아 와서 나스로 받고, 나스가 원본인데 이 PC가 못 닿으면 옛 사본 대신 '나스에 연결되지 않아요' */
  {if(!mob.ghOwner)try{await ghConnect()}catch(e){}const c0=syCfg();if((!c0.nas||!c0.nas.seeded)&&Date.now()-NS.cfgAt>60000)await nsCfgFetch(true);const n1=syCfg().nas;
    if(n1&&!n1.off){if(await nsUp()){try{if(nsRevokedSoon()){syWipe();return {ok:false,revoked:true,err:'프로그램 관리자가 이 PC의 연결을 끊었어요'}}const r=await nsPull(known,opt);SY.last=Date.now();SY.err='';return r}catch(err){nsDown(err)}}
      SY.err='나스에 연결되지 않아 받지 못했어요 · 이 PC에서 나스(Z:) 폴더가 열리는지 봐 주세요'+(NS.err?' ('+NS.err+')':'');return {ok:false,err:SY.err}}}
  try{if(!mob.ghOwner)await ghConnect();if(await syRevoked()){syWipe();return {ok:false,revoked:true,err:'프로그램 관리자가 이 PC의 연결을 끊었어요'}}const list=await syDir('branches');const out=[];
    for(const f of list){if(known&&known[f.id]===f.sha)continue;try{out.push({id:f.id,sha:f.sha,data:syDec(await syRaw(`${syBase()}/branches/${f.id}.json`))})}catch(err){out.push({id:f.id,sha:f.sha,err:'풀지 못했어요(관리자 키가 다름)'})}}
    let locks=opt&&opt.noLocks?null:{};if(locks)try{for(const l of await syDir('locks')){try{const hit=LOCKC[l.id];if(hit&&hit.sha===l.sha){locks[l.id]=hit;continue}locks[l.id]=LOCKC[l.id]=Object.assign(JSON.parse((await syRaw(`${syBase()}/locks/${l.id}.json`)).toString('utf8')),{sha:l.sha})}catch(err){}}}catch(err){}
    SY.last=Date.now();SY.err='';return {ok:true,present:list.map(f=>({id:f.id,sha:f.sha})),changed:out,locks}}
  catch(err){SY.err=err.message;return {ok:false,err:err.message}}}
// 올리기: [{id,data,sha}] — sha가 다르면(누가 먼저 올림) 서버 것을 백업해 두고 덮어씀
ipcMain.handle('syncPush',async(e,items)=>{if(!syReady())return {ok:false,err:'연동이 꺼져 있어요'};const done={},conflicts=[];
  {const g=await nsGate();if(g==='nas'){try{return await nsPush(items)}catch(err){nsDown(err);if(nsMode())return {ok:false,err:NSDOWN(),shas:{},conflicts:[]}}}else if(g==='down')return {ok:false,err:NSDOWN(),shas:{},conflicts:[]}}
  try{if(!mob.ghOwner)await ghConnect();
    for(const it of items){const u=`${syBase()}/branches/${it.id}.json`;const cur=await gh('GET',u);let sha=cur.status===200?cur.j.sha:undefined;
      if(sha&&sha!==it.sha){if(!it.force){let by='',at=0;try{const d=syDec(await syRaw(u));by=(d._sync||{}).by||'';at=(d._sync||{}).at||0}catch(err){}conflicts.push({id:it.id,by,at,sha});continue}
        try{fs.writeFileSync(path.join(BAK,`timetable_충돌_상대본_${it.id}_${stamp()}.json`),JSON.stringify(syDec(await syRaw(u))),'utf8')}catch(err){}}
      let d2=it.data;if(d2&&d2._sync&&d2._sync.base!=null){const sy=Object.assign({},d2._sync);delete sy.base;d2=Object.assign({},d2,{_sync:sy})}
      const p=await gh('PUT',u,{message:`${syCfg().name||'관리자'} · ${(it.data&&it.data.name)||it.id}`,content:syEnc(d2).toString('base64'),...(sha?{sha}:{})});
      if(p.status!==200&&p.status!==201)throw new Error(ghErr(p,it.id));done[it.id]=p.j.content.sha}
    SY.last=Date.now();SY.err='';return {ok:conflicts.length===0,conflicts,shas:done}}catch(err){SY.err=err.message;return {ok:false,err:err.message,shas:done,conflicts}}});
/* 공유 자료(학교 정보 등): sync/shared/<name>.json — 지점 상관없이 모두 같은 파일 · 관리자 키로 암호화 · 고칠 수 있는 PC 모두 씀
   잠금 없음: 받아서 항목마다 at(마지막 고친 시각)으로 합친 뒤 sha와 함께 올림 · sha가 다르면(누가 먼저 올림) 다시 받아서 합쳐 올림(syncShared에서 반복) */
ipcMain.handle('sharedPull',async(e,name,known)=>{if(!syReady())return {ok:false,err:'연동이 꺼져 있어요'};const u=`${syBase()}/shared/${String(name).replace(/[^a-z0-9_-]/gi,'')}.json`;
  {const g=await nsGate();if(g==='down')return {ok:false,err:NSDOWN()};if(g==='nas'){try{const fp=path.join(nsDir('shared'),String(name).replace(/[^a-z0-9_-]/gi,'')+'.json');const b=await nsRead(fp);if(!b)return {ok:true,none:true,sha:'',data:null};const sha=blobSha(b);if(known&&known===sha)return {ok:true,same:true,sha,data:null};let d;try{d=syDec(b)}catch(e){/* 4.17.2 나스 파일이 안 풀리면(쓰는 도중에 읽었거나 깨짐) 예전엔 GitHub 사본(4.10부터 안 올려서 옛것)으로 나스를 덮어 그 뒤 기록이 사라졌음 → 조금 뒤 다시 읽고, 그래도 안 되면 덮지 않고 이번엔 건너뜀(이 PC 것은 그대로) */
          await new Promise(r=>setTimeout(r,900));const b2=await nsRead(fp);try{d=syDec(b2);return {ok:true,sha:blobSha(b2),data:d}}catch(e2){try{fs.writeFileSync(path.join(BAK,`shared_깨진나스파일_${path.basename(fp,'.json')}_${stamp()}.bin`),b2||b)}catch(_){}return {ok:false,err:'나스의 공유 자료 파일을 읽지 못했어요 · 잠시 뒤 다시 받아요'}}}return {ok:true,sha,data:d}}catch(err){nsDown(err);if(nsMode())return {ok:false,err:NSDOWN()}}}}
  try{if(!mob.ghOwner)await ghConnect();const g=await gh('GET',u);if(g.status===404)return {ok:true,none:true,sha:'',data:null};if(g.status!==200)throw new Error(ghErr(g,name));
    if(known&&known===g.j.sha)return {ok:true,same:true,sha:g.j.sha,data:null};return {ok:true,sha:g.j.sha,data:syDec(Buffer.from(String(g.j.content).replace(/\n/g,''),'base64'))}}catch(err){return {ok:false,err:err.message}}});
ipcMain.handle('sharedPush',async(e,name,data,sha)=>{if(!syReady())return {ok:false,err:'연동이 꺼져 있어요'};const u=`${syBase()}/shared/${String(name).replace(/[^a-z0-9_-]/gi,'')}.json`;
  {const g=await nsGate();if(g==='down')return {ok:false,err:NSDOWN()};}
  if(NS.ok&&NS.seeded){let lk='';try{const nm=String(name).replace(/[^a-z0-9_-]/gi,''),fp=path.join(nsDir('shared'),nm+'.json');lk=await nsShLock(fp);const cur=await nsRead(fp);const cs=cur?blobSha(cur):'';
      if((cs||'')!==(sha||'')){let bad=false;if(cur){try{syDec(cur)}catch(_){bad=true}}if(!bad)return {ok:false,conflict:true};/* 4.17.2 나스 파일이 깨져 안 풀리면 충돌로 막지 않고 이 PC가 가진 것으로 새로 씀(깨진 파일은 백업) */try{fs.writeFileSync(path.join(BAK,`shared_깨진나스파일_${nm}_${stamp()}.bin`),cur)}catch(_){}}const b=syEnc(data);await nsWrite(fp,b);nsMirror('shared',nm,b);return {ok:true,sha:blobSha(b)}}catch(err){nsDown(err);if(nsMode())return {ok:false,err:NSDOWN()}}finally{if(lk)fs.promises.unlink(lk).catch(()=>{})}}
  try{if(!mob.ghOwner)await ghConnect();const p=await gh('PUT',u,{message:`${syCfg().name||'관리자'} · ${name}`,content:syEnc(data).toString('base64'),...(sha?{sha}:{})});
    if(p.status===409||p.status===422)return {ok:false,conflict:true};if(p.status!==200&&p.status!==201)throw new Error(ghErr(p,name));return {ok:true,sha:p.j.content.sha}}catch(err){return {ok:false,err:err.message}}});
ipcMain.handle('syncDelete',async(e,ids)=>{{const g=await nsGate();if(g==='down')return {ok:false,err:NSDOWN()};if(g==='nas')for(const id of ids)for(const sub of ['branches','locks'])await fs.promises.unlink(path.join(nsDir(sub),id+'.json')).catch(()=>{})}try{for(const id of ids){for(const sub of ['branches','locks']){const u=`${syBase()}/${sub}/${id}.json`;const g=await gh('GET',u);if(g.status===200)await gh('DELETE',u,{message:'지점 삭제',sha:g.j.sha})}}return {ok:true}}catch(err){return {ok:false,err:err.message}}});
// 잠금
ipcMain.handle('syncLock',async(e,id)=>{if(!syReady())return {ok:true,off:true};const c=syCfg();const u=`${syBase()}/locks/${id}.json`;
  {const g=await nsGate();if(g==='nas'){try{return await nsLock(id)}catch(err){nsDown(err);if(nsMode())return {ok:false,offline:true,err:NSDOWN()}}}else if(g==='down')return {ok:false,offline:true,err:NSDOWN()}}
  try{if(!mob.ghOwner)await ghConnect();const g=await gh('GET',u);
    if(g.status===200){const l=JSON.parse(Buffer.from(g.j.content,'base64').toString('utf8'));if(l.dev===c.dev)return {ok:true};return {ok:false,by:l.by,at:l.at}}
    const body={by:c.name||(c.role==='owner'?'프로그램 관리자':'지점 관리자'),dev:c.dev,at:Date.now()};
    const p=await gh('PUT',u,{message:'잠금 '+body.by,content:Buffer.from(JSON.stringify(body)).toString('base64')});
    if(p.status===201||p.status===200)return {ok:true};const g2=await gh('GET',u);if(g2.status===200){const l=JSON.parse(Buffer.from(g2.j.content,'base64').toString('utf8'));return {ok:false,by:l.by,at:l.at}}
    return {ok:false,err:ghErr(p)}}catch(err){return {ok:false,offline:true,err:err.message}}});
ipcMain.handle('syncUnlock',async(e,ids,force)=>{const c=syCfg();const res={};
  if(syReady()){const g=await nsGate();if(g==='nas'){try{for(const id of ids)res[id]=await nsUnlock(id,force);return res}catch(err){nsDown(err);if(nsMode()){ids.forEach(id=>res[id]=false);return res}}}else if(g==='down'){ids.forEach(id=>res[id]=false);return res}}
  for(const id of ids){try{const u=`${syBase()}/locks/${id}.json`;const g=await gh('GET',u);if(g.status!==200){res[id]=true;continue}
    const l=JSON.parse(Buffer.from(g.j.content,'base64').toString('utf8'));if(l.dev!==c.dev&&!(force&&(c.role==='owner'||((c.role==='branch'||c.role==='staff')&&id===c.branch)))){res[id]=false;continue} /* 강제 풀기: 관리자 PC는 모든 지점, 지점장·행정 PC는 자기 지점만 */
    const d=await gh('DELETE',u,{message:'잠금 풀기',sha:g.j.sha});res[id]=d.status===200}catch(err){res[id]=false}}return res});
// 켜기(원장님) / 코드로 연결(지점 관리자) / 코드 만들기 / 끊기
ipcMain.handle('syncInfo',()=>syInfo());
ipcMain.handle('syncEnable',async(e,o)=>{const c=syCfg();if(!ghToken()||!mob.ghRepo)return {ok:false,err:'먼저 [폰으로 보기 → 인터넷(GitHub)으로 올리기]를 연결해 주세요'};
  try{await ghConnect()}catch(err){return {ok:false,err:err.message}}
  if(!syKey())sySetKey(crypto.randomBytes(32).toString('base64'));c.on=true;c.role='owner';try{updEnsureKeys()}catch(err){}c.name=String(o&&o.name||c.name||'부원장').slice(0,20);c.dev=c.dev||crypto.randomBytes(6).toString('hex');sySave();await tokenPublish();return {ok:true,info:syInfo()}});
ipcMain.handle('syncCode',(e,branchId,opt)=>{const c=syCfg();if(c.role!=='owner'||!syReady())return null;
  try{updEnsureKeys()}catch(err){}const o={v:1,o:mob.ghOwner,r:mob.ghRepo,t:ghToken(),k:syKey().toString('base64'),p:mob.pin||'',b:branchId||'*',u:c.pub||''};const vw=!!(opt&&opt.viewer);if(vw){o.b='*';o.vw=1} /* 열람 전용: 전 지점 열쇠는 주되 서명 키는 안 줌 */
  if(opt&&opt.staff){if(!branchId||branchId==='*')return null;o.st={n:String(opt.staff).slice(0,20)}} // 행정 선생님 PC: 소속 지점만 · 학생 관리 위주
  if(!vw&&(!branchId||branchId==='*')){try{const pk=updPriv();if(pk)o.s=pk.export({type:'pkcs8',format:'pem'})}catch(err){}}return 'YMT1.'+Buffer.from(JSON.stringify(o)).toString('base64url')});
ipcMain.handle('syncJoin',async(e,code,name)=>{let o;try{o=JSON.parse(Buffer.from(String(code).trim().replace(/^YMT1\./,''),'base64url').toString('utf8'));if(!o.t||!o.k||!o.r)throw 0}catch(err){return {ok:false,err:'코드가 올바르지 않아요 · 프로그램 관리자에게 받은 코드를 통째로 붙여넣어 주세요'}}
  const c=syCfg();ghSetToken(o.t);mob.ghRepo=o.r;mob.ghOwner=o.o;if(o.p)mob.pin=o.p;mob.ghOn=true;sySetKey(o.k);c.on=true;if(o.u)c.pub=o.u;if(o.s&&o.b==='*'&&!o.vw){try{if(safeStorage.isEncryptionAvailable()){c.signEnc=safeStorage.encryptString(o.s).toString('base64');delete c.signPlain}else c.signPlain=o.s}catch(err){}}c.role=o.vw?'viewer':o.b==='*'?'owner':o.st?'staff':'branch';if(o.vw){delete c.signEnc;delete c.signPlain}c.branch=o.b==='*'?'':o.b;c.name=String(name||'').slice(0,20)||(o.st&&o.st.n?o.st.n+' 행정':'')||(c.role==='owner'||c.role==='viewer'?'원장님':'지점 관리자');c.dev=crypto.randomBytes(6).toString('hex');delete c.beat;delete c.moved;MV.st='';MV.at=0;sySave();
  try{await ghConnect()}catch(err){return {ok:false,err:err.message}}try{await nsCfgFetch(true)}catch(e){} /* 4.31.1 연결하자마자 나스 위치부터 받아서 처음 받기도 나스에서 */return {ok:true,info:syInfo()}});
/* 이 PC에서 로그아웃(지점·행정 PC): 내 잠금 풀고 연결된 PC 목록에서 빠진 뒤 열쇠·키·에듀OK 계정을 지움 · data면 시간표·기록·백업까지 → 다시 시작하면 처음 화면 */
ipcMain.handle('syncLogout',async(e,o)=>{const c=syCfg();if(c.on&&c.role==='owner')return {ok:false,err:'관리자 PC는 여기서 로그아웃할 수 없어요'};
  try{if(syReady()){if(!mob.ghOwner)await ghConnect();let ids=[];try{ids=(JSON.parse(fs.readFileSync(FILE,'utf8')).branches||[]).map(b=>b.id)}catch(err){}
    for(const id of ids){try{const u=`${syBase()}/locks/${id}.json`;const g=await gh('GET',u);if(g.status===200){const l=JSON.parse(Buffer.from(g.j.content,'base64').toString('utf8'));if(l.dev===c.dev)await gh('DELETE',u,{message:'잠금 풀기(로그아웃)',sha:g.j.sha})}}catch(err){}}
    try{const u=`${syBase()}/devices/${c.dev}.json`;const g=await gh('GET',u);if(g.status===200)await gh('DELETE',u,{message:'PC 로그아웃',sha:g.j.sha})}catch(err){}}}catch(err){}
  syWipe();delete c.revoked;mob.pin='';try{fs.writeFileSync(MOB,JSON.stringify(mob),'utf8')}catch(err){}try{fs.rmSync(EOKF,{force:true})}catch(err){}
  if(o&&o.data){for(const f of [FILE,HISTF,DRAFT,path.join(DATA,'eok_log.txt')])try{fs.rmSync(f,{force:true})}catch(err){}try{fs.rmSync(BAK,{recursive:true,force:true})}catch(err){}}
  setTimeout(()=>{app.relaunch();app.exit(0)},300);return {ok:true}});
ipcMain.handle('syncOff',()=>{const c=syCfg();c.on=false;sySave();return syInfo()});
ipcMain.handle('syncName',(e,n)=>{syCfg().name=String(n||'').slice(0,20);sySave();return syInfo()});
/* 연결된 PC 목록·원격 끊기: 각 PC가 sync/devices/<dev>.json(관리자 키 암호화)에 이름·역할·지점·버전·날짜를 남김 (바뀔 때·하루 한 번만 씀)
   관리자가 [연결 끊기] → sync/revoke.json에 그 PC 표시 → 그 PC는 다음 동기화 때 연동을 끄고 키를 지움 (시간표 파일은 그 PC에 남음) */
async function syRevoked(){try{const c0=syCfg();if(await nsUpRaw()){const b=await nsRead(path.join(nsRoot(),'동기화','revoke.json')).catch(()=>null);if(b){try{const o=syDec(b);if(o&&o[c0.dev])return true}catch(e){}}}}catch(e){}try{const r=await fetch(API()+`/repos/${mob.ghOwner}/${mob.ghRepo}/contents/sync/revoke.json?t=${Date.now()}`,{headers:{'Authorization':'Bearer '+ghToken(),'Accept':'application/vnd.github.raw+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'ymath-timetable'}});
  if(!r.ok)return false;const o=syDec(Buffer.from(await r.arrayBuffer()));const c=syCfg();return !!(o&&o[c.dev])}catch(e){return false}}
function syWipe(){const c=syCfg();c.on=false;['keyEnc','keyPlain','signEnc','signPlain','admPw','beat','home'].forEach(k=>delete c[k]);c.revoked=Date.now();delete mob.ghTok;delete mob.ghTokPlain;mob.ghOn=false;mob.rq={};sySave()}
/* 4.31.3 폰 시간표와 이 PC 비교: 올라가 있는 view.json의 지점별 적용 시각(평문 sa)과 이 PC 자료의 적용 시각 → 화면이 '폰이 옛것'·'이 PC가 옛것' 띠를 띄움 */
const VC={at:0,r:null};
ipcMain.handle('viewCheck',async(e,force)=>{if(!mob.ghOn||!ghToken()||!mob.ghRepo)return null;if(!force&&VC.r&&Date.now()-VC.at<240000)return VC.r;VC.at=Date.now();
  try{if(!mob.ghOwner)await ghConnect(); /* 4.31.4 연결 확인은 처음 한 번만 → 비교 한 번에 GitHub 읽기 1번 */const R=`/repos/${mob.ghOwner}/${mob.ghRepo}`;const cur=await gh('GET',`${R}/contents/view.json?t=${Date.now()}`);if(cur.status!==200||!cur.j||!cur.j.content)return (VC.r=null);
    const j=JSON.parse(Buffer.from(String(cur.j.content).replace(/\n/g,''),'base64').toString('utf8'));let db={branches:[]};try{db=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch(err){}
    const loc={};(db.branches||[]).forEach(b=>{loc[b.id]=(b._sync&&b._sync.at)||0});VC.r={remote:j.sa||{},local:loc,fmt:+j.fmt||0,myFmt:VIEW_FMT,can:!isRO()&&!appStale(),at:Date.now()};return VC.r}catch(err){return (VC.r=null)}});
ipcMain.handle('syncBeat',async(e,ver,ex)=>{const c=syCfg();if(!syReady())return false;const d={name:c.name||'',role:c.role||'owner',branch:c.branch||'',ver:String(ver||''),day:new Date().toISOString().slice(0,10),...(appStale()?{stale:1}:{}),...(ex&&ex.lag?{lag:String(ex.lag).slice(0,60)}:{})};const sig=JSON.stringify(d);
  if(c.beat===sig)return false;
  /* 4.10.0 PC 확인 쪽지: 기본은 나스(동기화\devices · GitHub 빌드 없음) · 설정에서 GitHub로 고를 수 있음(c.beatGh) */
  if(!c.beatGh&&nsMode()){try{if(!(await nsUpRaw())){if(!d.lag)return false;throw 0} /* 4.31.3 나스가 안 닿는데 '최신 못 받음'이면 GitHub로라도 알림(관리자 PC 목록은 둘 다 읽음) */const d0=nsDir('devices');await nsT(fs.promises.mkdir(d0,{recursive:true}));await nsWrite(path.join(d0,c.dev+'.json'),syEnc(d));c.beat=sig;sySave();return true}catch(err){if(!d.lag)return false}}
  try{if(!mob.ghOwner)await ghConnect();await ghPut(`sync/devices/${c.dev}.json`,syEnc(d),'PC 확인 · '+(c.name||''));c.beat=sig;sySave();return true}catch(err){return false}});
ipcMain.handle('syncBeatWhere',(e,gh)=>{const c=syCfg();if(gh!==undefined){c.beatGh=!!gh;delete c.beat;sySave()}return {gh:!!c.beatGh}});
ipcMain.handle('syncDevices',async()=>{const c=syCfg();if(!syReady()||c.role!=='owner')return {ok:false,list:[]};
  /* 4.10.0 나스(기본)와 GitHub(예전·GitHub로 고른 PC) 둘 다 읽어서 PC마다 날짜가 더 늦은 쪽 */
  const M={};const put=(dev,o,src)=>{if(!o)return;const cur=M[dev];if(!cur||String(o.day||'')>String(cur.day||''))M[dev]=Object.assign(o,{dev,me:dev===c.dev,src})};
  try{if(await nsUpRaw()){let L=[];try{L=await nsList('devices')}catch(e){}for(const f of L){try{put(f.id,syDec(await nsRead(f.fp)),'nas')}catch(e){}}}}catch(e){}
  try{if(!mob.ghOwner)await ghConnect();for(const f of await syDir('devices')){try{put(f.id,syDec(await syRaw(`${syBase()}/devices/${f.id}.json`)),'gh')}catch(err){}}}catch(err){if(!Object.keys(M).length)return {ok:false,err:err.message,list:[]}}
  return {ok:true,list:Object.values(M)}});
ipcMain.handle('syncRevoke',async(e,dev)=>{const c=syCfg();if(!syReady()||c.role!=='owner'||!dev||dev===c.dev)return {ok:false,err:'끊을 수 없어요'};
  try{if(!mob.ghOwner)await ghConnect();let o={};try{o=syDec(await syRaw(`${syBase()}/revoke.json`))||{}}catch(err){}o[dev]=Date.now();
    /* 4.10.0 나스에도 적고 그 PC 쪽지도 지움(나스 중심) · GitHub에도 남겨 둠(드묾 · 예전 판 PC도 알아듣게) */
    try{if(await nsUpRaw()){let n={};try{n=syDec(await nsRead(path.join(nsRoot(),'동기화','revoke.json')))||{}}catch(e){}n[dev]=Date.now();await nsWrite(path.join(nsRoot(),'동기화','revoke.json'),syEnc(n));try{await fs.promises.unlink(path.join(nsDir('devices'),dev+'.json'))}catch(e){}}}catch(e){}
    await ghPut('sync/revoke.json',syEnc(o),'PC 연결 끊기');const u=`${syBase()}/devices/${dev}.json`;const g=await gh('GET',u);if(g.status===200)await gh('DELETE',u,{message:'PC 연결 끊기',sha:g.j.sha});return {ok:true}}catch(err){return {ok:false,err:err.message}}});
/* 관리자 잠금: 프로그램 관리자 PC를 평소엔 '내 지점 모드'로 — 비밀번호를 넣어야 관리자 기능이 열림 (화면 잠금 · 업데이트 보내기는 계속) */
const ADMF={n:0,until:0};
const admHash=(pw,salt)=>crypto.pbkdf2Sync(Buffer.from(String(pw),'utf8'),salt,200000,32,'sha256');
function admOk(pw){const c=syCfg();if(!c.admPw||!c.admPw.h)return true;const h=admHash(pw,Buffer.from(c.admPw.s,'base64'));return crypto.timingSafeEqual(h,Buffer.from(c.admPw.h,'base64'))}
ipcMain.handle('admCheck',(e,pw)=>{if(Date.now()<ADMF.until)return {ok:false,wait:Math.ceil((ADMF.until-Date.now())/1000)};
  if(admOk(pw)){ADMF.n=0;return {ok:true}}ADMF.n++;if(ADMF.n>=5){ADMF.n=0;ADMF.until=Date.now()+30000}return {ok:false}});
ipcMain.handle('admSet',(e,o)=>{const c=syCfg();if(c.role!=='owner')return {ok:false,err:'프로그램 관리자 PC에서만 정할 수 있어요'};
  if((o.pw!==undefined||o.clear)&&c.admPw&&c.admPw.h&&!admOk(o.old||''))return {ok:false,err:'지금 비밀번호가 맞지 않아요'};
  if(o.home!==undefined)c.home=String(o.home||'');
  if(o.clear)delete c.admPw;else if(o.pw!==undefined){const pw=String(o.pw);if(pw.length<4)return {ok:false,err:'비밀번호는 4자리 이상으로 정해 주세요'};const s=crypto.randomBytes(16);c.admPw={s:s.toString('base64'),h:admHash(pw,s).toString('base64')}}
  sySave();return {ok:true,info:syInfo()}});

/* ================= 선생님 보강 요청 (브라우저 시간표 → GitHub 이슈) =================
   선생님 브라우저는 '요청 남기기'만 되는 키(Issues 권한만)로 저장소에 이슈를 만듦. 내용(지점·칸·이름)은 요청 키(k, 32바이트)로 AES-GCM 암호화.
   요청 키·이슈 키는 선생님용 번호로 잠긴 view.json 안에만 들어감. 프로그램 관리자 PC가 sync/req.json(관리자 키 암호화)에 올려 두면 지점 PC도 받아 씀.
   지점 관리자(자기 지점)·프로그램 관리자(모든 지점)가 [승인]하면 빈 칸 메모로 들어가고 이슈는 닫힘. */
const API=()=>process.env.YMT_GH_API||'https://api.github.com';
function rqCfg(){return mob.rq||(mob.rq={})}
function rqTok(){const r=rqCfg();try{if(r.tokEnc&&safeStorage.isEncryptionAvailable())return safeStorage.decryptString(Buffer.from(r.tokEnc,'base64'));return r.tokPlain||''}catch(e){return ''}}
function rqSetTok(t){const r=rqCfg();if(safeStorage.isEncryptionAvailable()){r.tokEnc=safeStorage.encryptString(t).toString('base64');delete r.tokPlain}else{r.tokPlain=t;delete r.tokEnc}}
const rqOn=()=>{const r=rqCfg();return !!(r.on&&r.k&&rqTok())};
function rqView(){return rqOn()&&mob.ghOwner&&mob.ghRepo?{t:rqTok(),k:rqCfg().k,o:mob.ghOwner,r:mob.ghRepo}:null}
let rqFetched=0;
/* sync/req.json = 관리자 PC들끼리·지점 PC와 나누는 공유 설정 (요청 키·선생님용 번호) — 각 항목은 더 나중에 바꾼 쪽(at)이 이김 → 관리자 PC가 여러 대여도·인수인계해도 그대로 */
async function rqRefresh(force){const c=syCfg();if(!c.on||!syKey()||!mob.ghOwner||!mob.ghRepo)return;if(!force&&Date.now()-rqFetched<600000)return;rqFetched=Date.now();
  try{const r=await fetch(API()+`/repos/${mob.ghOwner}/${mob.ghRepo}/contents/sync/req.json?t=${Date.now()}`,{headers:{'Accept':'application/vnd.github.raw+json','User-Agent':'ymath-timetable',...(ghToken()?{'Authorization':'Bearer '+ghToken()}:{})}});
    if(r.status===404){if(c.role!=='owner'&&mob.rq&&mob.rq.on){mob.rq={};sySave()}return}if(!r.ok)return;
    const o=syDec(Buffer.from(await r.arrayBuffer()));const rq=rqCfg();const before=JSON.stringify([rq.on,rq.k,rqTok(),mob.pin]);
    if((o.at||0)>(rq.at||0)||(c.role!=='owner'&&!rq.at)){rq.on=!!o.on;rq.k=o.k||'';rq.ko=Array.isArray(o.ko)?o.ko.slice(0,5):[];rq.at=o.at||0;if(o.t)rqSetTok(o.t);else{delete rq.tokEnc;delete rq.tokPlain}}
    if(o.pin&&(o.pinAt||0)>(mob.pinAt||0)){mob.pin=o.pin;mob.pinAt=o.pinAt}
    let obCh=false;if(o.ob&&(o.ob.at||0)>((mob.ob||{}).at||0)){mob.ob={url:String(o.ob.url||''),any:String(o.ob.any||''),at:o.ob.at||0};if(o.ob.key)obSetKey(String(o.ob.key));else{delete mob.ob.keyEnc;delete mob.ob.keyPlain}obCh=true} /* 4.24.0 온라인 상담 수신함 */
    if(obCh||JSON.stringify([rq.on,rq.k,rqTok(),mob.pin])!==before)sySave()}catch(e){}}
async function rqPublish(){const c=syCfg();if(!c.on||c.role!=='owner'||!syKey()||!ghToken())return;const r=rqCfg();
  try{if(!mob.ghOwner)await ghConnect();await ghPut('sync/req.json',syEnc({on:!!r.on,t:rqTok(),k:r.k||'',ko:(r.ko||[]).slice(0,5),at:r.at||0,pin:mob.pin||'',pinAt:mob.pinAt||0,...(mob.ob&&mob.ob.at?{ob:{url:mob.ob.url||'',key:obKey(),any:mob.ob.any||'',at:mob.ob.at}}:{})}),'공유 설정')}catch(e){}}
async function rqApi(method,url,body){const r=await fetch(API()+url,{method,headers:{'Authorization':'Bearer '+rqTok(),'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'ymath-timetable',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  try{const ex=r.headers.get('github-authentication-token-expiration');if(ex){const t=Date.parse(ex.replace(' UTC','Z').replace(' ','T'));if(t&&rqCfg().exp!==t){rqCfg().exp=t;sySave()}}}catch(e){}
  let j=null;try{j=await r.json()}catch(e){}return {status:r.status,j}}
function rqErr(r){if(r.status===401)return '요청 키가 맞지 않거나 기한이 지났어요';if(r.status===403)return '요청 키에 Issues 권한이 없어요 (Issues: Read and write)';if(r.status===404)return '저장소를 찾지 못했어요 · 요청 키의 저장소 선택을 확인해 주세요';if(r.status===410)return '저장소의 Issues 기능이 꺼져 있어요 · 저장소 Settings → General → Features → Issues 체크';return `GitHub 오류 ${r.status}: ${(r.j&&r.j.message)||''}`}
/* 4.06.0 요청 키 새로 만들기: 지금 키(k)로 먼저 풀고, 안 되면 예전 키(ko · 최근 5개)로 — 바꾸기 전에 올라온 요청도 PC는 계속 읽음 */
function rqDec(body){const j=JSON.parse(body);const iv=Buffer.from(j.iv,'base64'),all=Buffer.from(j.ct,'base64');const r=rqCfg();let last;
  for(const k of [r.k,...(r.ko||[])].filter(Boolean)){try{const d=crypto.createDecipheriv('aes-256-gcm',Buffer.from(k,'base64'),iv);d.setAuthTag(all.subarray(all.length-16));return JSON.parse(Buffer.concat([d.update(all.subarray(0,all.length-16)),d.final()]).toString('utf8'))}catch(e){last=e}}throw last||new Error('no key')}
function rqInfo(){const r=rqCfg(),c=syCfg();return {kAt:r.kAt||0,on:!!r.on,hasTok:!!rqTok(),ready:rqOn(),exp:r.exp||0,owner:!c.on||c.role==='owner',err:RQ.err||''}}
const RQ={err:''};
ipcMain.handle('rqInfo',async()=>{await rqRefresh();return rqInfo()});
ipcMain.handle('rqSet',async(e,o)=>{const c=syCfg();if(c.on&&c.role!=='owner')return Object.assign(rqInfo(),{err:'프로그램 관리자 PC에서만 바꿀 수 있어요'});const r=rqCfg();
  await rqRefresh(true);const old=rqTok();if(o.token)rqSetTok(String(o.token).trim());if(o.rotate&&r.k){r.ko=[r.k,...(r.ko||[])].slice(0,5);r.k=crypto.randomBytes(32).toString('base64');r.kAt=Date.now()}if(!r.k)r.k=crypto.randomBytes(32).toString('base64');r.on=!!o.on;r.at=Date.now();RQ.err='';
  if(r.on){if(!rqTok()){r.on=false;RQ.err='요청 키를 넣어 주세요'}
    else{try{if(!mob.ghOwner)await ghConnect();const t=await rqApi('GET',`/repos/${mob.ghOwner}/${mob.ghRepo}/issues?per_page=1`);if(t.status!==200){RQ.err=rqErr(t);r.on=false;if(o.token){if(old)rqSetTok(old);else{delete r.tokEnc;delete r.tokPlain}}}}catch(err){RQ.err=err.message;r.on=false}}}
  sySave();await rqPublish();if(mob.ghOn)await publishGh();return rqInfo()});
/* 관리자 폰 요청: 서명(HMAC · b.own.ak)이 맞아야 x.ops를 믿음 · 아니면 adBad(받은 PC가 닫기만) */
/* 4.06.0 H1: 지점 공개키로 잠근 내용(sx) 풀기 — 그 지점 개인키(b.lvk.prv)는 지점 자료에 있어서 그 지점 PC·관리자 PC만 가짐 */
async function sxOpen(x,db){try{const b=(db.branches||[]).find(i=>i.id===x.br);const pr=b&&b.lvk&&b.lvk.prv;if(!pr||!x.sx||!x.sx.epk)throw 0;const S=crypto.webcrypto.subtle;
  const k=await S.importKey('jwk',{kty:'EC',crv:'P-256',x:pr.x,y:pr.y,d:pr.d},{name:'ECDH',namedCurve:'P-256'},false,['deriveKey']);const e=await S.importKey('jwk',{kty:'EC',crv:'P-256',x:x.sx.epk.x,y:x.sx.epk.y},{name:'ECDH',namedCurve:'P-256'},false,[]);
  const ak=await S.deriveKey({name:'ECDH',public:e},k,{name:'AES-GCM',length:256},false,['decrypt']);const pt=await S.decrypt({name:'AES-GCM',iv:Buffer.from(x.sx.iv,'base64')},ak,Buffer.from(x.sx.ct,'base64'));
  const o=JSON.parse(Buffer.from(pt).toString('utf8'));['p','memo'].forEach(f=>{if(o&&o[f]!==undefined)x[f]=o[f]});delete x.sx}catch(err){x.sxBad=1;delete x.sx}}
function adVerify(x){try{let db;try{db=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch(e){db={branches:[]}}const ob=(db.branches||[]).find(b=>b.own&&b.own.ak);
    if(typeof x.p!=='string'||typeof x.sg!=='string')throw 0;const g=Buffer.from(x.sg,'base64');const eq=k=>{const h=crypto.createHmac('sha256',Buffer.from(k,'base64')).update(x.p,'utf8').digest();return g.length===h.length&&crypto.timingSafeEqual(g,h)};
    let mgr=false;if(!(ob&&eq(ob.own.ak))){const mb=x.kind==='ad'&&(db.branches||[]).find(b=>b.id===x.br&&b.mgk);if(!mb||!eq(mb.mgk))throw 0;mgr=true} /* 지점장 키: 그 지점 · 상담 보류만 */
    const d=JSON.parse(x.p);if(!d||d.br!==x.br||!Array.isArray(d.ops)||!d.n)throw 0;if(mgr&&!d.ops.every(o=>o&&['stAdd','stEd','stSt','stCt','mAdd','mDel','cnSet','cnAsg','cnAsgX','cnAsgEx','cnExSk','cnHold','cnHoldG','cnAsgG','stKey','iqAdd','iqReg','iqX','iqNote','iqNoteDel','iqTr','iqVs','anAdd','anDel','tkNew'].includes(o.op)))throw 0; /* 지점장 키: 자기 지점 관리 탭 일만(그 지점 키라 다른 지점은 안 됨) */if(mgr){x.mgr=1;x.by=String(d.by||'').slice(0,20)}
    x.ops=d.ops;x.tko=d.ops.length&&d.ops.every(o=>o&&o.op==='tkNew')?1:0; /* 3.99.1 업무 전달만 든 요청: 어느 지점 PC든 처리(공유 업무) */x.n=String(d.n);x.lb=String(d.lb||'').slice(0,200);x.pat=+d.at||0;delete x.p;delete x.sg}
  catch(e){x.adBad=1;delete x.ops;delete x.p;delete x.sg}}
ipcMain.handle('rqList',async()=>{await rqRefresh();if(!rqOn()||!mob.ghOwner||!mob.ghRepo)return {ok:true,off:true,list:[]};
  let db0;try{db0=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch(e){db0={branches:[]}}
  try{const out=[];for(let pg=1;pg<=3;pg++){const r=await rqApi('GET',`/repos/${mob.ghOwner}/${mob.ghRepo}/issues?state=open&per_page=100&page=${pg}`);if(r.status!==200){RQ.err=rqErr(r);return {ok:false,err:RQ.err,list:out}}
      for(const i of r.j||[]){if(i.pull_request||!/^\[ymt\]/.test(i.title||''))continue;try{const x=rqDec(i.body||'');if(x&&x.sx)await sxOpen(x,db0);if(x&&(x.kind==='ad'||x.kind==='pc'))adVerify(x);if(x&&x.br&&(x.d||((x.kind==='cs'||x.kind==='cn')&&x.sid)||((x.kind==='ad'||x.kind==='pc')&&(x.ops||x.adBad))||((x.kind==='cnx'||x.kind==='csx')&&x.sid&&x.num0)||(x.kind==='tk'&&x.id)||(x.kind==='lv'&&x.t&&x.from)))out.push(Object.assign(x,{num:i.number,at:Date.parse(i.created_at)||0}))}catch(err){out.push({num:i.number,bad:true,at:Date.parse(i.created_at)||0})}}
      if((r.j||[]).length<100)break}
    RQ.err='';return {ok:true,list:out}}catch(err){RQ.err=err.message;return {ok:false,err:err.message,list:[]}}});
/* ================= 4.24.0 온라인 상담 신청 수신함 (Cloudflare Worker) =================
   학부모가 신청 페이지에서 보낸 내용은 브라우저에서 지점 공개키(b.lvk.pub)로 잠겨 수신함에 암호문으로만 쌓임.
   주소·꺼내는 열쇠는 프로그램 관리자 PC가 정하고 sync/req.json(관리자 키 암호화)으로 지점 PC와 나눔. 푸는 건 그 지점 개인키가 있는 PC만. */
function obKey(){const o=mob.ob||{};try{if(o.keyEnc&&safeStorage.isEncryptionAvailable())return safeStorage.decryptString(Buffer.from(o.keyEnc,'base64'));return o.keyPlain||''}catch(e){return ''}}
function obSetKey(k){const o=mob.ob=mob.ob||{};if(safeStorage.isEncryptionAvailable()){o.keyEnc=safeStorage.encryptString(k).toString('base64');delete o.keyPlain}else{o.keyPlain=k;delete o.keyEnc}}
const obUrl=()=>String(process.env.YMT_OB_URL||(mob.ob||{}).url||'').replace(/\/+$/,'');
const obReady=()=>!!(obUrl()&&obKey());
const OB={err:''};
function obInfo(){const c=syCfg();return {url:obUrl(),hasKey:!!obKey(),ready:obReady(),any:(mob.ob||{}).any||'',owner:!c.on||c.role==='owner',err:OB.err}}
async function obApi(method,p,body){const r=await fetch(obUrl()+p,{method,headers:{'Authorization':'Bearer '+obKey(),'User-Agent':'ymath-timetable',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});let j=null;try{j=await r.json()}catch(e){}return {status:r.status,j}}
const obErr=r=>r.status===401?'수신함 열쇠가 맞지 않아요':r.status===404?'수신함 주소를 찾지 못했어요':`수신함 오류 ${r.status}`;
ipcMain.handle('obInfo',async()=>{await rqRefresh();return obInfo()});
ipcMain.handle('obSet',async(e,o)=>{const c=syCfg();if(c.on&&c.role!=='owner')return Object.assign(obInfo(),{err:'프로그램 관리자 PC에서만 바꿀 수 있어요'});await rqRefresh(true);const b=mob.ob=mob.ob||{};
  if(o.url!==undefined){const u=String(o.url||'').trim().replace(/\/+$/,'');if(u&&!/^https:\/\/[\w.-]+(\/[\w./-]*)?$/.test(u)&&!process.env.YMT_ROOT)return Object.assign(obInfo(),{err:'주소는 https:// 로 시작해야 해요'});b.url=u}
  if(o.key)obSetKey(String(o.key).trim());if(o.any!==undefined)b.any=String(o.any||'');if(o.off){b.url='';delete b.keyEnc;delete b.keyPlain}b.at=Date.now();OB.err='';
  if(obReady()&&!o.off){try{const r=await obApi('GET','/list');if(r.status!==200||!r.j||!r.j.ok)OB.err=obErr(r)}catch(err){OB.err='수신함에 연결하지 못했어요 · 주소와 인터넷을 확인해 주세요'}}
  sySave();rqPublish();return obInfo()});
/* 꺼내기: 이 PC가 풀 수 있는(그 지점 개인키가 있는) 것만 풀어서 돌려줌 · 못 푸는 건 그대로 둠(다른 지점 PC 몫) */
ipcMain.handle('obPull',async(e,o)=>{await rqRefresh();if(!obReady())return {ok:true,off:true,list:[]};let db0;try{db0=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch(err){db0={branches:[]}}
  /* 4.29.9 수신함 'st'(새 신청 표시)가 그대로면 목록을 안 훑음 — Cloudflare 무료 KV 목록 하루 1000번 한도(PC 여러 대 × 3분마다로 넘침) · '놓친 것 다시 받기'는 늘 훑음 */
  try{const all=!!(o&&o.all);const r=await obApi('GET','/list'+(all?'?all=1':OB.st?'?since='+encodeURIComponent(OB.st):''));if(r.status!==200||!r.j||!r.j.ok){OB.err=obErr(r);return {ok:false,err:OB.err,list:[]}}OB.err='';const out=[];OB.stP=r.j.st||'';
    for(const it of r.j.items||[]){const x={br:it.br,sx:it.sx};await sxOpenAll(x,db0);if(x.o)out.push({id:String(it.id),br:it.br,at:it.at||0,tk:it.tk||0,o:x.o})}
    if(!r.j.same&&!out.some(x=>!x.tk))OB.st=OB.stP; /* 이 PC가 받을 게 없으면 바로 '본 것'으로 · 있으면 다 넣고 obAck 뒤에 */
    OB.pend=new Set(out.filter(x=>!x.tk).map(x=>x.id));
    return {ok:true,list:out,n:(r.j.items||[]).length}}catch(err){OB.err='수신함에 연결하지 못했어요';return {ok:false,err:OB.err,list:[]}}});
ipcMain.handle('obAck',async(e,ids)=>{if(!obReady()||!Array.isArray(ids)||!ids.length)return {ok:false};try{const r=await obApi('POST','/ack',{ids:ids.map(String).slice(0,200)});if(r.status===200&&OB.pend){ids.forEach(i=>OB.pend.delete(String(i)));if(!OB.pend.size&&OB.stP)OB.st=OB.stP}return {ok:r.status===200}}catch(err){return {ok:false}}});
ipcMain.handle('obKeys',async(e,o)=>{const c=syCfg();if(c.on&&c.role!=='owner')return {ok:false,err:'프로그램 관리자 PC에서만'};if(!obReady())return {ok:false,err:'수신함 연결이 없어요'};
  try{const r=await obApi('PUT','/keys',{any:o.any||'',keep:o.keep||'',br:(o.br||[]).slice(0,12)});if(r.status!==200||!r.j||!r.j.ok)return {ok:false,err:obErr(r)};return {ok:true,n:r.j.n}}catch(err){return {ok:false,err:'수신함에 연결하지 못했어요'}}});
async function sxOpenAll(x,db){try{const b=(db.branches||[]).find(i=>i.id===x.br);const pr=b&&b.lvk&&b.lvk.prv;if(!pr||!x.sx||!x.sx.epk)return;const S=crypto.webcrypto.subtle;
  const k=await S.importKey('jwk',{kty:'EC',crv:'P-256',x:pr.x,y:pr.y,d:pr.d},{name:'ECDH',namedCurve:'P-256'},false,['deriveKey']);const ep=await S.importKey('jwk',{kty:'EC',crv:'P-256',x:x.sx.epk.x,y:x.sx.epk.y},{name:'ECDH',namedCurve:'P-256'},false,[]);
  const ak=await S.deriveKey({name:'ECDH',public:ep},k,{name:'AES-GCM',length:256},false,['decrypt']);const pt=await S.decrypt({name:'AES-GCM',iv:Buffer.from(x.sx.iv,'base64')},ak,Buffer.from(x.sx.ct,'base64'));
  const o=JSON.parse(Buffer.from(pt).toString('utf8'));if(o&&typeof o==='object')x.o=o}catch(err){}}
/* 3.86.0 결근 서류: 요청 댓글(나눠 올린 암호문 조각)을 읽어 옴 · 푸는 건 화면(지점 개인키)에서 */
ipcMain.handle('rqCm',async(e,num)=>{if(!rqOn())return {ok:false,err:'꺼져 있어요'};try{const out=[];for(let pg=1;pg<=5;pg++){const r=await rqApi('GET',`/repos/${mob.ghOwner}/${mob.ghRepo}/issues/${+num}/comments?per_page=100&page=${pg}`);if(r.status!==200)return {ok:false,err:rqErr(r)};(r.j||[]).forEach(c=>out.push(String(c.body||'')));if((r.j||[]).length<100)break}return {ok:true,list:out}}catch(err){return {ok:false,err:err.message}}});
/* PC 상태 확인(관리자 폰): 그 요청에 이 PC 상태를 암호화한 댓글로 남김 */
ipcMain.handle('rqComment',async(e,num,obj)=>{if(!rqOn())return {ok:false};try{const key=Buffer.from(rqCfg().k,'base64'),iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);const ct=Buffer.concat([c.update(Buffer.from(JSON.stringify(obj),'utf8')),c.final(),c.getAuthTag()]);
  const r=await rqApi('POST',`/repos/${mob.ghOwner}/${mob.ghRepo}/issues/${+num}/comments`,{body:JSON.stringify({v:1,iv:iv.toString('base64'),ct:ct.toString('base64')})});return {ok:r.status===201}}catch(err){return {ok:false,err:err.message}}});
ipcMain.handle('autoStart',(e,on)=>{try{if(on!==undefined)app.setLoginItemSettings({openAtLogin:!!on});return !!app.getLoginItemSettings().openAtLogin}catch(err){return null}});
ipcMain.handle('updRemoteVer',async()=>{try{if(!syReady())return null;{const nv=await nsUpdGet();let nm=null;try{nm=nv&&JSON.parse(nv.m)}catch(e){}if(nm)return {ver:nm.ver,at:nm.at,nas:true}}if(!mob.ghOwner)await ghConnect();const rv=await updRemote();const m=rv&&JSON.parse(rv.m);return m?{ver:m.ver,at:m.at}:null}catch(err){return null}});
ipcMain.handle('rqClose',async(e,num,ok)=>{if(!rqOn())return {ok:false,err:'꺼져 있어요'};try{const r=await rqApi('PATCH',`/repos/${mob.ghOwner}/${mob.ghRepo}/issues/${+num}`,{state:'closed',state_reason:ok?'completed':'not_planned'});return r.status===200?{ok:true}:{ok:false,err:rqErr(r)}}catch(err){return {ok:false,err:err.message}}});

/* ================= 자동 업데이트 (원장님 PC → 지점 PC) =================
   원장님 PC가 켜질 때 자기 프로그램 파일(index·mobile·main·preload·package)을 저장소 app/에 올리고,
   app/version.json = {m:목록(JSON 글자), sig} 에 원장님 PC만 가진 서명 키(ed25519)로 서명.
   다른 PC는 2분마다 확인 → 서명·파일 해시가 맞고 버전이 더 높을 때만 내려받아 바꿈(index.html은 마지막). 서명 확인용 공개키는 관리자 코드에 들어 있음. */
const UPD_FILES=['main.js','preload.js','package.json','mobile.html','helpimg.js','icon.png','icon.ico','index.html']; /* helpimg.js: 도움말 그림 묶음 · 4.01.1 아이콘도 */
const UPD_ASSETS=['icon.png','icon.ico']; /* 4.01.1 버전이 같아도 다르면 받는 파일(아이콘) — 아이콘 목록이 생기기 전 판에서 넘어온 PC도 받게 */
const vcmp=(a,b)=>{const x=String(a).split('.').map(Number),y=String(b).split('.').map(Number);for(let i=0;i<3;i++){if((x[i]||0)!==(y[i]||0))return (x[i]||0)-(y[i]||0)}return 0};
function updPriv(){const c=syCfg();try{if(c.signEnc&&safeStorage.isEncryptionAvailable())return crypto.createPrivateKey(safeStorage.decryptString(Buffer.from(c.signEnc,'base64')));if(c.signPlain)return crypto.createPrivateKey(c.signPlain)}catch(e){}return null}
function updEnsureKeys(){const c=syCfg();if(c.pub)return;  // 공개키가 이미 있으면(다른 원장님 PC로 연결된 경우 포함) 새로 만들지 않음
const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');const pem=privateKey.export({type:'pkcs8',format:'pem'});
  if(safeStorage.isEncryptionAvailable()){c.signEnc=safeStorage.encryptString(pem).toString('base64');delete c.signPlain}else c.signPlain=pem;
  c.pub=publicKey.export({type:'spki',format:'der'}).toString('base64');sySave()}
const sha256=b=>crypto.createHash('sha256').update(b).digest('hex');
async function updRemote(){try{return JSON.parse((await syRaw(`/repos/${mob.ghOwner}/${mob.ghRepo}/contents/app/version.json`)).toString('utf8'))}catch(e){return null}}
ipcMain.handle('updPublish',async(e,ver)=>{const c=syCfg();if(!syReady()||c.role!=='owner')return {ok:false};if(!c.pub)try{updEnsureKeys()}catch(err){}const priv=updPriv();if(!priv)return {ok:false,nokey:true};
  /* 4.10.0 나스가 보이면 업데이트는 나스에만(GitHub에 안 올림 → Pages 빌드 0) · PC들은 원래 나스를 먼저 봄 · 나스가 안 보일 때만 예전처럼 GitHub */
  try{if(await nsUp()){const nv=await nsUpdGet();let nc=null;try{nc=nv&&JSON.parse(nv.m)}catch(err){}if(nc&&vcmp(nc.ver,ver)>=0)return {ok:true,skipped:true,remote:nc.ver};
      const files={};for(const f of UPD_FILES){if(!fs.existsSync(path.join(__dirname,f)))continue;files[f]=sha256(fs.readFileSync(path.join(__dirname,f)))}
      const m=JSON.stringify({ver,at:Date.now(),files});const sig=crypto.sign(null,Buffer.from(m),priv).toString('base64');await nsUpdPut(m,sig);const chk=await nsUpdGet();
      let ok2=false;try{ok2=JSON.parse(chk.m).ver===ver}catch(err){}if(ok2)return {ok:true,published:ver,nas:true}}}catch(err){}
  try{if(!mob.ghOwner)await ghConnect();const rv=await updRemote();let cur=null;try{cur=rv&&JSON.parse(rv.m)}catch(err){}
    if(cur&&vcmp(cur.ver,ver)>=0){if(cur.ver===ver)await nsUpdPut(rv.m,rv.sig,true);return {ok:true,skipped:true,remote:cur.ver}}
    const files={};for(const f of UPD_FILES){if(!fs.existsSync(path.join(__dirname,f)))continue;const b=fs.readFileSync(path.join(__dirname,f));files[f]=sha256(b);await ghPut('app/'+f,b,`프로그램 ${ver} · ${f}`)}
    const m=JSON.stringify({ver,at:Date.now(),files});const sig=crypto.sign(null,Buffer.from(m),priv).toString('base64');
    await ghPut('app/version.json',Buffer.from(JSON.stringify({m,sig})),`프로그램 ${ver}`);await nsUpdPut(m,sig);return {ok:true,published:ver}}catch(err){return {ok:false,err:err.message}}});
let updBusy=false;
/* 3.87.0 업데이트도 나스에: <나스>\Y-MATH시간표\업데이트\{파일들, version.json} — 서명·sha256 확인은 GitHub와 똑같이(나스 파일을 누가 바꿔도 안 받음) */
const nsUpdDir=()=>path.join(nsRoot(),'업데이트');
async function nsUpdPut(m,sig,onlyIfOld){try{if(!(await nsUp()))return;const d=nsUpdDir();await nsT(fs.promises.mkdir(d,{recursive:true}));const vf=path.join(d,'version.json');
    if(onlyIfOld){const cur=await nsRead(vf);try{if(cur&&JSON.parse(JSON.parse(cur.toString('utf8')).m).ver===JSON.parse(m).ver)return}catch(e){}}
    const files=JSON.parse(m).files||{};for(const f of Object.keys(files)){const b=fs.readFileSync(path.join(__dirname,f));if(sha256(b)!==files[f])return;await nsWrite(path.join(d,f),b)}
    await nsWrite(vf,Buffer.from(JSON.stringify({m,sig})))}catch(e){}}
async function nsUpdGet(){try{if(!(await nsUp()))return null;const b=await nsRead(path.join(nsUpdDir(),'version.json'));return b?JSON.parse(b.toString('utf8')):null}catch(e){return null}}
ipcMain.handle('updCheck',async(e,ver)=>{const c=syCfg();if(!syReady()||!c.pub){updGateOpen();return {ok:false}}if(updBusy)return {ok:false};updBusy=true;
  try{const pub=crypto.createPublicKey({key:Buffer.from(c.pub,'base64'),format:'der',type:'spki'});const okSig=x=>{try{return !!x&&crypto.verify(null,Buffer.from(x.m),pub,Buffer.from(x.sig,'base64'))}catch(e){return false}};
    let rv=await nsUpdGet(),src='nas';if(!okSig(rv)||vcmp(JSON.parse(rv.m).ver,ver)<=0){src='gh';if(!mob.ghOwner)await ghConnect();rv=await updRemote();if(!rv)return {ok:true,none:true}}
    if(!okSig(rv))return {ok:false,err:'업데이트 서명이 맞지 않아 받지 않았어요'};
    const m=JSON.parse(rv.m);if(vcmp(m.ver,ver)<=0){/* 4.01.1 아이콘만 따라잡기 */let ic=false;for(const f of UPD_ASSETS){if(!m.files||!m.files[f])continue;const lp=path.join(__dirname,f);if(fs.existsSync(lp)&&sha256(fs.readFileSync(lp))===m.files[f])continue;
        let b=src==='nas'?await nsRead(path.join(nsUpdDir(),f)).catch(()=>null):null;if(!b||sha256(b)!==m.files[f]){if(!mob.ghOwner)await ghConnect();b=await syRaw(`/repos/${mob.ghOwner}/${mob.ghRepo}/contents/app/${f}`)}if(sha256(b)!==m.files[f])continue;fs.writeFileSync(lp+'.new',b);fs.renameSync(lp+'.new',lp);ic=true}
      if(ic)iconApply();return {ok:true,latest:true,icon:ic}}
    const got={};for(const f of UPD_FILES){if(!m.files[f])continue;const local=fs.existsSync(path.join(__dirname,f))?sha256(fs.readFileSync(path.join(__dirname,f))):'';if(local===m.files[f])continue;
      let b=src==='nas'?await nsRead(path.join(nsUpdDir(),f)).catch(()=>null):null;if(!b||sha256(b)!==m.files[f]){if(!mob.ghOwner)await ghConnect();b=await syRaw(`/repos/${mob.ghOwner}/${mob.ghRepo}/contents/app/${f}`)}if(sha256(b)!==m.files[f])return {ok:false,err:`업데이트 파일(${f})이 목록과 달라 받지 않았어요`};got[f]=b}
    const restart=!!(got['main.js']||got['preload.js']||got['package.json']);
    for(const f of UPD_FILES.filter(x=>x!=='index.html'))if(got[f]){fs.writeFileSync(path.join(__dirname,f+'.new'),got[f]);fs.renameSync(path.join(__dirname,f+'.new'),path.join(__dirname,f))}
    if(got['icon.ico']||got['icon.png'])iconApply();
    if(got['index.html']&&!restart){UPD_PENDING=null; /* 다시 시작 기다리던 예전 화면 파일이 나중에 최신을 덮어쓰지 않게 */fs.writeFileSync(path.join(__dirname,'index.html.new'),got['index.html']);fs.renameSync(path.join(__dirname,'index.html.new'),path.join(__dirname,'index.html'))}
    else if(got['index.html'])UPD_PENDING=got['index.html'];
    return {ok:true,updated:m.ver,restart}}catch(err){return {ok:false,err:err.message}}finally{updBusy=false;setTimeout(updGateOpen,1500)}});
let UPD_PENDING=null;
app.on('will-quit',()=>{try{if(UPD_PENDING){fs.writeFileSync(path.join(__dirname,'index.html'),UPD_PENDING);UPD_PENDING=null}}catch(e){}});
ipcMain.handle('relaunch',()=>{try{if(UPD_PENDING){fs.writeFileSync(path.join(__dirname,'index.html'),UPD_PENDING);UPD_PENDING=null}}catch(e){}app.relaunch();app.exit(0)});
ipcMain.handle('setTheme',(e,m)=>{nativeTheme.themeSource=m;return true});
ipcMain.handle('win',(e,a)=>{const w=BrowserWindow.fromWebContents(e.sender);if(!w)return null;
  if(a==='min')w.minimize();else if(a==='max'){if(w.isFullScreen())w.setFullScreen(false);else if(w.isMaximized())w.unmaximize();else w.maximize()}else if(a==='close')w.close();
  return {max:w.isMaximized(),full:w.isFullScreen()}});
ipcMain.handle('openFolder',(e,w)=>shell.openPath(w==='out'?OUT:DATA));
ipcMain.handle('zoom',(e,d)=>{zoom=d===0?0:Math.max(-4,Math.min(4,zoom+d));win.webContents.setZoomLevel(zoom*0.5);return zoom});

/* 3.85.4 작업 표시줄 이름 'Electron' → 'Y시간표'(회사 Y-Math): 켜진 뒤 잠깐 있다가 exe 사본의 이름 글자만 바꿔 바꿔치기 — 다음에 켤 때부터 · 윈도우가 기억한 옛 이름도 지움 */
/* exe 안의 버전 정보 글자(작업 표시줄 이름 = FileDescription)를 바꿈 — 길이는 그대로 두고 남는 자리는 0으로 */
const VER_SET={FileDescription:'Y시간표',ProductName:'Y시간표',CompanyName:'Y-Math',InternalName:'Y시간표',OriginalFilename:'Y시간표.exe',LegalCopyright:'Y-Math'};
function verPatch(b,set){set=set||VER_SET;let n=0;
  for(const [k,v] of Object.entries(set)){const kk=Buffer.from(k+'\0','utf16le');let i=b.indexOf(kk);
    while(i>=0){if(i>=6){const wl=b.readUInt16LE(i-6),wv=b.readUInt16LE(i-4),wt=b.readUInt16LE(i-2);let j=i+kk.length;while(j%4)j++;
        if(wt===1&&wv>0&&wl>=wv*2&&v.length+1<=wv){const cur=b.slice(j,j+wv*2).toString('utf16le').replace(/\0.*$/s,'');if(cur!==v){b.fill(0,j,j+wv*2);b.write(v,j,'utf16le');n++}}}
      i=b.indexOf(kk,i+1)}}
  return n}
function verGet(b,k){const kk=Buffer.from(k+'\0','utf16le');let i=b.indexOf(kk);while(i>=0){if(i>=6&&b.readUInt16LE(i-2)===1){const wv=b.readUInt16LE(i-4);let j=i+kk.length;while(j%4)j++;return b.slice(j,j+wv*2).toString('utf16le').replace(/\0.*$/s,'')}i=b.indexOf(kk,i+1)}return null}
async function exeRename(){if(process.platform!=='win32'||!app.isPackaged||process.env.YMT_NOEXEPATCH)return;const exe=process.execPath,old=exe+'.old',nw=exe+'.new';
  try{if(fs.existsSync(old))try{fs.unlinkSync(old)}catch(e){}
    const b=await fs.promises.readFile(exe);if(verGet(b,'FileDescription')===VER_SET.FileDescription)return;if(!verPatch(b))return;
    await fs.promises.writeFile(nw,b);fs.renameSync(exe,old);try{fs.renameSync(nw,exe)}catch(e){fs.renameSync(old,exe);throw e}
    const K='HKCU\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\Shell\\MuiCache';for(const v of ['.FriendlyAppName','.ApplicationCompany'])require('child_process').execFile('reg',['delete',K,'/v',exe+v,'/f'],()=>{});
    iconRefresh();
  }catch(e){try{if(fs.existsSync(nw))fs.unlinkSync(nw)}catch(_){}}}
// exe를 바꿔 끼우면 탐색기가 옛 아이콘 캐시를 못 찾아 빈 아이콘이 뜸 → 아이콘 캐시 새로고침 (PC당 1회)
const ICONFIX_V='1';
function iconRefresh(){if(process.platform!=='win32')return;const cp=require('child_process'),sr=process.env.SystemRoot||'C:\\Windows';
  try{cp.execFile(path.join(sr,'System32','ie4uinit.exe'),['-show'],{windowsHide:true},()=>{})}catch(e){}
  try{cp.execFile(path.join(sr,'System32','ie4uinit.exe'),['-ClearIconCache'],{windowsHide:true},()=>{})}catch(e){}
  const ps="Add-Type -Namespace W -Name S -MemberDefinition '[DllImport(\"shell32.dll\")] public static extern void SHChangeNotify(int e,int f,System.IntPtr a,System.IntPtr b);';[W.S]::SHChangeNotify(0x08000000,0,[System.IntPtr]::Zero,[System.IntPtr]::Zero)";
  try{cp.execFile('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',ps],{windowsHide:true},()=>{})}catch(e){}
  try{fs.mkdirSync(DATA,{recursive:true});fs.writeFileSync(path.join(DATA,'iconfix.flag'),ICONFIX_V)}catch(e){}}
/* 4.01.1 아이콘을 바꾸면 바로 보이게: 창 아이콘 바꾸고 · 바탕화면·시작 메뉴·작업 표시줄 고정의 Y시간표 바로가기가 icon.ico를 가리키게 고친 뒤 · 윈도우 아이콘 캐시 새로고침
   icon.ico 내용이 바뀔 때마다 한 번 (DATA\iconlnk.flag에 해시) · 지우고 다시 깔 필요 없음 */
function iconApply(){try{const {nativeImage}=require('electron');const f=path.join(__dirname,process.platform==='win32'?'icon.ico':'icon.png');if(win&&!win.isDestroyed())win.setIcon(nativeImage.createFromPath(f))}catch(e){}iconLnk(true)}
function iconLnk(force){if(process.platform!=='win32'||!app.isPackaged||process.env.YMT_NOEXEPATCH)return;
  try{const ico=path.join(__dirname,'icon.ico');if(!fs.existsSync(ico))return;const h=sha256(fs.readFileSync(ico)).slice(0,16);const flag=path.join(DATA,'iconlnk.flag');
    if(!force&&fs.existsSync(flag)&&fs.readFileSync(flag,'utf8').trim()===h)return;
    const ps=`$exe=$env:YMT_EXE;$ico=$env:YMT_ICO;$sh=New-Object -ComObject WScript.Shell;$n=0
$dirs=@([Environment]::GetFolderPath('Desktop'),[Environment]::GetFolderPath('CommonDesktopDirectory'),[Environment]::GetFolderPath('StartMenu'),[Environment]::GetFolderPath('CommonStartMenu'),(Join-Path $env:APPDATA 'Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar'),(Join-Path $env:APPDATA 'Microsoft\\Internet Explorer\\Quick Launch'))
foreach($d in $dirs){if($d -and (Test-Path -LiteralPath $d)){Get-ChildItem -LiteralPath $d -Filter *.lnk -Recurse -ErrorAction SilentlyContinue|ForEach-Object{try{$l=$sh.CreateShortcut($_.FullName);if($l.TargetPath -and ([IO.Path]::GetFullPath($l.TargetPath) -ieq [IO.Path]::GetFullPath($exe))){$l.IconLocation="$ico,0";$l.Save();$n++;(Get-Item -LiteralPath $_.FullName).LastWriteTime=Get-Date}}catch{}}}}
Write-Output $n`;
    const cp=require('child_process');cp.execFile('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-EncodedCommand',Buffer.from(ps,'utf16le').toString('base64')],{windowsHide:true,env:Object.assign({},process.env,{YMT_EXE:process.execPath,YMT_ICO:ico})},()=>{iconRefresh();try{fs.mkdirSync(DATA,{recursive:true});fs.writeFileSync(flag,h)}catch(e){}})}catch(e){}}
async function iconFixOnce(){if(process.platform!=='win32'||!app.isPackaged||process.env.YMT_NOEXEPATCH)return;
  try{const f=path.join(DATA,'iconfix.flag');if(fs.existsSync(f)&&fs.readFileSync(f,'utf8').trim()===ICONFIX_V)return;
    const b=await fs.promises.readFile(process.execPath);if(verGet(b,'FileDescription')!==VER_SET.FileDescription)return;iconRefresh()}catch(e){}}
app.whenReady().then(()=>{setTimeout(()=>{exeRename().then(iconFixOnce).then(()=>iconLnk(false))},20000);setTimeout(()=>{nsAutoOwner().catch(()=>{})},8000);
  startServer();setTimeout(()=>{try{publishNas()}catch(e){}if(!(mob.sync&&mob.sync.on))try{publishGh()}catch(e){}},4000); // 연동 PC는 먼저 받은 뒤 올림(렌더러 ghLater)
  Menu.setApplicationMenu(null);
  win=new BrowserWindow({width:1500,height:940,minWidth:900,minHeight:600,title:'Y-MATH 시간표',backgroundColor:'#17243F',
    frame:false,thickFrame:true,icon:path.join(__dirname,process.platform==='win32'?'icon.ico':'icon.png'),
    webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,spellcheck:false}});
  win.loadFile(path.join(__dirname,'index.html'));
  const st=()=>{try{win.webContents.send('winstate',{max:win.isMaximized(),full:win.isFullScreen()})}catch(e){}};
  ['maximize','unmaximize','enter-full-screen','leave-full-screen','restore'].forEach(ev=>win.on(ev,st));
  win.webContents.on('did-finish-load',st);
  win.webContents.on('before-input-event',(e,i)=>{if(i.type!=='keyDown')return;if(i.key==='F12'&&i.control&&i.shift)win.webContents.toggleDevTools();else if(i.key==='F11'){win.setFullScreen(!win.isFullScreen());e.preventDefault()}});
  win.on('close',e=>{ /* 저장은 변경 즉시 됨 · 4.05.0 M15 올리는 중이면 끝날 때까지(최대 15초) 기다렸다 닫음 */
    if(PUSHBUSY&&!win._cw){e.preventDefault();win._cw=true;const t0=Date.now();const iv=setInterval(()=>{if(!PUSHBUSY||Date.now()-t0>15000){clearInterval(iv);try{win.close()}catch(err){}}},200)}});
  // 업데이트 파일(index.html)이 바뀌면 껐다 켜지 않아도 자동 새로고침
  let rt=null,last=0;try{last=fs.statSync(path.join(__dirname,'index.html')).mtimeMs}catch(e){}
  fs.watch(__dirname,(ev,f)=>{if(!f||!/^index\.html$/i.test(f))return;clearTimeout(rt);rt=setTimeout(()=>{try{const m=fs.statSync(path.join(__dirname,'index.html')).mtimeMs;if(m===last)return;last=m}catch(e){return}
    /* 바로 새로고침하지 않고 화면에 알림 — 수정 중이거나 창이 열려 있으면 끝난 뒤에 화면이 스스로 바꿈(작업이 끊기지 않게) */
    if(win&&!win.isDestroyed())win.webContents.send('updated')},800)});
ipcMain.handle('appStale',()=>appStale());
ipcMain.handle('reloadNow',()=>{if(win&&!win.isDestroyed())win.webContents.reloadIgnoringCache();return true});
  // 폰 화면(mobile.html)이 바뀌면 GitHub·NAS에도 바로 다시 올림
  let mt=null,mlast=0;try{mlast=fs.statSync(path.join(__dirname,'mobile.html')).mtimeMs}catch(e){}
  fs.watch(__dirname,(ev,f)=>{if(!f||!/^mobile\.html$/i.test(f))return;clearTimeout(mt);mt=setTimeout(()=>{try{const m=fs.statSync(path.join(__dirname,'mobile.html')).mtimeMs;if(m===mlast)return;mlast=m}catch(e){return}
    try{publishNas()}catch(e){}try{if(mob.ghOn)ghSchedule(1500)}catch(e){}},1500)});
});
app.on('window-all-closed',()=>app.quit());
/* ===== 에듀OK에서 명단 자동으로 받기 (재학생명부·입학희망생명부)
   아이디·비밀번호는 지점마다 이 PC에만 data/eok.json에 저장(비밀번호는 윈도우 보안 저장으로 암호화).
   보이지 않는 창에서 로그인 → 입학희망생 화면(→ 재학생은 메뉴 '재학생' 누름) → 초록 [엑셀] 누름 → 내려받은 파일을 그대로 돌려줌. AI 없이 정해진 순서대로만. */
const EOK_BASE=process.env.YMT_EOK_BASE||'https://newpremium.edu-ok.co.kr:403';
const EOK_HOPE='/content/stud/hope_list.asp?menu1=101&menu2=10101&StateCode=0104&AspUrl=hope_list.asp';
const EOKF=path.join(DATA,'eok.json');
function eokRead(){try{return JSON.parse(fs.readFileSync(EOKF,'utf8'))}catch(e){return {}}}
function eokPw(o){try{if(o.pwEnc&&safeStorage.isEncryptionAvailable())return safeStorage.decryptString(Buffer.from(o.pwEnc,'base64'));return o.pwPlain||''}catch(e){return ''}}
ipcMain.handle('eokInfo',()=>{const c=eokRead();return Object.fromEntries(Object.entries(c).map(([b,o])=>[b,{id:o.id||'',has:!!(o.pwEnc||o.pwPlain),at:o.at||0}]))});
ipcMain.handle('eokSet',(e,o)=>{const c=eokRead();const b=String(o&&o.branch||'');if(!b)return {ok:false};
  if(o.clear){delete c[b]}else{const x=c[b]||{};x.id=String(o.id||'').trim().slice(0,60);if(o.pw){if(safeStorage.isEncryptionAvailable()){x.pwEnc=safeStorage.encryptString(String(o.pw)).toString('base64');delete x.pwPlain}else{x.pwPlain=String(o.pw)}}c[b]=x}
  fs.writeFileSync(EOKF,JSON.stringify(c));return {ok:true}});
let EOKBUSY=false;
// 직접 로그인 창: 자동 로그인이 안 될 때 이 창에서 한 번 로그인하면(같은 저장소) 그 뒤 [받기]는 로그인 없이 됨
ipcMain.handle('eokOpen',()=>{const {session}=require('electron');const w=new BrowserWindow({width:1280,height:900,title:'에듀OK 로그인',autoHideMenuBar:true,webPreferences:{session:session.fromPartition('persist:eok')}});w.loadURL(EOK_BASE+EOK_HOPE).catch(()=>{});return true});
ipcMain.handle('eokFetch',async(e,o)=>{if(EOKBUSY)return {ok:false,err:'이미 받는 중이에요'};const c=eokRead()[String(o&&o.branch||'')];
  const hasC=!!(c&&c.id&&eokPw(c)); // 계정이 없어도 [직접 로그인 창]에서 로그인해 둔 상태면 받을 수 있음
  EOKBUSY=true;const kind=o.kind==='roster'?'roster':'hope';const {session}=require('electron');const ses=session.fromPartition('persist:eok');
  /* 4.32.9 에듀OK 창을 처음부터 보이게 엶(숨겨 만들었다가 꺼내 보이면 글자 칸에 입력이 안 들어가는 일이 있었음 · 이제 받을 때마다 문자 인증을 사람이 해야 해서 어차피 창이 필요함) */
  const w=new BrowserWindow({show:true,width:1180,height:900,title:'에듀OK에서 받는 중…',autoHideMenuBar:true,webPreferences:{session:ses,contextIsolation:true,nodeIntegration:false}});try{w.setMenuBarVisibility(false)}catch(err){}
  const wc=w.webContents;const kill=()=>{try{focusWatch(false)}catch(err){}try{w.destroy()}catch(err){}};
  // 알림창은 띄우지 않고 기록만(무슨 말을 했는지 eok_log.txt에 남겨 어디서 막혔는지 알 수 있게)
  /* 4.32.15 기록을 그때그때 파일에 씀(페이지가 아예 안 열려 멈춘 채 창을 닫으면 기록이 하나도 안 남던 것) */
  const LOG=[];let lgT=null;const lgW=()=>{try{fs.writeFileSync(path.join(DATA,'eok_log.txt'),LOG.join('\n'))}catch(e){}};const lg=m=>{LOG.push(new Date().toTimeString().slice(0,8)+' '+m);clearTimeout(lgT);lgT=setTimeout(lgW,300)};
  lg('시작 '+(o.kind==='roster'?'원생 명부':'입학희망생명부')+' · v'+ENG_VER+' · 엔진 크로미움 '+process.versions.chrome);
  /* 4.32.15 에듀OK 연결 자체가 안 될 때 원인(오류 코드) 기록 — 크롬·프로그램 창은 안 열리고 엣지만 되던 날 */
  const netErr=new Set();const onNetErr=d=>{try{if(!/edu-ok/.test(d.url))return;const k=d.error+' '+String(d.url).replace(/[?#].*/,'');if(netErr.has(k))return;netErr.add(k);lg('연결 오류 '+k)}catch(e){}};
  try{ses.webRequest.onErrorOccurred({urls:['*://*.edu-ok.co.kr/*']},onNetErr)}catch(err){}
  const noDlg="if(!window.__ya){window.__ya=window.alert;window.__yc=window.confirm}if(!window.__yotp){window.alert=function(m){console.log('[ALERT] '+m)};window.confirm=function(m){console.log('[CONFIRM] '+m);return true}}window.print=function(){};";
  /* 4.32.8 사람이 쓰는 동안 에듀OK 알림(alert)은 윈도우 알림창 대신 화면 위쪽 띠로 보여 줌 — 일렉트론에서는 진짜 알림창이 한 번 뜨고 나면 글자 칸이 클릭도 입력도 안 되는 문제가 있음(다른 창에 갔다 와야 풀림 · [인증번호발송] 뒤 '발송했습니다' 알림이 그 원인) */
  const softDlg="(function(){const show=function(m){try{console.log('[ALERT] '+m);let d=document.getElementById('__ymtmsg');if(!d){d=document.createElement('div');d.id='__ymtmsg';d.style.cssText='position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:2147483647;max-width:80%;padding:12px 20px;border-radius:12px;background:#16213e;color:#fff;font:15px/1.5 sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.28);white-space:pre-wrap;text-align:center;pointer-events:none';(document.body||document.documentElement).appendChild(d)}d.textContent=String(m);d.style.display='block';clearTimeout(window.__ymtmt);window.__ymtmt=setTimeout(function(){d.style.display='none'},7000)}catch(e){}};window.alert=show;window.confirm=function(m){show(m);return true};window.print=function(){}})();";
  const softAll=()=>{for(const f of frames()){try{f.executeJavaScript(softDlg).catch(()=>{})}catch(err){}}};
  let human=false; /* 4.32.7 사람이 직접 쓰는 동안(로그인·인증): 알림창을 가로채지 않고, 화면이 다시 열릴 때마다 글자 칸에 커서가 가도록 창 안쪽에 포커스를 줌 */
  const giveFocus=()=>{try{if(w.isDestroyed())return;if(w.isMinimized())w.restore();w.show();w.moveTop();w.focus();wc.focus()}catch(err){}};
  /* 4.32.10 기록으로 확인된 증상: 창도 화면도 포커스인데 페이지만 포커스가 없음(document.hasFocus()=false) → 클릭은 가는데 커서·입력이 안 됨. 캡처처럼 다른 창에 갔다 오면 풀리므로, 그 상태를 1초마다 재서 프로그램이 직접 '나갔다 들어오기'를 해 줌(창 blur→focus · 실제 PC에서 첫 번에 풀리는 것 확인 — 4.32.11에서 도우미 창 방식은 뺌) */
  const FOCJS="(function(){const a=document.activeElement;const c=[...document.querySelectorAll('input')].find(i=>/인증번호/.test(i.placeholder||''));return (document.hasFocus()?'문서포커스O':'문서포커스X')+' 활성='+(a?a.tagName+(a.name?':'+a.name:''):'-')+' 인증칸='+(c?((c.disabled?'disabled ':'')+(c.readOnly?'readonly ':'')+(c.offsetParent===null?'숨김':'보임')):'없음')})()";
  const reFocus=()=>new Promise(res=>{try{if(w.isDestroyed())return res();w.blur();setTimeout(()=>{try{if(!w.isDestroyed()){w.focus();wc.focus()}}catch(err){}res()},120)}catch(err){res()}});
  let fT=null,fN=0,fTry=0,fLast='',fBusy=false;const focusWatch=on=>{clearInterval(fT);fT=null;if(!on)return;fN=0;fTry=0;fLast='';fT=setInterval(async()=>{if(fBusy)return;fBusy=true;try{if(w.isDestroyed()){clearInterval(fT);return}if(w.isFocused()&&!wc.isFocused())wc.focus();
      const d=await wc.executeJavaScript(FOCJS).catch(()=>'?');const st='창='+(w.isFocused()?'O':'X')+' 화면='+(wc.isFocused()?'O':'X')+' '+d;
      if(st!==fLast){lg('포커스 '+st);fLast=st}fN++;
      if(w.isFocused()&&/문서포커스X/.test(d)&&fTry<5){fTry++;await reFocus();await new Promise(r=>setTimeout(r,200));const d2=await wc.executeJavaScript(FOCJS).catch(()=>'?');lg('포커스 되살리기(창 나갔다 들어오기) → '+d2);fLast=''}
    }catch(err){}finally{fBusy=false}},1000)};
  wc.on('dom-ready',()=>{if(human){softAll();setTimeout(softAll,300);setTimeout(giveFocus,150)}else wc.executeJavaScript(noDlg).catch(()=>{});lg('열림 '+wc.getURL().replace(/[?#].*/,''))});
  wc.on('console-message',(ev,lv,msg)=>{if(/^\[(ALERT|CONFIRM)\]/.test(String(msg)))lg(String(msg).slice(0,200))});
  /* 4.32.26 원인 기록: (1) 페이지가 열리면서 바로 뜨는 알림창(우리 띠가 끼기 전)·확인창 글을 남김 (2) 로그인·인증 화면이 열릴 때마다 2차 인증 상태(숨은 칸이 채워졌는지·인증칸 잠김·발송 함수 모양)를 남김 (3) 로그인 서버 응답 코드 — 비밀번호·인증번호·토큰 값은 남기지 않음 */
  try{wc.debugger.attach('1.3');wc.debugger.sendCommand('Page.enable').catch(()=>{});wc.debugger.sendCommand('Network.enable').catch(()=>{});
    wc.debugger.on('message',(ev,m,pr)=>{try{if(m==='Page.javascriptDialogOpening'){lg('알림창('+pr.type+') '+String(pr.message||'').slice(0,200));setTimeout(()=>{wc.debugger.sendCommand('Page.handleJavaScriptDialog',{accept:true}).catch(()=>{});if(human)setTimeout(()=>{wc.executeJavaScript(softDlg+';alert('+JSON.stringify(String(pr.message||''))+')').catch(()=>{})},400)},50)}
      else if(m==='Network.responseReceived'&&/logon_check|n2fa|sms|cert/i.test(pr.response.url))lg('서버 응답 '+pr.response.status+' '+String(pr.response.url).replace(/[?#].*/,'').replace(/^https?:\/\/[^/]+/,''));
      else if(m==='Network.requestWillBeSent'&&/logon_check|n2fa|sms|cert/i.test(pr.request.url))lg('보냄 '+pr.request.method+' '+String(pr.request.url).replace(/[?#].*/,'').replace(/^https?:\/\/[^/]+/,'')+(pr.request.postData?' · 칸 '+String(pr.request.postData).split('&').map(kv=>kv.split('=')[0]).filter(k=>!/pass|pw|code|token|chall/i.test(k)||true).map(k=>k+(/pass|pw/i.test(k)?'(*)':/n2fa_action/.test(k)?'='+decodeURIComponent((String(pr.request.postData).match(/n2fa_action=([^&]*)/)||[])[1]||''):'')).join(','):''))}catch(e){}})}catch(err){lg('디버거 못 붙임 '+(err.message||err))}
  const N2JS="(function(){try{const q=n=>document.querySelector('[name=\"'+n+'\"]');const v=n=>{const e=q(n);return e?(e.value?e.value.length+'자':'빈칸'):'없음'};const c=q('n2fa_code');const a=q('n2fa_action');const btn=[...document.querySelectorAll('button,input[type=button],input[type=submit],a')].filter(b=>/인증/.test(b.textContent||b.value||'')).map(b=>(b.textContent||b.value||'').trim()+(b.disabled?'(잠김)':'')).join('/');const vf=typeof validate==='function'?String(validate).replace(/\\s+/g,' ').slice(0,700):'없음';const nt=[...document.querySelectorAll('[id*=otice],[class*=otice],[id*=opup],[class*=opup],[id*=layer],[class*=layer]')].filter(e=>e.offsetParent!==null&&e.offsetHeight>40).map(e=>(e.id||e.className)+'').slice(0,4).join(',');return '2차인증 상태 · action='+(a?(a.value||'빈칸'):'없음')+' · token '+v('n2fa_token')+' · challenge '+v('n2fa_challenge')+' · Phone '+v('Phone')+' · 인증칸 '+(c?(c.disabled?'잠김':'열림'):'없음')+' · 단추 '+btn+(nt?' · 떠 있는 창 '+nt:'')+' · validate='+vf}catch(e){return '상태 못 읽음 '+e.message}})()";
  const NOTICE_CLOSE="(function(){try{const vis=e=>e&&e.offsetParent!==null&&e.offsetHeight>40;const L=[...document.querySelectorAll('[id*=otice],[class*=otice],[id*=opup],[class*=opup],[id*=layer],[class*=layer],[id*=modal],[class*=modal]')].filter(vis);if(!L.length)return '없음';let how='';if(typeof n2faCloseNotice==='function'){n2faCloseNotice();how='닫기 함수'}if(L.some(vis)){const b=[...document.querySelectorAll('button,a,input[type=button]')].filter(x=>vis(x.closest('[id*=otice],[class*=otice],[id*=opup],[class*=opup],[id*=layer],[class*=layer],[id*=modal],[class*=modal]'))&&/^\\s*(확인|닫기|×|X)\\s*$/.test(x.textContent||x.value||''));if(b[0]){b[0].click();how+=(how?'+':'')+'확인 단추'}}return (L.filter(vis).length?'아직 떠 있음 ':'닫음 ')+how+' · '+L.map(e=>e.id||String(e.className).slice(0,30)).slice(0,3).join(',')}catch(e){return '못 닫음 '+e.message}})()";
  let n2Seen=0;wc.on('did-finish-load',()=>{if(!/login|logon/i.test(wc.getURL().replace(/[?#].*/,'')))return;setTimeout(()=>{wc.executeJavaScript(N2JS).then(t=>{t=String(t);if(n2Seen++>0)t=t.replace(/ · validate=.*$/,'');lg(t);if(human&&/떠 있는 창/.test(t))wc.executeJavaScript(NOTICE_CLOSE).then(r=>lg('안내 팝업: '+r)).catch(()=>{})}).catch(()=>{})},600)});
  wc.on('did-fail-load',(ev,code,desc,url)=>{if(code!==-3)lg('못 엶 '+code+' '+desc+' '+String(url).replace(/[?#].*/,''))});
  const dom=async()=>{try{return await wc.executeJavaScript(`(function(){const q=s=>[...document.querySelectorAll(s)];return 'URL '+location.href.replace(/[?#].*/,'')+'\\n폼 '+q('form').map(f=>(f.name||f.id||'?')+'→'+(f.getAttribute('action')||'')+' '+(f.method||'')).join(' | ')+'\\n입력 '+q('input').filter(i=>i.type!=='hidden'||i.name).map(i=>i.type+':'+(i.name||i.id||'')+(i.offsetParent===null?'(숨김)':'')).join(', ')+'\\n버튼 '+q('button,input[type=submit],input[type=button],input[type=image],a[onclick],img[onclick]').map(b=>((b.innerText||b.value||b.alt||'').trim().slice(0,12)||b.tagName)+'{'+String(b.getAttribute('onclick')||'').slice(0,60)+'}').slice(0,25).join(', ')+'\\n프레임 '+q('iframe,frame').map(f=>f.src.replace(/[?#].*/,'')).join(', ')})()`)}catch(e){return 'DOM 못 읽음 '+e.message}};
  wc.setWindowOpenHandler(d=>{nwOn=true;lg('새 창 '+String(d&&d.url||'').replace(/[?#].*/,''));return {action:'allow',overrideBrowserWindowOptions:{show:false,webPreferences:{session:ses}}}});
  wc.on('did-navigate',(ev,u)=>lg('이동 '+String(u).replace(/[?#].*/,'')));
  let dlRes=null;const dlP=new Promise(res=>{dlRes=res});
  let dlOn=false,nwOn=false;const onDl=(ev,item)=>{dlOn=true;lg('내려받기 시작 '+item.getFilename()+' '+String(item.getURL()).replace(/[?#].*/,''));const fp=path.join(app.getPath('temp'),'ymt_eok_'+Date.now()+'_'+item.getFilename().replace(/[^\w.\-가-힣]/g,'_'));item.setSavePath(fp);
    item.once('done',(ev2,st)=>{lg('내려받기 '+st);if(st==='completed'){try{const buf=fs.readFileSync(fp);fs.unlinkSync(fp);dlRes({buf,name:item.getFilename()})}catch(err){dlRes(null)}}else dlRes(null)})};
  ses.on('will-download',onDl);
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  /* 4.32.49 화면이 '열리는 중'이면 wc.executeJavaScript 가 다 열릴 때까지 끝없이 기다려 아무 말 없이 멈추던 것 → 바로 실행하고 4초 안에 답이 없으면 그 번은 넘어감 */
  const lim=(p,ms)=>{let t;return Promise.race([p,new Promise((_,no)=>{t=setTimeout(()=>no(new Error('화면이 대답하지 않음')),ms)})]).finally(()=>clearTimeout(t))};
  wc.executeJavaScript=js=>lim(Promise.resolve().then(()=>{if(w.isDestroyed())throw new Error('창이 닫힘');return wc.mainFrame.executeJavaScript(js)}),4000);
  let gone=false;w.once('closed',()=>{gone=true;lg('에듀OK 창이 닫힘')});const alive=()=>{if(gone)throw new Error('에듀OK 창을 닫아서 받지 않았어요')};
  /* 4.32.15 페이지가 40초 넘게 안 열리면 멈춰 있지 않고 '응답 없음'으로 끝냄 */
  const EOK_TO=+process.env.YMT_EOK_TO||40000;
  /* 4.32.49 그림·안내 팝업 하나가 끝까지 안 와도 쓸 수 있는 화면([엑셀]이나 로그인 칸이 보임)이면 3초 뒤 이어감 */
  const usable=async t0=>{const ends=t0+EOK_TO+2000;await wait(3000);while(!gone&&Date.now()<ends){if(await inFrames(HASX)||await wc.executeJavaScript(hasPw).catch(()=>false))return;await wait(500)}};
  const load=async u=>{const t0=Date.now();let to=false;await Promise.race([wc.loadURL(u).catch(()=>{/* 이동 중 다시 이동하면 ERR_ABORTED — 무시 */}),wait(EOK_TO).then(()=>{to=true}),usable(t0)]);alive();
    if(to){lg('응답 없음 '+Math.round((Date.now()-t0)/1000)+'초 · '+String(u).replace(/[?#].*/,'')+(netErr.size?'':' · 연결 오류 기록 없음(서버가 대답을 안 함)'));
      const er=new Error('에듀OK가 응답하지 않아요 ('+Math.round(EOK_TO/1000)+'초) · 사이트나 인터넷 쪽 문제일 수 있어요. 엣지·크롬에서 에듀OK가 열리는지 확인하고, 잠시 뒤 다시 해 주세요');er.to=true;throw er}
    await wait(600)};
  const until=async(js,ms)=>{const t0=Date.now();while(Date.now()-t0<ms){alive();try{if(await wc.executeJavaScript(js))return true}catch(err){}await wait(300)}return false};
  // 로그인 화면 = 보이는 비밀번호 칸이 있고 '로그아웃'이 없음 (로그인된 화면에도 숨은 비밀번호 바꾸기 칸이 있어서)
  const HASX="[...document.querySelectorAll('a,button,input,span')].some(b=>(b.innerText||b.value||'').replace(/\\s/g,'')==='엑셀')";
  const frames=()=>{try{return wc.mainFrame.framesInSubtree}catch(e){return [wc.mainFrame]}};
  const inFrames=async js=>{const L=frames();const R=await Promise.all(L.map(f=>{try{return lim(f.executeJavaScript(js),2500).catch(()=>false)}catch(e){return false}}));return R.find(Boolean)||false};
  const frameDump=async()=>{const out=[];for(const f of frames()){try{out.push(f.url.replace(/[?#].*/,'')+' : '+await lim(f.executeJavaScript("[...document.querySelectorAll('a,button,input[type=button]')].map(b=>(b.innerText||b.value||'').trim()).filter(Boolean).slice(0,30).join(', ')"),2500))}catch(e){out.push(String(f.url).replace(/[?#].*/,'')+' : 못 읽음')}}return out.join('\n')};
  const hasPw="(function(){const v=[...document.querySelectorAll('input[type=password]')].some(i=>i.offsetParent!==null);const out=[...document.querySelectorAll('a,button,input')].some(b=>/로그아웃/.test(b.innerText||b.value||''));return v&&!out})()";
  try{
    const either=hasPw+"||[...document.querySelectorAll('a,button,input')].some(b=>/엑셀/.test(b.innerText||b.value||''))";
    const ready=async ms=>{const t0=Date.now();while(Date.now()-t0<ms){alive();if(await wc.executeJavaScript(either).catch(()=>false)||await inFrames(HASX))return true;await wait(300)}return false};
    await load(EOK_BASE+EOK_HOPE);lg('화면 준비 '+(await ready(10000)?'됨':'안 됨')); // 스크립트로 로그인 화면에 보내는 경우까지 기다림
    if(await wc.executeJavaScript(hasPw).catch(()=>false)){
      /* 4.32.6 에듀OK 로그인에도 문자 2차 인증이 생김(2026-12-11): 로그인 화면에 '2차 인증·인증번호'가 있으면 저장된 아이디·비밀번호만 채워 두고 창을 보여 줌 → 사람이 [인증번호발송]·번호 입력·[인증 후 로그인] → 로그인되면 이어감 (발송 단추·인증번호는 프로그램이 건드리지 않음) */
      const OTPL="(function(){const t=(document.body&&document.body.innerText)||'';return /2차\\s*인증/.test(t)&&/인증번호/.test(t)})()";
      if(await wc.executeJavaScript(OTPL).catch(()=>false)){lg('로그인 화면(문자 2차 인증)\n'+await dom());
        if(hasC){const fill=`(function(id,pw){const p=[...document.querySelectorAll('input[type=password]')].find(i=>i.offsetParent!==null);if(!p)return 'noid';const f=p.form||document;const t=[...f.querySelectorAll('input')].find(i=>i!==p&&/^(text|email|tel|)$/.test(i.type)&&i.offsetParent!==null&&!/인증/.test((i.placeholder||'')+(i.name||'')+(i.id||'')));if(!t)return 'noid';
            const set=(el,v)=>{el.focus();el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))};set(t,id);set(p,pw);return 'filled'})(${JSON.stringify(c.id)},${JSON.stringify(eokPw(c))})`;lg('아이디·비밀번호 채움: '+await wc.executeJavaScript(fill).catch(()=>'err'))}
          /* 4.32.26 에듀OK 안내 팝업(휴대폰 2차 인증 시행 안내)이 처음에 떠서 그 아래 칸·단추가 안 먹던 것 → 사이트의 [확인]과 같은 닫기 함수로 닫음(인증 절차는 그대로 사람이) */
          lg('안내 팝업: '+await wc.executeJavaScript(NOTICE_CLOSE).catch(()=>'err'));
        try{e.sender.send('eokStage','login')}catch(err){}
        softAll();
        human=true;try{w.setTitle('에듀OK · [인증번호발송] → 문자 번호 입력 → [인증 후 로그인]');w.setMenuBarVisibility(false)}catch(err){}giveFocus();setTimeout(giveFocus,400);focusWatch(true);
        let closed=false;w.once('closed',()=>{closed=true});const t1=Date.now();let inOK=false;
        while(!closed&&Date.now()-t1<5*60e3){await wait(700);try{if(closed)break;const u=wc.getURL();if(!(await wc.executeJavaScript(hasPw))&&!(await wc.executeJavaScript(OTPL))&&/^https?:/.test(u)){inOK=true;break}}catch(err){}}
        if(!inOK){lg(closed?'로그인 창을 닫음':'5분 안에 로그인하지 않음');const e3=new Error(closed?'에듀OK 창을 닫아서 받지 않았어요':'5분 안에 로그인하지 않아서 그만뒀어요 · 다시 [받기]를 눌러 주세요');throw e3}
        human=false;focusWatch(false);lg('사람이 로그인함');try{w.setTitle('에듀OK에서 받는 중…')}catch(err){}try{e.sender.send('eokStage','in')}catch(err){}
        await load(EOK_BASE+EOK_HOPE);await ready(10000);
        if(await wc.executeJavaScript(hasPw).catch(()=>false)){lg('로그인 뒤에도 로그인 화면\n'+await dom());const e2=new Error('에듀OK 로그인이 안 됐어요 · 다시 [받기]를 눌러 주세요');e2.login=true;throw e2}}
      else{
      if(!hasC){const e0=new Error('에듀OK 아이디·비밀번호를 먼저 넣어 주세요');e0.login=true;throw e0}
      const js=`(function(id,pw){const p=[...document.querySelectorAll('input[type=password]')].find(i=>i.offsetParent!==null);if(!p)return 'noid';if(p.form&&/pass|pwd/i.test((p.form.getAttribute('action')||'')+(p.form.name||'')))return 'noid';const f=p.form||document;const t=[...f.querySelectorAll('input')].find(i=>i!==p&&/^(text|email|tel|)$/.test(i.type)&&i.offsetParent!==null);
        const set=(el,v)=>{el.focus();el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))};if(!t)return 'noid';set(t,id);set(p,pw);
        const btn=[...document.querySelectorAll('button,input[type=submit],input[type=button],input[type=image],a,img')].find(b=>/로그인/.test((b.innerText||b.value||b.alt||'').trim())&&!/자동/.test(b.innerText||b.value||''));
        if(btn){btn.click();return 'click'}if(p.form&&!/pass|pwd/i.test(p.form.getAttribute('action')||'')){p.form.submit();return 'submit'}p.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:13,bubbles:true}));return 'enter'})(${JSON.stringify(c.id)},${JSON.stringify(eokPw(c))})`;
      lg('로그인 화면\n'+await dom());const r=await wc.executeJavaScript(js).catch(err=>'err');lg('로그인 시도: '+r);if(r==='noid')throw new Error('로그인 칸을 찾지 못했어요 · 에듀OK 화면이 바뀌었을 수 있어요');
      await wait(2500);await load(EOK_BASE+EOK_HOPE);await ready(10000);
      if(await wc.executeJavaScript(hasPw).catch(()=>false)){lg('로그인 뒤에도 로그인 화면\n'+await dom());const e2=new Error('에듀OK 로그인이 안 됐어요 · 아이디·비밀번호를 확인해 주세요');e2.login=true;throw e2}}}
    /* 4.32.48 에듀OK가 로그인을 기억해 인증 창 없이 바로 열리는 날(2026-12-22): 입학희망생 주소를 열어도 재학생 화면(in.asp · 명단은 안쪽 작은 창)으로 가 있어서
       바깥 화면에서만 [엑셀]을 찾다가 '화면을 열지 못했어요'로 멈춤 → (1) 안내 팝업 닫기 (2) 입학희망생이 아니면 메뉴를 눌러 다시 엶 (3) [엑셀]은 안쪽 창까지 찾음 */
    const okX=async ms=>{const t0=Date.now();while(Date.now()-t0<ms){alive();if(await inFrames(HASX))return true;await wait(300)}return false};
    const path0=()=>String(wc.getURL()).replace(/[?#].*/,'').replace(/^https?:\/\/[^/]+/,'');
    if(kind==='hope'&&!/hope_list/.test(wc.getURL())){lg('입학희망생 화면이 아님('+path0()+') → 안내 팝업 닫고 입학희망생 메뉴로');
      try{lg('안내 팝업: '+await wc.executeJavaScript(NOTICE_CLOSE))}catch(err){}
      const ok=await wc.executeJavaScript("(function(){const a=[...document.querySelectorAll('a')].find(x=>(x.innerText||'').replace(/\\s/g,'')==='입학희망생');if(!a)return false;a.click();return true})()").catch(()=>false);
      if(ok)await until("/hope_list/.test(location.href)",8000);if(!/hope_list/.test(wc.getURL()))await load(EOK_BASE+EOK_HOPE);
      if(!/hope_list/.test(wc.getURL())){lg('입학희망생 화면으로 못 감('+path0()+')\n'+await dom());throw new Error('입학희망생 화면으로 가지 못했어요 · 에듀OK 화면이 바뀌었을 수 있어요')}}
    if(!await okX(8000)){lg('[엑셀] 못 찾음('+path0()+')\n'+await frameDump());throw new Error((kind==='hope'?'입학희망생':'에듀OK')+' 화면을 열지 못했어요 · 에듀OK 화면이 바뀌었을 수 있어요')}
    if(kind==='roster'&&/\/in\.asp/.test(path0()))lg('이미 재학생 화면 → 바로 [엑셀]');
    else if(kind==='roster'){
      const ok=await wc.executeJavaScript("(function(){const a=[...document.querySelectorAll('a')].find(x=>(x.innerText||'').replace(/\\s/g,'')==='재학생');if(!a)return false;a.click();return true})()").catch(()=>false);
      if(!ok)throw new Error("'재학생' 메뉴를 찾지 못했어요 · 에듀OK 화면이 바뀌었을 수 있어요");
      await wait(1500);
      // 재학생 화면은 명단이 페이지 안 작은 창(iframe)에 들어 있음 → 모든 창에서 [엑셀]을 찾음
      const t0=Date.now();let okR=false;while(Date.now()-t0<15000){alive();if(!/hope_list/.test(wc.getURL())&&await inFrames(HASX)){okR=true;break}await wait(400)}
      if(!okR){lg('재학생 화면 창들:\n'+await frameDump());throw new Error('재학생 화면을 열지 못했어요')}}
    const OTP="(function(){const t=(document.body&&document.body.innerText)||'';if(!/2차\\s*인증|인증번호/.test(t))return false;return [...document.querySelectorAll('input')].some(i=>i.offsetParent!==null&&/인증번호/.test((i.placeholder||'')+(i.title||'')+(i.name||'')))||/엑셀 다운로드 2차 인증/.test(t)})()";
    /* 4.32.50 [엑셀]을 눌렀다고 적혔는데 실제로는 안 먹던 것(부원장님이 손으로 눌러야 인증 창이 떴음) → 안쪽 창이 다 열린 뒤 · 눈에 보이는 단추만 · 누른 뒤 정말 반응(인증 창·내려받기·새 창)이 왔는지 보고, 없으면 진짜 마우스 누르기로 다시 */
    const XB="const T=x=>(x.innerText||x.value||'').replace(/\\s/g,'');const V=x=>{const r=x.getBoundingClientRect();const c=getComputedStyle(x);return r.width>0&&r.height>0&&c.visibility!=='hidden'&&c.display!=='none'};const A=[...document.querySelectorAll('a,button,input[type=button],input[type=submit],span,div')].filter(x=>T(x)==='엑셀');const S=A.filter(V);const I=S.filter(x=>/^(A|BUTTON|INPUT)$/.test(x.tagName)||x.hasAttribute('onclick'));const b=I[I.length-1]||S[S.length-1];const info=b?(b.tagName+(b.id?'#'+b.id:'')+' 누를때='+String(b.getAttribute('onclick')||b.getAttribute('href')||'-').slice(0,100)+' 후보 '+A.length+'·보임 '+S.length):('후보 '+A.length+'·보임 0');";
    const settle=async f=>{const t0=Date.now();while(Date.now()-t0<8000){alive();if(await lim(f.executeJavaScript("document.readyState==='complete'"),2500).catch(()=>false))break;await wait(300)}await wait(800)};
    const LAY="[...document.querySelectorAll('iframe,div')].some(e=>/^exa_layer/.test(e.name||e.id||'')&&e.getBoundingClientRect().height>40)";
    const reacted=async ms=>{const t0=Date.now();while(Date.now()-t0<ms){alive();if(dlOn||nwOn||await inFrames(OTP)||await inFrames(LAY))return true;await wait(300)}return false};
    let hit=null;for(let k=0;k<2&&!hit;k++){for(const f of frames()){try{if(await lim(f.executeJavaScript("(function(){"+XB+"return !!b})()"),2500)){hit=f;break}}catch(err){}}if(!hit)await wait(1500)}
    if(!hit){lg('[엑셀] 보이는 단추 없음\n'+await frameDump());throw new Error('[엑셀] 버튼을 찾지 못했어요 · 에듀OK 화면이 바뀌었을 수 있어요')}
    await settle(hit);let went=false;
    for(let n=1;n<=3&&!went;n++){alive();let r='';
      if(n!==2)r=await lim(hit.executeJavaScript("(function(){"+XB+"if(!b)return '없음';b.click();return info})()",true),4000).catch(err=>'대답 없음');
      else{const q=await lim(hit.executeJavaScript("(function(){"+XB+"if(!b)return null;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();let x=r.left+r.width/2,y=r.top+r.height/2,w=window;try{while(w!==w.top){const e=w.frameElement;if(!e)return null;const q=e.getBoundingClientRect();x+=q.left+e.clientLeft;y+=q.top+e.clientTop;w=w.parent}}catch(e){return null}return {x:Math.round(x),y:Math.round(y),info:info}})()"),4000).catch(()=>null);
        if(!q){lg('[엑셀] 자리 못 찾음');continue}r='마우스 '+q.x+','+q.y+' '+q.info;giveFocus();await wait(150);const M=(type,o)=>wc.sendInputEvent(Object.assign({type,x:q.x,y:q.y},o||{}));M('mouseMove');await wait(60);M('mouseDown',{button:'left',clickCount:1});await wait(60);M('mouseUp',{button:'left',clickCount:1})}
      went=await reacted(4000);lg('[엑셀] 누름 '+n+'번째 · '+r+' → '+(went?'반응 있음':'반응 없음'))}
    if(!went)lg('[엑셀] 세 번 눌러도 반응 없음 · 사람이 직접 누르면 이어감\n'+await frameDump());
    /* 4.32.3 에듀OK가 엑셀 받기에 문자 2차 인증을 넣음(2026-12): 인증 창이 뜨면 에듀OK 창을 보여 주고, 사람이 직접 인증번호를 넣고 [인증 후 다운로드]를 누르면 내려오는 파일을 받아 이어감 — 인증번호는 프로그램이 다루지 않음(보내기 단추도 사람이 누름) */
    let got=null;{const t0=Date.now();let otp=false;while(Date.now()-t0<12000&&!got){alive();got=await Promise.race([dlP,wait(500).then(()=>null)]);if(!got&&!dlOn&&(!went||await inFrames(OTP)||await inFrames(LAY))){otp=true;break}}
      if(!got&&otp){lg('2차 인증 창이 뜸 → 에듀OK 창을 보여 주고 기다림');try{e.sender.send('eokStage','otp')}catch(err){}
        softAll(); /* 사람이 쓰는 동안은 에듀OK 알림(인증번호 틀림 등)이 화면 위쪽 띠로 보이게 */
        human=true;try{w.setTitle('에듀OK · 문자 인증번호를 넣고 [인증 후 다운로드]를 눌러 주세요');w.setMenuBarVisibility(false)}catch(err){}giveFocus();setTimeout(giveFocus,400);focusWatch(true);
        let closed=false;w.once('closed',()=>{closed=true});const t1=Date.now();while(!got&&!closed&&Date.now()-t1<5*60e3)got=await Promise.race([dlP,wait(700).then(()=>null)]);
        if(!got){lg(closed?'인증 창을 닫음':'5분 안에 인증하지 않음');throw new Error(closed?'에듀OK 창을 닫아서 받지 않았어요':'5분 안에 인증하지 않아서 그만뒀어요 · 다시 [받기]를 눌러 주세요')}
        human=false;focusWatch(false);try{w.hide()}catch(err){}}
      else if(!got)got=await Promise.race([dlP,wait(20000).then(()=>null)])}
    if(!got||!got.buf||!got.buf.length)throw new Error('엑셀 파일을 받지 못했어요 · 잠시 뒤 다시 해 주세요');
    const cc=eokRead();if(cc[o.branch]){cc[o.branch].at=Date.now();fs.writeFileSync(EOKF,JSON.stringify(cc))}
    lg('받음 '+got.name+' '+got.buf.length+'바이트');try{fs.writeFileSync(path.join(DATA,'eok_log.txt'),LOG.join('\n'))}catch(e){}
    return {ok:true,b64:got.buf.toString('base64'),name:got.name}
  }catch(err){lg('실패: '+(err.message||err));if(!err.login&&!err.to)lg(await dom());try{fs.writeFileSync(path.join(DATA,'eok_log.txt'),LOG.join('\n'))}catch(e){}return {ok:false,err:err.message||String(err),login:!!err.login}}
  finally{try{ses.webRequest.onErrorOccurred(null)}catch(err){}clearTimeout(lgT);lgW();ses.removeListener('will-download',onDl);if(!process.env.YMT_EOK_SHOW)kill();EOKBUSY=false}});

/* ===== 4.02.1 Y-Note 수업 기록 → 진행 교재 (프로그램 관리자 PC만 · 편의기능이라 조용히: 실패해도 알림 없음)
   폴더 = 동기화 폴더(…\1. 프로그램\Y-MATH시간표)\Y-Note기록 · key.pub(관리자 공개키 · 개인키는 이 PC data\ynkey.json에만) · 선생님.json · 기록\<기기>_<YYYY-MM>.jsonl(한 줄씩 RSA-OAEP+AES-GCM)
   시험용: YMT_YNDIR 로 폴더 바꿈 ===== */
const YNK=path.join(DATA,'ynkey.json');const ynDir=()=>process.env.YMT_YNDIR||(nsRoot()?path.join(nsRoot(),'Y-Note기록'):'');
function ynKey(){try{const k=JSON.parse(fs.readFileSync(YNK,'utf8'));if(k.pub&&k.priv)return k}catch(e){}const {publicKey,privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});const k={pub:publicKey,priv:privateKey,at:Date.now()};fs.writeFileSync(YNK,JSON.stringify(k),'utf8');return k}
ipcMain.handle('ynSetup',async(e,o)=>{const d=ynDir();if(!d)return {ok:false,err:'나스 동기화가 꺼져 있어요'};try{await nsT(fs.promises.mkdir(path.join(d,'기록'),{recursive:true}),5000);const k=ynKey();
  const kp=path.join(d,'key.pub');let cur='';try{cur=await nsT(fs.promises.readFile(kp,'utf8'),5000)}catch(err){}if(cur!==k.pub)await nsT(fs.promises.writeFile(kp,k.pub,'utf8'),5000);
  const names=[...new Set(((o&&o.names)||[]).map(x=>String(x).trim()).filter(Boolean))].sort();const tp=path.join(d,'선생님.json');let old=null;try{old=JSON.parse(await nsT(fs.promises.readFile(tp,'utf8'),5000))}catch(err){}
  if(!old||JSON.stringify(old.names)!==JSON.stringify(names))await nsT(fs.promises.writeFile(tp,JSON.stringify({at:Date.now(),names}),'utf8'),5000);
  /* 시간표.json : Y-Note 추천 교재용 (반 이름·시간만 · 바뀐 때만 · 임시로 쓰고 이름 바꿈 · 실패는 조용히) */
  if(o&&o.tt&&typeof o.tt==='object'){try{const T={};const hm=x=>/^\d\d:\d\d$/.test(String(x||''));names.forEach(n=>{T[n]=(Array.isArray(o.tt[n])?o.tt[n]:[]).filter(x=>x&&x.d>=1&&x.d<=7&&hm(x.s)&&x.c).map(x=>{const r={d:x.d|0,s:String(x.s)};if(hm(x.e))r.e=String(x.e);r.c=String(x.c).slice(0,60);return r})});
    const sp=path.join(d,'시간표.json');let so=null;try{so=JSON.parse(await nsT(fs.promises.readFile(sp,'utf8'),5000))}catch(err){}
    if(!so||so.v!==1||JSON.stringify(so.teachers)!==JSON.stringify(T)){const tmp=sp+'.tmp';await nsT(fs.promises.writeFile(tmp,JSON.stringify({v:1,at:Date.now(),teachers:T}),'utf8'),5000);await nsRen(tmp,sp)}}catch(err){try{logErr('ynTT',err)}catch(e2){}}}
  return {ok:true}}catch(err){return {ok:false,err:String(err.message||err)}}});
/* 4.18.0 Y-Work 연동용 내보내기: …\Y-MATH시간표\Y-Work연동\시간표_내보내기.json (관리자 PC · 평문 · 바뀐 때만 · 임시로 쓰고 이름 바꿈) */
const ywDir=()=>process.env.YMT_YWDIR||(nsRoot()?path.join(nsRoot(),'Y-Work연동'):'');
ipcMain.handle('ywExport',async(e,j)=>{const d=ywDir();if(!d)return {ok:false,err:'나스 동기화가 꺼져 있어요'};try{const o=JSON.parse(String(j||''));if(!o||o.kind!=='ymt-timetable-export'||!Array.isArray(o.branches))return {ok:false,err:'꼴이 달라요'};
  await nsT(fs.promises.mkdir(d,{recursive:true}),5000);const sp=path.join(d,'시간표_내보내기.json');
  let so=null;try{so=JSON.parse(await nsT(fs.promises.readFile(sp,'utf8'),5000))}catch(err){}if(so&&JSON.stringify(so.branches)===JSON.stringify(o.branches)&&so.app===o.app)return {ok:true,same:1};
  o.at=Date.now();o.atText=new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});const tmp=sp+'.tmp';await nsT(fs.promises.writeFile(tmp,JSON.stringify(o,null,1),'utf8'),5000);await nsRen(tmp,sp);return {ok:true}}catch(err){try{logErr('ywExport',err)}catch(e2){}return {ok:false,err:String(err.message||err)}}});
/* 4.32.37 [Y-Work로 전체 보내기] — 관리자 PC가 지점 · 공유 자료를 Y-Work 서버(/api/ymt/import/…)로 바로 보냄 (설계.md 9장 · 구름 18)
   업로드 열쇠는 화면에서 부원장님이 넣은 것을 그때그때 머리글로만 실어 보냄 — 어디에도 저장 · 기록하지 않음 · 평문 파일도 만들지 않음 */
const YWI_PATH={branch:1,shared:1,done:1};
ipcMain.handle('ywImport',async(e,o)=>{try{const c=syCfg();if(c.on&&c.role!=='owner')return {ok:false,err:'프로그램 관리자 PC에서만 보낼 수 있어요'};
  o=o||{};const base=String(o.base||'').trim().replace(/\/+$/,'');if(!/^https:\/\/[\w.-]+(:\d{2,5})?$/.test(base)&&!process.env.YMT_YWI_TEST)return {ok:false,err:'주소는 https:// 로 시작해야 해요 (예: https://ymath.familyds.com:8443)'};
  const key=String(o.key||'').trim();if(!key||key.length>300)return {ok:false,err:'업로드 열쇠를 넣어 주세요'};if(!YWI_PATH[o.path])return {ok:false,err:'길이 달라요'};
  const body=JSON.stringify(o.body||{});if(body.length>8*1024*1024)return {ok:false,err:`자료가 8MB를 넘어요 (${Math.round(body.length/1048576*10)/10}MB)`};
  const ac=new AbortController();const tm=setTimeout(()=>ac.abort(),90000);let r;
  try{r=await fetch(base+'/api/ymt/import/'+o.path,{method:'POST',headers:{'Content-Type':'application/json','X-Ymt-Upload-Key':key,'User-Agent':'ymath-timetable'},body,signal:ac.signal})}
  catch(err){return {ok:false,err:ac.signal.aborted?'서버가 90초 동안 답하지 않았어요':'Y-Work 서버에 연결하지 못했어요 · 주소와 인터넷을 확인해 주세요'}}finally{clearTimeout(tm)}
  let j=null;try{j=await r.json()}catch(err){}
  if(r.status>=200&&r.status<300)return Object.assign({ok:true,status:r.status},j&&typeof j==='object'?j:{});
  return {ok:false,status:r.status,code:(j&&j.code)||'',err:(j&&(j.error||j.err))||(r.status===401||r.status===403?'열쇠가 맞지 않거나 시간이 지났어요':r.status===429?'여러 번 틀려서 잠시 막혔어요 · 10분 뒤 다시 해 주세요':`서버 오류 ${r.status}`)}}
  catch(err){try{logErr('ywImport',err)}catch(e2){}return {ok:false,err:String(err.message||err)}}});
const YNC={};/* 파일별 풀어 둔 것 (크기·시각 같으면 다시 안 풂) */
function ynDec(priv,line){try{const o=JSON.parse(line);if(o.e!==1)return null;const key=crypto.privateDecrypt({key:priv,padding:crypto.constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(o.k,'base64'));const dc=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(o.iv,'base64'));dc.setAuthTag(Buffer.from(o.tag,'base64'));const r=JSON.parse(Buffer.concat([dc.update(Buffer.from(o.ct,'base64')),dc.final()]).toString('utf8'));return r&&typeof r==='object'?r:null}catch(e){return null}}
ipcMain.handle('ynLogs',async(e,o)=>{const d=ynDir();if(!d)return {ok:false,err:'나스 동기화가 꺼져 있어요'};let k;try{k=JSON.parse(fs.readFileSync(YNK,'utf8'))}catch(err){return {ok:false,err:'열쇠가 아직 없어요'}}
  try{const dir=path.join(d,'기록');const since=Date.now()-((o&&o.days)||45)*864e5;const mon=new Date(since).toISOString().slice(0,7);let fl=[];try{fl=await nsT(fs.promises.readdir(dir),5000)}catch(err){if(err.code==='ENOENT')return {ok:true,recs:[]};throw err}
    const out=[];for(const f of fl.filter(f=>/_(\d{4}-\d{2})\.jsonl$/.test(f)&&f.match(/_(\d{4}-\d{2})\.jsonl$/)[1]>=mon)){const fp=path.join(dir,f);const st=await nsT(fs.promises.stat(fp),5000);const sig=st.size+':'+st.mtimeMs;
      if(!YNC[f]||YNC[f].sig!==sig){const txt=await nsT(fs.promises.readFile(fp,'utf8'),15000);const KS=ynKeys();YNC[f]={sig,recs:txt.split(/\r?\n/).filter(Boolean).map(l=>{for(const pk of KS){const x=ynDec(pk,l);if(x)return x}return null}).filter(r=>r&&r.n&&r.a&&r.s>0)}}
      YNC[f].recs.forEach(r=>{if(r.a>=since)out.push({t:String(r.t||''),d:String(r.d||''),n:String(r.n).slice(0,80),tg:Array.isArray(r.tg)?r.tg.slice(0,8).map(String):[],a:+r.a,s:Math.min(+r.s,6*3600),yv:String(r.yv||'').slice(0,20)})})}
    /* 4.08.0 노트북별 Y-Note 판: 올라와 있는 최신 판(…\1. 프로그램\Y-Note\version.json · 평문 · 읽기만) · 없으면 null */
    let latest=null;try{const j=JSON.parse(await nsT(fs.promises.readFile(path.join(d,'..','..','Y-Note','version.json'),'utf8'),5000));if(j&&j.ver)latest={ver:String(j.ver).slice(0,20),at:+j.at||0}}catch(err){}
    return {ok:true,recs:out,latest}}catch(err){return {ok:false,err:String(err.message||err)}}});
/* 4.02.2 진행 교재 표지: 웹 그림 끌어놓기·붙여넣기 → 그림만 받아 옴 (이미지 형식·5MB 이하·15초) */
ipcMain.handle('fetchImg',async(e,u)=>{try{u=String(u||'');if(!/^https?:\/\//i.test(u))return {ok:false,err:'그림 주소가 아니에요'};const ac=new AbortController();const tm=setTimeout(()=>ac.abort(),15000);
  const r=await fetch(u,{signal:ac.signal,headers:{'User-Agent':'Mozilla/5.0','Accept':'image/*'}});clearTimeout(tm);const ct=(r.headers.get('content-type')||'').split(';')[0];if(!r.ok||!/^image\//.test(ct))return {ok:false,err:'그림을 가져오지 못했어요'};
  const buf=Buffer.from(await r.arrayBuffer());if(buf.length>5*1024*1024)return {ok:false,err:'그림이 너무 커요'};return {ok:true,data:`data:${ct};base64,${buf.toString('base64')}`}}catch(err){return {ok:false,err:'그림을 가져오지 못했어요'}}});
/* 4.02.2 Y-Note 기록 열쇠 백업·되살리기 (관리자 PC) · 되살리면 지금 열쇠는 old 에 남겨 둬서 그동안 쌓인 기록도 풂 */
function ynKeys(){try{const k=JSON.parse(fs.readFileSync(YNK,'utf8'));return [k.priv,...(k.old||[])].filter(Boolean)}catch(e){return []}}
ipcMain.handle('ynKeyBackup',async()=>{let k;try{k=JSON.parse(fs.readFileSync(YNK,'utf8'))}catch(e){return {ok:false,err:'아직 열쇠가 없어요'}}
  const r=await dialog.showSaveDialog(win,{title:'Y-Note 기록 열쇠 백업',defaultPath:path.join(app.getPath('desktop'),`Y-Note기록_열쇠_${new Date().toISOString().slice(0,10)}.ymtkey`),filters:[{name:'열쇠',extensions:['ymtkey']}]});if(r.canceled||!r.filePath)return {ok:false,cancel:true};
  fs.writeFileSync(r.filePath,JSON.stringify({kind:'ymt-ynkey',v:1,at:Date.now(),pub:k.pub,priv:k.priv,old:k.old||[]}),'utf8');return {ok:true,path:r.filePath}});
ipcMain.handle('ynKeyRestore',async()=>{const r=await dialog.showOpenDialog(win,{title:'Y-Note 기록 열쇠 되살리기',filters:[{name:'열쇠',extensions:['ymtkey','json']}],properties:['openFile']});if(r.canceled||!r.filePaths[0])return {ok:false,cancel:true};
  try{const n=JSON.parse(fs.readFileSync(r.filePaths[0],'utf8'));if(!n.pub||!n.priv)throw 0;const pub=crypto.createPublicKey(crypto.createPrivateKey(n.priv)).export({type:'spki',format:'pem'});if(String(pub).trim()!==String(n.pub).trim())throw 0;
    let cur=null;try{cur=JSON.parse(fs.readFileSync(YNK,'utf8'))}catch(e){}const old=[...new Set([...(cur&&cur.priv&&cur.priv!==n.priv?[cur.priv]:[]),...(cur&&cur.old||[]),...(n.old||[])])].filter(x=>x!==n.priv);
    fs.writeFileSync(YNK,JSON.stringify({pub:n.pub,priv:n.priv,old,at:Date.now()}),'utf8');for(const f in YNC)delete YNC[f];return {ok:true}}catch(e){return {ok:false,err:'열쇠 파일이 아니에요'}}});
