'use strict';
const { contextBridge, ipcRenderer } = require('electron');
let initialContext=null;
try{initialContext=ipcRenderer.sendSync('sm:offline:contextSync');}catch{}
if(!initialContext||typeof initialContext!=='object')initialContext=null;
contextBridge.exposeInMainWorld('SmartMaktabOffline',Object.freeze({
 context:()=>initialContext,
 getItem:key=>ipcRenderer.invoke('sm:offline:getItem',String(key)),
 setItem:(key,value)=>ipcRenderer.invoke('sm:offline:setItem',String(key),String(value)),
 removeItem:key=>ipcRenderer.invoke('sm:offline:removeItem',String(key)),
 saveTransferFile:(fileName,content)=>ipcRenderer.invoke('sm:offline:saveTransferFile',String(fileName),String(content)),
 directDocSyncInterfaces:()=>ipcRenderer.invoke('sm:direct-doc-sync:interfaces'),
 startDirectDocSync:address=>ipcRenderer.invoke('sm:direct-doc-sync:start',String(address)),
 replyDirectDocSync:(requestId,response)=>ipcRenderer.invoke('sm:direct-doc-sync:reply',String(requestId),response),
 stopDirectDocSync:()=>ipcRenderer.invoke('sm:direct-doc-sync:stop'),
 onDirectDocSyncRequest:callback=>{
  if(typeof callback!=='function')return;
  const listener=(_event,payload)=>callback(payload);
  ipcRenderer.on('sm:direct-doc-sync:incoming',listener);
  return ()=>ipcRenderer.removeListener('sm:direct-doc-sync:incoming',listener);
 },
}));
