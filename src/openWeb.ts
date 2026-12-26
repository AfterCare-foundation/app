// Opens a web page. On iOS it opens over the app (Safari's own in-app view), so the user never
// leaves AfterCare and comes back to the same screen without the privacy cover. Elsewhere it opens
// in the browser. Rejects when the page cannot be opened. Not for mailto: or tel: links.

import { Linking, Platform } from "react-native";
import * as WebBrowser from "expo-web-browser";

import { colors } from "./theme";

let showing = false;

export async function openWeb(url: string): Promise<void> {
  if (Platform.OS !== "ios") {
    await Linking.openURL(url);
    return;
  }
  if (showing) {
    return; // a double tap: only one page can be open
  }
  showing = true;
  try {
    // Resolves when the user closes the page.
    await WebBrowser.openBrowserAsync(url, { toolbarColor: colors.bg, controlsColor: colors.teal });
  } finally {
    showing = false;
  }
}
