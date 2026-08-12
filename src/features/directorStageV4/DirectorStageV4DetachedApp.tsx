import { useEffect, useState } from 'react';
import { uploadDataUrl } from '../../services/imageOps';
import { DirectorStageV4Workspace } from './DirectorStageV4Workspace';
import { buildPrompt } from './project';
import type { DirectorStageOutput, DirectorStageProject } from './types';

type Context = {
  nodeId: string;
  project: unknown;
  connectedImages?: string[];
};

export function DirectorStageV4DetachedApp() {
  const [context, setContext] = useState<Context | null>(null);

  useEffect(() => {
    const api = window.t8pc?.directorStageV4;
    if (!api) return;
    const stop = api.onContext((payload) => setContext(payload));
    api.getContext().then((payload) => payload && setContext(payload)).catch(console.error);
    return stop;
  }, []);

  if (!context) return <div className="flex h-screen items-center justify-center bg-[#0f1012] text-sm text-white/48">正在载入导演台V4…</div>;

  const patch = (payload: Record<string, unknown>) => window.t8pc?.directorStageV4?.patch({ nodeId: context.nodeId, ...payload });
  const handleChange = (project: DirectorStageProject) => {
    const promptText = buildPrompt(project);
    void patch({ project, nodePatch: { directorStageV4Project: project, directorStageV4Prompt: promptText, prompt: promptText, outputText: promptText, text: promptText } });
  };
  const handleOutput = async (output: DirectorStageOutput) => {
    const imageUrl = output.imageUrl.startsWith('data:') ? await uploadDataUrl(output.imageUrl, 'director-stage-v4') : output.imageUrl;
    await patch({
      project: output.project,
      nodePatch: {
        directorStageV4Project: output.project,
        directorStageV4Snapshot: { imageUrl, promptText: output.promptText, capturedAt: Date.now() },
        directorStageV4Prompt: output.promptText,
        directorStageV4Status: '截图已保存',
        imageUrl,
        imageUrls: [imageUrl],
        urls: [imageUrl],
        prompt: output.promptText,
        outputText: output.promptText,
        text: output.promptText,
        status: 'success',
      },
    });
  };

  return <DirectorStageV4Workspace
    detached
    initialProject={context.project}
    connectedImages={context.connectedImages ?? []}
    onChange={handleChange}
    onOutput={handleOutput}
    onClose={() => window.close()}
  />;
}
