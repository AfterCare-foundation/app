import assert from "node:assert/strict";
import { test } from "node:test";

import { addMonths, weeksOf } from "../src/calendar";

test("a month starts under the right weekday, Monday first", () => {
  // 1 December 2026 is a Tuesday.
  assert.deepEqual(weeksOf({ y: 2026, m: 11 })[0], [null, 1, 2, 3, 4, 5, 6]);
  // 1 February 2026 is a Sunday.
  assert.deepEqual(weeksOf({ y: 2026, m: 1 })[0], [null, null, null, null, null, null, 1]);
});

test("every month has all its days once, in six weeks", () => {
  for (let i = 0; i < 130; i += 1) {
    const month = addMonths({ y: 2016, m: 0 }, i);
    const weeks = weeksOf(month);
    const days = weeks.flat().filter((d) => d !== null);
    const count = new Date(month.y, month.m + 1, 0).getDate();
    assert.equal(weeks.length, 6);
    assert.deepEqual(days, Array.from({ length: count }, (_, d) => d + 1));
    weeks.flat().forEach((day, at) => {
      if (day !== null) {
        assert.equal((new Date(month.y, month.m, day).getDay() + 6) % 7, at % 7);
      }
    });
  }
  assert.equal(weeksOf({ y: 2028, m: 1 }).flat().filter((d) => d !== null).length, 29);
});

test("months turn over the year", () => {
  assert.deepEqual(addMonths({ y: 2026, m: 11 }, 1), { y: 2027, m: 0 });
  assert.deepEqual(addMonths({ y: 2026, m: 0 }, -1), { y: 2025, m: 11 });
  assert.deepEqual(addMonths({ y: 2026, m: 5 }, -12), { y: 2025, m: 5 });
});
