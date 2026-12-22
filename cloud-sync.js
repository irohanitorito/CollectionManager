(()=>{'use strict';
const $=id=>document.getElementById(id), scope='https://www.googleapis.com/auth/drive.appdata', api='https://www.googleapis.com/drive/v3', prefix='collection-manager-sync-v1';
const defs=[
 ['collection','コレクション管理','collection-v1',[['store',null]]],
 ['sewing','裁縫管理','sewing-manager-v1',[['data',null]]],
 ['doujin','同人管理','doujin-manager-v1',[['data',null]]],
 ['composition','構図資料管理','composition-reference-v1',[['references','id'],['meta',null]]],
 ['name','原稿管理','manga-name-manager-v1',[['state',null]]]
];
const cfg='cm-cloud-config-v1', ledger='cm-cloud-ledger-v1';
const read=(k,f)=>{try{return JSON.parse(localStorage.getItem(k))??f}catch{return f}};
let config=read(cfg,{}), bases=read(ledger,{}), token='', expiry=0, account=null, running=false, enabled=false, timer=null, locked=false;
const msg=(s,error=false)=>{$('cloudStatus').textContent=s;$('cloudStatus').classList.toggle('cloudError',error);$('cloudHomeStatus').textContent=s};
const loaded=()=>defs.some(([id])=>$(id).hasAttribute('src'));
const accountKey=()=>config.clientId+'|'+account.permissionId;
const baseFor=id=>bases[accountKey()]?.[id]||'';
function setBase(id,hash){let k=accountKey();bases[k]??={};bases[k][id]=hash;localStorage.setItem(ledger,JSON.stringify(bases))}
function refresh(){ $('cloudAccount').textContent=account?.emailAddress||'未接続';$('cloudConnect').disabled=running||locked;$('cloudClient').disabled=running||!!account;$('cloudEnable').disabled=running||!account||enabled;$('cloudSyncNow').disabled=running||!enabled;$('cloudDisconnect').disabled=running||!account;$('cloudLast').textContent=config.last?'最終同期：'+new Date(config.last).toLocaleString('ja-JP'):'最終同期：なし';$('cloudAuto').textContent=enabled?'自動同期：有効（画面を開いている間）':'自動同期：停止中'}
function stop(s){enabled=false;token='';expiry=0;account=null;clearInterval(timer);refresh();msg(s)}
function busy(v){running=v;refresh()}
function openDB(d){return new Promise((ok,no)=>{const r=indexedDB.open(d[2],1);r.onupgradeneeded=()=>{for(const [n,k] of d[3])r.result.createObjectStore(n,k?{keyPath:k}:undefined)};r.onsuccess=()=>{let db=r.result; if(d[3].some(([n])=>!db.objectStoreNames.contains(n))){db.close();no(Error('保存形式を確認できません'));return}ok(db)};r.onerror=()=>no(r.error);r.onblocked=()=>no(Error('別のタブを閉じてください'))})}
function snap(d){return openDB(d).then(db=>new Promise((ok,no)=>{let t=db.transaction(d[3].map(x=>x[0]),'readonly'),data=d[3].map(([n])=>{let s=t.objectStore(n);return [n,s.getAllKeys(),s.getAll()]});t.oncomplete=()=>{db.close();ok(data.map(([n,k,v])=>[n,k.result.map((key,i)=>[key,v.result[i]])]))};t.onabort=t.onerror=()=>{db.close();no(t.error||Error('読込失敗'))}}))}
const enc=async v=>{
 if(v===undefined)return ['u'];
 if(v===null||['string','number','boolean'].includes(typeof v)){if(typeof v==='number'&&!Number.isFinite(v))throw Error('未対応の数値');return ['p',v]}
 if(v instanceof Blob){let b=new Uint8Array(await v.arrayBuffer()),s='';for(let i=0;i<b.length;i+=16384)s+=String.fromCharCode(...b.subarray(i,i+16384));return ['b',v.type,btoa(s)]}
 if(Array.isArray(v))return ['a',await Promise.all(Array.from(v,enc))];
 if(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null)return ['o',await Promise.all(Object.keys(v).sort().map(async k=>[k,await enc(v[k])]))];
 throw Error('未対応の保存形式');
};
function dec(v){if(!Array.isArray(v))throw Error('クラウドデータ形式が不正です');switch(v[0]){case'u':return undefined;case'p':if(v[1]!==null&&!['string','number','boolean'].includes(typeof v[1]))throw Error('不正な値');return v[1];case'b':{let b=atob(v[2]),a=new Uint8Array(b.length);for(let i=0;i<a.length;i++)a[i]=b.charCodeAt(i);return new Blob([a],{type:v[1]})}case'a':return v[1].map(dec);case'o':return Object.fromEntries(v[1].map(([k,x])=>[k,dec(x)]));default:throw Error('クラウドデータ形式が不正です')}}
async function hash(s){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('')}
async function local(d){let stores=await snap(d),json=JSON.stringify({format:prefix,module:d[0],stores:await enc(stores)});return {json,hash:await hash(json),empty:stores.every(x=>x[1].length===0)}}
function replace(d,stores){return openDB(d).then(db=>new Promise((ok,no)=>{let t=db.transaction(d[3].map(x=>x[0]),'readwrite');t.oncomplete=()=>{db.close();ok()};t.onabort=t.onerror=()=>{db.close();no(t.error||Error('復元失敗'))};try{for(let [n,k] of d[3]){let st=t.objectStore(n),rows=stores.find(x=>x[0]===n)[1];st.clear();for(let [key,value] of rows){if(k){if(value?.[k]!==key)throw Error('画像ID不一致');st.put(value)}else st.put(value,key)}}}catch(e){t.abort();no(e)}}))}
async function request(url,options={}){if(!token||Date.now()>=expiry)throw Error('Googleの認証期限が切れました。再接続してください。');let r=await fetch(url,{...options,headers:{...options.headers,Authorization:'Bearer '+token}});if(r.status===401){expiry=0;throw Error('Googleの認証期限が切れました。再接続してください。')}if(!r.ok)throw Error('Google Driveとの通信に失敗しました（'+r.status+'）');return r}
async function files(){let list=[],pageToken='';do{let p=new URLSearchParams({spaces:'appDataFolder',q:"trashed = false and appProperties has { key='cmFormat' and value='1' }",fields:'nextPageToken,files(id,name,appProperties,createdTime)',pageSize:'1000'});if(pageToken)p.set('pageToken',pageToken);let r=await (await request(api+'/files?'+p)).json();list.push(...(r.files||[]));pageToken=r.nextPageToken||''}while(pageToken);return list}
function heads(list,id){let v=list.filter(f=>f.appProperties?.module===id&&/^[0-9a-f]{64}$/.test(f.appProperties?.hash||'')),parents=new Set(v.map(f=>f.appProperties.parent).filter(Boolean));return v.filter(f=>!parents.has(f.id))}
async function upload(d,l,h){let meta={name:'CM-'+d[0]+'-'+Date.now()+'.json.gz',parents:['appDataFolder'],mimeType:'application/gzip',appProperties:{cmFormat:'1',module:d[0],hash:l.hash,...(h?{parent:h.id}:{})}};let data=new Blob([l.json],{type:'application/json'});data=await new Response(data.stream().pipeThrough(new CompressionStream('gzip'))).blob();let r=await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id',{method:'POST',headers:{'Content-Type':'application/json','X-Upload-Content-Type':'application/gzip','X-Upload-Content-Length':String(data.size)},body:JSON.stringify(meta)});let url=r.headers.get('Location');if(!url||!url.startsWith('https://www.googleapis.com/'))throw Error('アップロード先を確認できません');await request(url,{method:'PUT',headers:{'Content-Type':'application/gzip'},body:data})}
async function download(d,h){let r=await request(api+'/files/'+encodeURIComponent(h.id)+'?alt=media');let json=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).text();if(await hash(json)!==h.appProperties.hash)throw Error('クラウドデータの整合性を確認できません');let v=JSON.parse(json);if(v.format!==prefix||v.module!==d[0])throw Error('クラウドデータの種類が一致しません');let stores=dec(v.stores);if(!Array.isArray(stores)||stores.length!==d[3].length||d[3].some(([n])=>!stores.some(x=>Array.isArray(x)&&x[0]===n&&Array.isArray(x[1])&&x[1].every(y=>Array.isArray(y)&&y.length===2))))throw Error('クラウドデータの保存形式が不正です');return stores}
function plan(localHash,empty,base,headHashes){if(headHashes.length>1)return 'conflict';if(!headHashes.length)return empty?'none':base?'conflict':'push';let remote=headHashes[0];if(localHash===remote)return 'same';if(base===remote)return empty?'conflict':'push';if(base===localHash||(!base&&empty))return 'pull';return 'conflict'}
async function sync(){if(!enabled||running)return;busy(true);try{
 if(!navigator.locks)throw Error('このブラウザでは安全な同期が利用できません');
 await navigator.locks.request('cm-cloud-sync',{ifAvailable:true},async lock=>{if(!lock){msg('別タブで同期中');return}bases=read(ledger,{});let list=await files(),notes=[],done=0;
 for(let d of defs){msg(d[1]+'を確認中…');let l=await local(d),hs=heads(list,d[0]),h=hs[0],action=plan(l.hash,l.empty,baseFor(d[0]),hs.map(x=>x.appProperties.hash));
 if(action==='conflict'){notes.push(d[1]+'：端末とクラウドに異なる変更があります（上書き停止）');continue}
 if(action==='same'){setBase(d[0],l.hash);continue}
 if(action==='none')continue;
 if(action==='push'){let current=heads(await files(),d[0]);if(current.length!==hs.length||current.some((x,i)=>x.id!==hs[i]?.id)){notes.push(d[1]+'：他端末で更新がありました。次回再確認します');continue}await upload(d,l,h);setBase(d[0],l.hash);done++;continue}
 if(action==='pull'){
 if(loaded()){notes.push(d[1]+'：クラウドに更新があります。保存してから「再読込して同期」を押してください');continue}
 let applied=false;
 await navigator.locks.request('cm-management-open',{ifAvailable:true},async lock=>{if(!lock)return;let data=await download(d,h),now=await local(d);if(now.hash!==l.hash||loaded())return;await replace(d,data);setBase(d[0],h.appProperties.hash);done++;applied=true});
 if(!applied)notes.push(d[1]+'：ほかの管理画面を閉じてから再同期してください');
 }
 }
 if(!notes.length){config.last=Date.now();localStorage.setItem(cfg,JSON.stringify(config))}msg(notes.length?notes.join('\n'):(done?'同期完了：'+done+'件の管理データを更新':'同期済み（変更なし）'),notes.length>0);
 });
 }catch(e){if(Date.now()>=expiry){stop('Google認証の有効期限が切れました。再接続してください。')}else msg(e.message||'同期できませんでした。端末データは保持しています。',true)}finally{busy(false)}}
async function auth(){if(running||locked)return;let id=$('cloudClient').value.trim();if(!/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(id)){msg('Google CloudのOAuthクライアントIDを入力してください。',true);return}
 if(!window.google?.accounts?.oauth2){msg('Googleログイン機能を読み込めません。ブラウザで開き直してください。',true);return}
 stop('Googleアカウントを選択してください');config.clientId=id;localStorage.setItem(cfg,JSON.stringify(config));locked=true;refresh();
 try{let client=google.accounts.oauth2.initTokenClient({client_id:id,scope,include_granted_scopes:false,prompt:'select_account',callback:async r=>{locked=false;if(r.error||!r.access_token||!google.accounts.oauth2.hasGrantedAllScopes(r,scope)){stop('Google Driveへの接続を許可できませんでした。');return}token=r.access_token;expiry=Date.now()+Math.max(0,(Number(r.expires_in)||3600)-60)*1000;busy(true);try{let a=await(await request(api+'/about?fields=user(permissionId,emailAddress,displayName)')).json();if(!a.user?.permissionId||!a.user?.emailAddress)throw Error('アカウントを確認できません');account=a.user;msg('接続済み。表示されたメールアドレスを確認し、自動同期を開始してください。');}catch(e){stop(e.message)}finally{busy(false)}},error_callback:()=>{locked=false;stop('Googleのアカウント選択が中断されました。ポップアップの許可を確認してください。')}});client.requestAccessToken({prompt:'select_account'})}catch(e){locked=false;stop('Googleログインを開けませんでした。')}
}
$('cloudClient').value=config.clientId||'';
$('cloudConnect').onclick=auth;
$('cloudEnable').onclick=()=>{if(!account||enabled)return;if(!confirm('表示中のGoogleアカウントに、この端末の5つの管理データ（画像を含む）を同期します。よろしいですか？'))return;enabled=true;refresh();sync();timer=setInterval(()=>{if(!document.hidden)sync()},120000)};
$('cloudSyncNow').onclick=sync;
$('cloudDisconnect').onclick=()=>stop('同期を停止しました。端末のデータは残っています。');
$('cloudReload').onclick=()=>{if(running)return;if(confirm('管理画面で変更を保存し、他の管理ソフトのタブも閉じましたか？ 再読み込み後、同じGoogleアカウントに再接続してください。')){location.hash='cloud';location.reload()}};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&enabled)sync()});
let managementLock=null;
window.cmCloudOpenManagement=cb=>{if(!navigator.locks){cb();return}if(!managementLock)managementLock=new Promise(resolve=>{navigator.locks.request('cm-management-open',{mode:'shared'},()=>{resolve();return new Promise(()=>{})})});managementLock.then(cb)};
refresh();
})();