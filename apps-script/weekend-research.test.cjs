// Offline regression checks. No network, credentials, Apps Script writes, or TTS.
// Run: node apps-script/weekend-research.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'Code.gs'), 'utf8');
const date = '2026-12-26';
const session = 'High-Conviction Growth Stock';
const rh = ['Briefing DAte','Session','Headline','Full Summary','Original Source URLs'];
const ih = ['Briefing Date (YYYY-MM-DD)','Session','Stock','Stock Exchange','Ticker','Google Finance Ticker','Full Ticker','Sector','Sub Sector','Buy Zone','Sell Targets','Low (buy price)','High (sell/trim price)','Currency','Moat / Patent Edge','YoY Sales Growth','Order Backlog / Intake','Key Catalysts','Headline','Full Summary','Original Source URLs','Status','Company Logo','Country Flag'];
function fixture() {
  // Synthetic receipt URLs, deliberately non-public fields must never enter narration.
  // Numeric test values reflect the four-company dated sample; no private workbook rows.
  const specs = [
    ['Rolls-Royce Holdings plc','LON','RR.','£11.4bn revenue +21% YoY','£8.6bn order backlog','1,500p','29.8','24','28'],
    ['Siemens Energy AG','ETR','ENR','€44.2bn comparable revenue +15.5% YoY','€164bn record backlog; €68.1bn orders','€136.84','20.3','21','28'],
    ['Safran SA','EPA','SAF','€26.6bn revenue +17% YoY','LEAP deliveries +26% YoY; multi-year backlog','€331.20','27.4','25','28'],
    ['RENK Group AG','ETR','R3NK','€982m revenue +5.8% YoY','€7.6bn backlog; intake +33.6% YoY','€38.82','18.8','20','26']
  ];
  const ideas = specs.map(([name,exchange,ticker,growth,backlog,price,pe,score,assessed],i) => {
    const listing=exchange+':'+ticker;
    return [date,session,name,exchange,ticker,ticker,listing,'Industrials','Public sector',
      'PRIVATE-ZONE','PRIVATE-TARGET','999999','888888','GBP',
      'Specialised technology and long-term service demand in an established industry.',
      'Recent reported figures: '+growth+'.', backlog+'.',
      'Capacity expansion and delivery schedules matter for future operating performance.',
      name+' ('+listing+')','Trading at '+price+' as of 24 Dec 2026. '+pe+'x forward P/E. BTT v1.7 Score: '+score+'/'+assessed+' assessed of 31. PRIVATE PORTFOLIO',
      'https://issuer'+i+'.example/research', 'NEW','',''];
  });
  return {ideas:[[...ih],...ideas],reports:[[...rh],[date,session,'UK & European Growth Replacement Screen',
    ideas.map(r=>r[2]+' ('+r[6]+')').join('; '),ideas.map(r=>r[20]).join(' ; ')]]};
}
const plan = new Function('date','reports','ideas',source+'\nreturn weekendResearchPlan_(date,reports,ideas);');
const f = fixture();
const p = plan(date,f.reports,f.ideas);
assert.deepEqual(p.companies.map(c=>c.listing),['LON:RR.','ETR:ENR','EPA:SAF','ETR:R3NK']);
assert.ok(p.wordCount>=230 && p.wordCount<=740);
assert.ok(p.transcript.includes('11.4 billion pounds'));
assert.ok(p.transcript.includes('164 billion euros'));
assert.ok(!/https?:\/\/|PRIVATE|999999|888888/.test(p.transcript));
function invalid(modify) {const x=fixture();modify(x);assert.equal(plan(date,x.reports,x.ideas),null);}
invalid(x=>x.reports.splice(1));
invalid(x=>x.reports.push([...x.reports[1]]));
invalid(x=>x.reports[1][0]='2026-12-19');
invalid(x=>x.reports[1][1]='Weekly Global Wrap-up');
invalid(x=>x.ideas.splice(1,2));
invalid(x=>x.ideas.push([...x.ideas[1]]));
invalid(x=>x.ideas[1][20]='');
invalid(x=>x.ideas[1][20]='https://random.example/source');
invalid(x=>x.ideas[1][6]='NASDAQ:RR.');
invalid(x=>x.ideas[0][14]='Comments');
invalid(x=>x.ideas[1][14]='Your portfolio holding is 5 shares');
invalid(x=>x.ideas[1][20]='https://docs.google.com/private');
invalid(x=>x.reports[1][3]=x.reports[1][3].replace('LON:RR.','NYSE:RR.'));
invalid(x=>x.ideas[1][15]='');
invalid(x=>x.reports[1][4]+=' ; https://random.example/source');
assert.equal(plan('2026-12-27',f.reports,f.ideas),null);
assert.equal(plan('2027-01-02',f.reports,f.ideas),null);
{
  const x=fixture(),row=[...x.ideas[1]];
  Object.assign(row,{2:'Fixture Company',3:'LON',4:'FIX',6:'LON:FIX',18:'Fixture (LON:FIX)',19:'Trading at £12. BTT v1.7 Score: 20/28 assessed of 31.',20:'https://fictional.example/latest'});
  x.ideas.push(row); x.reports[1][3]+=' Fixture (LON:FIX).'; x.reports[1][4]+=' ; '+row[20];
  assert.equal(plan(date,x.reports,x.ideas).companies.length,5);
}
const workerWrapper = "\nconst vars={reads:[],synth:[],queued:[],logged:[],errors:[],logs:[],released:0,attempts:JSON.parse(JSON.stringify(cfg.props||{}))};\nconst fakeSheet=(name)=>{\n  const rows=(name===\"Reports\" ? fixture.reports : name===\"ideas\" ? fixture.ideas : name===\"News_Feed\" ? cfg.news : undefined);\n  if(!rows)return null;\n  return {getLastRow:()=>rows.length,getRange:(r,c,n,k)=>({getDisplayValues:()=>rows.slice(r-1,r-1+n).map(row=>row.slice(c-1,c-1+k))}),getDataRange:()=>({getDisplayValues:()=>rows.map(row=>row.slice())})};\n};\nlet LockService={getScriptLock:()=>({tryLock:()=>cfg.lock!==false,releaseLock:()=>vars.released++})};\nlet Utilities={formatDate:(d,t,fmt)=>fmt===\"yyyy-MM-dd\"?cfg.date:fmt===\"H\"?String(cfg.hour):fmt===\"HHmm\"?String(cfg.hour).padStart(2,\"0\")+\"30\":fmt===\"d\"?String(Number(cfg.date.slice(8))):fmt===\"MMMM\"?\"December\":cfg.date+\" 08:30:00\"};\nlet SpreadsheetApp={openById:()=>({getSheetByName:name=>{vars.reads.push(name);return fakeSheet(name)}})};\nlet PropertiesService={getScriptProperties:()=>({\n getProperty:key=>key===\"GEMINI_API_KEY\"?\"fake-key\":vars.attempts[key]||null,\n setProperty:(key,value)=>vars.attempts[key]=value,\n deleteProperty:key=>delete vars.attempts[key]\n})};\nlet console={log:(...args)=>vars.logs.push(args.join(\" \")),error:(...args)=>vars.errors.push(args.join(\" \"))};\npodcastLogStatus_=()=>cfg.logStatus||\"\";\npodcastMp3Live_=()=>cfg.live||\"\";\nqueueFileExists_=()=>!!cfg.queued;\npodcastEditionReady_=(date,session,count)=>{vars.readyChecks=(vars.readyChecks||0)+1;return cfg.ready!==false&&count>0};\ngeneratePodcastWav_=(transcript,key)=>{vars.synth.push(transcript);return [1,2,3]};\nqueuePodcastWav_=(meta,bytes)=>vars.queued.push(meta);\nlogPodcastQueued_=(date,session,count)=>vars.logged.push({date,session,count});\nlogPodcastError_=(date,session)=>vars.errors.push({date,session});\nhandoverPrivateRecordings_=()=>{vars.handover=(vars.handover||0)+1;};\nif(cfg.scheduler)scheduledPodcastBriefing();else generatePrivateNewsBriefing();\nreturn vars;\n";
function run(cfg,fixtureData=fixture()) {return new Function('cfg','fixture',source+workerWrapper)(cfg,fixtureData);}
const news=(d,s)=>[['Date','Session','Headline','Summary','ID'],[d,s,'News title','News summary.','unique1']];
let r=run({date,hour:9,news:news(date,'UK Morning'),scheduler:true});
assert.equal(r.synth.length,1);
assert.equal(r.handover,1);
assert.deepEqual(r.logged,[{date,session:'UK Morning',count:4}]);
assert.equal(r.queued[0].edition,'morning');
assert.ok(r.queued[0].title.includes('UK Morning Briefing'));
assert.ok(r.queued[0].title.includes('Weekend Research'));
assert.equal(r.readyChecks||0,0);
assert.equal(r.attempts.PODCAST_ATTEMPTS_morning,JSON.stringify({date,count:1}));
assert.equal(r.released,1);
assert.deepEqual(r.reads,['Reports','ideas']);
let absent=fixture();absent.reports.splice(1);
r=run({date,hour:9,news:news(date,'UK Morning')},absent);
assert.equal(r.synth.length,0);assert.equal(Object.keys(r.attempts).length,0);
assert.equal(r.errors.length,0);assert.equal(r.released,1);
for(const cfg of [{logStatus:'GENERATED'},{logStatus:'QUEUED'},{logStatus:'PUBLISHED'},{live:'url'},{queued:true},
  {props:{PODCAST_ATTEMPTS_morning:JSON.stringify({date,count:2})}}]) {
  assert.equal(run({date,hour:9,news:news(date,'UK Morning'),...cfg}).synth.length,0);
}
for(const [d,h,s] of [['2026-12-25',9,'UK Morning'],['2026-12-27',9,'UK Morning'],[date,22,'UK Evening']]) {
  const r=run({date:d,hour:h,news:news(d,s),scheduler:true});
  assert.equal(r.synth.length,1);assert.equal(r.logged[0].session,s);assert.equal(r.readyChecks,1);
  assert.ok(r.synth[0].includes('News title.'));assert.ok(!r.reads.includes('Reports'));
  assert.ok(!r.queued[0].title.includes('Weekend Research'));
}
const meta = new Function('date','session',source+'\nreturn briefingCopy_(date,session);')(date,'UK Morning');
assert.equal(meta.edition,'morning');
assert.ok(meta.title.includes('Weekend Research'));
console.log('PASS: weekend exact-match, fail-closed, existing worker and fallback metadata regression checks.');
