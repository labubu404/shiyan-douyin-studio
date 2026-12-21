"""Compile the product manual and Windows resources from the project source."""
from pathlib import Path
import re,struct,mistune,pymupdf
root=Path(__file__).resolve().parents[1]
assets=root/'studio/public'
here=root/'packaging'
md_path = root / 'docs/使用说明.md'
md = md_path.read_text(encoding='utf-8')
brand=(assets/'brand.svg').read_text(encoding='utf-8').strip()
page=mistune.create_markdown(plugins=['table'])(md)
links=[]
def tag(m):
    num,title=m.groups()
    links.append(f'<a href="#s{num}"><b>{num}</b> {title}</a>')
    return f'<h2 id="s{num}"><span>{num}</span>{title}</h2>'
page=re.sub('<h2>([0-9]+)　(.+?)</h2>',tag,page)
assert len(links)==9 and len(set(links))==9
template="""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>拾言 v1.1.1 开源版 · 使用说明</title>
<style>
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;color:#203337;background:#f4f7f6;font:16px/1.85 "Microsoft YaHei UI","PingFang SC",sans-serif}nav{position:sticky;top:36px;align-self:start;background:#152c31;padding:30px 22px;border-radius:20px;color:white}nav svg{width:40px;vertical-align:middle;margin-right:10px}nav strong{font-size:22px}nav small{display:block;margin:20px 8px;color:#a0c4be;letter-spacing:2px}nav a{display:block;color:#f2fffb;padding:8px;font-size:14px;text-decoration:none}nav a:hover{background:#254446;border-radius:8px}nav b{color:#5ae1bd;font:14px monospace;margin-right:8px}article{background:white;border:1px solid #dce7e3;border-radius:20px;padding:42px 6%;min-width:0;overflow-wrap:anywhere}main{max-width:1190px;margin:36px auto;display:grid;grid-template-columns:248px 1fr;gap:26px;padding:0 20px}h1,h2{line-height:1.35;letter-spacing:-.03em}h1{margin:0;font-size:clamp(25px,4vw,36px)}h1+p{font-size:17px;color:#36635e;margin-bottom:34px}h2{scroll-margin:24px;font-size:23px;border-top:1px solid #dbe9e6;padding-top:23px;margin:36px 0 16px}h2 span{font:18px monospace;color:#06715f;margin-right:14px}a{color:#007265;text-underline-offset:4px}pre{white-space:pre-wrap;background:#edf5f2;padding:12px}pre code{white-space:pre-wrap}code{font-size:.93em;background:#edf5f2;padding:3px 5px;border-radius:5px;white-space:normal}li{padding-left:4px;margin-bottom:9px}ul,ol{padding-left:24px}li::marker,strong{color:#0f5549;font-weight:700}nav strong{color:white}table{border-collapse:collapse;width:100%;font-size:15px}th,td{padding:12px;border:1px solid #dce9e6;text-align:left;vertical-align:top}td:first-child{width:26%;font-weight:600}th{background:#e6f5ef}tr:nth-child(even){background:#f8faf9}footer{color:#61817d;margin:40px 0 0;font-size:13px}@media(max-width:850px){main{display:block;margin:10px auto;padding:0 8px}nav{position:relative;top:0;padding:16px;margin:10px 0}nav a{display:inline-block}article{padding:22px 16px}th,td{padding:7px;font-size:14px}}@media print{nav,footer{display:none}main{display:block;margin:0;padding:0}article{padding:0;border:0}body{background:white;font-size:11pt}table{font-size:10pt}h2{break-after:avoid}tr,li{break-inside:avoid}}
</style></head><body id="top"><main><nav>@@brand<strong>拾言</strong><small>使用说明　/　V1.1.1</small>@@links</nav><article>@@page<footer>拾言　/　Windows x64　　 <a href="#top">回到顶部 ↑</a></footer></article></main></body></html>"""
(assets/'guide.html').write_text(template.replace('@@brand',brand).replace('@@links',''.join(links)).replace('@@page',page),encoding='utf-8')
(root/'docs/使用说明.html').write_bytes((assets/'guide.html').read_bytes())
def raster(svg,w,h,alpha):
    with pymupdf.open(stream=svg.encode(),filetype='svg') as doc:
        p=doc[0]
        return p.get_pixmap(matrix=pymupdf.Matrix(w/p.rect.width,h/p.rect.height),alpha=alpha)
sizes=[16,24,32,48,64,128,256]
header=struct.pack('<HHH',0,1,len(sizes))
data=b''
for n in sizes:
    png=raster(brand,n,n,True).tobytes('png')
    header+=struct.pack('<BBBBHHII',n%256,n%256,0,0,1,32,len(png),6+16*len(sizes)+len(data))
    data+=png
(here/'brand.ico').write_bytes(header+data)
art='<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314"><rect width="164" height="314" fill="#122c31"/><circle cx="82" cy="119" r="60" fill="#16393b"/><circle cx="82" cy="119" r="46" fill="#1c4748"/><g transform="translate(49,87) scale(1.5)">'+brand[brand.index('<rect'):brand.index('</svg>')]+'</g>'
for i in range(25):
    y=[8,18,30,20,8,22,41,31,16,9,22,50,80,56,35,20,50,63,44,15,8,16,25,13,8][i]
    art+=f'<path d="M{10+6*i} {265-y/2}v{y}" stroke="#286660" stroke-width="3" stroke-linecap="round"/>'
pix=raster(art+'</svg>',164,314,False)
w,h=pix.width,pix.height
assert w==164 and h==314
buf=pix.samples
pixels=b''.join(buf[i:i+3][::-1] for j in reversed(range(h)) for i in range(j*w*3,(j+1)*w*3,3))
(here/'welcome.bmp').write_bytes(struct.pack('<2sIHHIIiiHHIIiiII',b'BM',54+len(pixels),0,0,54,40,w,h,1,24,0,len(pixels),2835,2835,0,0)+pixels)

