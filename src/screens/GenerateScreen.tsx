// Home flow: no paper card. Make a fresh token on this phone, join it
// right away (so this phone is the first scanner of the pair), and show it as a QR
// code for the other person to scan. Same token, same join as a paper card.

import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";

import { t } from "../i18n";
import { GhostButton, GradientButton } from "../components/Buttons";
import { SubHeader } from "../components/Chrome";
import { Panel } from "../components/Panel";
import { connectUrl } from "../crypto/contract";
import { randomToken } from "../crypto/random";
import { describeError, subscribeToCard } from "../flows";
import type { CardRecord } from "../storage/secureStore";
import { colors, fonts, radius, type } from "../theme";
import { useShortScreen } from "../useShortScreen";

interface GenerateScreenProps {
  onBack: () => void;
  onGenerated: (card: CardRecord) => void;
}

export function GenerateScreen({ onBack, onGenerated }: GenerateScreenProps) {
  const short = useShortScreen();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const link = connectUrl(randomToken());
      const saved = await subscribeToCard(link, true);
      setUrl(link);
      onGenerated(saved);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    void generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <View style={styles.flex}>
      <SubHeader title={t("Show a code")} onBack={onBack} />
      <ScrollView contentContainerStyle={[styles.content, short && styles.contentShort]}>
        <View style={styles.qrBox}>
          {url ? (
            <QRCode value={url} size={220} backgroundColor="#ffffff" color="#15141a" />
          ) : busy ? (
            <ActivityIndicator color={colors.violet} />
          ) : (
            <Text style={styles.qrFallback}>{t("No code yet.")}</Text>
          )}
        </View>

        {url || busy ? (
          <View style={styles.words}>
            <Text style={styles.lead}>{t("Let the other person scan this code")}</Text>
            <Text style={styles.hint}>
              {t("Lay your phone flat, so their camera only sees the code. Or share the link. Then either of you can notify the other.")}
            </Text>
          </View>
        ) : null}

        {error ? <Text style={styles.error}>{error}</Text> : null}

        {url ? (
          <>
            <GradientButton label={t("Done")} onPress={onBack} />
            <GhostButton label={t("Share link")} onPress={() => void Share.share({ message: url })} />
          </>
        ) : (
          <>
            <GradientButton label={t("Try again")} busy={busy} onPress={() => void generate()} />
            <GhostButton label={t("Done")} onPress={onBack} />
          </>
        )}

        <Panel style={styles.privacy}>
          <Text style={styles.privacyTitle}>{t("Private by design")}</Text>
          <Text style={styles.privacyText}>
            {t('This code only means "these two phones met". It holds no name, number or location, and the server only sees a hash of it.')}
          </Text>
        </Panel>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  // Room for the glow above the code: the list cuts off whatever reaches past its top.
  content: { paddingHorizontal: 16, paddingTop: 48, paddingBottom: 32, gap: 14, alignItems: "stretch" },
  contentShort: { paddingTop: 20 },
  qrBox: {
    alignSelf: "center",
    alignItems: "center",
    justifyContent: "center",
    width: 264,
    height: 264,
    backgroundColor: "#ffffff",
    borderRadius: radius.card,
    // Brand glow around the card; the code itself stays dark on white so it scans.
    shadowColor: "#845cf0",
    shadowOpacity: 0.5,
    shadowRadius: 30,
    shadowOffset: { width: 0, height: 0 },
  },
  qrFallback: { color: colors.bg, fontFamily: fonts.regular },
  words: { gap: 4, paddingHorizontal: 4, marginTop: 6 },
  lead: { ...type.cardTitle },
  hint: { color: colors.textSoft, fontFamily: fonts.regular, fontSize: 14, lineHeight: 21 },
  error: {
    color: colors.danger,
    fontFamily: fonts.regular,
    fontSize: 13.5,
    lineHeight: 20,
    paddingHorizontal: 4,
  },
  privacy: { padding: 20, gap: 4, marginTop: 6 },
  privacyTitle: { ...type.cardTitle },
  privacyText: { ...type.cardDesc },
});
