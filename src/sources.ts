// The medical sources on the Info page: a short summary for everyone, and the full list behind "Show all
// sources" for clinicians. docs/medical-sources.md has the same with every infection and our own reasoning.

import { ADVICE } from "./advice";
import { MAX_AGE_DAYS } from "./windows";

export interface MedicalSource {
  /** The rule the app follows; `days` fills the placeholder. */
  title: string;
  days: number;
  source: string;
  url: string;
}

const window = (sti: string): number => ADVICE[sti]?.windowDays ?? 0;
const deadline = (sti: string): number => (ADVICE[sti]?.deadlineHours ?? 0) / 24;
const windows = Object.values(ADVICE).flatMap((x) => (x.windowDays === null ? [] : [x.windowDays]));

export const SUMMARY = [
  { text: "Notifying partners: up to {days} days back, depending on the infection", vars: { days: MAX_AGE_DAYS } },
  {
    text: "Tests: reliable {from} to {to} days after the contact, depending on the infection",
    vars: { from: Math.min(...windows), to: Math.max(...windows) },
  },
] as const;

/** Notifying partners first: it is what the app is for. */
export const MEDICAL_SOURCES: readonly MedicalSource[] = [
  {
    title: "Notifying partners: up to {days} days back",
    days: MAX_AGE_DAYS,
    source: "German STI Society (DSTIG), 2026",
    url: "https://dstig.de/wp-content/uploads/2026/09/DSTIG-Leitfaden_Aufl05_2026_09_NEU.pdf",
  },
  {
    title: "Notifying partners: periods per infection",
    days: MAX_AGE_DAYS,
    source: "European guideline (IUSTI), 2024",
    url: "https://files.magicapp.org/guideline/7f8e15c7-071b-45a8-9b33-6fd65f31da17/published_guideline_8829-1_1.pdf",
  },
  {
    title: "Chlamydia: test reliable after {days} days",
    days: window("chlamydia"),
    source: "European guideline (IUSTI), 2025",
    url: "https://cris.maastrichtuniversity.nl/ws/portalfiles/portal/249387613/Duker-2025-management-of-Chlamydia-trachomatis-infections.pdf",
  },
  {
    title: "Gonorrhoea: test reliable after {days} days",
    days: window("gonorrhoea"),
    source: "British guideline (BASHH), 2025",
    url: "https://www.bashh.org/_userfiles/pages/files/gc_guideline_2025_final.pdf",
  },
  {
    title: "Syphilis: test reliable after {days} days",
    days: window("syphilis"),
    source: "British guideline (BASHH), 2024",
    url: "https://www.bashh.org/_userfiles/pages/files/syphilis_2024.pdf",
  },
  {
    title: "HIV: lab test reliable after {days} days",
    days: window("hiv"),
    source: "British guideline (BHIVA/BASHH), 2020",
    url: "https://www.bashh.org/_userfiles/pages/files/hivtesting2020wiley.pdf",
  },
  {
    title: "PEP against HIV: within {days} days, the sooner the better",
    days: deadline("hiv"),
    source: "German and Austrian guideline (AWMF), 2022",
    url: "https://register.awmf.org/assets/guidelines/055-004k_S2k_Medikamentoese-Postexpositionsprophylaxe-PEP-nach-HIV-Exposition_2022-04.pdf",
  },
  {
    title: "Mpox vaccine after a contact: within {days} days",
    days: deadline("mpox"),
    source: "Robert Koch Institute (RKI)",
    url: "https://www.rki.de/SharedDocs/FAQs/DE/Impfen/Mpox/FAQ-Liste_gesamt.html",
  },
];
