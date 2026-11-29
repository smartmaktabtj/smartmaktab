import {smIcon} from './sm-icons.mjs';
const themeStorageKey='smartmaktab.theme.v1';
export function storedTheme(){
 try{const value=localStorage.getItem(themeStorageKey);if(value==='dark'||value==='light')return value;}catch{}
 try{const value=globalThis.SmartMaktabSqlite?.getItem?.(themeStorageKey);if(value==='dark'||value==='light')return value;}catch{}
 return null;
}
export function installTheme(button,{initial,onChange}={}){
 const media=window.matchMedia('(prefers-color-scheme: dark)');
 let preferred=initial==='dark'||initial==='light'?initial:storedTheme();
 const mode=()=>preferred??(media.matches?'dark':'light');
 function refresh(){
  const dark=mode()==='dark',tg=document.documentElement.lang==='tg';
  document.documentElement.dataset.theme=dark?'dark':'light';
  const text=dark?(tg?'Реҷаи рӯзона':'Дневной режим'):(tg?'Реҷаи шабона':'Ночной режим');
  button.innerHTML=smIcon(dark?'sun':'moon',17);
  button.title=text;
  button.setAttribute('aria-label',text);
 }
 function set(value){
  if(value!=='dark'&&value!=='light')return;
  preferred=value;
  try{localStorage.setItem(themeStorageKey,value);}catch{}
  try{globalThis.SmartMaktabSqlite?.setItem?.(themeStorageKey,value);}catch{}
  refresh();onChange?.(value);
 }
 button.addEventListener('click',()=>set(mode()==='dark'?'light':'dark'));
 media.addEventListener('change',refresh);
 refresh();
 return {mode,set,refresh};
}
