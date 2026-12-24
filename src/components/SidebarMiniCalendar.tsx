import React, { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, NotebookPen, X } from "lucide-react";
import { ICON_STROKE, ICON_STROKE_SM } from "./AppIcons";
import {
  buildMonthGrid,
  getTodayDateStr,
  getWeekdayHeaders,
} from "../services/lunarCalendar";

interface SidebarMiniCalendarProps {
  noteDateCounts: Map<string, number>;
  dailyNoteDates: Set<string>;
  selectedDate: string | null;
  onSelectDate: (dateStr: string | null) => void;
  onOpenDailyNote: (dateStr: string) => void;
}

export const SidebarMiniCalendar: React.FC<SidebarMiniCalendarProps> = ({
  noteDateCounts,
  dailyNoteDates,
  selectedDate,
  onSelectDate,
  onOpenDailyNote,
}) => {
  const todayStr = getTodayDateStr();
  const [todayY, todayM] = todayStr.split("-").map(Number);

  const [year, setYear] = useState(todayY);
  const [month, setMonth] = useState(todayM);

  const cells = useMemo(
    () => buildMonthGrid(year, month, true, todayStr),
    [year, month, todayStr]
  );
  const weekdays = useMemo(() => getWeekdayHeaders(true), []);

  const stepMonth = (delta: number) => {
    let m = month + delta;
    let y = year;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    setYear(y);
    setMonth(m);
  };

  const isViewingCurrentMonth = year === todayY && month === todayM;

  return (
    <div className="mini-cal-card">
      <div className="mini-cal-header">
        <div className="mini-cal-nav">
          <button
            type="button"
            className="mini-cal-nav-btn"
            onClick={() => stepMonth(-1)}
            aria-label="上个月"
          >
            <ChevronLeft size={13.5} strokeWidth={ICON_STROKE} />
          </button>
          <span className="mini-cal-title">
            {year}年 {month}月
          </span>
          <button
            type="button"
            className="mini-cal-nav-btn"
            onClick={() => stepMonth(1)}
            aria-label="下个月"
          >
            <ChevronRight size={13.5} strokeWidth={ICON_STROKE} />
          </button>
        </div>

        {!isViewingCurrentMonth && (
          <button
            type="button"
            className="mini-cal-today-btn"
            onClick={() => {
              setYear(todayY);
              setMonth(todayM);
            }}
          >
            今
          </button>
        )}
      </div>

      <div className="mini-cal-weekdays">
        {weekdays.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>

      <div className="mini-cal-grid">
        {cells.map((cell) => {
          const count = noteDateCounts.get(cell.dateStr) || 0;
          const isSelected = selectedDate === cell.dateStr;
          return (
            <button
              key={cell.dateStr}
              type="button"
              className={[
                "mini-cal-cell",
                cell.inCurrentMonth ? "" : "outside",
                cell.isToday ? "today" : "",
                isSelected ? "selected" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => {
                if (!cell.inCurrentMonth) {
                  setYear(cell.year);
                  setMonth(cell.month);
                }
                onSelectDate(isSelected ? null : cell.dateStr);
              }}
              title={
                count > 0
                  ? `${cell.dateStr} · ${count} 篇笔记`
                  : `${cell.dateStr} · 点击筛选`
              }
            >
              <span>{cell.day}</span>
              {count > 0 && <span className="mini-cal-dot" />}
            </button>
          );
        })}
      </div>

      {selectedDate && (
        <div className="mini-cal-footer">
          <button
            type="button"
            className="mini-cal-action-btn"
            onClick={() => onOpenDailyNote(selectedDate)}
            title="打开或创建该日每日笔记"
          >
            <NotebookPen size={12} strokeWidth={ICON_STROKE_SM} />
            {dailyNoteDates.has(selectedDate) ? "打开" : "写"} {selectedDate.slice(5)} 日记
          </button>
          <button
            type="button"
            className="mini-cal-clear-btn"
            onClick={() => onSelectDate(null)}
            title="清除日期筛选"
          >
            <X size={12} strokeWidth={ICON_STROKE_SM} />
            清除
          </button>
        </div>
      )}
    </div>
  );
};
