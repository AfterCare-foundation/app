// Expo reads app.json first and passes it here. A build on EAS (EAS_BUILD is set on its servers) is
// a build for people's phones: no cleartext traffic and no http exceptions, and it must be told an
// https server address. Development (`expo start`, a local debug build) keeps the app.json settings,
// which allow a backend on the developer's own machine over plain http.
//
// The app itself also refuses http outside development (src/api/client.ts), so this is the second
// lock, and the one that stops a build with no address before anyone installs it.

module.exports = ({ config }) => {
  if (process.env.EAS_BUILD !== "true") {
    return config;
  }
  const address = (process.env.EXPO_PUBLIC_API_URL ?? "").trim();
  if (!/^https:\/\/[^\s/]+/i.test(address)) {
    throw new Error(
      "EXPO_PUBLIC_API_URL must be set to the server's https address for this build (an EAS environment variable). " +
        "Without it the app has no server to talk to, and it will not fall back to plain http.",
    );
  }
  const { NSAppTransportSecurity, ...infoPlist } = config.ios?.infoPlist ?? {};
  return {
    ...config,
    ios: { ...config.ios, infoPlist },
    android: { ...config.android, usesCleartextTraffic: false },
  };
};
