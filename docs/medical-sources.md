# Medical sources

For clinicians and anyone who wants to check what the AfterCare app says. The app shows the main sources under Info, "Where does the medical information come from?". AfterCare is not a medical service. The numbers are in `src/advice.ts` and `src/windows.ts`; a test keeps this page in step with them. Last checked: December 2026.

## How far back partners are notified

The app goes back this many days, and never more than 180, because older connections have expired.

| Infection | Days | Source |
|---|---|---|
| Chlamydia | 180 | [DSTIG 2026](https://dstig.de/wp-content/uploads/2026/09/DSTIG-Leitfaden_Aufl05_2026_09_NEU.pdf), table 3; [IUSTI 2024](https://files.magicapp.org/guideline/7f8e15c7-071b-45a8-9b33-6fd65f31da17/published_guideline_8829-1_1.pdf), table 1 |
| Gonorrhoea | 90 | DSTIG 2026, IUSTI 2024 |
| Syphilis | 180 | DSTIG 2026 and IUSTI 2024 go back up to 2 years; the app can only reach 180 days |
| HIV | 90 | IUSTI 2024 |
| Mycoplasma genitalium | 30 | **Our assumption.** The guidelines say "current partners" and give no number |
| Trichomoniasis | 60 | IUSTI 2024 |
| Mpox | 21 | IUSTI 2024 |
| Shigella | 7 | IUSTI 2024 |
| Scabies | 60 | IUSTI 2024 |
| Pubic lice | 90 | IUSTI 2024 |
| Hepatitis A, B and C | 180 | No fixed period in the guidelines; the app uses its longest one |

## When a test is reliable

| Infection | Days after the contact | Source |
|---|---|---|
| Chlamydia | 14 | [European guideline (IUSTI) 2025](https://cris.maastrichtuniversity.nl/ws/portalfiles/portal/249387613/Duker-2025-management-of-Chlamydia-trachomatis-infections.pdf); [BASHH 2026](https://www.bashh.org/_userfiles/pages/files/bashh_chlamydia_guideline_july_2026.pdf) |
| Gonorrhoea | 14 | [BASHH 2025](https://www.bashh.org/_userfiles/pages/files/gc_guideline_2025_final.pdf). The European guideline gives no number |
| HIV (lab test) | 45 | [BHIVA/BASHH/BIA 2020](https://www.bashh.org/_userfiles/pages/files/hivtesting2020wiley.pdf) |
| Syphilis | 84 | [BASHH 2024](https://www.bashh.org/_userfiles/pages/files/syphilis_2024.pdf) |

These days decide when a negative test clears an alert and when the app reminds someone to test again.

## When prevention can still help

| | Within | Source |
|---|---|---|
| PEP after a contact with HIV | 72 hours | [AWMF 055-004, 2022](https://register.awmf.org/assets/guidelines/055-004k_S2k_Medikamentoese-Postexpositionsprophylaxe-PEP-nach-HIV-Exposition_2022-04.pdf) |
| Vaccination after a contact with mpox | 14 days | [RKI](https://www.rki.de/SharedDocs/FAQs/DE/Impfen/Mpox/FAQ-Liste_gesamt.html) |

## Our own reasoning, not from a guideline

- **After a negative test**, the app also notifies contacts from the days before it, for as long as a test can miss the infection (the table above). For an infection without such a number, a negative test rules nobody out.
- **The contact date is taken from the scan.** People may scan a card some days after they met, so the real contact can be earlier.
