/** Static loopback launcher. User audio is processed by the browser, never uploaded. */
import {createServer} from "node:http";
import {readFile,realpath,stat} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
const root=path.dirname(fileURLToPath(import.meta.url));
const argv=process.argv.slice(2);
if(argv.length&&!(argv.length===2&&argv[0]==="--port"))throw Error("Usage: node serve.mjs [--port 8766]");
const port=Number(argv[1]??8766);if(!Number.isInteger(port)||port<0||port>65535)throw Error("Invalid port");
const mime={".html":"text/html; charset=utf-8",".js":"application/javascript",".mjs":"application/javascript",".css":"text/css",".json":"application/json",".wav":"audio/wav",".txt":"text/plain",".zip":"application/zip",".png":"image/png",".svg":"image/svg+xml"};
const server=createServer(async(req,res)=>{
  const code=(v)=>{res.writeHead(v);res.end();};
  if(req.method!=="GET"&&req.method!=="HEAD")return code(405);
  const hosts=["127.0.0.1","localhost"].map(h=>h+":"+server.address().port);
  if(!hosts.includes(req.headers.host))return code(403);
  try{
    let url=decodeURIComponent(new URL(req.url,"http://localhost").pathname);
    if(url==="/"||url==="/studio") {res.writeHead(302,{Location:"/studio/"});return res.end();}
    if(url==="/studio/")url+="index.html";
    if(!/^\/(studio|lib|examples)\/[a-zA-Z0-9_./-]+$/.test(url)||url.includes(".."))return code(404);
    const file=await realpath(path.join(root,url.slice(1))), ext=path.extname(file);
    if(!file.startsWith(root+path.sep)||!mime[ext]||!(await stat(file)).isFile())return code(404);
    res.writeHead(200,{"Content-Type":mime[ext],"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Cross-Origin-Resource-Policy":"same-origin",
    "Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: data:; connect-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'"});
    res.end(req.method==="HEAD"?undefined:await readFile(file));
  }catch{return code(404);}
});
server.listen(port,"127.0.0.1",()=>console.log("Cue Return Studio: http://127.0.0.1:"+server.address().port+"/studio/"));
