// Settings for `npx web-ext lint` and `npx web-ext run`: leave out everything that
// isn't part of the extension itself. (web-ext already skips node_modules and dotfiles.)
export default {
  ignoreFiles: [
    'docs',
    'scripts',
    'tests',
    'dist',
    'icons/icon.svg',
    'package.json',
    'package-lock.json',
    'web-ext-config.mjs',
    'README.md',
    'PRIVACY.md',
  ],
};
