'use strict';
const { contextBridge, ipcRenderer } = require('electron');
let contextPromise=null;
function ready(){if(!contextPromise)contextPromise=ipcRenderer.invoke('sm:offline:context').then(value=>value&&typeof value==='object'?value:null).catch(()=>null);return contextPromise;}
contextBridge.exposeInMainWorld('SmartMaktabOffline',Object.freeze({
 ready,
 getItem:key=>ipcRenderer.invoke('sm:offline:getItem',String(key)),
 setItem:(key,value)=>ipcRenderer.invoke('sm:offline:setItem',String(key),String(value)),
 removeItem:key=>ipcRenderer.invoke('sm:offline:removeItem',String(key)),
}));
