/* Shared visual theme only. No authentication, API calls or storage deletion. */
(function(){
  'use strict';
  var allowed=['dark','light','minimal'];
  var params=null;
  try{params=new URLSearchParams(location.search);}catch(e){}
  var isEmbed=Boolean(params&&params.get('embed')==='1');
  if(isEmbed){document.documentElement.dataset.smEmbed='1';}
  function read(){
    if(params){
      var urlTheme=params.get('smTheme')||params.get('theme');
      if(urlTheme&&allowed.indexOf(urlTheme)>=0)return urlTheme;
    }
    try{
      var smSaved=localStorage.getItem('smartmaktab:theme');
      if(isEmbed&&(smSaved==='light'||smSaved==='dark'))return smSaved;
      var t=localStorage.getItem('kk_theme');
      return allowed.indexOf(t)>=0?t:(isEmbed?'light':'dark');
    }catch(e){return isEmbed?'light':'dark';}
  }
  function apply(theme,persist){
    var t=allowed.indexOf(theme)>=0?theme:'dark',root=document.documentElement;
    root.dataset.appTheme=t;root.classList.toggle('aliya-light',t!=='dark');root.style.colorScheme=t==='dark'?'dark':'light';
    var meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.content={dark:'#111a17',light:'#f4f8f5',minimal:'#f4f7fb'}[t];
    if(persist)try{localStorage.setItem('kk_theme',t);}catch(e){}
    return t;
  }
  window.KitobkhonaAliyaTheme={read:read,apply:apply};apply(read(),false);
  window.addEventListener('storage',function(e){if(e.key==='kk_theme'||e.key==='smartmaktab:theme')apply(read(),false);});
  window.addEventListener('message',function(ev){
    if(ev&&ev.data&&ev.data.type==='sm-theme'&&(ev.data.theme==='light'||ev.data.theme==='dark')){
      apply(ev.data.theme,false);
    }
  });
})();
