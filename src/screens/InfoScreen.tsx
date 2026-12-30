// Info tab: how the app works, what stays private, answers to common questions, and links.

import { useState } from "react";
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { openWeb } from "../openWeb";
import { t } from "../i18n";
import { Header, useTabBarSpace } from "../components/Chrome";
import { TestFinderBlock } from "../components/ExposureCard";
import { ArrowRightIcon } from "../components/Icons";
import { Panel } from "../components/Panel";
import { MEDICAL_SOURCES, SUMMARY } from "../sources";
import { colors, fonts, radius, type } from "../theme";

type UseCase = "club" | "sauna" | "home";
const USE_CASES: { id: UseCase; label: string }[] = [
  { id: "club", label: "Club" },
  { id: "sauna", label: "Sauna" },
  { id: "home", label: "Home|place" },
];

interface Step {
  title: string;
  desc: string;
  /** A second sentence, translated on its own. */
  extra?: string;
}

const NOTIFIED: Step = {
  title: "Notified",
  desc: "If either of you tests positive later, one tap tells the other. Anonymously, no name or identifying info exchanged.",
};
const TREATED: Step = {
  title: "Treated",
  desc: "Get treated sooner, but only when advised by healthcare professionals. Early detection means less spread, and a healthier scene for everyone.",
};
const connected = (extra: string): Step => ({
  title: "Connected",
  desc: "Connecting shares nothing on its own, and nothing is ever sent unless you tap to send it.",
  extra,
});

const STEPS: Record<UseCase, Step[]> = {
  club: [
    { title: "Tear", desc: "Split a card in half, like a cloakroom stub: one side each." },
    { title: "Keep", desc: "Keep your half." },
    { title: "Scan", desc: "Scan it in the app, whenever you're ready." },
    connected("Your halves match up once you've both scanned."),
    NOTIFIED,
    TREATED,
  ],
  sauna: [
    {
      title: "Pair",
      desc: "Tap the reader with your wristband, then the other person taps theirs right after. A blinking light confirms you're connected.",
    },
    {
      title: "Check out",
      desc: "Tap your wristband on the reader on your way out, then enter the code it shows into the app.",
    },
    connected("Your wristband pairing shows up in the app once you've both checked out."),
    NOTIFIED,
    TREATED,
  ],
  home: [
    { title: "Generate", desc: "Generate your personal QR code in the app. No card needed." },
    { title: "Show", desc: "Show your QR to the other person. They scan it in the app." },
    connected("Once the other person scans, the connection is established."),
    NOTIFIED,
    TREATED,
  ],
};

const PRIVACY = [
  { title: "On your phone", desc: "Your codes, contacts, alerts and test dates stay on this phone." },
  { title: "On our server", desc: "No name, email or phone number. What a notification says is encrypted, and the server cannot read it." },
  { title: "Gone after 6 months", desc: "Old notifications are removed from the server automatically." },
  { title: "Yours to erase", desc: "Delete everything at any time in Settings." },
];

const FAQ = [
  {
    q: "What happens when someone scans my code?",
    a: "You are connected. Nothing is shared, and nothing is sent unless you choose to send it.",
  },
  {
    q: "Will they know it is me?",
    a: "No. A notification carries no name or contact details, and does not say who sent it.",
  },
  {
    q: "What does a notification say?",
    a: "That someone you were connected with tested positive, and for which infection. It is a prompt to get tested, not a diagnosis.",
  },
  {
    q: "Why can I not see how many people I notified?",
    a: "So it never becomes a score. You only see that it was sent.",
  },
  {
    q: "What if I get a new phone?",
    a: "Your codes and contacts live only on your phone, never on a server. A new phone starts fresh.",
  },
];

const TEST_FINDER = { title: "European Test Finder", desc: "testfinder.info", url: "https://testfinder.info/" };

const CONTACT = { title: "Contact us", desc: "contact@after-care.eu", url: "mailto:contact@after-care.eu" };

const LINKS = [
  { title: "AfterCare website", desc: "after-care.eu", url: "https://www.after-care.eu/" },
  {
    title: "Bacterial STIs reach record highs in Europe",
    desc: "ECDC press release, 21 May 2026",
    url: "https://www.ecdc.europa.eu/en/news-events/bacterial-stis-reach-record-highs-europe-congenital-syphilis-cases-nearly-double",
  },
];

// A device without a mail app (or a simulator) rejects mailto: links; show the address instead.
async function openLink(link: { title: string; desc: string; url: string }): Promise<void> {
  try {
    await (link.url.startsWith("mailto:") ? Linking.openURL(link.url) : openWeb(link.url));
  } catch {
    Alert.alert(
      t(link.title),
      link.url.startsWith("mailto:") ? t("No mail app found. Write to {address}.", { address: link.desc }) : t("Could not open this link."),
    );
  }
}

function LinkRow({ link }: { link: { title: string; desc: string; url: string } }) {
  return (
    <Pressable
      onPress={() => void openLink(link)}
      accessibilityRole="link"
      accessibilityLabel={`${t(link.title)}. ${t(link.desc)}`}
    >
      <Panel style={styles.linkRow}>
        <View style={styles.stepBody}>
          <Text style={styles.cardTitle}>{t(link.title)}</Text>
          <Text style={styles.cardDesc}>{t(link.desc)}</Text>
        </View>
        <ArrowRightIcon size={16} color={colors.violetLight} />
      </Panel>
    </Pressable>
  );
}

const SOURCES_Q = "Where does the medical information come from?";

/** Closed for most people. Opened, a short answer; the full list, for clinicians, folds out inside it. */
function SourcesCard({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const [all, setAll] = useState(false);
  return (
    <Panel style={styles.card}>
      <Pressable onPress={onToggle} hitSlop={open ? 0 : 18} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <Text style={styles.cardTitle}>{t(SOURCES_Q)}</Text>
      </Pressable>
      {open ? (
        <>
          <Text style={styles.cardDesc}>
            {t("From medical guidelines. AfterCare is not a medical service, so a doctor always has the last word.")}
          </Text>
          {all
            ? MEDICAL_SOURCES.map((x) => (
                <Pressable
                  key={x.title}
                  onPress={() => void openLink({ title: x.title, desc: x.source, url: x.url })}
                  accessibilityRole="link"
                  style={styles.source}
                >
                  <Text style={styles.sourceRule}>{t(x.title, { days: x.days })}</Text>
                  <Text style={[styles.cardDesc, styles.sourceLink]}>{t(x.source)}</Text>
                </Pressable>
              ))
            : SUMMARY.map((x) => (
                <Text key={x.text} style={[styles.sourceRule, styles.source]}>
                  {t(x.text, x.vars)}
                </Text>
              ))}
          <Pressable
            onPress={() => setAll(!all)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityState={{ expanded: all }}
            style={styles.sourceToggle}
          >
            <Text style={styles.sourceToggleText}>{t(all ? "Show less" : "Show all sources")}</Text>
          </Pressable>
        </>
      ) : null}
    </Panel>
  );
}

export function InfoScreen() {
  const [useCase, setUseCase] = useState<UseCase>("club");
  const [openFaq, setOpenFaq] = useState<string | null>(null);
  const space = useTabBarSpace();
  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: space }]}>
      <Header />

      <Text style={styles.headline} accessibilityRole="header">
        {t("How it works")}
      </Text>
      <Text style={styles.intro}>
        {t("Add a code when you meet someone. If either of you tests positive later, one tap tells the other, anonymously.")}
      </Text>
      <View style={styles.toggle} accessibilityRole="tablist">
        {USE_CASES.map((uc) => {
          const active = uc.id === useCase;
          return (
            <Pressable
              key={uc.id}
              onPress={() => setUseCase(uc.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[styles.toggleBtn, active && styles.toggleBtnActive]}
            >
              <Text style={[styles.toggleText, active && styles.toggleTextActive]}>{t(uc.label)}</Text>
            </Pressable>
          );
        })}
      </View>
      {useCase === "sauna" ? <Text style={styles.soon}>{t("Sauna codes are coming soon. This is how they will work.")}</Text> : null}
      <View style={styles.list}>
        {STEPS[useCase].map((step, i) => (
          <Panel key={`${useCase}-${step.title}`} style={styles.step}>
            <View style={styles.num}>
              <Text style={styles.numText}>{i + 1}</Text>
            </View>
            <View style={styles.stepBody}>
              <Text style={styles.cardTitle}>{t(step.title)}</Text>
              <Text style={styles.cardDesc}>{t(step.desc) + (step.extra ? " " + t(step.extra) : "")}</Text>
            </View>
          </Panel>
        ))}
      </View>

      <Text style={styles.title} accessibilityRole="header">{t("What stays private")}</Text>
      <View style={styles.list}>
        {PRIVACY.map((item) => (
          <Panel key={item.title} style={styles.card}>
            <Text style={styles.cardTitle}>{t(item.title)}</Text>
            <Text style={styles.cardDesc}>{t(item.desc)}</Text>
          </Panel>
        ))}
      </View>

      <Text style={styles.title} accessibilityRole="header">{t("Questions")}</Text>
      <View style={styles.list}>
        {FAQ.map((item) => {
          const open = openFaq === item.q;
          return (
            <Pressable
              key={item.q}
              onPress={() => setOpenFaq(open ? null : item.q)}
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
            >
              <Panel style={styles.card}>
                <Text style={styles.cardTitle}>{t(item.q)}</Text>
                {open ? <Text style={styles.cardDesc}>{t(item.a)}</Text> : null}
              </Panel>
            </Pressable>
          );
        })}
        <SourcesCard open={openFaq === SOURCES_Q} onToggle={() => setOpenFaq(openFaq === SOURCES_Q ? null : SOURCES_Q)} />
      </View>

      <View style={styles.finder}>
        <TestFinderBlock onFindTest={() => void openLink(TEST_FINDER)} />
      </View>

      <Text style={styles.title} accessibilityRole="header">{t("Learn more")}</Text>
      <View style={styles.list}>
        {LINKS.map((link) => (
          <LinkRow key={link.url} link={link} />
        ))}
      </View>

      <Text style={styles.title} accessibilityRole="header">{t("Contact")}</Text>
      <LinkRow link={CONTACT} />

      <Text style={styles.tagline}>{t("Take care with AfterCare 💜")}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 12 },
  title: { ...type.sectionTitle, marginTop: 32, paddingHorizontal: 6 },
  headline: { ...type.headline, marginTop: 24, paddingHorizontal: 6 },
  list: { gap: 10 },
  soon: { ...type.cardTitle, textAlign: "center" },
  finder: { marginTop: 18 },
  source: { paddingTop: 10 },
  sourceRule: { ...type.cardDesc, color: colors.text },
  sourceLink: { textDecorationLine: "underline" },
  sourceToggle: { alignSelf: "flex-start", paddingTop: 14 },
  sourceToggleText: { ...type.cardDesc, fontFamily: fonts.semibold, color: colors.violetLight },
  card: { padding: 18, gap: 2 },
  cardTitle: { ...type.cardTitle },
  cardDesc: { ...type.cardDesc },
  intro: { ...type.slideDesc, marginTop: -4, marginBottom: 6, paddingHorizontal: 6 },
  toggle: { flexDirection: "row", padding: 4, backgroundColor: colors.bar, borderRadius: radius.chip },
  toggleBtn: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: radius.chip, paddingHorizontal: 6 },
  toggleBtnActive: { backgroundColor: colors.optionPicked },
  toggleText: { fontFamily: fonts.regular, fontSize: 14, color: colors.textSoft },
  toggleTextActive: { fontFamily: fonts.semibold, color: colors.text },
  step: { flexDirection: "row", alignItems: "flex-start", gap: 14, padding: 18 },
  num: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.buttonOnPanel, alignItems: "center", justifyContent: "center" },
  numText: { ...type.cardTitle, fontSize: 15 },
  linkRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 16, paddingHorizontal: 18 },
  stepBody: { flex: 1, gap: 2 },
  tagline: { ...type.cardTitle, textAlign: "center", marginTop: 32 },
});
