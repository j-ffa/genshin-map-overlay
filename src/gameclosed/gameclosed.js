// Abfrage nach Spielende: im Tray lassen oder beenden, auf Wunsch gemerkt (Einstellung onGameClose)
const api = window.gameClosedApi;
const $ = (id) => document.getElementById(id);

let language = 'en';
const tt = (key, params) => I18n.t(language, key, params);

function applyTexts() {
  document.documentElement.lang = I18n.resolve(language);
  for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = tt(node.dataset.i18n);
  for (const node of document.querySelectorAll('[data-i18n-title]')) node.title = tt(node.dataset.i18nTitle);
  for (const node of document.querySelectorAll('[data-i18n-aria]')) node.setAttribute('aria-label', tt(node.dataset.i18nAria));
}

const choose = (choice) => api.choose(choice, $('remember').checked);
$('keep').addEventListener('click', () => choose('tray'));
$('quit').addEventListener('click', () => choose('quit'));
// X und Esc: im Tray lassen, ohne die Wahl zu merken. Enter belegen wir bewusst nicht,
// sonst beendet ein zufälliger Tastendruck beim Auftauchen des Fensters das Overlay.
$('close').addEventListener('click', () => api.close());
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') api.close();
});

api.onTheme((theme) => Themes.apply(theme));
api.state().then((state) => {
  if (!state) return;
  language = state.language;
  Themes.apply(state.theme);
  applyTexts();
  // Höhe misst die Seite selbst; erst danach zeigt der Hauptprozess das Fenster
  api.height(Math.ceil($('card').getBoundingClientRect().height));
});
