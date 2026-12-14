// Signs release builds with the Ekor upload key when EKOR_KEYSTORE is set (CI), else with the debug key.
const { withAppBuildGradle } = require('expo/config-plugins')

module.exports = (config) =>
  withAppBuildGradle(config, (c) => {
    let g = c.modResults.contents
    if (g.includes('EKOR_KEYSTORE')) return c
    g = g.replace(
      'signingConfigs {',
      `signingConfigs {
        release {
            if (System.getenv('EKOR_KEYSTORE')) {
                storeFile file(System.getenv('EKOR_KEYSTORE'))
                storePassword System.getenv('EKOR_KEYSTORE_PASSWORD')
                keyAlias 'ekor'
                keyPassword System.getenv('EKOR_KEYSTORE_PASSWORD')
            }
        }`,
    )
    g = g.replace(
      /(buildTypes \{[\s\S]*?release \{[\s\S]*?)signingConfig signingConfigs\.debug/,
      `$1signingConfig System.getenv('EKOR_KEYSTORE') ? signingConfigs.release : signingConfigs.debug`,
    )
    c.modResults.contents = g
    return c
  })
