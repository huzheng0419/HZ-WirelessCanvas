import { Loader2, Plus } from 'lucide-react';

interface Props {
  onClick: () => void;
  label?: string;
  disabled?: boolean;
  uploading?: boolean;
}

export default function ReferenceUploadButton({ onClick, label = '上传参考图', disabled, uploading }: Props) {
  const title = uploading ? '正在上传参考素材' : label;
  return (
    <button
      type="button"
      onClick={onClick}
      onPointerDown={(event) => event.stopPropagation()}
      className="nodrag nopan flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-lg border border-dashed border-[#3f3f3f] bg-[#171717] text-[#8a8a8a] hover:border-[#ffd400]/60 hover:text-[#ffd400] disabled:cursor-not-allowed disabled:opacity-45"
      title={title}
      aria-label={title}
      disabled={disabled || uploading}
    >
      {uploading ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
    </button>
  );
}
