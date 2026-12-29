// The medical sources named on the Info page, so that a clinician can check what the app says. One main
// source per rule; the full list with every source looked at is in advice.ts and windows.ts.

import { ADVICE } from "./advice";

export interface MedicalSource {
  title: string;
  /** What the app takes from it. `days` fills the placeholder. */
  rule: string;
  days: number;
  source: string;
  url: string;
}

const RELIABLE = "A test is reliable {days} days after the contact.";
const window = (sti: string): number => ADVICE[sti]?.windowDays ?? 0;
const deadline = (sti: string): number => (ADVICE[sti]?.deadlineHours ?? 0) / 24;

export const MEDICAL_SOURCES: readonly MedicalSource[] = [
  {
    title: "Chlamydia",
    rule: RELIABLE,
    days: window("chlamydia"),
    source: "European guideline, 2025",
    url: "https://cris.maastrichtuniversity.nl/ws/portalfiles/portal/249387613/Duker-2025-management-of-Chlamydia-trachomatis-infections.pdf",
  },
  {
    title: "Gonorrhoea",
    rule: RELIABLE,
    days: window("gonorrhoea"),
    source: "British guideline, 2025",
    url: "https://www.bashh.org/_userfiles/pages/files/gc_guideline_2025_final.pdf",
  },
  {
    title: "Syphilis",
    rule: RELIABLE,
    days: window("syphilis"),
    source: "British guideline, 2024",
    url: "https://www.bashh.org/_userfiles/pages/files/syphilis_2024.pdf",
  },
  {
    title: "HIV",
    rule: "A lab test is reliable {days} days after the contact. A rapid or self-test takes longer.",
    days: window("hiv"),
    source: "British guideline, 2020",
    url: "https://www.bashh.org/_userfiles/pages/files/hivtesting2020wiley.pdf",
  },
  {
    title: "HIV prevention after a contact (PEP)",
    rule: "It has to start within {days} days, the sooner the better.",
    days: deadline("hiv"),
    source: "German and Austrian guideline, 2022",
    url: "https://register.awmf.org/assets/guidelines/055-004k_S2k_Medikamentoese-Postexpositionsprophylaxe-PEP-nach-HIV-Exposition_2022-04.pdf",
  },
  {
    title: "Mpox vaccination after a contact",
    rule: "It can still help within {days} days.",
    days: deadline("mpox"),
    source: "Robert Koch Institute (RKI)",
    url: "https://www.rki.de/SharedDocs/FAQs/DE/Impfen/Mpox/FAQ-Liste_gesamt.html",
  },
  {
    title: "How far back partners are notified",
    rule: "Up to {days} days, depending on the infection.",
    days: 180,
    source: "German STI Society (DSTIG), 2026",
    url: "https://dstig.de/wp-content/uploads/2026/09/DSTIG-Leitfaden_Aufl05_2026_09_NEU.pdf",
  },
];
