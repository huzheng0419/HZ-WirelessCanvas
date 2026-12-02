import { Camera, ChevronDown, ChevronLeft, ChevronRight, Clapperboard } from 'lucide-react';
import {
  DIRECTOR_ACTIONS,
  DIRECTOR_ROLES,
  directorRoleLabel,
  type DirectorAction,
  type DirectorRole,
} from '../data/scriptDirector';

/**
 * 执导态的欢迎区。
 *
 * 站点实测布局（2026-11-03 重新走查，登录态）：
 *   「选择导演角色 或 [自定义角色 ⌄]」
 *   → 头像横条：`‹` + 一排圆形头像（选中的 90px、其余压到 20px）+ `›`
 *   → 头像右上角弹出对话气泡（角色口头禅，如「批量优化镜头，交给我！」）
 *   → 「导演角色 · 自动」
 *   → 两个药丸动作按钮
 *
 * 之前那版做错了：用「头像右下角一个刷新按钮 + 点开展开角色条」代替了站点原生的
 * 「左右箭头 + 缩略头像条」。这版按实测改回来。
 *
 * 两处仍然不是复刻（诚实标注）：
 *   - 「自定义角色」下拉：站点点击后 **DOM 零新增**（实测元素数 179 → 179），
 *     是个空控件，所以这里只占位、不接交互。
 *   - 口头禅气泡只有「自动」这一句采到了（其余角色要点开小头像才出现，
 *     自动化点不到）。没有数据的角色不画气泡，不现编。
 */

const ACTION_ICON = {
  camera: Camera,
  clapperboard: Clapperboard,
};

export const DIRECTOR_PLACEHOLDER = '选择视频节点或直接输入你的想法...';

interface ScriptDirectorWelcomeProps {
  role: DirectorRole;
  onRoleChange: (role: DirectorRole) => void;
  onPick: (role: DirectorRole, action: DirectorAction) => void;
}

export default function ScriptDirectorWelcome({ role, onRoleChange, onPick }: ScriptDirectorWelcomeProps) {
  const index = Math.max(0, DIRECTOR_ROLES.findIndex((item) => item.key === role.key));
  const step = (delta: number) => {
    const next = DIRECTOR_ROLES[(index + delta + DIRECTOR_ROLES.length) % DIRECTOR_ROLES.length];
    onRoleChange(next);
  };

  return (
    <div className="flex w-full flex-col items-center" data-script-director-welcome>
      {/* 顶部一行：选择导演角色 或 [自定义角色] */}
      <div className="flex items-center gap-1 text-[13px] leading-5 text-white/45">
        <span>选择导演角色 或</span>
        <button
          type="button"
          title="站点上这个控件点击后没有任何变化（实测 DOM 零新增），暂未接入"
          className="flex h-7 min-w-[60px] items-center justify-center gap-1 rounded-full bg-white/[0.04] pl-3 pr-2 text-[13px] text-white/75"
        >
          自定义角色
          <ChevronDown size={12} className="shrink-0 opacity-70" />
        </button>
      </div>

      {/* 头像条：‹ + 一排头像 + › ，选中的放大，其余压小。
          mt-10 是留给选中头像上方那枚气泡的 —— 气泡挂在头像右上、向上溢出，
          余量不够就会压到上面「自定义角色」那一行（实机截图踩过）。 */}
      <div className="relative mt-10 flex w-full items-center justify-center gap-1.5">
        <button
          type="button"
          onClick={() => step(-1)}
          aria-label="上一个导演角色"
          title="上一个导演角色"
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-white/35 transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <ChevronLeft size={15} />
        </button>

        <div className="relative flex items-center justify-center gap-1.5">
          {DIRECTOR_ROLES.map((item) => {
            const active = item.key === role.key;
            return (
              <div key={item.key} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => onRoleChange(item)}
                  aria-label={item.name}
                  title={item.name}
                  data-active={active || undefined}
                  className={`block overflow-hidden rounded-full border transition-all duration-200 ${
                    active
                      ? 'size-[90px] border-white/25 opacity-100'
                      : 'size-5 border-white/10 opacity-35 hover:opacity-75'
                  }`}
                  style={{ background: item.tint }}
                >
                  <img src={item.coverUrl} alt={item.name} className="size-full object-cover" draggable={false} />
                </button>

                {/* 口头禅气泡：挂在**选中头像**的右上方（外层 div 是定位锚点，
                    button 自己 overflow-hidden，气泡不能放进去）。 */}
                {active && role.quote && (
                  <span
                    className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 ml-2 whitespace-nowrap rounded-lg bg-[#232326] px-2.5 py-1 text-[12px] leading-5 text-white/85 shadow-lg ring-1 ring-white/10"
                    data-script-director-quote
                  >
                    {role.quote}
                    <span className="absolute -bottom-[3px] left-3 size-1.5 rotate-45 bg-[#232326]" />
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => step(1)}
          aria-label="下一个导演角色"
          title="下一个导演角色"
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-white/35 transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <ChevronRight size={15} />
        </button>
      </div>

      {/* 导演角色 · 名称 */}
      <div className="pb-4 pt-3 text-center text-[13px] text-white/50">{directorRoleLabel(role)}</div>

      {/* 两个药丸动作按钮：点击直接生效，无确认 */}
      <div className="flex items-center justify-center gap-3 pb-6">
        {DIRECTOR_ACTIONS.map((action) => {
          const Icon = ACTION_ICON[action.icon];
          return (
            <button
              key={action.key}
              type="button"
              onClick={() => onPick(role, action)}
              className="flex h-7 items-center gap-1.5 rounded-full bg-white/[0.07] px-3.5 text-[13px] text-white/80 transition-colors hover:bg-white/[0.14] hover:text-white"
            >
              <Icon size={13} className="shrink-0 opacity-70" />
              {action.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
