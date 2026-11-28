import fs from 'node:fs';
import path from 'node:path';

const source = path.join(
  process.cwd(),
  'node_modules',
  'react-native-safe-area-context',
  'ios',
  'RNCSafeAreaProvider.m',
);
const legacyImport = '#import "RCTUIManagerObserverCoordinator.h"';
const moduleImport = '#import <React/RCTUIManagerObserverCoordinator.h>';

if (!fs.existsSync(source)) {
  throw new Error(
    'BeBoss iOS compatibility patch could not find react-native-safe-area-context/ios/RNCSafeAreaProvider.m. ' +
    'Check that the iPhone dependencies were installed before the postinstall script ran.',
  );
}

const original = fs.readFileSync(source, 'utf8');
if (original.includes(legacyImport)) {
  fs.writeFileSync(source, original.replaceAll(legacyImport, moduleImport), 'utf8');
  process.stdout.write('[BeBoss] Patched safe-area-context React Native 0.88 header import.\\n');
} else if (original.includes(moduleImport)) {
  process.stdout.write('[BeBoss] safe-area-context React Native module header import is already patched.\\n');
} else {
  throw new Error(
    'The safe-area-context header import has changed. Review the React Native 0.88 compatibility patch before building.',
  );
}
