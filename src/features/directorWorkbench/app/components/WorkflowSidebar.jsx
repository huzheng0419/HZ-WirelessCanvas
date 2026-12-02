import {
  Archive,
  BookOpen,
  Check,
  Circle,
  Clapperboard,
  Cog,
  FolderKanban,
  Info,
  MessageSquareText,
  LogIn,
  Settings,
  ShieldCheck,
  Sparkles,
  Wand2,
} from "lucide-react";
import { useState } from "react";
import { workflowSteps } from "../data/initialProject";

const projectLinks = [
  { label: "项目概览", icon: FolderKanban, view: "idea" },
  { label: "素材管理", icon: Archive, view: "assets" },
  { label: "批注审阅", icon: MessageSquareText, view: "edit" },
  { label: "使用说明", icon: Info, view: "help" },
  { label: "设置中心", icon: Settings, view: "settings" },
];

const stepIcons = {
  idea: Sparkles,
  script: BookOpen,
  assets: Archive,
  storyboard: Clapperboard,
  prompt: MessageSquareText,
  promptOptimize: Wand2,
  model: Cog,
  canvas: LogIn,
  edit: ShieldCheck,
  export: Check,
};

export function WorkflowSidebar({ project, onSelectStep, onUtilityAction }) {
  const [collapsed, setCollapsed] = useState(false);

  function statusFor(stepId) {
    if (stepId === project.activeStep && project.ai.status === "loading") return "processing";
    const completed = {
      idea: Boolean(project.logline?.trim()),
      script: Boolean(project.scriptSource?.text?.trim() || project.script?.length),
      assets: Boolean(project.assets?.length || project.characters?.length || project.scenes?.length),
      prompt: Boolean(project.prompts?.length || project.directorPrompts?.length),
      promptOptimize: Boolean(
        project.promptOptimize?.sessions
        && Object.values(project.promptOptimize.sessions).some((session) => session?.appliedAt),
      ),
      storyboard: Boolean(project.shots?.length),
      model: Object.values(project.canvasRuns || {}).some((run) => run?.status === "ready"),
      canvas: false,
      edit: Boolean(project.editCompletedAt),
      export: Boolean(project.lastExportedAt),
    };
    if (completed[stepId]) return "done";
    if (stepId === project.activeStep) return "processing";
    return "pending";
  }

  const progress = Math.round(
    (workflowSteps.filter((step) => statusFor(step.id) === "done").length / workflowSteps.length) * 100,
  );

  return (
    <aside className="workflow-sidebar">
      <div className="sidebar-section-title">
        <span>制作流程</span>
        <button type="button" onClick={() => setCollapsed((value) => !value)}>
          {collapsed ? "展开" : "收起"}
        </button>
      </div>

      {!collapsed && (
        <nav className="workflow-list" aria-label="导演流程导航">
          {workflowSteps.map((step) => {
            const Icon = stepIcons[step.id] || Circle;
            const status = statusFor(step.id);
            return (
              <button
                key={step.id}
                type="button"
                className={`workflow-item ${project.activeView === step.id ? "is-active" : ""}`}
                onClick={() => onSelectStep(step.id)}
              >
                <span className="step-index">{step.index}</span>
                <Icon size={15} />
                <span>{step.label}</span>
                <span className={`step-status ${status}`}>{status === "done" ? "已完成" : status === "processing" ? "进行中" : "未开始"}</span>
              </button>
            );
          })}
        </nav>
      )}

      <div className="sidebar-section-title bottom-title">项目导航</div>
      <div className="project-links">
        {projectLinks.map(({ label, icon: Icon, view }) => (
          <button
            key={label}
            className="project-link"
            type="button"
            onClick={() => view && onSelectStep(view)}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}
      </div>

      <div className="project-card-mini">
        <img src="/assets/frame-city-room.jpg" alt="项目预览" />
        <div>
          <strong>{project.title}</strong>
          <span>{project.parameters.duration === "auto" ? "Auto" : `${project.parameters.duration}s`} · {project.parameters.resolution}</span>
        </div>
        <div className="mini-progress">
          <span style={{ width: `${progress}%` }} />
        </div>
      </div>
    </aside>
  );
}
