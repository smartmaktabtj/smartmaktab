import {readFile} from 'node:fs/promises';

// Inspect the shipped shared assets, not a second copy of the source modules.
export async function readCabinetAssets(pagePath){
 const pageURL=new URL(`../../${pagePath}`,import.meta.url);
 const html=await readFile(pageURL,'utf8');
 const script=html.match(/<script\b[^>]*\bsrc="([^"]*shared\/generated\/cabinet-[^"]+\.js)"/);
 const style=html.match(/<link\b[^>]*\bhref="([^"]*shared\/generated\/cabinet-style-[^"]+\.css)"/);
 if(!script||!style)throw new Error(`${pagePath}: shared cabinet assets are missing`);
 const [js,css]=await Promise.all([readFile(new URL(script[1],pageURL),'utf8'),readFile(new URL(style[1],pageURL),'utf8')]);
 return {html,js,css};
}
