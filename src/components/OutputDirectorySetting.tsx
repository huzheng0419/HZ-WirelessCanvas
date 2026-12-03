import { useEffect, useId, useState } from 'react';
import { FolderOpen } from 'lucide-react';

type OutputDirectory = { selectedFolder: string; effectiveDirectory: string };
const endpoint = '/api/settings/output-directory';

async function requestDirectory(options?: RequestInit): Promise<OutputDirectory> {
  const response = await fetch(endpoint, options);
  const result = await response.json();
  if (!response.ok || !result.success) throw new Error(result.error || '无法读取生成结果目录。');
  return result.data;
}

export default function OutputDirectorySetting({ inputClass, labelClass, hintClass }: {
  inputClass: string;
  labelClass: string;
  hintClass: string;
}) {
  const fieldId = useId();
  const [saved, setSaved] = useState<OutputDirectory | null>(null);
  const [folder, setFolder] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void requestDirectory({ signal: controller.signal }).then((directory) => {
      setSaved(directory);
      setFolder(directory.selectedFolder);
    }).catch((failure: Error) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, []);

  const applyDirectory = async () => {
    setSaving(true);
    setError('');
    try {
      const directory = await requestDirectory({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selectedFolder: folder.trim() }),
      });
      setSaved(directory);
      setFolder(directory.selectedFolder);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '无法保存生成结果目录。');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="t8-api-settings-divider border-t pt-3">
      <label htmlFor={fieldId} className={`flex items-center gap-2 text-sm font-medium ${labelClass}`}>
        <FolderOpen size={14} className="t8-api-settings-icon" />
        生成结果目录
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          id={fieldId}
          type="text"
          value={folder}
          onChange={(event) => setFolder(event.target.value)}
          placeholder={'例如 D:\\生成结果'}
          className={`${inputClass} min-w-0 flex-1`}
          autoComplete="off"
          spellCheck={false}
          disabled={!saved || saving}
        />
        <button
          type="button"
          className="t8-btn shrink-0 rounded-lg px-3 py-2 text-xs disabled:opacity-50"
          disabled={!saved || saving || folder.trim() === saved.selectedFolder}
          onClick={() => void applyDirectory()}
        >
          {saving ? '正在应用…' : '应用目录'}
        </button>
      </div>
      <p className={`mt-1.5 text-[11px] ${hintClass}`}>应用后，新结果写入所选位置的画布专用子目录。清空路径并应用可恢复默认目录。</p>
      {saved && <p role="status" className={`mt-1 break-all text-[11px] ${hintClass}`}>当前目录 {saved.effectiveDirectory}</p>}
      {error && <p role="alert" className="mt-1 text-xs text-red-400">{error}</p>}
    </div>
  );
}
