/**
 * Names the Share Extension after the app in the iOS share sheet.
 *
 * expo-sharing writes the extension's Info.plist with CFBundleDisplayName = $(PRODUCT_NAME),
 * which resolves to the target name ("expo-sharing-extension"), and offers no option to change it.
 * This runs as a finalized mod, after every other plugin has written its files.
 */
const fs = require('fs');
const path = require('path');
const { withFinalizedMod } = require('expo/config-plugins');
const plist = require('@expo/plist').default;

module.exports = function withShareExtensionDisplayName(config, { targetName = 'expo-sharing-extension' } = {}) {
  return withFinalizedMod(config, [
    'ios',
    async (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, targetName, 'Info.plist');
      if (fs.existsSync(file)) {
        const data = plist.parse(fs.readFileSync(file, 'utf8'));
        data.CFBundleDisplayName = cfg.name;
        fs.writeFileSync(file, plist.build(data));
      }
      return cfg;
    },
  ]);
};
