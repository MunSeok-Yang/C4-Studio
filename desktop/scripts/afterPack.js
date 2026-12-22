'use strict';
// electron-builder afterPack hook.
// We build with win.signAndEditExecutable=false (its winCodeSign download needs symlink rights on Windows),
// so electron-builder no longer stamps the icon/version into the .exe. Do it here with rcedit instead.
const path = require('path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const rcedit = require('rcedit'); // v4: module.exports = async function rcedit(exe, options)
  const info = context.packager.appInfo;
  const exe = path.join(context.appOutDir, `${info.productFilename}.exe`);
  const icon = path.join(context.packager.projectDir, 'build', 'icon.ico');
  await rcedit(exe, {
    icon,
    'file-version': info.buildVersion || info.version,
    'product-version': info.version,
    'version-string': {
      ProductName: info.productName,
      FileDescription: info.productName,
      CompanyName: info.companyName || '',
      LegalCopyright: info.copyright || '',
      OriginalFilename: `${info.productFilename}.exe`
    }
  });
  console.log(`  • afterPack: set icon & version on ${path.basename(exe)}`);
};
