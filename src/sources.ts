// The medical sources named on the Info page: the two rules that matter most to users. Every rule with
// its guideline is in docs/medical-sources.md, for clinicians; the second link opens it.

import { ADVICE } from "./advice";
import { MAX_AGE_DAYS } from "./windows";

export interface MedicalSource {
  /** The rule the app follows; the numbers fill the placeholders. */
  title: string;
  vars: Record<string, number>;
  source: string;
  url: string;
}

const windows = Object.values(ADVICE).flatMap((x) => (x.windowDays === null ? [] : [x.windowDays]));

export const MEDICAL_SOURCES: readonly MedicalSource[] = [
  {
    title: "Notifying partners: up to {days} days back, depending on the infection",
    vars: { days: MAX_AGE_DAYS },
    source: "German STI Society (DSTIG), 2026",
    url: "https://dstig.de/wp-content/uploads/2026/09/DSTIG-Leitfaden_Aufl05_2026_09_NEU.pdf",
  },
  {
    title: "Tests: reliable {from} to {to} days after the contact, depending on the infection",
    vars: { from: Math.min(...windows), to: Math.max(...windows) },
    source: "European and British guidelines (full list)",
    url: "https://github.com/AfterCare-foundation/app/blob/main/docs/medical-sources.md",
  },
];
