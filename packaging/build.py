"""Build a clean offline installer. No data directories are ever copied recursively."""
from pathlib import Path
import os,subprocess as sp,sys,hashlib,json,shutil,re,zipfile
root=Path(__file__).resolve().parents[1]
os.chdir(root)
out=root/'dist'
out.mkdir(exist_ok=True,parents=True)
installer=out/'拾言 v1.1.1 更新版 - Windows x64 安装包.exe'
work=root/'storage/build-v1'
stage=work/'payload'
app='douyin-cli/'
pack=root/'packaging'
model=root/'storage/local-vision'
node=Path(shutil.which('node.exe'))
csc=Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
nsis=shutil.which('makensis.exe') or next((Path(os.environ['LOCALAPPDATA'])/'electron-builder/Cache/nsis-3.0.4.1').rglob('Bin/makensis.exe'))
def digest(p):
    with open(p,'rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def verify(p,sha):
    if digest(p)!=sha:raise ValueError('Hash mismatch '+str(p))
def put(src,name):
    p=stage/name
    p.parent.mkdir(exist_ok=True,parents=True)
    if isinstance(src,bytes):p.write_bytes(src)
    else:shutil.copyfile(src,p)
if stage.exists():
    if stage.resolve()!=root/'storage/build-v1/payload' or stage.is_symlink():raise RuntimeError('unsafe staging path')
    shutil.rmtree(stage)
sp.run([sys.executable,'packaging/render.py'],check=True)
verify(node,'f5109dc868ec38703ad8f305e0aceece717cb60d4889873f434017af4e96cccb')
verify(work/'vc_redist.x64.exe','cc0ff0eb1dc3f5188ae6300faef32bf5beeba4bdd6e8e445a9184072096b713b')
verify(work/'ff.zip','57debb6c20f70bc884c2167a2b2a0ece861ec5baef7b27d4d0a7770444523a05')
verify(work/'FFmpeg-fc652537fd.tar.gz','6067cdf2af74d616b3dd627112e3f22ed723ff3cdeea0e68e0395950939c750f')
verify(work/'FFmpeg-Builds.tar.gz','5e8636cc19ce71e1c162d25173250302a458b9ea6d0a919836f70da569340540')
llama=model/'llama-b13528-bin-win-vulkan-x64.zip'
verify(llama,'edeb03795d53cf4150749a99e7e0eb57ed569c39e9856c00ec9b112a1bb52066')
put(node,app+'runtime/node.exe')
put(node.parent/'LICENSE','licenses/Node-LICENSE.txt')
put('LICENSE','licenses/douyin-cli-MIT.txt')
for notice in ['NOTICE.md','THIRD_PARTY_NOTICES.md']:put(notice,'licenses/'+notice)
for p in (pack/'licenses').glob('*.txt'):put(p,'licenses/'+p.name)
for p in ['config.example.json','studio/engine.js','studio/generate.js','studio/launch.js','studio/live.js',
          'studio/local-vision.js','studio/rewrite.js','studio/connector.js','studio/server.js','studio/public/app.css','studio/public/app.js',
          'studio/public/index.html','studio/public/brand.svg','studio/public/camp.svg','studio/public/guide.html',
          'lib/client/bridge-client.js','lib/commands/helpers.js','lib/commands/download.js','lib/memory/db.js',
          'lib/memory/events.js','lib/risk-control.js','lib/server/registry.js','lib/server/router.js',
          'lib/shared/protocol.js','lib/shared/serialize.js']:
    put(p,app+p)
source=Path('scripts/douyin.user.js').read_text('utf8')
src,n=re.subn(r"token: '[^']*'","token: ''",source)
assert n==1
put(src.encode(),app+'scripts/douyin.user.js')
for folder in ('better-sqlite3','lucide-static'):
    base=Path('node_modules')/folder
    for name in ('LICENSE','package.json'):
        put(base/name,app+str(base/name))
    if folder=='better-sqlite3':
        for p in [*(base/'lib').rglob('*.js'),base/'prebuilds/win32-x64.node']:
            put(p,app+str(p))
    else:
        text='\n'.join(Path('studio/public/'+name).read_text('utf8') for name in ('app.js','index.html'))
        names=set(re.findall(r"""(?:data-i="|icon\(')([a-z0-9-]+)""",text))
        for name in names:
            icon=base/'icons'/(name+'.svg')
            put(icon,app+str(icon))
with zipfile.ZipFile(work/'ff.zip') as z:
    for fn in z.namelist():
        if '/bin/' in fn and fn.endswith(('ffmpeg.exe','.dll')):
            put(z.read(fn),app+'runtime/ffmpeg/'+Path(fn).name)
        if fn.endswith('/LICENSE.txt'):put(z.read(fn),'licenses/FFmpeg-LICENSE.txt')
for name in ['FFmpeg-fc652537fd.tar.gz','FFmpeg-Builds.tar.gz']:put(work/name,'licenses/'+name)
put(sp.check_output([stage/app/'runtime/ffmpeg/ffmpeg.exe','-version']),'licenses/FFmpeg-build.txt')
with zipfile.ZipFile(llama) as z:
    for fn in z.namelist():
        name=Path(fn).name
        if name in ['ggml.dll','ggml-base.dll','ggml-vulkan.dll','libomp.dll','llama-common.dll',
                    'llama-server.exe','llama-server-impl.dll','llama.dll','mtmd.dll','LICENSE-LLVM-OpenMP'] or name.startswith('ggml-cpu-'):
            put(z.read(fn),app+'storage/local-vision/bin/'+name)
for name,sha in [('Qwen3VL-2B-Instruct-Q4_K_M.gguf','089d75c52f4b7ffc56ba998ffc50aae89fcafc755f9e7208aacca281dca6c2ae'),
                 ('mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf','f9a68fabba69c3b81e153367b2c7521030b0fa8bb0de400c9599c8e6725f9c82')]:
    verify(model/name,sha)
    put(model/name,app+'storage/local-vision/'+name)
sp.run([csc,'/nologo','/target:winexe','/platform:x64','/optimize+','/win32icon:'+str(pack/'brand.ico'),
        '/out:'+str(stage/'拾言.exe'),'/reference:System.Windows.Forms.dll',pack/'Launcher.cs'],check=True)
cfg=json.loads(Path('config.example.json').read_text('utf8'))
assert not cfg['bridge']['token'] and not cfg['llm']['api_key'] and not cfg['accounts']['aliases']
private=[os.path.expanduser('~'),str(root),source.split("token: '")[1].split("'")[0]]
if Path('config.json').is_file():
    cfg=json.loads(Path('config.json').read_text('utf-8-sig'))
    private.extend([cfg['bridge']['token'],cfg.get('llm',{}).get('api_key','')])
if Path('storage/studio-tasks.json').is_file():
    for j in json.loads(Path('storage/studio-tasks.json').read_text('utf8')):
        private.extend([j['s']['account'],*[r['text'] for r in j['rows']],*[r['videoId'] for r in j['rows']]])
public_asset_text = b'\n'.join((stage/x).read_bytes() for x in ['douyin-cli/studio/public/app.js','douyin-cli/studio/public/index.html'] if (stage/x).is_file())
# 演示文案会出现在公开界面，不能把它当作用户任务密钥。
secrets=[v.encode() for v in private if v and len(v)>7 and v.encode() not in public_asset_text]
files=sorted(x.relative_to(stage) for x in stage.rglob('*') if x.is_file())
for x in files:
    assert x.name not in ['studio-tasks.json','config.json','.env'] and x.suffix not in ['.db','.csv','.log','.crx']
    if x.suffix not in ['.gguf','.dll','.node','.gz','.exe']:
        data=(stage/x).read_bytes()
        if any(s in data for s in secrets):raise ValueError('local data in '+str(x))
(work/'manifest.json').write_text(json.dumps({str(p):digest(stage/p) for p in files},ensure_ascii=False,indent=1),'utf8')
lines=[]
for group in [False,True]:
    lines.append('SetCompress '+('off' if group else 'auto'))
    parent=None
    for x in files:
        if (x.suffix in ['.gguf','.gz'])!=group:continue
        if parent!=x.parent:
            parent=x.parent
            lines.append('SetOutPath "$INSTDIR'+(('\\'+str(parent)) if str(parent)!='.' else '')+'"')
        lines.append('File "..\\storage\\build-v1\\payload\\'+str(x)+'"')
(work/'files.nsh').write_text('\n'.join(lines)+'\n','utf-8-sig')
dirs=sorted({d for x in files for d in x.parents if str(d)!='.'},key=lambda d:-len(d.parts))
(work/'remove.nsh').write_text('\n'.join(['Delete "$INSTDIR\\'+str(x)+'"' for x in files]+['RMDir "$INSTDIR\\'+str(d)+'"' for d in dirs])+'\n','utf-8-sig')
size=sum((stage/x).stat().st_size for x in files)
print(len(files),'files, bytes',size,'privacy checks passed',flush=True)
if '--stage' in sys.argv:sys.exit()
sp.run([nsis,'/V2','/DOUT='+str(installer),'/DKBYTES='+str(size//1024),pack/'setup.nsi'],check=True)
print('Built',installer.name,installer.stat().st_size,digest(installer))
shutil.copyfile('studio/public/guide.html',out/'拾言 v1.1.1 使用说明.html')
(out/'SHA256.txt').write_text(''.join(digest(f)+'  '+f.name+'\n' for f in [installer,out/'拾言 v1.1.1 使用说明.html']),'utf8')



