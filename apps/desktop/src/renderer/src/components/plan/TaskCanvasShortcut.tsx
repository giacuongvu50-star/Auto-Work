import type { ReactNode } from "react";
import type { PlanTask } from "@gravity/core";
import { Workflow } from "lucide-react";

export function TaskCanvasShortcut({ task, onOpen, children }: {
  task: PlanTask;
  onOpen?: (task: PlanTask) => void;
  children: ReactNode;
}) {
  if (!onOpen) return <>{children}</>;
  return (
    <div className="gravity-task-with-canvas">
      {children}
      <button type="button" className="gravity-task-canvas-button"
        title="进入创作画布" aria-label={`进入创作画布：${task.topic}`}
        disabled={task.status === "generating"} onClick={() => onOpen(task)}>
        <Workflow size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
