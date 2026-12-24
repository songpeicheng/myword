import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ExternalLink, Plus, Repeat, Trash2, X } from "lucide-react";
import { ICON_STROKE, ICON_STROKE_SM } from "../components/AppIcons";
import type { TodoItem, TodoPriority, TodoRepeat } from "../types";
import { getSelectedDateMeta } from "../services/lunarCalendar";

const PRIORITY_CYCLE: TodoPriority[] = ["normal", "medium", "high"];
const PRIORITY_LABELS: Record<TodoPriority, string> = {
  normal: "普通",
  medium: "中优先级",
  high: "高优先级",
};

const REPEAT_CYCLE: TodoRepeat[] = ["none", "daily", "weekdays", "weekly"];
const REPEAT_LABELS: Record<TodoRepeat, string> = {
  none: "",
  daily: "每天",
  weekdays: "工作日",
  weekly: "每周",
};

interface DailyDrawerProps {
  dateStr: string;
  todos: TodoItem[];
  noteContent: string;
  noteSaveState: "idle" | "saving" | "saved";
  overdueCount: number;
  pinnedDrawer: boolean;
  onAddTodo: (text: string, priority: TodoPriority) => Promise<void>;
  onToggleTodo: (item: TodoItem) => Promise<void>;
  onEditTodoText: (item: TodoItem, text: string) => Promise<void>;
  onCycleTodoPriority: (item: TodoItem, nextPriority: TodoPriority) => Promise<void>;
  onCycleTodoRepeat: (item: TodoItem, nextRepeat: TodoRepeat) => Promise<void>;
  onDeleteTodo: (item: TodoItem) => Promise<void>;
  onRolloverOverdue: () => Promise<void>;
  onNoteChange: (nextContent: string) => void;
  onOpenInMyWord: () => Promise<void>;
  onCloseDrawer: () => void;
}

export const DailyDrawer: React.FC<DailyDrawerProps> = ({
  dateStr,
  todos,
  noteContent,
  noteSaveState,
  overdueCount,
  pinnedDrawer,
  onAddTodo,
  onToggleTodo,
  onEditTodoText,
  onCycleTodoPriority,
  onCycleTodoRepeat,
  onDeleteTodo,
  onRolloverOverdue,
  onNoteChange,
  onOpenInMyWord,
  onCloseDrawer,
}) => {
  const [newText, setNewText] = useState("");
  const [newPriority, setNewPriority] = useState<TodoPriority>("normal");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  const dateMeta = useMemo(() => getSelectedDateMeta(dateStr), [dateStr]);
  const completedCount = useMemo(() => todos.filter((t) => t.done).length, [todos]);
  const totalCount = todos.length;

  useEffect(() => {
    setEditingId(null);
    setEditingText("");
  }, [dateStr]);

  const cycleNewPriority = () => {
    setNewPriority((cur) => PRIORITY_CYCLE[(PRIORITY_CYCLE.indexOf(cur) + 1) % PRIORITY_CYCLE.length]);
  };

  const handleSubmitNew = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newText.trim();
    if (!trimmed) return;
    setNewText("");
    await onAddTodo(trimmed, newPriority);
    inputRef.current?.focus();
  };

  const commitInlineEdit = async (item: TodoItem) => {
    const trimmed = editingText.trim();
    setEditingId(null);
    if (trimmed && trimmed !== item.text) {
      await onEditTodoText(item, trimmed);
    }
  };

  return (
    <section className="daily-drawer" aria-label="当日待办与随手记">
      <header className="drawer-date-header">
        <div className="drawer-date-info">
          <div className="drawer-date-main">
            <span className="drawer-date-title">{dateMeta.gregorianTitle}</span>
            <span className="drawer-date-weekday">{dateMeta.weekdayLabel}</span>
          </div>
          <div className="drawer-date-sub">
            <span>{dateMeta.lunarFullLabel}</span>
            {dateMeta.festivalLabel && (
              <span className="drawer-date-festival">· {dateMeta.festivalLabel}</span>
            )}
          </div>
        </div>

        <div className="drawer-date-right">
          {totalCount > 0 && (
            <span
              className={`drawer-todo-progress ${completedCount === totalCount ? "all-done" : ""}`}
              title={`已完成 ${completedCount} / 共 ${totalCount} 项待办`}
            >
              {completedCount}/{totalCount}
            </span>
          )}
          {!pinnedDrawer && (
            <button
              type="button"
              className="drawer-ghost-btn drawer-close-btn"
              onClick={onCloseDrawer}
              title="收起"
              aria-label="收起面板"
            >
              <X size={13.5} strokeWidth={ICON_STROKE} />
            </button>
          )}
        </div>
      </header>

      {overdueCount > 0 && (
        <div className="overdue-strip">
          <span>{overdueCount} 项过期</span>
          <button type="button" className="overdue-btn" onClick={onRolloverOverdue}>
            顺延今日
          </button>
        </div>
      )}

      {/* Upper Half: Minimalist Todos */}
      <div className="drawer-todos-section">
        <div className="drawer-top-row">
          <form className="todo-add-bar" onSubmit={handleSubmitNew}>
            <Plus size={13.5} strokeWidth={ICON_STROKE} className="todo-add-icon" />
            <input
              ref={inputRef}
              className="todo-add-input"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              placeholder="添加待办…"
              aria-label="添加待办"
            />
            <button
              type="button"
              className="todo-priority-picker"
              onClick={cycleNewPriority}
              title={`新建优先级：${PRIORITY_LABELS[newPriority]}（点击切换）`}
              aria-label={`新建待办优先级：${PRIORITY_LABELS[newPriority]}`}
            >
              <span className={`todo-priority-dot priority-${newPriority}`} />
            </button>
          </form>
        </div>

        <div className="todo-list">
          {todos.length === 0 ? (
            <div className="todo-empty-hint">今日暂无待办，按回车快速添加</div>
          ) : (
            todos.map((item) => {
              const curPriority: TodoPriority = item.priority || "normal";
              return (
                <div key={item.id} className={`todo-row ${item.done ? "is-done" : ""}`}>
                  <button
                    type="button"
                    className={`todo-priority-bar priority-${curPriority}`}
                    onClick={() => {
                      const next =
                        PRIORITY_CYCLE[
                          (PRIORITY_CYCLE.indexOf(curPriority) + 1) % PRIORITY_CYCLE.length
                        ];
                      onCycleTodoPriority(item, next);
                    }}
                    title={`优先级：${PRIORITY_LABELS[curPriority]}（点击切换）`}
                    aria-label={`切换待办优先级，当前为${PRIORITY_LABELS[curPriority]}`}
                  />

                  <button
                    type="button"
                    className={`todo-check-btn ${item.done ? "done" : ""}`}
                    onClick={() => onToggleTodo(item)}
                    aria-label={item.done ? "标为未完成" : "标为已完成"}
                  >
                    {item.done && <Check size={10} strokeWidth={2.4} />}
                  </button>

                  {editingId === item.id ? (
                    <input
                      className="todo-edit-input"
                      value={editingText}
                      autoFocus
                      onChange={(e) => setEditingText(e.target.value)}
                      onBlur={() => commitInlineEdit(item)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitInlineEdit(item);
                        if (e.key === "Escape") setEditingId(null);
                      }}
                    />
                  ) : (
                    <span
                      className={`todo-text ${item.done ? "done" : ""}`}
                      onDoubleClick={() => {
                        setEditingId(item.id);
                        setEditingText(item.text);
                      }}
                      title={
                        item.sourceNote ? `来自笔记：${item.sourceNote}（双击编辑）` : "双击编辑"
                      }
                    >
                      {item.text}
                    </span>
                  )}

                  {item.repeat && item.repeat !== "none" && (
                    <span
                      className="todo-repeat-tag"
                      title="重复待办：勾选完成后自动生成下一次"
                    >
                      {REPEAT_LABELS[item.repeat]}
                    </span>
                  )}

                  <button
                    type="button"
                    className={`todo-action-btn ${item.repeat && item.repeat !== "none" ? "active" : ""}`}
                    onClick={() => {
                      const cur: TodoRepeat = item.repeat || "none";
                      const next =
                        REPEAT_CYCLE[(REPEAT_CYCLE.indexOf(cur) + 1) % REPEAT_CYCLE.length];
                      onCycleTodoRepeat(item, next);
                    }}
                    title={
                      item.repeat && item.repeat !== "none"
                        ? `重复：${REPEAT_LABELS[item.repeat]}（点击切换）`
                        : "设为重复待办（每天/工作日/每周）"
                    }
                    aria-label="切换重复周期"
                  >
                    <Repeat size={12} strokeWidth={ICON_STROKE_SM} />
                  </button>

                  <button
                    type="button"
                    className="todo-del-btn"
                    onClick={() => onDeleteTodo(item)}
                    title="删除"
                    aria-label="删除待办"
                  >
                    <Trash2 size={12.5} strokeWidth={ICON_STROKE_SM} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Lower Half: Translucent Quick Note */}
      <div className="drawer-note-section">
        <textarea
          className="daily-note-textarea"
          value={noteContent}
          onChange={(e) => onNoteChange(e.target.value)}
          placeholder="随手记…"
          aria-label="当日随手记"
        />

        <div className="drawer-note-tools">
          {noteSaveState === "saving" && (
            <span className="note-saving-dot" title="保存中…" aria-label="保存中" />
          )}
          <button
            type="button"
            className="drawer-ghost-btn"
            onClick={onOpenInMyWord}
            title="在 MyWord 中打开完整笔记"
            aria-label="在 MyWord 中打开当日笔记"
          >
            <ExternalLink size={13} strokeWidth={ICON_STROKE} />
          </button>
        </div>
      </div>
    </section>
  );
};
