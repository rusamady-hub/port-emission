// File downloads in a normal browser (replaces the host-provided download feature)
window.claude={use:n=>Promise.resolve(n==='downloads'?{save:({filename,data})=>{const a=document.createElement('a');a.href=URL.createObjectURL(data instanceof Blob?data:new Blob([data]));a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);return Promise.resolve()}}:null)};
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js');
