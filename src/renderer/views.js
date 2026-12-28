// Switches between the capture list, the library and the settings pages.

const navButtons = [...document.querySelectorAll(".nav-button")];
const tabButtons = [...document.querySelectorAll(".settings-tab")];
const appViews = [...document.querySelectorAll(".app-view")];
const settingsTabs = document.querySelector("#settingsTabs");
const refreshers = new Map();

// Brings a view up to date each time it is shown.
export function whenShown(viewName, refresh) {
  refreshers.set(viewName, refresh);
}

export const isShown = (viewName) =>
  Boolean(document.querySelector(`#${viewName}View.active`));

export async function selectView(viewName) {
  const inSettings = tabButtons.some(
    (button) => button.dataset.view === viewName,
  );
  for (const button of navButtons) {
    button.classList.toggle(
      "active",
      button.dataset.view === (inSettings ? "settings" : viewName),
    );
  }
  for (const button of tabButtons) {
    button.classList.toggle("active", button.dataset.view === viewName);
  }
  settingsTabs.hidden = !inSettings;
  for (const view of appViews) {
    view.classList.toggle("active", view.id === `${viewName}View`);
  }
  await refreshers.get(viewName)?.();
}

for (const button of [...navButtons, ...tabButtons]) {
  button.addEventListener("click", () => selectView(button.dataset.view));
}
