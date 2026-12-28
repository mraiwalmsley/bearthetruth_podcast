const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const wav = Array.from(new Int8Array(fs.readFileSync(process.argv[2])));
const state = new Map(), queued = [], logs = [];
const rows = [['Date'], ...['Morning','Evening'].map(name =>
  ['2026-12-28','UK '+name,'GENERATED','3','190',String(wav.length),name,'private'])];
const sheet = {
  getDataRange:()=>({getDisplayValues:()=>rows}),
  getRange:(i,j)=>({
    setValue:x=>rows[i-1][j-1]=x,
    setValues:([r])=>rows[i-1]=r,
    setNumberFormat:()=>{}
  })
};
const ctx = {
  console:{log(){},error:x=>logs.push(x)},
  SpreadsheetApp:{openById:()=>({getSheetByName:()=>sheet}),flush(){}},
  LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
  DriveApp:{getFileById:name=>({
    getName:()=> 'BearTheTruth-2026-12-28-'+name.toLowerCase()+'.wav',
    getSize:()=>wav.length,getBlob:()=>({getBytes:()=>wav})
  })},
  PropertiesService:{getScriptProperties:()=>({
    getProperty:k=>state.get(k),setProperty:(k,v)=>state.set(k,v),deleteProperty:k=>state.delete(k)
  })},Utilities:{formatDate:()=> 'date',base64Encode:()=> 'encoded'}
};
vm.runInNewContext(fs.readFileSync('apps-script/Code.gs','utf8'),ctx);
ctx.validatePodcastWav_(wav);
assert.equal(ctx.podcastWavDuration_(wav),190);
assert.throws(()=>ctx.queuePodcastWav_({},wav), /TOKEN/);
assert.throws(()=>ctx.queuePodcastWav_({},{length:24000001}),/size/);
ctx.queueFileExists_=()=>false;
ctx.briefingCopy_=(d,s)=>s;
ctx.podcastMp3Live_=()=>'';
let fail=true;
ctx.queuePodcastWav_=session=>{
  if(fail && session==='UK Morning') throw Error('GitHub HTTP 503');
  queued.push(session);
};
ctx.handoverPrivateRecordings_();
assert.match(rows[1][11],/503/);
assert.equal(rows[2][2],'QUEUED');
assert.equal(logs.length,1);
ctx.handoverPrivateRecordings_();
assert.equal(logs.length,1);
fail=false;
state.clear();
ctx.handoverPrivateRecordings_();
assert.deepEqual(queued,['UK Evening','UK Morning']);
ctx.podcastMp3Live_=()=> 'live';
ctx.handoverPrivateRecordings_();
assert.ok(rows.slice(1).every(r=>r[2]==='PUBLISHED' && r[7]==='live' && !r[11]));
console.log('PASS: existing WAV, retry delay, separate editions, publication and readback');
