import QRCode from "./qr/index.mjs";
import ECL from "./qr/QRErrorCorrectLevel.mjs";
export function qrPath(value){const q=new QRCode(-1,ECL.M);q.addData(value);q.make();const n=q.getModuleCount();let path="";for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(q.isDark(r,c))path+=`M${c+4},${r+4}h1v1h-1z`;return {path,size:n+8}}
