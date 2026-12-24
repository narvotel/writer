import {compare} from './compare.js'

// num is the permanent snapshot ID for selection, export and optimistic locking.
// The public version uses two integers, so V1.10 always follows V1.9.
export function nextVersion(previous,publish=false){
  const major=(previous?.major??0)+(publish?1:0)
  const minor=publish?0:(previous?.minor??previous?.num??0)+1
  return {major,minor,label:'V'+major+'.'+minor}
}

export function versionLabel(version){
  return version.label??'V0.'+version.num
}

// Reconstruct labels on read, including legacy snapshots. A book has its own
// sequence after grouping all member edits belonging to the same save.
export function numberHistory(versions){
  let previous,release
  for(const v of versions){
    const published=v.kind==='publish'
    Object.assign(v,nextVersion(previous,published))
    if(published){
      const base=release??versions[0]
      v.releaseBase=base.num
      v.stats=compare(base.content,v.content).stats
      release=v
    }
    previous=v
  }
  return versions
}
