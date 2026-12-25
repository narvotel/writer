import {cpSync,mkdirSync} from 'node:fs'

// Keep PDF.js lazy and its worker, CMaps and licenses available offline.
mkdirSync('dist/pdf',{recursive:true})
for(const path of ['build/pdf.min.mjs','build/pdf.worker.min.mjs','cmaps','LICENSE']){
  cpSync('node_modules/pdfjs-dist/'+path,'dist/pdf/'+path.replace('build/',''),{recursive:true})
}
