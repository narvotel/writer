export const LOCAL_ROOT='root-local'
export const ONLINE_ROOT='root-online'
export const libraryRoots=[
  {id:LOCAL_ROOT,name:'本地文件夹'},
  {id:ONLINE_ROOT,name:'在线文件夹'}
]
export const isLibraryRoot=id=>id===LOCAL_ROOT||id===ONLINE_ROOT
