// react-native-svg's resource bundle still targets iOS 12.4, which Xcode 27 refuses to build.
// Drop this once every pod targets 15.1 or later by itself.
const { withPodfile } = require('expo/config-plugins');

const FIX = `
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |c|
        c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.1' if c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'].to_f < 15.1
      end
    end`;

module.exports = (config) =>
  withPodfile(config, (c) => {
    const { contents } = c.modResults;
    if (contents.includes(FIX)) return c;
    const at = /post_install do \|installer\|/;
    if (!at.test(contents)) throw new Error('pods-deployment-target: no post_install block in the Podfile');
    c.modResults.contents = contents.replace(at, (m) => m + FIX);
    return c;
  });
