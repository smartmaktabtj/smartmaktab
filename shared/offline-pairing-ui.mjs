// UI helpers are intentionally small; crypto and scope enforcement live in offline-pairing.mjs.
export function bindOfflinePairingActions({
  fileInput, codeInput, chooseButton, issueButton, createButton, importButton, statusNode,
  getContext, getPairRequest, setPairRequest, onStateChange,
}) {
  const windows=globalThis.SmartMaktabWindows;
  const android=globalThis.SmartMaktabAndroid;
  const writeStatus=(message,isError=false)=>{statusNode.textContent=message;statusNode.dataset.state=isError?'error':'ok';};
  chooseButton.addEventListener('click',()=>fileInput.click());
  fileInput.addEventListener('change',async()=>{
    const file=fileInput.files?.[0];if(!file)return;
    try{const parsed=await getPairRequest(file);setPairRequest(parsed);codeInput.value='';writeStatus(`ПК: ${parsed.deviceLabel} · ${parsed.deviceId.slice(0,16)}… · Дархост то ${parsed.request.expiresAt}`);}
    catch(error){setPairRequest(null);writeStatus(error.message||'Дархости компютер хонда нашуд.',true);}
    onStateChange();
  });
  codeInput.addEventListener('input',onStateChange);
  createButton.addEventListener('click',async()=>{
    if(!windows?.createOfflinePairingRequest){writeStatus('Дархости компютерро дар SmartMaktab Windows созед.',true);return;}
    createButton.disabled=true;
    try{const result=await windows.createOfflinePairingRequest();if(result.status==='request_saved')writeStatus(`Файли дархост захира шуд. Дар телефон рамзи тасдиқи ҳамин компютерро муқоиса кунед: ${result.confirmationCode}. Дархост то ${result.expiresAt} амал мекунад.`);else if(result.status==='not_configured')writeStatus('Калидҳои боэътимоди иҷозати офлайн ҳанӯз дар ин нашри Windows танзим нашудаанд.',true);else writeStatus(result.status==='cancelled'?'Захира бекор карда шуд.':'Сохтани дархости ПК ноком шуд.',result.status!=='cancelled');}
    catch(error){writeStatus(error.message||'Сохтани дархости ПК ноком шуд.',true);}finally{createButton.disabled=false;}
  });
  importButton.addEventListener('click',async()=>{
    if(!windows?.importOfflineGrant){writeStatus('Ворид кардани grant танҳо дар SmartMaktab Windows дастрас аст.',true);return;}
    importButton.disabled=true;
    try{const result=await windows.importOfflineGrant();if(result.status==='authorized')writeStatus(`Иҷозати офлайн фаъол шуд то ${result.expiresAt}. Ихтилофҳо: ${result.conflictCount}.`);else writeStatus(result.status==='cancelled'?'Воридкунӣ бекор шуд.':result.status==='not_configured'?'Калидҳои боэътимоди нашр танзим нашудаанд.':'Grant ё бастаи маълумот санҷида нашуд; мӯҳлат ва мутобиқати ду файлро санҷед.',result.status!=='cancelled');}
    catch(error){writeStatus(error.message||'Ворид кардани grant ноком шуд.',true);}finally{importButton.disabled=false;}
  });
  issueButton.addEventListener('click',async()=>{
    const request=getPairRequest();if(!request){writeStatus('Аввал файли дархости Windows-ро интихоб кунед.',true);return;}
    const context=getContext();if(!context?.accessToken||!context.organizationId||!context.cabinetId||!context.memberAllowed){writeStatus('Барои pairing ҳисоби тасдиқшуда, мактаб ва вазифаи иҷозатдодашударо интихоб кунед.',true);return;}
    issueButton.disabled=true;
    try{
      if(!context.memberAllowed){writeStatus('Барои pairing ҳисоби тасдиқшуда, мактаб ва вазифаи иҷозатдодашударо интихоб кунед.',true);return;}
      const result=await context.issue({request:request.request,confirmationCode:codeInput.value});
      const grantName=`SmartMaktab-${request.request.requestId}.grant.json`,dataName=`SmartMaktab-${request.request.requestId}.smdat`;
      if(android){
        const saved=await context.nativeSave(new Blob([JSON.stringify(result.grant)+'\n'],{type:'application/json'}),grantName);
        if(saved!=='ok'){writeStatus(saved==='cancel'?'Захира бекор шуд; grant ва бастаи маълумотро ҳар ду ба компютер гузаронед.':'Grant захира нашуд.',saved!=='cancel');return;}
        const dataSaved=await context.nativeSave(new Blob([JSON.stringify(result.data)+'\n'],{type:'application/octet-stream'}),dataName);
        if(dataSaved!=='ok'){writeStatus('Grant захира шуд, аммо бастаи маълумот не. Равандро такрор кунед ва ҳар ду файлро нигоҳ доред.',true);return;}
      }else{
        context.saveFile(grantName,result.grant);context.saveFile(dataName,result.data);
      }
      // The warning must describe exactly what happened: these records were left on the
      // device untouched and are not in the file. It must not imply that the app can tell
      // who owns them, because it cannot.
      const legacyWarning=result.skippedUnownedCount?` ${result.skippedUnownedCount} сабт ба ин файл дохил нашуданд: онҳо моли ин ҳисоб ҳастанд ё не, дастгоҳ исбот карда наметавонад. Онҳо дар ҳамин дастгоҳ бетағйир монданд ва худкор ба ягон ҳисоб нисбат дода намешаванд.`:'';
      writeStatus(`Ду файли ҷудогона омода шуд (${result.itemCount} ҷузъи дода). Онҳоро ба ҳамин компютер интиқол диҳед. Иҷозат то ${result.expiresAt}. USB файлҳои воридшавӣ ё токен намегирад.${legacyWarning}`);
    }catch(error){writeStatus(error.message||'Офлайн иҷозат дода нашуд.',true);}finally{issueButton.disabled=false;}
  });
  return {isAndroid:Boolean(android),isWindows:Boolean(windows),hasNativeSave:Boolean(android&&globalThis.SmartMaktabAndroid)};
}
