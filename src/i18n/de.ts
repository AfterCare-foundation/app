// German texts, keyed by the English text (see index.ts). Informal "du".
// Medical wording (the "Advice" block, the contact windows, the helpline) has to be
// checked by a native speaker with medical knowledge before release.

export const de: Record<string, string> = {
  // Tabs and general
  Home: "Start",
  "To-do": "Aufgaben",
  Info: "Info",
  Settings: "Einstellungen",
  Back: "Zurück",
  Cancel: "Abbrechen",
  Continue: "Weiter",
  Confirm: "Bestätigen",
  Delete: "Löschen",
  Remove: "Entfernen",
  Done: "Fertig",
  Save: "Speichern",
  Sent: "Gesendet",
  Dismiss: "Ausblenden",
  "Go back": "Zurück",
  "Try again": "Erneut versuchen",
  Contact: "Kontakt",
  Day: "Tag",
  Month: "Monat",
  Year: "Jahr",
  "{count} open": "{count} offen",
  "Something went wrong": "Etwas ist schiefgelaufen",
  "Preparing your device key…": "Gerätschlüssel wird vorbereitet…",
  "Private by design": "Datenschutz von Grund auf",

  // Infections
  Chlamydia: "Chlamydien",
  Gonorrhoea: "Gonorrhö",
  Syphilis: "Syphilis",
  "Mycoplasma genitalium": "Mycoplasma genitalium",
  Mycoplasma: "Mykoplasmen",
  HIV: "HIV",
  Mpox: "Mpox",
  "Hepatitis A": "Hepatitis A",
  "Hepatitis B": "Hepatitis B",
  "Hepatitis C": "Hepatitis C",
  Trichomoniasis: "Trichomoniasis",
  Shigella: "Shigellen",
  Scabies: "Krätze (Skabies)",
  "Pubic Lice": "Filzläuse",
  "Unspecified STI": "Nicht näher benannte STI",
  "an STI": "eine STI",

  // Home
  "Notifications are off. You will not be told if someone reports an exposure. Tap to turn them on.":
    "Benachrichtigungen sind aus. Du erfährst nicht, wenn jemand, mit dem du Kontakt hattest, eine STI meldet. Tippe hier, um sie einzuschalten.",
  "Another alert is waiting": "Noch eine Meldung wartet",
  "More alerts are waiting": "Weitere Meldungen warten",
  "No new alerts": "Keine neuen Meldungen",
  "Add the code from the card you took home to stay in the loop.":
    "Füge den Code von der Karte hinzu, die du mitgenommen hast, damit du auf dem Laufenden bleibst.",
  "You will see it here if someone you connected with reports an STI.":
    "Hier siehst du es, wenn jemand, mit dem du Kontakt hattest, eine STI meldet.",
  "Opens the camera": "Öffnet die Kamera",
  "Show a code": "Code zeigen",
  "No card needed": "Keine Karte nötig",
  "Tested positive?": "Positiv getestet?",
  "Let the people you met know. They will not learn who you are.":
    "Gib den Menschen Bescheid, die du getroffen hast. Sie erfahren nicht, wer du bist.",
  "Notify partners": "Partner*innen benachrichtigen",
  "Notify Partners": "Partner*innen benachrichtigen",
  "Notify Partners|title": "Benachrichtigen",

  // Alert card
  "No action needed": "Nichts zu tun",
  "Time to get\ntested again": "Zeit für einen\nerneuten Test",
  "You may have been\nexposed to an STI": "Du hattest Kontakt mit\njemandem mit einer STI",
  "Someone you connected with has reported {sti}. Get tested when you can.":
    "Jemand, mit dem du Kontakt hattest, hat {sti} gemeldet. Lass dich testen, wenn du kannst.",
  "No action for now": "Vorerst nichts zu tun",
  "Someone you connected with has reported {sti}.": "Jemand, mit dem du Kontakt hattest, hat {sti} gemeldet.",
  "Someone you connected with has reported {sti}. You tested negative for it on {date}. That was long enough after the contact for a reliable result, so {action}.":
    "Jemand, mit dem du Kontakt hattest, hat {sti} gemeldet. Du wurdest am {date} negativ darauf getestet. Das war lange genug nach dem Kontakt für ein verlässliches Ergebnis, daher {action}.",
  "Someone you connected with has reported {sti}. You tested negative for it on {date}. If the contact was very recent, a test can miss an infection. The app will remind you if you need a second one.":
    "Jemand, mit dem du Kontakt hattest, hat {sti} gemeldet. Du wurdest am {date} negativ darauf getestet. Wenn der Kontakt erst kurz her ist, kann ein Test eine Infektion übersehen. Die App erinnert dich, falls du einen zweiten brauchst.",
  "Someone you connected with has reported {sti}. You tested negative for it on {date}. If the contact was very recent, a test can miss an infection. Ask the clinic if you need a second one.":
    "Jemand, mit dem du Kontakt hattest, hat {sti} gemeldet. Du wurdest am {date} negativ darauf getestet. Wenn der Kontakt erst kurz her ist, kann ein Test eine Infektion übersehen. Frag in der Praxis, ob du einen zweiten brauchst.",
  "Your last test was before the contact, or too soon after it to be reliable.":
    "Dein letzter Test war vor dem Kontakt oder zu kurz danach, um verlässlich zu sein.",
  "Someone you connected with has reported {sti}. You tested positive for it on {date}, after this contact, so {action}.":
    "Jemand, mit dem du Kontakt hattest, hat {sti} gemeldet. Du wurdest am {date} positiv darauf getestet, nach diesem Kontakt, daher {action}.",
  "Someone you connected with has reported {sti}. The contact was before you reported it yourself, so this alert tells you nothing new and {action}.":
    "Jemand, mit dem du Kontakt hattest, hat {sti} gemeldet. Der Kontakt war, bevor du es selbst gemeldet hast. Diese Meldung ist für dich also nichts Neues, und es {action}.",
  "no further action is needed from you": "ist von dir nichts weiter zu tun",
  "This follows the alert about {sti}. One test soon after contact can miss an infection, so get tested again when you can, even if you already have.":
    "Das ist die Folgemeldung zu {sti}. Ein Test kurz nach dem Kontakt kann eine Infektion übersehen, lass dich deshalb noch einmal testen, wenn du kannst, auch wenn du es schon getan hast.",
  "Exposure does not mean infection.": "Kontakt heißt nicht gleich Infektion.",
  "Most exposures do not lead to HIV, and treatment today works very well.":
    "Die meisten Kontakte führen nicht zu HIV, und die Behandlung wirkt heute sehr gut.",
  "Last test: {date}": "Letzter Test: {date}",
  "Your test on {date} does not clear this alert. It was before the contact, or too soon after it to be reliable. Get tested when you can.":
    "Dein Test vom {date} erledigt diese Meldung nicht. Er war vor dem Kontakt oder zu kurz danach, um verlässlich zu sein. Lass dich testen, wenn du kannst.",
  "I've been tested recently": "Ich wurde kürzlich getestet",
  "You have a new message. Open the app to read it.": "Du hast eine neue Nachricht. Öffne die App, um sie zu lesen.",
  "Need a test?": "Du brauchst einen Test?",
  "AfterCare is not a medical service. To find a place to get tested, we recommend using the European Test Finder.":
    "AfterCare ist kein medizinischer Dienst. Um eine Teststelle zu finden, empfehlen wir den European Test Finder.",
  "Find a test": "Test finden",
  "Want to talk to someone?": "Möchtest du mit jemandem sprechen?",
  "The AIDS-Hilfe offers anonymous counselling by phone, and a chat for gay and bisexual men.":
    "Die Aidshilfe bietet anonyme Beratung am Telefon und einen Chat für schwule und bisexuelle Männer an.",
  "Gay Health Chat (online)": "Gay Health Chat (online)",
  "Germany: Mon–Fri 9–21, Sat and Sun 12–14. Berlin: daily 16–22. Chat: daily 17–20.":
    "Deutschlandweit: Mo–Fr 9–21, Sa und So 12–14 Uhr. Berlin: täglich 16–22 Uhr. Chat: täglich 17–20 Uhr.",
  "Germany: 0180 33 19411": "Deutschlandweit: 0180 33 19411",
  "Berlin: 030 19411": "Berlin: 030 19411",

  // Advice (REVIEW)
  "It may not be too late for a preventive vaccination. Go to a clinic or your doctor today and tell them the contact was probably in the last two weeks.":
    "Für eine vorbeugende Impfung ist es vielleicht noch nicht zu spät. Geh heute in eine Klinik oder Praxis und sag dort, dass der Kontakt wahrscheinlich in den letzten zwei Wochen war.",
  "It may not be too late for preventive treatment (PEP). Go to a clinic or emergency department today and tell them the contact was probably in the last few days.":
    "Für eine vorbeugende Behandlung (PEP) ist es vielleicht noch nicht zu spät. Geh heute in eine Praxis oder Notaufnahme und sag dort, dass der Kontakt wahrscheinlich in den letzten Tagen war.",
  "A test now gives a reliable result.": "Ein Test liefert jetzt ein verlässliches Ergebnis.",
  "Get tested now. A reminder will show on the Home screen when it is time to test again.":
    "Lass dich jetzt testen. Auf dem Startbildschirm erscheint eine Erinnerung, wenn es Zeit für einen erneuten Test ist.",
  "Watch for new symptoms for {days} days. If any appear, see a doctor.":
    "Achte {days} Tage lang auf neue Symptome. Wenn welche auftreten, geh zu einer Ärztin oder einem Arzt.",
  "A clinic may treat you straight away, before your results.":
    "Eine Klinik behandelt dich unter Umständen sofort, noch vor den Ergebnissen.",
  "This is general guidance, not a diagnosis. Please see a doctor or a sexual health clinic.":
    "Das ist eine allgemeine Orientierung, keine Diagnose. Bitte wende dich an eine Ärztin, einen Arzt oder eine Beratungsstelle für sexuelle Gesundheit.",

  // To-do
  "Nothing to do. Alerts that need a test will wait here until you add a result.":
    "Nichts zu tun. Meldungen, die einen Test brauchen, warten hier, bis du ein Ergebnis einträgst.",
  "Still needs a test": "Braucht noch einen Test",
  "Retest: not tested yet": "Erneuter Test: noch nicht getestet",
  "Not tested yet": "Noch nicht getestet",
  "Reminder received {date}": "Erinnerung erhalten am {date}",
  "Last alert received {date}": "Letzte Meldung erhalten am {date}",
  "{sti}, not tested yet. Alert received {date}": "{sti}, noch nicht getestet. Meldung erhalten am {date}",
  "Remove from list?": "Von der Liste entfernen?",
  "Remove from list": "Von der Liste entfernen",
  "You will not get reminders to test for it. Do this only if you do not need a test.":
    "Du bekommst dann keine Erinnerungen mehr an den Test. Tu das nur, wenn du keinen Test brauchst.",
  "Keep it": "Behalten",

  // Test form
  "Your test": "Dein Test",
  "Did you get tested for {sti}?": "Hast du dich auf {sti} testen lassen?",
  "Yes, negative": "Ja, negativ",
  "Yes, positive": "Ja, positiv",
  "Saved: {date}. Saving replaces it.": "Gespeichert: {date}. Beim Speichern wird es ersetzt.",
  "When was the test?": "Wann war der Test?",
  "Is this right?": "Stimmt das?",
  "Positive {sti} test on {date}. Check the date: this alert is judged once, when you save, and a later change won't update it.":
    "Positiver {sti}-Test am {date}. Prüfe das Datum: Diese Meldung wird einmal beim Speichern bewertet, eine spätere Änderung wirkt sich nicht mehr aus.",
  "Negative {sti} test on {date}. Check the date: this alert is judged once, when you save, and a later change won't update it.":
    "Negativer {sti}-Test am {date}. Prüfe das Datum: Diese Meldung wird einmal beim Speichern bewertet, eine spätere Änderung wirkt sich nicht mehr aus.",
  "Yes, save": "Ja, speichern",
  "This stays on this phone. It is never sent to the server.":
    "Das bleibt auf diesem Handy. Es wird nie an den Server gesendet.",
  "Entered by mistake?": "Aus Versehen eingegeben?",
  'Settings has "Delete my test results".': 'In den Einstellungen gibt es „Meine Testergebnisse löschen“.',
  "That date is too early": "Dieses Datum ist zu früh",
  "A test counts for this alert only if it was taken on or after {date}. An earlier one may have been too soon after the contact to show an infection. The alert stays on your list.":
    "Ein Test zählt für diese Meldung nur, wenn er am {date} oder später gemacht wurde. Ein früherer war vielleicht zu kurz nach dem Kontakt, um eine Infektion zu zeigen. Die Meldung bleibt auf deiner Liste.",
  "Test saved.": "Test gespeichert.",
  "Notify your contacts?": "Kontakte benachrichtigen?",
  "You can let the people you connected with know. They will not learn who you are.":
    "Du kannst den Menschen, mit denen du Kontakt hattest, Bescheid geben. Sie erfahren nicht, wer du bist.",
  "Not now": "Jetzt nicht",

  // Notify
  "What did you test positive for?": "Worauf wurdest du positiv getestet?",
  "You can pick up to {max}.": "Du kannst bis zu {max} auswählen.",
  "It helps to work out who to notify. A date you pick also fills in where one is missing.":
    "Es hilft dabei, zu bestimmen, wer benachrichtigt wird. Ein gewähltes Datum gilt auch dort, wo noch keins steht.",
  "{sti}: contacts since {date}": "{sti}: Kontakte seit {date}",
  "{sti}: no contacts to notify": "{sti}: keine Kontakte zu benachrichtigen",
  "Each contact hears only about the infections that concern them.": "Jeder Kontakt erfährt nur von den Infektionen, die ihn betreffen.",
  Less: "Weniger",
  "More…": "Mehr…",
  "When were you last {negative}?": "Wann warst du zuletzt {negative}?",
  negative: "negativ",
  "Your last negative test for {sti}, as saved on this phone. Change it if it is wrong.":
    "Dein letzter negativer Test auf {sti}, wie hier gespeichert. Ändere ihn, wenn er nicht stimmt.",
  "Date of your last negative test for {sti}. It helps to work out who to notify.":
    "Datum deines letzten negativen Tests auf {sti}. Es hilft dabei, zu bestimmen, wer benachrichtigt wird.",
  "Date of your last negative test. It helps to work out who to notify.":
    "Datum deines letzten negativen Tests. Es hilft dabei, zu bestimmen, wer benachrichtigt wird.",
  "I'm not sure": "Ich bin nicht sicher",
  "Pick a date": "Datum wählen",
  "Pick the infection first": "Wähle zuerst die Infektion",
  "You have more contacts than one send can reach. The most recent ones come first. Send again afterwards to reach the rest.":
    "Du hast mehr Kontakte, als auf einmal erreichbar sind. Die neuesten kommen zuerst. Sende danach noch einmal, um den Rest zu erreichen.",
  "Any cards left to scan?": "Noch Karten übrig?",
  "Do that first": "Erst scannen",
  "No contacts to notify": "Keine Kontakte zu benachrichtigen",
  "Contacts since {date}": "Kontakte seit {date}",
  "Contacts since {date} will be notified":
    "Geht an Kontakte seit {date}",
  "A test can miss an infection from the {window} days before it, so those contacts are included. Your negative test rules out anyone earlier.":
    "Ein Test kann eine Infektion aus den {window} Tagen davor übersehen, daher zählen diese Kontakte mit. Frühere schließt dein Test aus.",
  "A test can miss an infection from the {window} days before it. Adding those goes past the usual {days} days, so we use the usual period.":
    "Ein Test kann eine Infektion aus den {window} Tagen davor übersehen. Mit ihnen wären es mehr als die üblichen {days} Tage, daher gelten diese.",
  "A test can miss an infection from the {window} days before it. Adding those goes further back than we can reach, so we use all {days} days.":
    "Ein Test kann eine Infektion aus den {window} Tagen davor übersehen. Mit ihnen ginge es weiter zurück, als wir können, daher gelten alle {days} Tage.",
  "We don't know how long a test can miss this infection, so your negative test rules nobody out. We go back the usual {days} days.":
    "Wir wissen nicht, wie lange ein Test diese Infektion übersehen kann. Dein negativer Test schließt daher niemanden aus. Es gelten die üblichen {days} Tage.",
  "No test date, so we go back as far as we can reach: {days} days.":
    "Kein Testdatum, daher gehen wir so weit zurück, wie wir können: {days} Tage.",
  "No test date, so we go back the usual {days} days.": "Kein Testdatum, daher gehen wir die üblichen {days} Tage zurück.",
  "Is this date right?": "Stimmt dieses Datum?",
  "Are these dates right?": "Stimmen diese Daten?",
  "Your last negative {sti} test: {date}.": "Dein letzter negativer {sti}-Test: {date}.",
  "Yes, continue": "Ja, weiter",
  "The infection is encrypted on this phone. The server cannot read it.":
    "Die Infektion wird auf diesem Handy verschlüsselt. Der Server kann sie nicht lesen.",
  "Send this notification?": "Diese Benachrichtigung senden?",
  "They will see": "Deine Kontakte sehen",
  'Inside the app: "{text}"': 'In der App: „{text}“',
  "This cannot be undone.": "Das lässt sich nicht rückgängig machen.",
  "Press and hold": "Gedrückt halten",
  "Keep holding…": "Weiter gedrückt halten…",
  "No contacts to notify.": "Keine Kontakte zu benachrichtigen.",
  "Your partners have been notified. Thanks for taking care of them.":
    "Deine Partner*innen wurden benachrichtigt. Danke, dass du dich um sie kümmerst.",
  "This code is already in use.": "Dieser Code wird bereits verwendet.",
  "Your alert is saved. It will be sent as soon as AfterCare can reach the server.":
    "Deine Benachrichtigung ist gespeichert. Sie wird gesendet, sobald AfterCare den Server erreichen kann.",
  "This notification was already sent.": "Diese Benachrichtigung wurde schon gesendet.",
  // draft, Q4: error copy kept in src/errorCopy.ts
  "AfterCare is busy right now. Try again in an hour.": "AfterCare ist gerade ausgelastet. Versuche es in einer Stunde noch einmal.",
  "No connection. Check your internet and try again.": "Keine Verbindung. Prüfe dein Internet und versuche es noch einmal.",
  "Some of your connections have expired and could not be told.":
    "Einige deiner Verbindungen sind abgelaufen und konnten nicht benachrichtigt werden.",
  "Your contacts could not be reached. Their connections may have expired.":
    "Deine Kontakte konnten nicht erreicht werden. Die Verbindungen sind möglicherweise abgelaufen.",
  "You have reached the limit for notifications for now.": "Du hast das Limit für Benachrichtigungen vorerst erreicht.",
  "You've reached today's limit for notifications. Try again tomorrow.":
    "Du hast das heutige Limit für Benachrichtigungen erreicht. Versuche es morgen noch einmal.",
  "You've reached the limit for notifications. Try again in {days} days.":
    "Du hast das Limit für Benachrichtigungen erreicht. Versuche es in {days} Tagen noch einmal.",
  "You've reached the limit for notifications. Try again tomorrow.":
    "Du hast das Limit für Benachrichtigungen erreicht. Versuche es morgen noch einmal.",
  "Your alert is on its way. Anyone who hasn't scanned their card yet will get it after they do.":
    "Deine Benachrichtigung ist unterwegs. Wer seine Karte noch nicht gescannt hat, bekommt sie nach dem Scannen.",

  // Scan and create
  "Scan a code": "Code scannen",
  "Enter a code": "Code eingeben",
  "Enter code instead": "Code eingeben",
  "Scan code instead": "Code scannen",
  Light: "Licht",
  "Point at the code on a card or phone.": "Richte die Kamera auf den Code.",
  "Adding the code…": "Code wird hinzugefügt…",
  "This is not an AfterCare code.": "Das ist kein AfterCare-Code.",
  "The camera is off.": "Die Kamera ist aus.",
  "Camera access is off. Turn it on in Settings, or enter the code.":
    "Der Kamerazugriff ist aus. Schalte ihn in den Einstellungen ein oder gib den Code ein.",
  "Paste the link someone shared with you.": "Füge den Link ein, den jemand mit dir geteilt hat.",
  "No photo or video is saved.": "Es wird kein Foto oder Video gespeichert.",
  "Open Settings": "Einstellungen öffnen",
  "Turn on camera": "Kamera einschalten",
  "Scan more": "Weitere scannen",
  "Point at the next code.": "Jetzt den nächsten Code.",
  "Codes scanned": "Codes gescannt",
  "You can throw the scanned cards away.": "Die gescannten Karten kannst du wegwerfen.",
  "Code scanned": "Code gescannt",
  "If it was a card, you can throw it away.": "Falls es eine Karte war, kannst du sie wegwerfen.",
  "Link or code": "Link oder Code",
  "Sauna codes are coming soon. For now, paste a connect link or card code.":
    "Sauna-Codes kommen bald. Füge vorerst einen Verbindungslink oder Kartencode ein.",
  Connect: "Verbinden",
  "No code yet.": "Noch kein Code.",
  "Ask the other person to scan this code, or share the link with them. Once they connect, either of you can notify the other.":
    "Bitte die andere Person, diesen Code zu scannen, oder teile den Link mit ihr. Sobald sie sich verbindet, kann jede*r von euch die andere Person benachrichtigen.",
  "Share link": "Link teilen",
  'This code only means "these two phones met". It holds no name, number or location, and the server only sees a hash of it.':
    "Dieser Code bedeutet nur „diese beiden Handys haben sich getroffen“. Er enthält keinen Namen, keine Nummer und keinen Ort, und der Server sieht nur einen Hash davon.",
  "You already have this code.": "Du hast diesen Code schon.",
  "Code added.": "Code hinzugefügt.",
  "New alert: {sti}.": "Neue Meldung: {sti}.",
  "New alert. No card on this phone could open the details.":
    "Neue Meldung. Keine Karte auf diesem Handy konnte die Details öffnen.",

  // Settings
  "App icon": "App-Symbol",
  Playful: "Verspielt",
  Discreet: "Diskret",
  "{name} app icon": "App-Symbol „{name}“",
  "The icon could not be changed.": "Das Symbol konnte nicht geändert werden.",
  Language: "Sprache",
  Automatic: "Automatisch",
  Privacy: "Datenschutz",
  "Privacy policy": "Datenschutzerklärung",
  "Delete my test results": "Meine Testergebnisse löschen",
  "Delete my test results?": "Meine Testergebnisse löschen?",
  "Use this if you entered a test by mistake. New alerts will no longer take it into account. Alerts you already have stay as they are.":
    "Nutze das, wenn du einen Test aus Versehen eingegeben hast. Neue Meldungen berücksichtigen ihn dann nicht mehr. Bereits vorhandene Meldungen bleiben unverändert.",
  "Only your most recent result for each infection is kept, on this phone only. It decides how new alerts are treated.":
    "Pro Infektion wird nur dein neuestes Ergebnis gespeichert, nur auf diesem Handy. Es entscheidet, wie neue Meldungen behandelt werden.",
  "Delete my data": "Meine Daten löschen",
  "Delete my data?": "Meine Daten löschen?",
  "Deleting…": "Wird gelöscht…",
  // draft, founders: the sender log stays after "Delete my data" (plan Q2)
  "Removes everything from this phone and from the server, except the sending limit.":
    "Entfernt alles von diesem Handy und vom Server, außer dem Sendelimit.",
  "This removes your codes, contacts, alerts and test dates from this phone, and your device from the server. Only the times of your recent notifications stay on this phone, so the sending limit still applies. It cannot be undone.":
    "Dadurch werden deine Codes, Kontakte, Meldungen und Testdaten von diesem Handy und dein Gerät vom Server entfernt. Nur die Zeitpunkte deiner letzten Benachrichtigungen bleiben auf diesem Handy, damit das Sendelimit weiter gilt. Das lässt sich nicht rückgängig machen.",
  "Could not delete your data yet": "Deine Daten konnten noch nicht gelöscht werden",
  "AfterCare could not reach the server. Your data will be deleted the next time you open the app.":
    "AfterCare konnte den Server nicht erreichen. Deine Daten werden gelöscht, wenn du die App das nächste Mal öffnest.",
  "Your data was deleted.": "Deine Daten wurden gelöscht.",
  "Your test results were deleted.": "Deine Testergebnisse wurden gelöscht.",
  "For your privacy, set a device passcode. Without one, anyone who picks up your phone can open AfterCare.":
    "Zum Schutz deiner Privatsphäre richte einen Gerätecode ein. Ohne ihn kann jede*r, der dein Handy in die Hand nimmt, AfterCare öffnen.",

  // Permissions and lock
  "Allow notifications": "Benachrichtigungen erlauben",
  "AfterCare can only warn you through notifications. Without them you will not find out that a contact told you about an infection. On the next screen, please choose Allow.":
    "AfterCare kann dich nur über Benachrichtigungen warnen. Ohne sie erfährst du nicht, dass ein Kontakt dich über eine Infektion informiert hat. Wähle auf dem nächsten Bildschirm bitte „Erlauben“.",
  "Unlock AfterCare": "AfterCare entsperren",

  // Info
  "How it works": "So funktioniert es",
  Club: "Club",
  Sauna: "Sauna",
  "Home|place": "Zuhause",
  "What stays private": "Was privat bleibt",
  Questions: "Fragen",
  "Learn more": "Mehr erfahren",
  "Take care with AfterCare 💜": "Pass auf dich auf, mit AfterCare 💜",
  "Add a code when you meet someone. If either of you tests positive later, one tap tells the other, anonymously.":
    "Füge einen Code hinzu, wenn du jemanden triffst. Wenn eine*r von euch später positiv getestet wird, informiert ein Tipp die andere Person, anonym.",
  Notified: "Benachrichtigt",
  "If either of you tests positive later, one tap tells the other. Anonymously, no name or identifying info exchanged.":
    "Wird eine*r von euch später positiv getestet, erfährt es die andere Person mit einem Tipp. Anonym, ohne Namen und persönliche Angaben.",
  Treated: "Behandelt",
  "Get treated sooner, but only when advised by healthcare professionals. Early detection means less spread, and a healthier scene for everyone.":
    "Früher testen, früher behandeln: Ärztliches Fachpersonal sagt dir, was nötig ist. Früh erkannt heißt weniger Ansteckungen und eine gesündere Szene für alle.",
  Connected: "Verbunden",
  "Connecting shares nothing on its own, and nothing is ever sent unless you tap to send it.":
    "Durch das Verbinden erfährt niemand etwas über dich. Eine Meldung geht nur raus, wenn du sie selbst sendest.",
  "Your halves match up once you've both scanned.": "Eure Hälften finden zusammen, sobald ihr beide gescannt habt.",
  "Your wristband pairing shows up in the app once you've both checked out.":
    "Eure Verbindung erscheint in der App, sobald ihr beide ausgecheckt habt.",
  "Once the other person scans, the connection is established.": "Sobald die andere Person scannt, seid ihr verbunden.",
  Tear: "Zerreißen",
  "Split a card in half, like a cloakroom stub: one side each.": "Reiß die Karte durch wie eine Garderobenmarke. Jede*r bekommt eine Hälfte.",
  Keep: "Behalten",
  "Hang onto your half.": "Heb deine Hälfte auf.",
  "Scan it in the app, whenever you're ready.": "Scann sie in der App, wann es dir passt.",
  Pair: "Koppeln",
  "Tap the reader with your wristband, then the other person taps theirs right after. A blinking light confirms you're connected.":
    "Halte dein Armband an das Lesegerät, direkt danach die andere Person ihres. Ein blinkendes Licht zeigt: Ihr seid verbunden.",
  "Check out": "Auschecken",
  "Tap your wristband on the reader on your way out, then enter the code it shows into the app.":
    "Halte dein Armband beim Gehen an das Lesegerät und gib den angezeigten Code in der App ein.",
  Generate: "Erzeugen",
  "Generate your personal QR code in the app. No card needed.": "Erzeug deinen QR-Code in der App, ganz ohne Karte.",
  Show: "Zeigen",
  "Show your QR to the other person. They scan it in the app.":
    "Zeig der anderen Person deinen QR-Code. Sie scannt ihn in der App.",
  "On your phone": "Auf deinem Handy",
  "Your codes, contacts, alerts and test dates stay on this phone.": "Deine Codes, Kontakte, Meldungen und Testdaten bleiben auf diesem Handy.",
  "On our server": "Auf unserem Server",
  "No name, email or phone number. What a notification says is encrypted, and the server cannot read it.":
    "Kein Name, keine E-Mail, keine Telefonnummer. Was eine Benachrichtigung sagt, ist verschlüsselt, und der Server kann es nicht lesen.",
  "Gone after 6 months": "Nach 6 Monaten weg",
  "Old notifications are removed from the server automatically.": "Alte Benachrichtigungen werden automatisch vom Server entfernt.",
  "Yours to erase": "Du kannst alles löschen",
  "Delete everything at any time in Settings.": "Lösche jederzeit alles in den Einstellungen.",
  "What happens when someone scans my code?": "Was passiert, wenn jemand meinen Code scannt?",
  "You are connected. Nothing is shared, and nothing is sent unless you choose to send it.":
    "Ihr seid verbunden. Es wird nichts geteilt, und nichts wird gesendet, außer du entscheidest dich dafür.",
  "Will they know it is me?": "Wissen sie, dass ich es bin?",
  "No. A notification carries no name or contact details, and does not say who sent it.":
    "Nein. Eine Benachrichtigung enthält weder Namen noch Kontaktdaten und sagt nicht, wer sie gesendet hat.",
  "What does a notification say?": "Was steht in einer Benachrichtigung?",
  "That someone you were connected with tested positive, and for what if they chose to say. It is a prompt to get tested, not a diagnosis.":
    "Dass jemand, mit dem du verbunden warst, positiv getestet wurde, und worauf, wenn die Person es angeben wollte. Es ist eine Aufforderung, dich testen zu lassen, keine Diagnose.",
  "Why can I not see how many people I notified?": "Warum sehe ich nicht, wie viele Menschen ich benachrichtigt habe?",
  "So it never becomes a score. You only see that it was sent.": "Damit es nie zu einer Punktzahl wird. Du siehst nur, dass es gesendet wurde.",
  "What if I get a new phone?": "Was, wenn ich ein neues Handy bekomme?",
  "Your codes and contacts live only on your phone, never on a server. A new phone starts fresh.":
    "Deine Codes und Kontakte liegen nur auf deinem Handy, nie auf einem Server. Mit einem neuen Handy beginnst du von vorn.",
  "European Test Finder": "European Test Finder",
  "Contact us": "Kontakt aufnehmen",
  "AfterCare website": "AfterCare-Website",
  "Bacterial STIs reach record highs in Europe": "Bakterielle STI erreichen Rekordwerte in Europa",
  "ECDC press release, 21 May 2026": "Pressemitteilung des ECDC (englisch), 21. Mai 2026",
  "No mail app found. Write to {address}.": "Keine Mail-App gefunden. Schreibe an {address}.",
  "Could not open this link.": "Dieser Link konnte nicht geöffnet werden.",

  // Medical sources (src/sources.ts)
  "Where does the medical information come from?":
    "Woher stammen die medizinischen Angaben?",
  "From medical guidelines. AfterCare is not a medical service, so a doctor always has the last word.":
    "Aus medizinischen Leitlinien. AfterCare ist kein medizinischer Dienst, das letzte Wort hat immer eine Ärztin oder ein Arzt.",
  "Notifying partners: up to {days} days back, depending on the infection":
    "Benachrichtigung: bis zu {days} Tage zurück, je nach Infektion",
  "Tests: reliable {from} to {to} days after the contact, depending on the infection":
    "Tests: {from} bis {to} Tage nach dem Kontakt verlässlich, je nach Infektion",
  "Show all sources":
    "Alle Quellen anzeigen",
  "Show less":
    "Weniger anzeigen",
  "Notifying partners: up to {days} days back":
    "Benachrichtigung: bis zu {days} Tage zurück",
  "Notifying partners: periods per infection":
    "Benachrichtigung: Zeiträume je Infektion",
  "Chlamydia: test reliable after {days} days":
    "Chlamydien: Test nach {days} Tagen verlässlich",
  "Gonorrhoea: test reliable after {days} days":
    "Gonorrhö: Test nach {days} Tagen verlässlich",
  "Syphilis: test reliable after {days} days":
    "Syphilis: Test nach {days} Tagen verlässlich",
  "HIV: lab test reliable after {days} days":
    "HIV: Labortest nach {days} Tagen verlässlich",
  "PEP against HIV: within {days} days, the sooner the better":
    "PEP gegen HIV: innerhalb von {days} Tagen, je früher, desto besser",
  "Mpox vaccine after a contact: within {days} days":
    "Mpox-Impfung nach einem Kontakt: innerhalb von {days} Tagen",
  "European guideline (IUSTI), 2024":
    "Europäische Leitlinie (IUSTI), 2024",
  "European guideline (IUSTI), 2025":
    "Europäische Leitlinie (IUSTI), 2025",
  "British guideline (BASHH), 2025":
    "Britische Leitlinie (BASHH), 2025",
  "British guideline (BASHH), 2024":
    "Britische Leitlinie (BASHH), 2024",
  "British guideline (BHIVA/BASHH), 2020":
    "Britische Leitlinie (BHIVA/BASHH), 2020",
  "German and Austrian guideline (AWMF), 2022":
    "Deutsch-österreichische Leitlinie (AWMF), 2022",
  "Robert Koch Institute (RKI)":
    "Robert Koch-Institut (RKI)",
  "Sources: international STI guidelines (see Info).":
    "Quellen: internationale STI-Leitlinien (siehe Info).",
  "Sources: international STI guidelines, only approximate here (see Info).":
    "Quellen: internationale STI-Leitlinien, hier nur ungefähr (siehe Info).",
  "German STI Society (DSTIG), 2026":
    "Deutsche STI-Gesellschaft (DSTIG), 2026",
};
