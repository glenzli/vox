import * as api from './api';
import type { DubbingTakeKind, PublishedDubbing } from './types';
import type { ProjectController } from './useProject';

// Explicit export keeps a recoverable clip package and does not finish an
// incoming request. The user can subsequently import the package into Wave.
export async function exportDubbingClip(
  controller: ProjectController, kind: DubbingTakeKind, takeId: string, openInWave: boolean,
) {
  const snapshot=controller.snapshot;
  if(!snapshot||controller.task)return;
  try {
    const destination=await api.choosePackage(snapshot.project.title+' - '+(kind==='segment'?'clip':'voiceover'));
    if(!destination)return;
    await controller.doTask('deliver_dubbing',false,async state=>{
      if(state.current.path!==snapshot.path||state.current.project.id!==snapshot.project.id)throw new Error('stale_project');
      const published=await api.request<PublishedDubbing>('deliver_dubbing',{
        path:state.current.path,version:state.current.project.version,take_kind:kind,take_id:takeId,destination,
      });
      controller.setNotice('dubbing_exported');
      if(openInWave)await api.launchEchoClip(published.result_file);
    });
  } catch(e) { controller.setError(api.reason(e)); }
}
