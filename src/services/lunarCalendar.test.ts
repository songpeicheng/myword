import { describe, expect, it } from "vitest";
import {
  buildMonthGrid,
  getSelectedDateMeta,
  getWeekdayHeaders,
} from "./lunarCalendar";

describe("lunarCalendar service", () => {
  it("builds a complete 42-cell month grid starting on Monday", () => {
    const cells = buildMonthGrid(2026, 12, true, "2026-12-01");
    expect(cells).toHaveLength(42);
    expect(getWeekdayHeaders(true)[0]).toBe("一");

    // 2026-12-01 is Tuesday -> index 1 when week starts on Monday
    expect(cells[1].dateStr).toBe("2026-12-01");
    expect(cells[1].isToday).toBe(true);
    expect(cells[1].inCurrentMonth).toBe(true);
    expect(cells[0].dateStr).toBe("2026-11-30");
    expect(cells[0].inCurrentMonth).toBe(false);
  });

  it("includes Chinese lunar dates, solar terms, and statutory holidays", () => {
    const decCells = buildMonthGrid(2026, 12, true, "2026-12-01");
    const dongzhi = decCells.find((c) => c.dateStr === "2026-12-22");
    expect(dongzhi?.subLabel).toBe("冬至");
    expect(dongzhi?.isSpecialLabel).toBe(true);

    const octCells = buildMonthGrid(2026, 10, true, "2026-10-01");
    const nationalDay = octCells.find((c) => c.dateStr === "2026-10-01");
    expect(nationalDay?.holidayBadge).toBe("rest");
    expect(nationalDay?.subLabel).toBe("国庆");
  });

  it("formats full selected date metadata cleanly", () => {
    const meta = getSelectedDateMeta("2026-12-01");
    expect(meta.gregorianTitle).toBe("12月1日");
    expect(meta.weekdayLabel).toBe("周二");
    expect(meta.lunarFullLabel).toContain("农历");
  });
});
