// Run with the installed runtime, from the isolated installation. No calls to Douyin.
const assert=require('node:assert/strict'), fs=require('node:fs'), net=require('node:net');
const {once}=require('node:events'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process'),{setTimeout:delay}=require('node:timers/promises');
const base=process.cwd(),load=file=>require(path.resolve(base,file));
assert(fs.existsSync('../test.ini')&&path.basename(base)==='douyin-cli');
assert(!fs.existsSync('config.json')&&!fs.existsSync('storage/studio-tasks.json'));
process.env.STUDIO_READ_ONLY='1';process.env.STUDIO_LOCAL_VISION='1';
process.env.DOUYIN_STORAGE_DIR=path.resolve('storage');
process.env.PATH=process.env.SystemRoot+'\\System32';
async function main(){
  const servers=[net.createServer(),net.createServer()];
  await Promise.all(servers.map(s=>once(s.listen(0,'127.0.0.1'),'listening')));
  const [port,bridgePort]=servers.map(s=>s.address().port);
  await Promise.all(servers.map(s=>new Promise(resolve=>s.close(resolve))));
  const server=load('studio/server').start({port,bridgePort});
  await once(server.ui,'listening'); await delay(250);
  const origin='http://127.0.0.1:'+port;
  async function post(route,data={},status=200) {
    const res=await fetch(origin+'/'+route,{method:'POST',headers:{origin,'X-Studio':'1','Content-Type':'application/json'},body:JSON.stringify(data)});
    assert.equal(res.status,status,route);return res.json();
  }
  try {
    const s=await post('state');
    assert(s.readOnly&&s.model.ready&&s.model.local&&s.bridge&&s.ffmpeg);
    assert.equal(s.accounts.length+s.jobs.length,0);
    const secret=load('config.json').bridge.token;
    assert.equal(secret.length,64);
    assert((await post('script',{copy:true})).script.includes(secret));
    assert(!JSON.stringify(s).includes(secret));
    for (const url of ['/','/guide.html','/brand.svg','/app.css','/app.js','/icon/plug.svg','/icon/sparkles.svg'])
      assert.equal((await fetch(origin+url)).status,200,url);
    for (const req of ['send','start'])await post(req,{auto:true},403);
    const db=load('lib/memory/db');
    assert.equal(db.getDb().prepare('SELECT 1 as n').get().n,1);db.closeDb();
    console.log('OK clean state, connection script, read-only gates, pages, icons, SQLite');
    for (const mode of ['video','reply','vision']) {
      const {id}=await post('start',{mode,demo:true,auto:false,match:['门票'],keywords:['山间'],template:'{作者}，风景真好',limit:1,scan:10,per:1});
      for(let i=0;i<70 && (await post('state')).active;i++)await delay(100);
      const job=await post('task',{id});
      assert.equal(job.state,'done',job.info);assert.equal(job.rows.length,1);assert.equal(job.rows[0].status,'draft');
      console.log('OK demo',mode);
    }
    const binary=path.resolve('runtime/ffmpeg/ffmpeg.exe');
    function run(args){return execFileSync(binary,['-nostdin','-v','error',...args],{windowsHide:true,timeout:15000})}
    const example=path.resolve('storage','sample.mp4');
    run(['-f','lavfi','-i','color=c=red:size=384x256:duration=2','-c:v','mpeg4','-y',example]);
    const jpg=run(['-protocol_whitelist','file,pipe','-ss','0.3','-f','mov','-i',example,'-an','-frames:v','1','-vf','scale=320:320:force_original_aspect_ratio=decrease','-q:v','4','-f','image2pipe','-vcodec','mjpeg','pipe:1']);
    assert(jpg[0]===255&&jpg[1]===216);fs.unlinkSync(example);
    console.log('OK FFmpeg MP4 frame',jpg.length);
    const lm=load('studio/local-vision');
    const signal=AbortSignal.timeout(130000);
    await lm.withLocalModel(signal,async llm=>{
      const res=await fetch(llm.base_url+'/chat/completions',{method:'POST',signal,
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+llm.api_key},
        body:JSON.stringify({model:llm.model,temperature:0,max_tokens:24,messages:[{role:'user',content:[
          {type:'image_url',image_url:{url:'data:image/jpeg;base64,'+jpg.toString('base64')}},
          {type:'text',text:'图片是什么颜色？只回答中文颜色。'}]}]})});
      assert.equal(res.status,200);const text=(await res.json()).choices[0].message.content;
      assert.match(text,/红/);console.log('OK local image inference',text.slice(0,16));
    });
    console.log('PASS');
  }finally{server.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
