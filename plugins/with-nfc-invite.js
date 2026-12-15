// Opens Ekor when the phone touches an NFC invite tag (an NDEF URI record "ekor://league/<id>").
// Expo's own `intentFilters` prefixes every action with "android.intent.action.", which turns
// NDEF_DISCOVERED into an action Android never sends, so the filter is written to the manifest here.
const { withAndroidManifest } = require('expo/config-plugins')

module.exports = (config) =>
  withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application[0]
    const main = app.activity.find((a) => a.$['android:name'] === '.MainActivity')
    main['intent-filter'] = (main['intent-filter'] ?? []).filter((f) => !JSON.stringify(f).includes('NDEF_DISCOVERED'))
    main['intent-filter'].push({
      action: [{ $: { 'android:name': 'android.nfc.action.NDEF_DISCOVERED' } }],
      category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
      data: [{ $: { 'android:scheme': 'ekor' } }],
    })
    return c
  })
