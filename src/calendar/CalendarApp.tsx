import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Lock,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  SlidersHorizontal,
  Unlock,
} from "lucide-react";
import { ICON_STROKE } from "../components/AppIcons";
import type {
  AppSettings,
  CalendarWidgetSettings,
  DaySummary,
  ThemeMode,
  TodoItem,
  TodoPriority,
  TodoRepeat,
} from "../types";
import {
  DEFAULT_CALENDAR_WIDGET_SETTINGS,
  isTauriRuntime,
  tauriApi,
} from "../services/tauriApi";
import {
  buildMonthGrid,
  getTodayDateStr,
  getWeekdayHeaders,
} from "../services/lunarCalendar";
import { DailyDrawer } from "./DailyDrawer";

export const CalendarApp: React.FC = () => {
  const [todayStr, setTodayStr] = useState<string>(() => getTodayDateStr());
  const nowParts = useMemo(() => {
    const [y, m] = todayStr.split("-").map(Number);
    return { year: y, month: m };
  }, [todayStr]);

  const [viewYear, setViewYear] = useState<number>(nowParts.year);
  const [viewMonth, setViewMonth] = useState<number>(nowParts.month);
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [popoverOpen, setPopoverOpen] = useState<boolean>(false);

  const [notesDir, setNotesDir] = useState<string>("Documents/MyWord");
  const [widgetCfg, setWidgetCfg] = useState<CalendarWidgetSettings>(
    DEFAULT_CALENDAR_WIDGET_SETTINGS
  );
  const [resolvedDark, setResolvedDark] = useState<boolean>(false);

  const [summaries, setSummaries] = useState<Map<string, DaySummary>>(new Map());
  const [overdueCount, setOverdueCount] = useState<number>(0);
  const [dayTodos, setDayTodos] = useState<TodoItem[]>([]);
  const [noteContent, setNoteContent] = useState<string>("");
  const [noteSaveState, setNoteSaveState] = useState<"idle" | "saving" | "saved">("idle");

  const notesDirRef = useRef(notesDir);
  notesDirRef.current = notesDir;
  const selectedDateRef = useRef(selectedDate);
  selectedDateRef.current = selectedDate;
  const todayRef = useRef(todayStr);
  todayRef.current = todayStr;
  const noteSaveTimerRef = useRef<number | null>(null);
  const pendingNoteRef = useRef<{ date: string; content: string } | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const popoverBtnRef = useRef<HTMLButtonElement | null>(null);

  // Close appearance popover when clicking outside or pressing Escape
  useEffect(() => {
    if (!popoverOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (popoverBtnRef.current?.contains(target)) return;
      setPopoverOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setPopoverOpen(false);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [popoverOpen]);

  // Add preview background only when running outside Tauri for visual QA
  useEffect(() => {
    if (!isTauriRuntime()) {
      document.body.classList.add("browser-preview-bg");
    }
  }, []);

  // Keep todayStr fresh across midnight
  useEffect(() => {
    const interval = window.setInterval(() => {
      const next = getTodayDateStr();
      if (next !== todayRef.current) {
        setTodayStr(next);
      }
    }, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const refreshMonth = useCallback(
    async (y = viewYear, m = viewMonth, dir = notesDirRef.current) => {
      if (!dir) return;
      try {
        const res = await tauriApi.getMonthOverview(dir, y, m, todayRef.current);
        const map = new Map<string, DaySummary>();
        for (const d of res.days) {
          map.set(d.date, d);
        }
        setSummaries(map);
        setOverdueCount(res.overdueCount);
      } catch {
        // ignore transient errors
      }
    },
    [viewYear, viewMonth]
  );

  const refreshDay = useCallback(
    async (date = selectedDateRef.current, dir = notesDirRef.current) => {
      if (!dir) return;
      try {
        const detail = await tauriApi.getDayDetail(dir, date, todayRef.current);
        setDayTodos(detail.todos);
        // Only overwrite note textarea if not currently editing this exact date with pending unsaved text
        if (!pendingNoteRef.current || pendingNoteRef.current.date !== date) {
          setNoteContent(detail.noteContent);
          setNoteSaveState(detail.noteExists ? "saved" : "idle");
        }
        setOverdueCount(detail.overdueCount);
      } catch {
        // ignore
      }
    },
    []
  );

  const flushPendingNote = useCallback(async () => {
    if (noteSaveTimerRef.current) {
      window.clearTimeout(noteSaveTimerRef.current);
      noteSaveTimerRef.current = null;
    }
    const pending = pendingNoteRef.current;
    if (!pending) return;
    pendingNoteRef.current = null;
    try {
      await tauriApi.saveDailyNote(notesDirRef.current, pending.date, pending.content);
      setNoteSaveState("saved");
      await refreshMonth();
    } catch {
      setNoteSaveState("idle");
    }
  }, [refreshMonth]);

  // Initial load of settings + month + day data
  useEffect(() => {
    let alive = true;
    async function init() {
      const s: AppSettings = await tauriApi.getSettings();
      if (!alive) return;
      setNotesDir(s.defaultNotesDir);
      notesDirRef.current = s.defaultNotesDir;
      setWidgetCfg(s.calendarWidget);
      if (s.calendarWidget.pinnedDrawer) {
        setDrawerOpen(true);
      }
      await refreshMonth(viewYear, viewMonth, s.defaultNotesDir);
      await refreshDay(selectedDateRef.current, s.defaultNotesDir);
    }
    init();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reload month overview when viewed month changes
  useEffect(() => {
    refreshMonth(viewYear, viewMonth);
  }, [viewYear, viewMonth, refreshMonth]);

  // Resolve light/dark theme & sync Windows Acrylic tint
  useEffect(() => {
    const updateDark = (dark: boolean) => {
      setResolvedDark(dark);
      tauriApi.syncCalendarVibrancy(dark, widgetCfg.opacity).catch(() => {});
    };

    if (widgetCfg.theme === "dark") {
      updateDark(true);
      return;
    }
    if (widgetCfg.theme === "light") {
      updateDark(false);
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    updateDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => updateDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [widgetCfg.theme, widgetCfg.opacity]);

  // Sync Tauri window size (right-edge anchored) when drawer opens/closes
  useEffect(() => {
    tauriApi.setCalendarDrawerExpanded(drawerOpen).catch(() => {});
  }, [drawerOpen]);

  // Cross-window sync listeners
  useEffect(() => {
    let active = true;
    const unlisteners: Array<() => void> = [];

    async function bind() {
      const u1 = await tauriApi.onCalendarDataChanged(() => {
        refreshMonth();
        refreshDay();
      });
      const u2 = await tauriApi.onSettingsUpdated((nextSettings) => {
        setNotesDir(nextSettings.defaultNotesDir);
        notesDirRef.current = nextSettings.defaultNotesDir;
        setWidgetCfg(nextSettings.calendarWidget);
        if (nextSettings.calendarWidget.pinnedDrawer) {
          setDrawerOpen(true);
        }
        refreshMonth(viewYear, viewMonth, nextSettings.defaultNotesDir);
        refreshDay(selectedDateRef.current, nextSettings.defaultNotesDir);
      });
      if (!active) {
        u1();
        u2();
      } else {
        unlisteners.push(u1, u2);
      }
    }
    bind();
    return () => {
      active = false;
      unlisteners.forEach((fn) => fn());
    };
  }, [refreshDay, refreshMonth, viewMonth, viewYear]);

  // Fallback auto-refresh on focus/visibility so external daily/todo updates appear immediately
  useEffect(() => {
    let lastAt = 0;
    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - lastAt < 1200) return;
      lastAt = now;
      refreshMonth();
      refreshDay();
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    return () => {
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [refreshDay, refreshMonth]);

  const patchWidgetSettings = useCallback(
    async (patch: Partial<CalendarWidgetSettings>) => {
      const next: CalendarWidgetSettings = { ...widgetCfg, ...patch };
      setWidgetCfg(next);
      try {
        await tauriApi.updateCalendarWidgetSettings(next);
      } catch {
        // ignore
      }
    },
    [widgetCfg]
  );

  const handleSelectDate = async (dateStr: string, inCurrentMonth: boolean) => {
    setPopoverOpen(false);
    await flushPendingNote();

    if (!inCurrentMonth) {
      const [y, m] = dateStr.split("-").map(Number);
      setViewYear(y);
      setViewMonth(m);
    }

    if (drawerOpen && selectedDate === dateStr && !widgetCfg.pinnedDrawer) {
      setDrawerOpen(false);
      return;
    }

    setSelectedDate(dateStr);
    selectedDateRef.current = dateStr;
    setDrawerOpen(true);
    await refreshDay(dateStr);
  };

  const handleStepMonth = (delta: number) => {
    let m = viewMonth + delta;
    let y = viewYear;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    setViewYear(y);
    setViewMonth(m);
  };

  const handleGoToday = async () => {
    await flushPendingNote();
    const t = getTodayDateStr();
    const [y, m] = t.split("-").map(Number);
    setTodayStr(t);
    setViewYear(y);
    setViewMonth(m);
    setSelectedDate(t);
    selectedDateRef.current = t;
    if (drawerOpen) {
      await refreshDay(t);
    }
  };

  const handleDragMouseDown = async (e: React.MouseEvent<HTMLDivElement>) => {
    if (widgetCfg.locked) return;
    if ((e.target as HTMLElement).closest("button")) return;
    if (e.button !== 0) return;
    await tauriApi.startWindowDragging();
    // Persist new right-anchored position after drag completes
    window.setTimeout(() => {
      tauriApi.saveCalendarPosition().catch(() => {});
    }, 150);
  };

  const handleAddTodo = async (text: string, priority: TodoPriority) => {
    await tauriApi.addTodo(notesDirRef.current, selectedDateRef.current, text, priority);
    await Promise.all([refreshDay(), refreshMonth()]);
  };

  const handleToggleTodo = async (item: TodoItem) => {
    await tauriApi.updateTodo(notesDirRef.current, item.id, { done: !item.done });
    await Promise.all([refreshDay(), refreshMonth()]);
  };

  const handleEditTodoText = async (item: TodoItem, text: string) => {
    await tauriApi.updateTodo(notesDirRef.current, item.id, { text });
    await refreshDay();
  };

  const handleCycleTodoPriority = async (item: TodoItem, nextPriority: TodoPriority) => {
    await tauriApi.updateTodo(notesDirRef.current, item.id, { priority: nextPriority });
    await refreshDay();
  };

  const handleCycleTodoRepeat = async (item: TodoItem, nextRepeat: TodoRepeat) => {
    await tauriApi.updateTodo(notesDirRef.current, item.id, { repeat: nextRepeat });
    await refreshDay();
  };

  const handleDeleteTodo = async (item: TodoItem) => {
    await tauriApi.deleteTodo(notesDirRef.current, item.id);
    await Promise.all([refreshDay(), refreshMonth()]);
  };

  const handleRolloverOverdue = async () => {
    const moved = await tauriApi.rolloverOverdueTodos(
      notesDirRef.current,
      todayRef.current
    );
    if (moved > 0) {
      setSelectedDate(todayRef.current);
      selectedDateRef.current = todayRef.current;
      const [y, m] = todayRef.current.split("-").map(Number);
      setViewYear(y);
      setViewMonth(m);
      await Promise.all([refreshMonth(y, m), refreshDay(todayRef.current)]);
    }
  };

  const handleNoteChange = (nextVal: string) => {
    const curDate = selectedDateRef.current;
    setNoteContent(nextVal);
    setNoteSaveState("saving");
    pendingNoteRef.current = { date: curDate, content: nextVal };

    if (noteSaveTimerRef.current) {
      window.clearTimeout(noteSaveTimerRef.current);
    }
    noteSaveTimerRef.current = window.setTimeout(async () => {
      noteSaveTimerRef.current = null;
      const pending = pendingNoteRef.current;
      if (!pending) return;
      pendingNoteRef.current = null;
      try {
        await tauriApi.saveDailyNote(notesDirRef.current, pending.date, pending.content);
        setNoteSaveState("saved");
        await refreshMonth();
      } catch {
        setNoteSaveState("idle");
      }
    }, 500);
  };

  const handleOpenInMyWord = async () => {
    await flushPendingNote();
    await tauriApi.openDailyNoteInMain(notesDirRef.current, selectedDateRef.current);
  };

  const cells = useMemo(
    () => buildMonthGrid(viewYear, viewMonth, widgetCfg.weekStartsOnMonday, todayStr),
    [viewYear, viewMonth, widgetCfg.weekStartsOnMonday, todayStr]
  );

  const weekdayHeaders = useMemo(
    () => getWeekdayHeaders(widgetCfg.weekStartsOnMonday),
    [widgetCfg.weekStartsOnMonday]
  );

  const todaySummary = summaries.get(todayStr);
  const showTodayJump =
    viewYear !== nowParts.year || viewMonth !== nowParts.month || selectedDate !== todayStr;

  return (
    <div
      className="cal-root"
      data-theme={resolvedDark ? "dark" : "light"}
      style={{ "--cal-alpha": widgetCfg.opacity } as React.CSSProperties}
    >
      <div className={`cal-shell ${drawerOpen ? "expanded" : "compact"}`}>
        {drawerOpen && (
          <DailyDrawer
            dateStr={selectedDate}
            todos={dayTodos}
            noteContent={noteContent}
            noteSaveState={noteSaveState}
            overdueCount={overdueCount}
            pinnedDrawer={widgetCfg.pinnedDrawer}
            onAddTodo={handleAddTodo}
            onToggleTodo={handleToggleTodo}
            onEditTodoText={handleEditTodoText}
            onCycleTodoPriority={handleCycleTodoPriority}
            onCycleTodoRepeat={handleCycleTodoRepeat}
            onDeleteTodo={handleDeleteTodo}
            onRolloverOverdue={handleRolloverOverdue}
            onNoteChange={handleNoteChange}
            onOpenInMyWord={handleOpenInMyWord}
            onCloseDrawer={async () => {
              await flushPendingNote();
              setDrawerOpen(false);
            }}
          />
        )}

        <main className="cal-main">
          <header
            className={`cal-topbar ${widgetCfg.locked ? "" : "draggable"}`}
            onMouseDown={handleDragMouseDown}
          >
            <div className="cal-month-nav">
              <button
                className="cal-icon-btn"
                onClick={() => handleStepMonth(-1)}
                title="上个月"
                aria-label="上个月"
              >
                <ChevronLeft size={14} strokeWidth={ICON_STROKE} />
              </button>
              <span className="cal-month-label">
                {viewYear}年 {viewMonth}月
              </span>
              <button
                className="cal-icon-btn"
                onClick={() => handleStepMonth(1)}
                title="下个月"
                aria-label="下个月"
              >
                <ChevronRight size={14} strokeWidth={ICON_STROKE} />
              </button>
              {showTodayJump && (
                <button className="cal-today-chip" onClick={handleGoToday} title="回到今天">
                  今
                </button>
              )}
            </div>

            <div className="cal-ctrl-group">
              <button
                className={`cal-icon-btn ${widgetCfg.pinnedDrawer ? "active" : ""}`}
                onClick={async () => {
                  const nextPinned = !widgetCfg.pinnedDrawer;
                  await patchWidgetSettings({ pinnedDrawer: nextPinned });
                  setDrawerOpen(nextPinned);
                  if (nextPinned) {
                    await refreshDay(selectedDateRef.current);
                  }
                }}
                title={widgetCfg.pinnedDrawer ? "取消常驻双栏" : "固定展开当日面板（双栏模式）"}
                aria-label="切换常驻展开面板"
              >
                {widgetCfg.pinnedDrawer ? (
                  <PanelLeftClose size={14} strokeWidth={ICON_STROKE} />
                ) : (
                  <PanelLeftOpen size={14} strokeWidth={ICON_STROKE} />
                )}
              </button>

              <button
                className={`cal-icon-btn ${widgetCfg.locked ? "active" : ""}`}
                onClick={() => patchWidgetSettings({ locked: !widgetCfg.locked })}
                title={widgetCfg.locked ? "位置已锁定，点击解锁拖动" : "锁定位置防止误拖"}
                aria-label="锁定或解锁位置"
              >
                {widgetCfg.locked ? (
                  <Lock size={14} strokeWidth={ICON_STROKE} />
                ) : (
                  <Unlock size={14} strokeWidth={ICON_STROKE} />
                )}
              </button>

              <button
                ref={popoverBtnRef}
                className={`cal-icon-btn ${popoverOpen ? "active" : ""}`}
                onClick={() => setPopoverOpen((v) => !v)}
                title="外观透明度与自启设置"
                aria-label="外观与透明度设置"
              >
                <SlidersHorizontal size={14} strokeWidth={ICON_STROKE} />
              </button>

              <button
                className="cal-icon-btn"
                onClick={() => tauriApi.showMainWindow()}
                title="打开 MyWord 主记事本"
                aria-label="打开 MyWord 主记事本"
              >
                <NotebookPen size={14} strokeWidth={ICON_STROKE} />
              </button>
            </div>
          </header>

          {popoverOpen && (
            <div ref={popoverRef} className="cal-popover" onClick={(e) => e.stopPropagation()}>
              <div className="cal-pop-row">
                <span className="cal-pop-label">
                  透明度 {Math.round(widgetCfg.opacity * 100)}%
                </span>
                <input
                  type="range"
                  className="cal-pop-range"
                  min={0.28}
                  max={0.98}
                  step={0.02}
                  value={widgetCfg.opacity}
                  onChange={(e) =>
                    patchWidgetSettings({ opacity: Number(e.target.value) })
                  }
                />
              </div>

              <div className="cal-pop-row">
                <span className="cal-pop-label">玻璃主题</span>
                <div className="cal-pop-seg">
                  {(
                    [
                      ["system", "系统"],
                      ["light", "浅色"],
                      ["dark", "深色"],
                    ] as Array<[ThemeMode, string]>
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      className={widgetCfg.theme === val ? "active" : ""}
                      onClick={() => patchWidgetSettings({ theme: val })}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="cal-pop-row">
                <span className="cal-pop-label">每周起始</span>
                <div className="cal-pop-seg">
                  <button
                    className={widgetCfg.weekStartsOnMonday ? "active" : ""}
                    onClick={() => patchWidgetSettings({ weekStartsOnMonday: true })}
                  >
                    周一
                  </button>
                  <button
                    className={!widgetCfg.weekStartsOnMonday ? "active" : ""}
                    onClick={() => patchWidgetSettings({ weekStartsOnMonday: false })}
                  >
                    周日
                  </button>
                </div>
              </div>

              <div className="cal-pop-row">
                <span className="cal-pop-label">开机静默显示日历</span>
                <div className="cal-pop-seg">
                  <button
                    className={widgetCfg.autostart ? "active" : ""}
                    onClick={() => patchWidgetSettings({ autostart: true })}
                  >
                    开
                  </button>
                  <button
                    className={!widgetCfg.autostart ? "active" : ""}
                    onClick={() => patchWidgetSettings({ autostart: false })}
                  >
                    关
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="cal-weekdays">
            {weekdayHeaders.map((w) => (
              <div
                key={w}
                className={`cal-weekday-cell ${w === "六" || w === "日" ? "weekend" : ""}`}
              >
                {w}
              </div>
            ))}
          </div>

          <div className="cal-grid" role="grid" aria-label="月历">
            {cells.map((cell) => {
              const summary = summaries.get(cell.dateStr);
              const isSelected = drawerOpen && selectedDate === cell.dateStr;
              const hasPending = (summary?.pendingTodos || 0) > 0;
              const allDone = !hasPending && (summary?.completedTodos || 0) > 0;
              const hasNote = Boolean(summary?.hasNote);

              return (
                <button
                  key={cell.dateStr}
                  type="button"
                  className={[
                    "cal-day-cell",
                    cell.inCurrentMonth ? "" : "outside",
                    cell.isToday ? "today" : "",
                    cell.isWeekend ? "weekend" : "",
                    isSelected ? "selected" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => handleSelectDate(cell.dateStr, cell.inCurrentMonth)}
                  title={`${cell.dateStr} ${cell.subLabel}${
                    cell.holidayName ? ` (${cell.holidayName})` : ""
                  }`}
                >
                  {cell.holidayBadge && (
                    <span className={`cal-holiday-badge ${cell.holidayBadge}`}>
                      {cell.holidayBadge === "rest" ? "休" : "班"}
                    </span>
                  )}
                  <span className="cal-day-num">{cell.day}</span>
                  <span className={`cal-day-lunar ${cell.isSpecialLabel ? "special" : ""}`}>
                    {cell.subLabel}
                  </span>
                  <span className="cal-dots">
                    {hasPending && <span className="cal-dot pending" title="有未完成待办" />}
                    {allDone && <span className="cal-dot done" title="待办已全部完成" />}
                    {hasNote && <span className="cal-dot note" title="有当日笔记" />}
                  </span>
                </button>
              );
            })}
          </div>

          <footer className="cal-footer">
            <div className="cal-footer-status">
              <span>
                {todaySummary?.pendingTodos
                  ? `今日 ${todaySummary.pendingTodos} 项待办`
                  : "今日无未完成待办"}
              </span>
              {overdueCount > 0 && (
                <button
                  className="cal-footer-link"
                  onClick={() => handleSelectDate(todayStr, true)}
                >
                  {overdueCount} 项过期
                </button>
              )}
            </div>
          </footer>
        </main>
      </div>
    </div>
  );
};

export default CalendarApp;
