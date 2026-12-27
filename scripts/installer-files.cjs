// 在打包电脑上枚举实际产物。卸载器只处理编译进包的文件名，不读取用户可改的删除清单。
const fs = require('node:fs');
const path = require('node:path');

module.exports = function installerFiles({ appOutDir, packager }) {
  const target = path.join(packager.projectDir, 'dist-electron', 'installer-files.nsh');
  const folders = [];
  // 两个文件可能在 afterPack 之后由 electron-builder 放入 resources。
  const files = new Set(['resources\\app-update.yml', 'resources\\elevate.exe']);
  function visit(relative) {
    const children = fs.readdirSync(path.join(appOutDir, relative), { withFileTypes: true });
    for (const item of children) {
      if (/["$\r\n]/.test(item.name) || item.isSymbolicLink()) throw new Error('无效的安装包路径');
      const name = path.join(relative, item.name);
      if (item.isDirectory()) {
        visit(name);
        folders.push(name);
      } else if (item.isFile()) files.add(name);
    }
  }
  visit('');
  const lines = [
    '!macro vaultFiles OP',
    ...[...files].map((file, i) => `  !insertmacro \${OP} "${file}" ${i}`),
    '  !insertmacro ${OP} "${UNINSTALL_FILENAME}" uninstaller',
    '!macroend',
    '!macro vaultFolders',
    ...folders.map(folder => `  RMDir "$INSTDIR\\${folder}"`),
    '!macroend',
  ];
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target + '.tmp', lines.join('\n') + '\n');
  fs.renameSync(target + '.tmp', target);
};
