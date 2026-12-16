import { HolidayUtil, Solar } from "lunar-typescript";

export interface CalendarCellInfo {
  dateStr: string;
  year: number;
  month: number;
  day: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
  subLabel: string;
  isSpecialLabel: boolean;
  holidayBadge: "rest" | "work" | null;
  holidayName: string | null;
}

export interface SelectedDateMeta {
  dateStr: string;
  gregorianTitle: string;
  weekdayLabel: string;
  lunarFullLabel: string;
  festivalLabel: string | null;
}

const WEEKDAY_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

const MAJOR_SOLAR_FESTIVALS = new Set([
  "元旦节",
  "情人节",
  "妇女节",
  "植树节",
  "劳动节",
  "青年节",
  "儿童节",
  "建党节",
  "建军节",
  "教师节",
  "国庆节",
  "圣诞节",
]);

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatDateYmd(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function getTodayDateStr(now = new Date()): string {
  return formatDateYmd(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function parseDateYmd(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.split("-").map(Number);
  return { year: y, month: m, day: d };
}

function buildSubLabel(solar: Solar): { label: string; isSpecial: boolean } {
  const lunar = solar.getLunar();

  const lunarFestivals = lunar.getFestivals();
  if (lunarFestivals.length > 0) {
    return { label: lunarFestivals[0].slice(0, 4), isSpecial: true };
  }

  const jieQi = lunar.getJieQi();
  if (jieQi) {
    return { label: jieQi, isSpecial: true };
  }

  const solarFestivals = solar.getFestivals();
  const majorSolar = solarFestivals.find((f) => MAJOR_SOLAR_FESTIVALS.has(f));
  if (majorSolar) {
    return { label: majorSolar.replace(/节$/, ""), isSpecial: true };
  }

  const lunarDay = lunar.getDayInChinese();
  if (lunarDay === "初一") {
    const monthStr = lunar.getMonthInChinese();
    return { label: `${monthStr}月`, isSpecial: false };
  }

  return { label: lunarDay, isSpecial: false };
}

export function buildMonthGrid(
  year: number,
  month: number,
  weekStartsOnMonday: boolean,
  todayStr = getTodayDateStr()
): CalendarCellInfo[] {
  const firstDayDate = new Date(year, month - 1, 1);
  const firstDow = firstDayDate.getDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const leadingOffset = weekStartsOnMonday ? (firstDow + 6) % 7 : firstDow;

  const startDate = new Date(year, month - 1, 1 - leadingOffset);
  const cells: CalendarCellInfo[] = [];

  for (let i = 0; i < 42; i++) {
    const d = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const day = d.getDate();
    const dow = d.getDay();
    const dateStr = formatDateYmd(y, m, day);

    const solar = Solar.fromYmd(y, m, day);
    const { label, isSpecial } = buildSubLabel(solar);
    const hol = HolidayUtil.getHoliday(y, m, day);

    let holidayBadge: "rest" | "work" | null = null;
    let holidayName: string | null = null;
    if (hol) {
      holidayBadge = hol.isWork() ? "work" : "rest";
      holidayName = hol.getName();
    }

    cells.push({
      dateStr,
      year: y,
      month: m,
      day,
      inCurrentMonth: y === year && m === month,
      isToday: dateStr === todayStr,
      isWeekend: dow === 0 || dow === 6,
      subLabel: label,
      isSpecialLabel: isSpecial,
      holidayBadge,
      holidayName,
    });
  }

  return cells;
}

export function getSelectedDateMeta(dateStr: string): SelectedDateMeta {
  const { year, month, day } = parseDateYmd(dateStr);
  const solar = Solar.fromYmd(year, month, day);
  const lunar = solar.getLunar();
  const d = new Date(year, month - 1, day);
  const weekdayLabel = WEEKDAY_CN[d.getDay()];

  const festivals = [...lunar.getFestivals(), ...solar.getFestivals()];
  const jieQi = lunar.getJieQi();
  if (jieQi) festivals.push(jieQi);

  return {
    dateStr,
    gregorianTitle: `${month}月${day}日`,
    weekdayLabel,
    lunarFullLabel: `农历${lunar.getMonthInChinese()}月${lunar.getDayInChinese()}`,
    festivalLabel: festivals.length > 0 ? festivals[0] : null,
  };
}

export function getWeekdayHeaders(weekStartsOnMonday: boolean): string[] {
  return weekStartsOnMonday
    ? ["一", "二", "三", "四", "五", "六", "日"]
    : ["日", "一", "二", "三", "四", "五", "六"];
}
